import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AiModelUsageBreakdown,
  LocalCliStatus,
  ReasoningEffort,
} from '@pr-studio/contracts';

export interface AiTelemetry {
  usageKnown?: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  premiumRequests: number;
  aiCredits: number;
  costUsd: number;
  durationMs: number;
  resolvedModel?: string;
  modelBreakdown: AiModelUsageBreakdown[];
}

export interface LocalCliRunResult {
  text: string;
  model: string;
  telemetry: AiTelemetry;
}

export class LocalCliError extends Error {
  stdout = '';
  constructor(
    message: string,
    public readonly code: 'NOT_INSTALLED' | 'AUTH' | 'ABORTED' | 'TIMEOUT' | 'RUNTIME',
    public telemetry?: AiTelemetry,
  ) {
    super(message);
    this.name = 'LocalCliError';
  }
}

let cliCache: {
  checkedAt: number;
  value: { copilot: LocalCliStatus; claude: LocalCliStatus };
} | null = null;

export async function detectLocalClis(
  forceRefresh = false,
): Promise<{ copilot: LocalCliStatus; claude: LocalCliStatus }> {
  const now = Date.now();
  if (!forceRefresh && cliCache && now - cliCache.checkedAt < 60_000) {
    return cliCache.value;
  }

  const [copilot, claude] = await Promise.all([
    probeBinary('copilot', ['--version']),
    probeBinary('claude', ['--version']),
  ]);

  const value = { copilot, claude };
  cliCache = { checkedAt: now, value };
  return value;
}

function probeBinary(bin: string, args: string[]): Promise<LocalCliStatus> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout: 3000, env: { ...process.env, NO_COLOR: '1' } },
      (error, stdout) => {
        if (error) {
          resolve({ installed: false });
          return;
        }
        const firstLine = stdout.trim().split(/\r?\n/)[0]?.trim();
        resolve({ installed: true, version: firstLine || undefined });
      },
    );
  });
}

export interface RunCopilotCliOptions {
  systemPrompt: string;
  userPrompt: string;
  model?: string;
  effort?: ReasoningEffort;
  requireEffort?: boolean;
  maxAiCredits?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  binary?: string;
  /** Lets the model search this checkout with read-only tools (no shell, no writes). */
  readOnlyWorkspace?: string;
  /** Extra read-only folders (for example PR-head copies of changed files). */
  extraReadDirs?: string[];
}

const SECRET_READ_GLOBS = ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/*.p12', '**/*.pfx', '**/*.jks',
  '**/*.keystore', '**/id_rsa', '**/id_ed25519', '**/secret.*', '**/secrets.*', '**/credentials.*'];

export function copilotToolArgs(workspace?: string, extraReadDirs: string[] = []): string[] {
  if (!workspace) return ['--available-tools', ''];
  return [
    '-C', workspace, '--no-ask-user', '--disallow-temp-dir',
    ...extraReadDirs.flatMap(dir => ['--add-dir', dir]),
    ...SECRET_READ_GLOBS.flatMap(glob => ['--deny-tool', `read(${glob})`]),
    '--available-tools', 'view', 'grep', 'glob', '--output-format', 'json',
  ];
}

/** With tools enabled, JSONL output separates search narration from the final answer. */
export function parseCopilotFinalAnswer(stdout: string): string {
  let answer = '';
  for (const line of stdout.split('\n')) {
    try {
      const event = JSON.parse(line) as { type?: string; data?: { content?: unknown; toolRequests?: unknown[] } };
      if (event.type === 'assistant.message' && typeof event.data?.content === 'string'
        && event.data.content.trim() && !event.data.toolRequests?.length) answer = event.data.content.trim();
    } catch {
      // Ignore non-JSON diagnostics.
    }
  }
  return answer;
}

export function claudeToolArgs(workspace?: string, extraReadDirs: string[] = []): string[] {
  if (!workspace) return ['--tools', ''];
  return [
    '--tools', 'Read,Grep,Glob',
    ...extraReadDirs.flatMap(dir => ['--add-dir', dir]),
    '--disallowedTools', SECRET_READ_GLOBS.map(glob => `Read(./${glob})`).join(','),
  ];
}

