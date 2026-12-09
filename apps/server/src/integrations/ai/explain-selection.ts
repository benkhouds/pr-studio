import {
  type AiConfig,
  type CodeExplanation,
  type CodeUsageReference,
  type DiffSide,
  type ExplainSelectionInput,
  type FileContentPayload,
  type PullRequestSnapshot,
  codeExplanationSchema,
} from '@pr-studio/contracts';
import type { AiTelemetry } from './cli-runner.js';
import { resolveModelName } from './context-builder.js';
import { extractJsonBlock, RecapProviderError } from './providers.js';
import { AiTransportError, completeWithAi } from './transport.js';

const IGNORED_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
  'case', 'break', 'continue', 'default', 'try', 'catch', 'finally', 'throw', 'new',
  'class', 'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export',
  'from', 'as', 'async', 'await', 'true', 'false', 'null', 'undefined', 'void', 'this',
  'super', 'public', 'private', 'protected', 'readonly', 'static', 'abstract', 'override',
  'string', 'number', 'boolean', 'object', 'unknown', 'any', 'never', 'record', 'promise',
  'array', 'using', 'namespace', 'struct', 'internal', 'sealed', 'virtual', 'partial',
  'def', 'self', 'none', 'pass', 'lambda', 'with', 'yield', 'elif', 'except', 'raise',
  'func', 'package', 'defer', 'chan', 'select', 'range', 'struct', 'make', 'len',
  'console', 'error', 'value', 'result', 'index', 'item', 'items', 'data', 'props',
  'state', 'params', 'args', 'options', 'config', 'event', 'input', 'output',
]);

export interface ExplainCodeRequest {
  aiConfig: AiConfig;
  snapshot: PullRequestSnapshot;
  input: ExplainSelectionInput;
  currentFileContent: FileContentPayload | null;
  cachedContentsByPath: Map<string, FileContentPayload>;
  signal?: AbortSignal;
}

export interface ExplainCodeResult {
  explanation: CodeExplanation;
  telemetry?: AiTelemetry;
}

export async function generateCodeExplanation(
  req: ExplainCodeRequest,
): Promise<CodeExplanation> {
  const { explanation } = await generateCodeExplanationWithTelemetry(req);
  return explanation;
}

export async function generateCodeExplanationWithTelemetry(
  req: ExplainCodeRequest,
): Promise<ExplainCodeResult> {
  if (req.signal?.aborted) {
    throw new RecapProviderError('Explanation request was cancelled.', 'ABORTED');
  }

  const model = resolveModelName(req.aiConfig);
  const fullText =
    req.input.side === 'LEFT'
      ? req.currentFileContent?.baseContent ?? null
      : req.currentFileContent?.headContent ?? null;

  const symbols = extractCandidateSymbols(req.input.selectedCode);
  const usages = findCodeUsages({
    symbols,
    currentPath: req.input.path,
    currentSide: req.input.side,
    startLine: req.input.startLine,
    endLine: req.input.endLine,
    currentFileText: fullText,
    snapshot: req.snapshot,
    cachedContentsByPath: req.cachedContentsByPath,
  });

  const enclosingScope = findEnclosingScope(fullText, req.input.startLine);

  if (req.aiConfig.provider === 'local-analyzer') {
    return {
      explanation: buildLocalExplanation({
        model,
        req,
        symbols,
        usages,
        enclosingScope,
      }),
    };
  }

  // LLM-backed explanation (Copilot CLI / Claude CLI / Ollama / OpenAI-compatible / opt-in remote)
  const surroundingContext = extractSurroundingWindow(
    fullText,
    req.input.startLine,
    req.input.endLine,
    35,
  );
  const prompt = buildExplainPrompt(req, enclosingScope, surroundingContext, usages);

  let completion;
  try {
    completion = await completeWithAi({
      aiConfig: req.aiConfig,
      modelOverride:
        req.aiConfig.autoRouteByComplexity && req.aiConfig.provider === 'copilot-cli'
          ? req.aiConfig.modelTiers?.copilot?.low ?? 'claude-haiku-5.5'
          : req.aiConfig.autoRouteByComplexity && req.aiConfig.provider === 'claude-cli'
            ? req.aiConfig.modelTiers?.claude?.low ?? 'haiku'
            : model,
      effort: 'low',
      systemPrompt:
        'You are a principal software engineer explaining a selected code snippet during a PR review. Return strict JSON only with no markdown fences.',
      userPrompt: prompt,
      expectJson: true,
      signal: req.signal,
    });
  } catch (error) {
    if (error instanceof AiTransportError) {
      const code =
        error.code === 'ABORTED'
          ? 'ABORTED'
          : error.code === 'CONFIG'
            ? 'CONFIG'
            : error.code === 'PARSE'
              ? 'PARSE'
              : 'NETWORK';
      throw new RecapProviderError(error.message, code);
    }
    throw error;
  }

  const parsed = parseLlmExplanation(completion.text);

  const explanation = codeExplanationSchema.parse({
    provider: completion.provider,
    model: completion.model,
    path: req.input.path,
    side: req.input.side,
    startLine: req.input.startLine,
    endLine: req.input.endLine,
    summary: parsed.summary,
    detailedExplanation: parsed.detailedExplanation,
    keySymbols: parsed.keySymbols,
    usageSummary: parsed.usageSummary,
    usages,
    potentialGotchas: parsed.potentialGotchas,
  });

  return {
    explanation,
    telemetry: completion.telemetry,
  };
}

