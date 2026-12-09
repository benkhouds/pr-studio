import type { PullRequestSnapshot } from '@pr-studio/contracts';
import type { GitHubGateway } from '../../integrations/github/types.js';
import { isBinaryAssetFile, isTranslationFile, matchSecretFile } from '../review/complexity-scorer.js';

const MAX_FILES = 6;
const CODE_PATH = /\.(?:cs|ts|tsx|js|jsx|java|kt|py|go|rs|rb|swift|vue)$/i;
const stem = (path: string) => (path.split('/').at(-1) ?? '').replace(/\.[^.]+$/, '');

export async function collectTechnicalEvidence(
  github: GitHubGateway | undefined, snapshot: PullRequestSnapshot, paths: string[], signal?: AbortSignal,
): Promise<{ text: string; attachedPaths: string[] }> {
  const { owner, repo, headSha } = snapshot;
  const isCode = (path: string) => CODE_PATH.test(path) &&
    !matchSecretFile(path) && !isTranslationFile(path) && !isBinaryAssetFile(path);
  const focus = paths.filter(isCode).slice(0, 3);
  if (!github || !focus.length) {
    return { text: 'Technical reference search had no eligible code file in scope.', attachedPaths: [] };
  }

  const notes: string[] = [];
  const symbols = new Set(focus.map(stem).filter((name) => /^[a-zA-Z_]\w{3,60}$/.test(name)));
  for (const file of snapshot.files) {
    if (symbols.size >= 8) break;
    if (!focus.includes(file.path)) continue;
    const declarations = file.patch?.slice(0, 16_000).matchAll(
      /^\+[^+\n]*(?:class|interface|record|struct|enum|function|def|func)\s+([A-Za-z_]\w{3,60})\b/gm,
    ) ?? [];
    for (const match of declarations) {
      symbols.add(match[1]!);
      if (symbols.size >= 8) break;
    }
  }

  const related = new Set<string>();
  const changed = new Set(snapshot.files.map((file) => file.path));
  const lowerSymbols = [...symbols].map((symbol) => symbol.toLowerCase());
  const directories = new Set(focus.filter((file) => file.includes('/')).map((file) => file.slice(0, file.lastIndexOf('/'))));
  const rank = (path: string): number => {
    if (focus.includes(path) || !isCode(path)) return 0;
    const name = stem(path).toLowerCase();
    if (lowerSymbols.some((symbol) => name.includes(symbol))) return 2;
    return changed.has(path) && directories.has(path.slice(0, path.lastIndexOf('/'))) ? 1 : 0;
  };
  for (const path of changed) if (rank(path)) related.add(path);
  if (related.size < 3 && github.getRepositoryTree && symbols.size) {
    try {
      signal?.throwIfAborted();
      const tree = await github.getRepositoryTree(owner, repo, headSha);
      for (const path of tree.paths) if (rank(path) === 2) related.add(path);
      if (tree.truncated) notes.push('GitHub returned a partial tree.');
    } catch {
      signal?.throwIfAborted();
      notes.push('Repository tree was unavailable.');
    }
  }

  const candidates = [...focus, ...[...related].sort((a, b) => rank(b) - rank(a))].slice(0, MAX_FILES);
  const pattern = symbols.size ? new RegExp(`\\b(?:${[...symbols].join('|')})\\b`, 'i') : null;
  const scans = await Promise.all(candidates.map(async (path) => {
    try {
      signal?.throwIfAborted();
      const result = await github.getFileContent(owner, repo, path, headSha);
      if (result.kind !== 'text' || !result.content) return { path, unavailable: true, matches: [] };
      const matches: string[] = [];
      const lines = result.content.slice(0, 160_000).split('\n');
      for (const [index, line] of lines.entries()) {
        if (pattern?.test(line)) matches.push(`[R${index + 1}] ${line.trim().slice(0, 180)}`);
        if (matches.length >= 6) break;
      }
      return { path, unavailable: false, matches };
    } catch {
      signal?.throwIfAborted();
      return { path, unavailable: true, matches: [] };
    }
  }));
  const sections = scans.filter(({ matches }) => matches.length > 0);
  if (scans.some(({ unavailable }) => unavailable)) notes.push('Some selected files were inaccessible.');
  return {
    text: [
      '## Technical reference search (head revision)',
      `Searched ${scans.length} selected files for exact symbol tokens. This is not an exhaustive caller index.`,
      ...notes,
      ...(sections.length ? sections.map(({ path, matches }) => `### ${path}\n${matches.join('\n')}`)
        : ['No matching reference evidence was found in the selected files.']),
    ].join('\n\n'),
    attachedPaths: sections.map(({ path }) => path),
  };
}