export function buildCopilotCliArgs(opts: {
  usageFile: string;
  model?: string;
  effort?: ReasoningEffort;
  maxAiCredits?: number;
  readOnlyWorkspace?: string;
  extraReadDirs?: string[];
}): string[] {
  const args: string[] = [
    '-s',
    '--no-custom-instructions',
    '--disable-builtin-mcps',
    '--usage-output-file',
    opts.usageFile,
    ...copilotToolArgs(opts.readOnlyWorkspace, opts.extraReadDirs),
  ];

  const cleanModel = opts.model?.trim();
  const hasExplicitModel = Boolean(cleanModel && cleanModel.toLowerCase() !== 'auto');
  if (hasExplicitModel && cleanModel) {
    args.push('--model', cleanModel);
  }
  // Copilot CLI rejects --reasoning-effort when the model is "auto" (or omitted)
  if (opts.effort && hasExplicitModel) {
    args.push('--reasoning-effort', opts.effort);
  }
  if (opts.maxAiCredits !== undefined && Number.isFinite(opts.maxAiCredits)) {
    const clamped = Math.max(30, Math.round(opts.maxAiCredits));
    args.push('--max-ai-credits', String(clamped));
  }
  return args;
}

export async function runCopilotCli(opts: RunCopilotCliOptions): Promise<LocalCliRunResult> {
  if (opts.requireEffort && opts.effort && (!opts.model?.trim() || opts.model.trim().toLowerCase() === 'auto')) {
    throw new LocalCliError('Select an explicit Copilot model to use a reasoning effort.', 'RUNTIME');
  }
  const startedAt = Date.now();
  const usageFile = path.join(
    os.tmpdir(),
    `pr-studio-copilot-usage-${crypto.randomUUID()}.json`,
  );

  const cleanModel = opts.model?.trim();
  const args = buildCopilotCliArgs({
    usageFile,
    model: cleanModel,
    effort: opts.effort,
    maxAiCredits: opts.maxAiCredits,
    readOnlyWorkspace: opts.readOnlyWorkspace,
    extraReadDirs: opts.extraReadDirs,
  });

  const stdinPayload = `${opts.systemPrompt.trim()}\n\n${opts.userPrompt.trim()}\n`;

  try {
    const invoke = (cliArgs: string[]) =>
      spawnCliWithStdin({
        binary: opts.binary ?? 'copilot',
        args: cliArgs,
        stdinPayload,
        timeoutMs: opts.timeoutMs ?? 240_000,
        signal: opts.signal,
        cwd: opts.readOnlyWorkspace,
      }).catch((error: unknown) => {
        if (error instanceof LocalCliError) {
          error.telemetry = parseClaudeOutputJson(error.stdout)?.telemetry;
        }
        throw error;
      });

    let { stdout, stderr, exitCode } = await invoke(args);

    if (
      exitCode !== 0 &&
      !opts.requireEffort &&
      args.includes('--reasoning-effort') &&
      /does not support reasoning effort/i.test(`${stderr}\n${stdout}`)
    ) {
      const retryArgs = buildCopilotCliArgs({
        usageFile,
        model: cleanModel,
        effort: undefined,
        maxAiCredits: opts.maxAiCredits,
        readOnlyWorkspace: opts.readOnlyWorkspace,
        extraReadDirs: opts.extraReadDirs,
      });
      ({ stdout, stderr, exitCode } = await invoke(retryArgs));
    }

    const usageRaw = await fs.readFile(usageFile, 'utf8').catch(() => '');
    const parsedUsage = usageRaw ? parseCopilotUsageJson(usageRaw) : null;
    const durationMs = parsedUsage?.durationMs || Date.now() - startedAt;

    if (exitCode !== 0) {
      const detail = (stderr || stdout).trim() || `copilot exited with code ${exitCode}`;
      if (/auth|login|token|unauthorized/i.test(detail)) {
        throw new LocalCliError(
          `GitHub Copilot CLI authentication failed: ${detail.slice(0, 300)}`,
          'AUTH',
        );
      }
      throw new LocalCliError(`GitHub Copilot CLI failed: ${detail.slice(0, 400)}`, 'RUNTIME');
    }

    const text = opts.readOnlyWorkspace ? parseCopilotFinalAnswer(stdout) : stdout.trim();
    if (!text) {
      throw new LocalCliError('GitHub Copilot CLI returned an empty response.', 'RUNTIME');
    }

    const resolvedModel = parsedUsage?.resolvedModel ?? cleanModel ?? 'auto';
    const telemetry: AiTelemetry = parsedUsage ?? {
      usageKnown: false,
      inputTokens: Math.ceil(stdinPayload.length / 4),
      outputTokens: Math.ceil(text.length / 4),
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      premiumRequests: 0,
      aiCredits: 0,
      costUsd: 0,
      durationMs,
      resolvedModel,
      modelBreakdown: [],
    };

    return {
      text,
      model: resolvedModel,
      telemetry: { ...telemetry, durationMs },
    };
  } catch (error) {
    if (error instanceof LocalCliError) {
      const raw = await fs.readFile(usageFile, 'utf8').catch(() => '');
      error.telemetry = raw ? parseCopilotUsageJson(raw) ?? undefined : undefined;
    }
    throw error;
  } finally {
    await fs.unlink(usageFile).catch(() => undefined);
  }
}