export function extractCandidateSymbols(code: string): Array<{ name: string; role: string }> {
  const found = new Map<string, string>();

  const declPatterns: Array<{ re: RegExp; role: string }> = [
    { re: /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/g, role: 'Function declaration' },
    { re: /\b(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/g, role: 'Class declaration' },
    { re: /\b(?:export\s+)?(?:interface|type|enum|struct|record)\s+([A-Za-z_][A-Za-z0-9_]*)/g, role: 'Type / contract definition' },
    { re: /\b(?:public|private|protected|internal)\s+(?:static\s+)?(?:async\s+)?(?:override\s+)?(?:virtual\s+)?[A-Za-z0-9_<>,?[\]]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g, role: 'Method declaration' },
    { re: /\b(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?(?:\(|[A-Za-z_][A-Za-z0-9_]*\s*=>)/g, role: 'Arrow function / callback' },
    { re: /\b(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g, role: 'Variable / constant' },
    { re: /\bdef\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g, role: 'Function / method' },
  ];

  for (const { re, role } of declPatterns) {
    for (const m of code.matchAll(re)) {
      const name = m[1];
      if (name && name.length >= 3 && !IGNORED_KEYWORDS.has(name.toLowerCase())) {
        if (!found.has(name)) found.set(name, role);
      }
    }
  }

  // Call invocations (e.g. fooBar(...) or obj.doThing(...))
  for (const m of code.matchAll(/(?:\b|\.)([A-Za-z_][A-Za-z0-9_]{2,})\s*\(/g)) {
    const name = m[1];
    if (name && !IGNORED_KEYWORDS.has(name.toLowerCase()) && !found.has(name)) {
      found.set(name, 'Invoked function / method');
    }
  }

  // PascalCase types / components / classes referenced
  for (const m of code.matchAll(/\b([A-Z][A-Za-z0-9_]{2,})\b/g)) {
    const name = m[1];
    if (name && !IGNORED_KEYWORDS.has(name.toLowerCase()) && !found.has(name)) {
      found.set(name, 'Type / component / class reference');
    }
  }

  return Array.from(found.entries())
    .slice(0, 8)
    .map(([name, role]) => ({ name, role }));
}

function findCodeUsages(params: {
  symbols: Array<{ name: string; role: string }>;
  currentPath: string;
  currentSide: DiffSide;
  startLine: number;
  endLine: number;
  currentFileText: string | null;
  snapshot: PullRequestSnapshot;
  cachedContentsByPath: Map<string, FileContentPayload>;
}): CodeUsageReference[] {
  if (params.symbols.length === 0) return [];

  const refs: CodeUsageReference[] = [];
  const seen = new Set<string>();
  const symbolMatchers = params.symbols.slice(0, 6).map((s) => ({
    name: s.name,
    re: new RegExp(`\\b${escapeRegExp(s.name)}\\b`),
  }));

  const pushRef = (ref: CodeUsageReference) => {
    const key = `${ref.path}:${ref.side}:${ref.line}:${ref.symbol}`;
    if (seen.has(key) || refs.length >= 28) return;
    seen.add(key);
    refs.push(ref);
  };

  // 1. Search full current file outside the selected line range
  if (params.currentFileText) {
    const lines = params.currentFileText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      if (lineNum >= params.startLine && lineNum <= params.endLine) continue;
      const lineText = lines[i] ?? '';
      if (!lineText.trim()) continue;

      for (const matcher of symbolMatchers) {
        if (!matcher.re.test(lineText)) continue;
        pushRef({
          path: params.currentPath,
          side: params.currentSide,
          line: lineNum,
          preview: lineText.trim().slice(0, 140),
          symbol: matcher.name,
          kind: classifyUsageKind(lineText, matcher.name),
          inCurrentFile: true,
        });
        break;
      }
    }
  }

  // 2. Search other changed files in the PR (cached full content first, then unified patch)
  for (const file of params.snapshot.files) {
    if (file.path === params.currentPath) continue;
    if (refs.length >= 28) break;

    const cached = params.cachedContentsByPath.get(file.path);
    const fullBody = cached?.headContent ?? cached?.baseContent ?? null;
    const targetSide: DiffSide = cached?.headContent ? 'RIGHT' : file.status === 'removed' ? 'LEFT' : 'RIGHT';

    if (fullBody) {
      const lines = fullBody.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i] ?? '';
        if (!lineText.trim()) continue;
        for (const matcher of symbolMatchers) {
          if (!matcher.re.test(lineText)) continue;
          pushRef({
            path: file.path,
            side: targetSide,
            line: i + 1,
            preview: lineText.trim().slice(0, 140),
            symbol: matcher.name,
            kind: classifyUsageKind(lineText, matcher.name),
            inCurrentFile: false,
          });
          break;
        }
        if (refs.length >= 28) break;
      }
      continue;
    }

    if (file.patch) {
      let oldLine = 0;
      let newLine = 0;
      for (const patchLine of file.patch.split('\n')) {
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(patchLine);
        if (hunk) {
          oldLine = Number(hunk[1]);
          newLine = Number(hunk[2]);
          continue;
        }
        if (patchLine.startsWith('+') && !patchLine.startsWith('+++')) {
          const text = patchLine.slice(1);
          for (const matcher of symbolMatchers) {
            if (matcher.re.test(text)) {
              pushRef({
                path: file.path,
                side: 'RIGHT',
                line: Math.max(1, newLine),
                preview: text.trim().slice(0, 140),
                symbol: matcher.name,
                kind: classifyUsageKind(text, matcher.name),
                inCurrentFile: false,
              });
              break;
            }
          }
          newLine++;
        } else if (patchLine.startsWith('-') && !patchLine.startsWith('---')) {
          const text = patchLine.slice(1);
          for (const matcher of symbolMatchers) {
            if (matcher.re.test(text)) {
              pushRef({
                path: file.path,
                side: 'LEFT',
                line: Math.max(1, oldLine),
                preview: text.trim().slice(0, 140),
                symbol: matcher.name,
                kind: classifyUsageKind(text, matcher.name),
                inCurrentFile: false,
              });
              break;
            }
          }
          oldLine++;
        } else {
          oldLine++;
          newLine++;
        }
      }
    }
  }

  return refs;
}

function classifyUsageKind(
  lineText: string,
  symbol: string,
): 'definition' | 'call' | 'import' | 'reference' {
  const trimmed = lineText.trim();
  if (/^(?:import|using|from)\b/.test(trimmed)) return 'import';
  const esc = escapeRegExp(symbol);
  if (
    new RegExp(
      `\\b(?:function|class|interface|type|enum|def|struct|record|const|let|var)\\s+${esc}\\b`,
    ).test(trimmed)
  ) {
    return 'definition';
  }
  if (new RegExp(`\\b${esc}\\s*\\(`).test(trimmed) || new RegExp(`<${esc}[\\s/>]`).test(trimmed)) {
    return 'call';
  }
  return 'reference';
}

function findEnclosingScope(fullText: string | null, startLine: number): string | null {
  if (!fullText) return null;
  const lines = fullText.split(/\r?\n/);
  const limit = Math.min(startLine - 1, lines.length - 1);
  for (let i = limit; i >= Math.max(0, limit - 80); i--) {
    const line = lines[i]?.trim() ?? '';
    const match =
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|def)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
        line,
      ) ??
      /^(?:public|private|protected|internal)\s+(?:static\s+)?(?:async\s+)?[A-Za-z0-9_<>,?[\]]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(
        line,
      );
    if (match?.[1]) {
      return `${match[1]} (line ${i + 1})`;
    }
  }
  return null;
}

