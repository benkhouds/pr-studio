import { z } from 'zod';

export const ALLOWED_GITHUB_HOST = 'github.com' as const;

export const repoSegmentSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._-]+$/, 'Invalid repository segment')
  .refine((value) => value !== '.' && value !== '..' && !value.includes('..'), {
    message: 'Invalid path traversal segment',
  });

export const repoIdSchema = z.object({
  host: z.literal(ALLOWED_GITHUB_HOST).default(ALLOWED_GITHUB_HOST),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
});
export type RepoId = z.infer<typeof repoIdSchema>;

export const pullRequestKeySchema = repoIdSchema.extend({
  number: z.number().int().positive(),
});
export type PullRequestKey = z.infer<typeof pullRequestKeySchema>;

export const diffSideSchema = z.enum(['LEFT', 'RIGHT']);
export type DiffSide = z.infer<typeof diffSideSchema>;

export const diffViewModeSchema = z.enum(['inline', 'split']);
export type DiffViewMode = z.infer<typeof diffViewModeSchema>;

export const fileScopeModeSchema = z.enum(['changes', 'full']);
export type FileScopeMode = z.infer<typeof fileScopeModeSchema>;

export const fileListModeSchema = z.enum(['tree', 'flat']);
export type FileListMode = z.infer<typeof fileListModeSchema>;

export const themePreferenceSchema = z.enum(['system', 'light', 'dark']);
export type ThemePreference = z.infer<typeof themePreferenceSchema>;

export const fileChangeStatusSchema = z.enum([
  'added',
  'removed',
  'modified',
  'renamed',
  'copied',
  'changed',
  'unchanged',
]);
export type FileChangeStatus = z.infer<typeof fileChangeStatusSchema>;

export const fileContentKindSchema = z.enum([
  'text',
  'binary',
  'lfs',
  'submodule',
  'oversized',
  'missing',
  'inaccessible',
]);
export type FileContentKind = z.infer<typeof fileContentKindSchema>;

export const codeCitationSchema = z.object({
  id: z.string().min(1),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  prNumber: z.number().int().positive(),
  snapshotId: z.string().min(1),
  path: z.string().min(1),
  side: diffSideSchema,
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  label: z.string().optional(),
  verified: z.boolean(),
  invalidReason: z.string().optional(),
  outsidePr: z.boolean().optional(),
});
export type CodeCitation = z.infer<typeof codeCitationSchema>;

export function parseGitHubPrUrl(input: string): PullRequestKey | { error: string } {
  const trimmed = input.trim();
  const shortMatch = trimmed.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/);
  if (shortMatch) {
    const [, owner, repo, numStr] = shortMatch;
    const parsed = pullRequestKeySchema.safeParse({
      host: ALLOWED_GITHUB_HOST,
      owner,
      repo,
      number: Number(numStr),
    });
    return parsed.success ? parsed.data : { error: 'Invalid repository or PR number.' };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { error: 'Enter a valid github.com PR URL or owner/repo#number.' };
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { error: 'Only http(s) GitHub URLs are supported.' };
  }

  if (url.hostname.toLowerCase() !== ALLOWED_GITHUB_HOST) {
    return {
      error: `Unsupported host "${url.hostname}". Only github.com is supported in this release.`,
    };
  }

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 4 || segments[2] !== 'pull') {
    return { error: 'URL must match https://github.com/{owner}/{repo}/pull/{number}.' };
  }

  const prNum = Number(segments[3]);
  const parsed = pullRequestKeySchema.safeParse({
    host: ALLOWED_GITHUB_HOST,
    owner: segments[0],
    repo: segments[1],
    number: prNum,
  });

  if (!parsed.success) {
    return { error: 'Invalid owner, repository, or pull request number in URL.' };
  }
  return parsed.data;
}
