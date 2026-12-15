import { describe, expect, it } from 'vitest';
import {
  buildCopilotCliArgs,
  claudeToolArgs,
  copilotToolArgs,
  parseCopilotFinalAnswer,
  parseClaudeOutputJson,
  parseCopilotUsageJson,
  runCopilotCli,
} from './cli-runner.js';

describe('CLI usage telemetry parsers', () => {
  it('parses Copilot CLI --usage-output-file JSON including nanoAIU credits and per-model breakdown', () => {
    const raw = JSON.stringify({
      totalPremiumRequestCost: 3,
      totalNanoAiu: 1_500_000_000,
      totalApiDurationMs: 4230,
      currentModel: 'claude-sonnet-4.6',
      modelMetrics: {
        'claude-sonnet-4.6': {
          requests: { count: 2, cost: 3 },
          usage: {
            inputTokens: 12400,
            outputTokens: 1850,
            cacheReadTokens: 6000,
            cacheWriteTokens: 400,
            reasoningTokens: 320,
          },
          totalNanoAiu: 1_500_000_000,
        },
      },
    });

    const parsed = parseCopilotUsageJson(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.resolvedModel).toBe('claude-sonnet-4.6');
    expect(parsed!.inputTokens).toBe(12400);
    expect(parsed!.outputTokens).toBe(1850);
    expect(parsed!.cacheReadTokens).toBe(6000);
    expect(parsed!.reasoningTokens).toBe(320);
    expect(parsed!.premiumRequests).toBe(3);
    expect(parsed!.aiCredits).toBe(1.5);
    expect(parsed!.durationMs).toBe(4230);
    expect(parsed!.modelBreakdown).toHaveLength(1);
    expect(parsed!.modelBreakdown[0]!.model).toBe('claude-sonnet-4.6');
  });

  it('parses Claude CLI --output-format json payload including USD cost, cache tokens, and errors', () => {
    const okRaw = JSON.stringify({
      is_error: false,
      result: 'Here is the architectural recap.',
      total_cost_usd: 0.04125,
      duration_api_ms: 2150,
      usage: {
        input_tokens: 9500,
        output_tokens: 1100,
        cache_read_input_tokens: 4200,
        cache_creation_input_tokens: 300,
      },
      modelUsage: {
        'claude-sonnet-4-5': {
          inputTokens: 9500,
          outputTokens: 1100,
          cacheReadInputTokens: 4200,
          cacheCreationInputTokens: 300,
          costUSD: 0.04125,
        },
      },
    });

    const parsed = parseClaudeOutputJson(okRaw);
    expect(parsed).not.toBeNull();
    expect(parsed!.isError).toBe(false);
    expect(parsed!.text).toBe('Here is the architectural recap.');
    expect(parsed!.telemetry.costUsd).toBe(0.04125);
    expect(parsed!.telemetry.inputTokens).toBe(9500);
    expect(parsed!.telemetry.outputTokens).toBe(1100);
    expect(parsed!.telemetry.cacheReadTokens).toBe(4200);
    expect(parsed!.telemetry.modelBreakdown).toHaveLength(1);

    const errRaw = `non-json warning line\n${JSON.stringify({
      is_error: true,
      result: 'OAuth token expired',
    })}`;
    const errParsed = parseClaudeOutputJson(errRaw);
    expect(errParsed?.isError).toBe(true);
    expect(errParsed?.text).toContain('OAuth token expired');
  });
});

describe('CLI workspace tools', () => {
  it('keeps chat tool-free unless a verified checkout is supplied, then allows read-only search only', () => {
    expect(copilotToolArgs()).toEqual(['--available-tools', '']);
    expect(claudeToolArgs()).toEqual(['--tools', '']);
    const copilot = copilotToolArgs('/repo');
    expect(copilot.slice(0, 5)).toEqual(['-C', '/repo', '--no-ask-user', '--disallow-temp-dir', '--deny-tool']);
    expect(copilot).toContain('read(**/.env)');
    expect(copilot.slice(-6)).toEqual(['--available-tools', 'view', 'grep', 'glob', '--output-format', 'json']);
    expect(copilotToolArgs('/repo', ['/tmp/pr-head'])).toEqual(expect.arrayContaining(['--add-dir', '/tmp/pr-head']));
    expect(claudeToolArgs('/repo', ['/tmp/pr-head'])).toEqual(expect.arrayContaining(['--add-dir', '/tmp/pr-head']));
    const claude = claudeToolArgs('/repo');
    expect(claude.slice(0, 2)).toEqual(['--tools', 'Read,Grep,Glob']);
    expect(claude[3]).toContain('Read(./**/*.pem)');
  });

  it('returns only the final Copilot answer, not search narration', () => {
    const event = (content: string, tools: unknown[] = []) => JSON.stringify({ type: 'assistant.message', data: { content, toolRequests: tools } });
    expect(parseCopilotFinalAnswer([
      event('I will search for Km.', [{ name: 'grep' }]), '{"type":"tool.execution_complete"}',
      event('Narrowing the search.'), event('Answer at `src/A.cs:1`.'), '{"type":"result"}',
    ].join('\n'))).toBe('Answer at `src/A.cs:1`.');
  });

  it('omits --reasoning-effort when Copilot model is auto or omitted, and includes it for explicit models', () => {
    const autoArgs = buildCopilotCliArgs({ usageFile: '/tmp/u.json', model: 'auto', effort: 'low' });
    expect(autoArgs).not.toContain('--model');
    expect(autoArgs).not.toContain('--reasoning-effort');

    const defaultArgs = buildCopilotCliArgs({ usageFile: '/tmp/u.json', effort: 'low' });
    expect(defaultArgs).not.toContain('--model');
    expect(defaultArgs).not.toContain('--reasoning-effort');

    const explicitArgs = buildCopilotCliArgs({
      usageFile: '/tmp/u.json',
      model: 'claude-sonnet-4.6',
      effort: 'low',
    });
    expect(explicitArgs).toContain('--model');
    expect(explicitArgs).toContain('claude-sonnet-4.6');
    expect(explicitArgs).toContain('--reasoning-effort');
    expect(explicitArgs).toContain('low');
  });

  it('rejects explicit effort with Copilot auto instead of silently ignoring it', async () => {
    await expect(runCopilotCli({
      systemPrompt: 'review', userPrompt: 'review', model: 'auto', effort: 'high', requireEffort: true,
    })).rejects.toThrow('Select an explicit Copilot model');
  });
});