export interface RunClaudeCliOptions {
  systemPrompt: string;
  userPrompt: string;
  model?: string;
  effort?: ReasoningEffort;
  maxBudgetUsd?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  binary?: string;
  readOnlyWorkspace?: string;
  extraReadDirs?: string[];
}

export async function runClaudeCli(opts: RunClaudeCliOptions): Promise<LocalCliRunResult> {
  const startedAt = Date.now();
  const args: string[] = [
    '-p',
    '--output-format',
    'json',
    '--no-session-persistence',
    ...claudeToolArgs(opts.readOnlyWorkspace, opts.extraReadDirs),
  ];

  const cleanModel = opts.model?.trim();
  if (cleanModel && cleanModel !== 'auto') {
    args.push('--model', cleanModel);
  }
  if (opts.effort) {
    args.push('--effort', opts.effort);
  }
  if (opts.maxBudgetUsd !== undefined && Number.isFinite(opts.maxBudgetUsd)) {
    args.push('--max-budget-usd', String(Math.max(0.05, opts.maxBudgetUsd)));
  }
  if (opts.systemPrompt.trim()) {
    args.push('--system-prompt', opts.systemPrompt.trim());
  }

  const { stdout, stderr, exitCode } = await spawnCliWithStdin({
    binary: opts.binary ?? 'claude',
    args,
    stdinPayload: `${opts.userPrompt.trim()}\n`,
    timeoutMs: opts.timeoutMs ?? 240_000,
    signal: opts.signal,
    cwd: opts.readOnlyWorkspace,
  });

  const parsed = parseClaudeOutputJson(stdout);
  const durationMs = parsed?.telemetry.durationMs || Date.now() - startedAt;

  if (parsed?.isError) {
    const errMsg = parsed.text || stderr.trim() || `claude exited with code ${exitCode}`;
    if (/auth|oauth|login|expired|api key/i.test(errMsg)) {
      throw new LocalCliError(
        `Claude CLI authentication failed: ${errMsg}. Run \`claude login\` in your terminal.`,
        'AUTH',
        parsed.telemetry,
      );
    }
    throw new LocalCliError(`Claude CLI error: ${errMsg}`, 'RUNTIME', parsed.telemetry);
  }

  if (exitCode !== 0 && !parsed?.text) {
    const detail = (stderr || stdout).trim() || `claude exited with code ${exitCode}`;
    if (/auth|oauth|login|expired/i.test(detail)) {
      throw new LocalCliError(
        `Claude CLI authentication failed: ${detail.slice(0, 300)}`,
        'AUTH',
      );
    }
    throw new LocalCliError(`Claude CLI failed: ${detail.slice(0, 400)}`, 'RUNTIME');
  }

  const text = (parsed?.text ?? stdout).trim();
  if (!text) {
    throw new LocalCliError('Claude CLI returned an empty response.', 'RUNTIME');
  }

  const resolvedModel = parsed?.telemetry.resolvedModel ?? cleanModel ?? 'sonnet';
  return {
    text,
    model: resolvedModel,
    telemetry: parsed
      ? { ...parsed.telemetry, durationMs }
      : {
          usageKnown: false,
          inputTokens: Math.ceil(opts.userPrompt.length / 4),
          outputTokens: Math.ceil(text.length / 4),
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          premiumRequests: 0,
          aiCredits: 0,
          costUsd: 0,
          durationMs,
          resolvedModel,
          modelBreakdown: [],
        },
  };
}