function buildLocalExplanation(params: {
  model: string;
  req: ExplainCodeRequest;
  symbols: Array<{ name: string; role: string }>;
  usages: CodeUsageReference[];
  enclosingScope: string | null;
}): CodeExplanation {
  const { req, symbols, usages, enclosingScope } = params;
  const code = req.input.selectedCode;
  const lineCount = code.split(/\r?\n/).length;
  const details: string[] = [];
  const gotchas: string[] = [];

  if (enclosingScope) {
    details.push(`Located inside ${enclosingScope} in ${req.input.path}.`);
  }

  const declarations = symbols.filter(
    (s) =>
      s.role.includes('declaration') ||
      s.role.includes('definition') ||
      s.role.includes('Arrow function'),
  );
  if (declarations.length > 0) {
    details.push(
      `Defines ${declarations.map((d) => `\`${d.name}\` (${d.role.toLowerCase()})`).join(', ')}.`,
    );
  }

  if (/\b(?:async|await|Promise|Task<)\b/.test(code)) {
    details.push('Performs asynchronous execution (`async`/`await` or Promise/Task flow).');
    if (!/\btry\s*\{|\bcatch\b|\.catch\(/.test(code)) {
      gotchas.push('Async call without a local try/catch — verify callers handle rejected errors.');
    }
  }

  if (/\b(?:if|else|switch|\?\s*[^:?]+:|\?\?|\|\|)\b/.test(code)) {
    details.push('Contains conditional branching or fallback logic controlling execution paths.');
  }

  if (/\b(?:for|while|\.map\(|\.filter\(|\.reduce\(|\.forEach\(|foreach)\b/.test(code)) {
    details.push('Iterates or transforms a collection of items.');
  }

  if (/\b(?:fetch\(|axios|http|SELECT\b|INSERT\b|UPDATE\b|DELETE\b|db\.|store\.)/i.test(code)) {
    details.push('Interacts with external I/O, network requests, or persistence storage.');
    gotchas.push('Touches I/O or storage — verify error states, retries, and input validation.');
  }

  if (/\b(?:useEffect|useState|useMemo|useCallback|useQuery|useRef)\b/.test(code)) {
    details.push('Manages React component state, memoization, or side effects.');
    if (/\buseEffect\b/.test(code)) {
      gotchas.push('Verify effect dependency array and cleanup handler to prevent stale closures or leaks.');
    }
  }

  if (/\b(?:throw\s+new|throw\b|return\s+null|return\s+undefined)\b/.test(code)) {
    details.push('Handles guard clauses, early returns, or explicit error throwing.');
  }

  if (/\bany\b|as\s+[A-Z]|!\./.test(code)) {
    gotchas.push('Contains type assertion or non-null assertion — verify runtime invariants hold.');
  }

  if (details.length === 0) {
    details.push(
      `Selected ${lineCount} line(s) in \`${req.input.path}\` (${req.input.side} L${req.input.startLine}–L${req.input.endLine}).`,
    );
  }

  const inFileCount = usages.filter((u) => u.inCurrentFile).length;
  const crossFileCount = usages.filter((u) => !u.inCurrentFile).length;
  const usageSummary =
    usages.length > 0
      ? `Found ${usages.length} grounded reference(s) for ${symbols
          .slice(0, 4)
          .map((s) => `\`${s.name}\``)
          .join(', ')}: ${inFileCount} elsewhere in this file and ${crossFileCount} across other changed files in PR #${req.snapshot.number}.`
      : symbols.length > 0
        ? `No additional references to ${symbols
            .slice(0, 3)
            .map((s) => `\`${s.name}\``)
            .join(', ')} were detected in this file or other changed PR files.`
        : 'No reusable named symbols were extracted from this selection to trace usages.';

  const primaryLabel =
    declarations[0]?.name ?? symbols[0]?.name ?? `${req.input.path}:L${req.input.startLine}`;
  const summary = req.input.question
    ? `Structural analysis of \`${primaryLabel}\` regarding "${req.input.question}" (configure Ollama / OpenAI / Anthropic in Settings for deep natural-language Q&A).`
    : declarations.length > 0
      ? `Defines and implements \`${declarations[0]!.name}\` across ${lineCount} line(s) in \`${req.input.path}\`.`
      : `Code block (${lineCount} line${lineCount === 1 ? '' : 's'}) operating on ${
          symbols.length > 0
            ? symbols
                .slice(0, 3)
                .map((s) => `\`${s.name}\``)
                .join(', ')
            : 'local state/logic'
        }${enclosingScope ? ` inside ${enclosingScope}` : ''}.`;

  return {
    provider: 'local-analyzer',
    model: params.model,
    path: req.input.path,
    side: req.input.side,
    startLine: req.input.startLine,
    endLine: req.input.endLine,
    summary,
    detailedExplanation: details,
    keySymbols: symbols,
    usageSummary,
    usages,
    potentialGotchas: gotchas,
  };
}

function extractSurroundingWindow(
  fullText: string | null,
  startLine: number,
  endLine: number,
  radius: number,
): string {
  if (!fullText) return '';
  const lines = fullText.split(/\r?\n/);
  const from = Math.max(1, startLine - radius);
  const to = Math.min(lines.length, endLine + radius);
  return lines
    .slice(from - 1, to)
    .map((line, idx) => `${from + idx}: ${line}`)
    .join('\n');
}

function buildExplainPrompt(
  req: ExplainCodeRequest,
  enclosingScope: string | null,
  surroundingContext: string,
  usages: CodeUsageReference[],
): string {
  const usageLines = usages
    .slice(0, 12)
    .map((u) => `- ${u.path}:${u.line} [${u.kind} ${u.symbol}]: ${u.preview}`)
    .join('\n');

  return [
    'You are an expert software engineer explaining a selected code snippet during a GitHub PR review.',
    'Return ONLY valid JSON matching this schema (no markdown fences):',
    '{ "summary": string, "detailedExplanation": string[], "keySymbols": [{ "name": string, "role": string }], "usageSummary": string, "potentialGotchas": string[] }',
    '',
    `PR: ${req.snapshot.owner}/${req.snapshot.repo}#${req.snapshot.number} - ${req.snapshot.title}`,
    `File: ${req.input.path} (${req.input.side} lines ${req.input.startLine}-${req.input.endLine})`,
    enclosingScope ? `Enclosing scope: ${enclosingScope}` : '',
    req.input.question ? `Reviewer question: ${req.input.question}` : '',
    '',
    'SELECTED CODE:',
    req.input.selectedCode,
    '',
    surroundingContext ? `SURROUNDING CONTEXT:\n${surroundingContext.slice(0, 6000)}` : '',
    '',
    usageLines ? `DETECTED USAGES IN FILE & PR:\n${usageLines}` : 'No other usages detected in changed files.',
  ]
    .filter(Boolean)
    .join('\n');
}

function parseLlmExplanation(raw: string): {
  summary: string;
  detailedExplanation: string[];
  keySymbols: Array<{ name: string; role: string }>;
  usageSummary: string;
  potentialGotchas: string[];
} {
  const cleaned = extractJsonBlock(raw);
  try {
    const obj = JSON.parse(cleaned) as Record<string, unknown>;
    return {
      summary: typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary : 'Explanation generated.',
      detailedExplanation: Array.isArray(obj.detailedExplanation)
        ? obj.detailedExplanation.filter((x): x is string => typeof x === 'string')
        : [],
      keySymbols: Array.isArray(obj.keySymbols)
        ? obj.keySymbols
            .filter((x): x is { name: string; role: string } =>
              Boolean(x && typeof x === 'object' && typeof (x as Record<string, unknown>).name === 'string'),
            )
            .map((x) => ({ name: x.name, role: typeof x.role === 'string' ? x.role : 'Symbol' }))
        : [],
      usageSummary: typeof obj.usageSummary === 'string' ? obj.usageSummary : '',
      potentialGotchas: Array.isArray(obj.potentialGotchas)
        ? obj.potentialGotchas.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    throw new RecapProviderError('AI provider returned non-JSON explanation output.', 'PARSE');
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
