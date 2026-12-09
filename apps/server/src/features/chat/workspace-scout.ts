import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PullRequestSnapshot } from '@pr-studio/contracts';
import { RecapServiceError } from '../recaps/service.js';
import { isBinaryAssetFile, isTranslationFile, matchSecretFile } from '../review/complexity-scorer.js';

const exec = promisify(execFile);
const CODE = /\.(?:cs|ts|tsx|js|jsx|py|java|go|rs|kt|swift|rb|vue)$/i;
const SOURCE_GLOBS = ['*.cs', '*.ts', '*.tsx', '*.js', '*.jsx', '*.py', '*.java', '*.go', '*.rs', '*.kt', '*.swift', '*.rb', '*.vue'];
const eligible = (file: string, includeSql = false) => (CODE.test(file) || (includeSql && /\.sql$/i.test(file))) && !matchSecretFile(file) &&
  !isBinaryAssetFile(file) && !isTranslationFile(file) && !/(?:^|\/)(?:node_modules|vendor|dist|bin|obj)\//.test(file);
const PERSISTENCE_QUESTION = /\b(?:db|database|schema|columns?|migrations?|persist\w*|stor(?:e[ds]?|ing))\b/i;
const CODE_IDENTIFIER = /[a-z][A-Z]|_/;
const COMMON_QUESTION_WORDS = new Set(['are', 'can', 'does', 'how', 'new', 'not', 'old', 'the', 'that', 'this', 'what', 'when', 'where', 'which', 'would']);

function searchSymbols(question: string, snapshot: PullRequestSnapshot, focus: string[]): string[] {
  const symbols = new Set<string>();
  const words = new Set((question.replace(/^\[Step:[^\]]+\]\s*/, '').toLowerCase().match(/[a-z]{3,}/g) ?? [])
    .filter(word => !COMMON_QUESTION_WORDS.has(word)));
  if (words.has('kilometers') || words.has('kilometres') || words.has('kilometer') || words.has('kilometre')) words.add('km');
  for (const match of question.matchAll(/`([A-Za-z_]\w{3,60})`|\b([A-Za-z_]\w{3,60})\b/g)) {
    if (match[1] || (match[2] && CODE_IDENTIFIER.test(match[2]))) symbols.add(match[1] ?? match[2]!);
  }
  const counts = new Map<string, number>();
  for (const file of snapshot.files.filter(file => focus.includes(file.path))) {
    for (const line of file.patch?.slice(0, 32_000).split('\n') ?? []) {
      if (!/^[+-](?![+-])/.test(line) || /^\s*\/\//.test(line.slice(1))) continue;
      const declaration = /(?:class|interface|record|struct|enum|function|def|func)\s+([A-Za-z_]\w{3,60})/.exec(line)?.[1];
      if (declaration) counts.set(declaration, (counts.get(declaration) ?? 0) + 1);
      for (const match of line.matchAll(/\.\s*([A-Za-z_]\w{5,60})\b/g)) {
        const symbol = match[1]!;
        if (CODE_IDENTIFIER.test(symbol)) counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
      }
    }
  }
  const topicMatches = (symbol: string) => [...words].filter(word => symbol.toLowerCase().includes(word)).length;
  const relevance = (symbol: string, count: number) => count + 5 * topicMatches(symbol);
  if (PERSISTENCE_QUESTION.test(question)) {
    const targeted = [...new Set([...symbols, ...[...counts.keys()].filter(symbol => topicMatches(symbol) > 0)])];
    if (targeted.length) return targeted.slice(0, 6);
  }
  for (const [symbol] of [...counts].sort(([a, ac], [b, bc]) => relevance(b, bc) - relevance(a, ac))) {
    if (symbols.size >= 6) break;
    symbols.add(symbol);
  }
  for (const file of focus) {
    if (symbols.size >= 6) break;
    const name = path.basename(file).replace(/\.[^.]+$/, '');
    if (/^[A-Za-z_]\w{3,60}$/.test(name)) symbols.add(name);
  }
  return [...symbols].slice(0, 6);
}

async function git(root: string, args: string[], signal?: AbortSignal) {
  return exec('git', ['--no-pager', '-c', 'core.fsmonitor=false', '-C', root, ...args], {
    timeout: 15_000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', signal,
  });
}