export function parseCopilotUsageJson(raw: string): AiTelemetry | null {
  try {
    const data = JSON.parse(raw) as {
      totalPremiumRequestCost?: number;
      totalNanoAiu?: number;
      totalApiDurationMs?: number;
      currentModel?: string;
      lastCallInputTokens?: number;
      lastCallOutputTokens?: number;
      modelMetrics?: Record<
        string,
        {
          requests?: { count?: number; cost?: number };
          usage?: {
            inputTokens?: number;
            outputTokens?: number;
            cacheReadTokens?: number;
            cacheWriteTokens?: number;
            reasoningTokens?: number;
          };
          totalNanoAiu?: number;
        }
      >;
    };

    const breakdown: AiModelUsageBreakdown[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let reasoningTokens = 0;
    let premiumRequests = 0;
    let aiCredits = 0;

    if (data.modelMetrics && typeof data.modelMetrics === 'object') {
      for (const [modelId, m] of Object.entries(data.modelMetrics)) {
        const u = m.usage ?? {};
        const modelInput = num(u.inputTokens);
        const modelOutput = num(u.outputTokens);
        const modelCacheRead = num(u.cacheReadTokens);
        const modelCacheWrite = num(u.cacheWriteTokens);
        const modelReasoning = num(u.reasoningTokens);
        const modelPrem = num(m.requests?.cost);
        const modelCredits = nanoAiuToCredits(m.totalNanoAiu);

        inputTokens += modelInput;
        outputTokens += modelOutput;
        cacheReadTokens += modelCacheRead;
        cacheWriteTokens += modelCacheWrite;
        reasoningTokens += modelReasoning;
        premiumRequests += modelPrem;
        aiCredits += modelCredits;

        breakdown.push({
          model: modelId,
          inputTokens: Math.round(modelInput),
          outputTokens: Math.round(modelOutput),
          cacheReadTokens: Math.round(modelCacheRead),
          cacheWriteTokens: Math.round(modelCacheWrite),
          reasoningTokens: Math.round(modelReasoning),
          premiumRequests: round4(modelPrem),
          aiCredits: round4(modelCredits),
          costUsd: 0,
        });
      }
    }

    if (breakdown.length === 0) {
      inputTokens = num(data.lastCallInputTokens);
      outputTokens = num(data.lastCallOutputTokens);
      premiumRequests = num(data.totalPremiumRequestCost);
      aiCredits = nanoAiuToCredits(data.totalNanoAiu);
    } else {
      if (data.totalPremiumRequestCost !== undefined) {
        premiumRequests = num(data.totalPremiumRequestCost);
      }
      if (data.totalNanoAiu !== undefined) {
        aiCredits = nanoAiuToCredits(data.totalNanoAiu);
      }
    }

    const resolvedModel =
      data.currentModel ?? (breakdown.length > 0 ? breakdown[0]!.model : undefined);

    return {
      usageKnown: data.modelMetrics !== undefined || data.totalNanoAiu !== undefined || data.totalPremiumRequestCost !== undefined,
      inputTokens: Math.round(inputTokens),
      outputTokens: Math.round(outputTokens),
      cacheReadTokens: Math.round(cacheReadTokens),
      cacheWriteTokens: Math.round(cacheWriteTokens),
      reasoningTokens: Math.round(reasoningTokens),
      premiumRequests: round4(premiumRequests),
      aiCredits: round4(aiCredits),
      costUsd: 0,
      durationMs: Math.round(num(data.totalApiDurationMs)),
      resolvedModel,
      modelBreakdown: breakdown,
    };
  } catch {
    return null;
  }
}

export function parseClaudeOutputJson(
  raw: string,
): { text: string; isError: boolean; telemetry: AiTelemetry } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Claude may emit non-JSON prefix lines in rare cases; find the last JSON object line if needed
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const lines = trimmed.split(/\r?\n/).reverse();
    for (const line of lines) {
      if (line.trim().startsWith('{')) {
        try {
          parsed = JSON.parse(line.trim()) as Record<string, unknown>;
          break;
        } catch {
          // continue
        }
      }
    }
  }
  if (!parsed) return null;

  const isError = Boolean(parsed.is_error);
  const text = typeof parsed.result === 'string' ? parsed.result : '';
  const totalCostUsd = num(parsed.total_cost_usd);
  const durationMs = Math.round(num(parsed.duration_api_ms) || num(parsed.duration_ms));

  const usageObj = (parsed.usage ?? {}) as {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
    output_tokens_details?: { thinking_tokens?: number };
  };

  const modelUsage = (parsed.modelUsage ?? {}) as Record<
    string,
    {
      inputTokens?: number;
      outputTokens?: number;
      cacheReadInputTokens?: number;
      cacheCreationInputTokens?: number;
      costUSD?: number;
    }
  >;

  const breakdown: AiModelUsageBreakdown[] = [];
  for (const [modelId, m] of Object.entries(modelUsage)) {
    breakdown.push({
      model: modelId,
      inputTokens: Math.round(num(m.inputTokens)),
      outputTokens: Math.round(num(m.outputTokens)),
      cacheReadTokens: Math.round(num(m.cacheReadInputTokens)),
      cacheWriteTokens: Math.round(num(m.cacheCreationInputTokens)),
      reasoningTokens: 0,
      premiumRequests: 0,
      aiCredits: 0,
      costUsd: round6(num(m.costUSD)),
    });
  }

  const inputTokens =
    Math.round(num(usageObj.input_tokens)) ||
    breakdown.reduce((s, b) => s + b.inputTokens, 0);
  const outputTokens =
    Math.round(num(usageObj.output_tokens)) ||
    breakdown.reduce((s, b) => s + b.outputTokens, 0);
  const cacheReadTokens =
    Math.round(num(usageObj.cache_read_input_tokens)) ||
    breakdown.reduce((s, b) => s + b.cacheReadTokens, 0);
  const cacheWriteTokens =
    Math.round(num(usageObj.cache_creation_input_tokens)) ||
    breakdown.reduce((s, b) => s + b.cacheWriteTokens, 0);
  const reasoningTokens = Math.round(num(usageObj.output_tokens_details?.thinking_tokens));

  return {
    text,
    isError,
    telemetry: {
      usageKnown: parsed.usage !== undefined || parsed.modelUsage !== undefined || parsed.total_cost_usd !== undefined,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      premiumRequests: 0,
      aiCredits: 0,
      costUsd: round6(totalCostUsd),
      durationMs,
      resolvedModel: breakdown[0]?.model,
      modelBreakdown: breakdown,
    },
  };
}

function spawnCliWithStdin(opts: {
  binary: string;
  args: string[];
  stdinPayload: string;
  timeoutMs: number;
  signal?: AbortSignal;
  cwd?: string;
}): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new LocalCliError('Request was cancelled.', 'ABORTED'));
      return;
    }

    const child = spawn(opts.binary, opts.args, {
      cwd: opts.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      env: {
        ...process.env,
        NO_COLOR: '1',
      },
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;
    let terminationError: LocalCliError | null = null;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };

    const killChild = () => {
      try {
        child.kill('SIGTERM');
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // already exited
          }
        }, 2000).unref();
      } catch {
        // already exited
      }
    };

    const onAbort = () => {
      terminationError = new LocalCliError('AI CLI execution was cancelled.', 'ABORTED');
      killChild();
    };

    const timer = setTimeout(() => {
      terminationError = new LocalCliError(
        `${opts.binary} timed out after ${Math.round(opts.timeoutMs / 1000)}s.`, 'TIMEOUT');
      killChild();
    }, opts.timeoutMs);

    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        finish(() =>
          reject(
            new LocalCliError(
              `"${opts.binary}" CLI is not installed or not found on PATH.`,
              'NOT_INSTALLED',
            ),
          ),
        );
        return;
      }
      finish(() => reject(new LocalCliError(error.message, 'RUNTIME')));
    });

    child.on('close', (code) => {
      if (terminationError) {
        terminationError.stdout = Buffer.concat(stdoutChunks).toString('utf8');
        const error = terminationError;
        finish(() => reject(error));
        return;
      }
      finish(() =>
        resolve({
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          exitCode: code ?? 1,
        }),
      );
    });

    child.stdin.on('error', () => {
      // Ignore EPIPE when child exits early
    });
    child.stdin.end(opts.stdinPayload, 'utf8');
  });
}

function nanoAiuToCredits(nanoAiu: unknown): number {
  const v = num(nanoAiu);
  if (v <= 0) return 0;
  return v / 1_000_000_000;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

function round6(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}