export async function inspectWorkspace(input: string, owner: string, repo: string) {
  if (!path.isAbsolute(input)) throw new RecapServiceError('Enter an absolute local repository path.', 400, 'INVALID_WORKSPACE');
  try {
    const root = await realpath(input);
    const top = (await git(root, ['rev-parse', '--show-toplevel'])).stdout.trim();
    const canonicalRoot = await realpath(top);
    if (canonicalRoot !== root) throw new RecapServiceError('Choose the repository root, not a subdirectory.', 400, 'INVALID_WORKSPACE');
    const remote = (await git(root, ['config', '--get', 'remote.origin.url'])).stdout.trim();
    const slug = /(?:github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remote)?.[1]?.toLowerCase();
    if (slug !== `${owner}/${repo}`.toLowerCase()) {
      throw new RecapServiceError('This checkout origin does not match the selected GitHub repository.', 400, 'WORKSPACE_REPO_MISMATCH');
    }
    const revision = (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
    return { path: root, revision };
  } catch (error) {
    if (error instanceof RecapServiceError) throw error;
    throw new RecapServiceError('Could not read the linked Git checkout. Check the path and Git origin.', 400, 'INVALID_WORKSPACE');
  }
}

export async function scoutWorkspace(
  root: string, snapshot: PullRequestSnapshot, question: string, focusPaths: string[], signal?: AbortSignal,
): Promise<{ text: string; attachedPaths: string[]; revision: string; matchesPrHead: boolean; root: string; localHead: string; sourceDirs: string[] }> {
  const workspace = await inspectWorkspace(root, snapshot.owner, snapshot.repo);
  let revision = workspace.revision;
  if (/^[a-f\d]{40}$/i.test(snapshot.headSha)) {
    try {
      await git(root, ['cat-file', '-e', `${snapshot.headSha}^{commit}`], signal);
      revision = snapshot.headSha;
    } catch {
      signal?.throwIfAborted();
    }
  }
  const includeSql = PERSISTENCE_QUESTION.test(question);
  const isEligible = (file: string) => eligible(file, includeSql);
  const requestedFocus = [...new Set(focusPaths)].filter(isEligible);
  const focus = (requestedFocus.length ? requestedFocus : snapshot.files.map(file => file.path).filter(isEligible)).slice(0, 4);
  const symbols = searchSymbols(question, snapshot, focus);
  const matchesPrHead = revision === snapshot.headSha;
  const note = matchesPrHead ? 'Matches PR head.' :
    'PR head is not available locally. This is local HEAD evidence, not proof of behavior at the PR revision.';
  const lines = [`## Read-only local workspace scout`, `Revision ${revision}. ${note}`];
  const attachedPaths: string[] = [];
  try {
    signal?.throwIfAborted();
    const tree = (await git(root, ['ls-tree', '-r', '--name-only', revision], signal)).stdout.split('\n').filter(isEligible);
    const directories = [...new Set(focus.map(file => file.split('/').slice(0, -1).join('/')).filter(Boolean))];
    const related = tree.filter(file => focus.includes(file) || symbols.some(symbol =>
      path.basename(file).toLowerCase().includes(symbol.toLowerCase()))).slice(0, 16);
    lines.push(`Focus directories: ${directories.join(', ') || '(repository root)'}. Related paths: ${related.join(', ') || '(none)'}.`);
    if (symbols.length) {
      let output = '';
      try {
        output = (await git(root, [
          'grep', '-n', '-I', '-m', '4', '-w', '-F', ...symbols.flatMap(symbol => ['-e', symbol]),
          revision, '--', ...SOURCE_GLOBS, ...(includeSql ? ['*.sql'] : []),
          ':(exclude)**/node_modules/**', ':(exclude)**/vendor/**', ':(exclude)**/dist/**',
        ], signal)).stdout;
      } catch (error) {
        signal?.throwIfAborted();
        if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
      }
      const score = (file: string, text: string) => {
        const tokens = new Set(text.match(/[A-Za-z_]\w*/g));
        const term = symbols.findIndex(symbol => tokens.has(symbol));
        const schemaWeight = !includeSql ? 0 : /\.sql$/i.test(file) ? 10
          : /(?:^|\/)(?:db|database|migrations?|entities|persistence)\//i.test(file) ? 8
          : /(?:migration|schema|model|entit|mapping|configuration)/i.test(file) ? 4 : 0;
        return (term < 0 ? 0 : symbols.length - term) + schemaWeight + (focus.includes(file) ? 2 : 0);
      };
      const matches = output.split(/\r?\n/).flatMap(line => {
        const match = /^[a-f\d]+:(.+?):(\d+):(.*)$/.exec(line);
        if (!match || !isEligible(match[1]!)) return [];
        const text = match[3]!.trim();
        return [{ path: match[1]!, line: match[2]!, text, score: score(match[1]!, text) }];
      }).sort((a, b) => b.score - a.score);
      lines.push(`Exact identifier search: ${symbols.join(', ')}. Text matches are not a semantic caller graph.`);
      const excerpts: string[] = [];
      const perFile = new Map<string, number>();
      let remaining = 12_000 - lines.join('\n\n').length - 2;
      for (const match of matches) {
        if (excerpts.length >= 36 || remaining <= 0) break;
        const count = perFile.get(match.path) ?? 0;
        if (count >= (/\.sql$/i.test(match.path) ? 4 : 3)) continue;
        const excerpt = `\`${match.path}:${match.line}\` ${match.text.slice(0, 260)}`;
        if (excerpt.length + 1 > remaining) continue;
        excerpts.push(excerpt);
        remaining -= excerpt.length + 1;
        perFile.set(match.path, count + 1);
      }
      lines.push(excerpts.length ? excerpts.join('\n') : 'No matches for these identifiers.');
      attachedPaths.push(...perFile.keys());
    } else lines.push('No specific symbol was identified. Ask about an exact identifier or pin a source file.');
    const sourceDirs = (await git(root, ['ls-tree', '--name-only', '-d', 'HEAD'], signal)).stdout
      .split('\n').map(dir => dir.trim()).filter(dir => dir && !dir.startsWith('.')).slice(0, 40);
    return {
      text: lines.join('\n\n').slice(0, 12_000), attachedPaths, revision, matchesPrHead,
      root: workspace.path, localHead: workspace.revision, sourceDirs,
    };
  } catch {
    signal?.throwIfAborted();
    throw new RecapServiceError('Local workspace search failed or exceeded its limit. Narrow the question to an exact symbol.', 503, 'WORKSPACE_SCOUT_FAILED');
  }
}
