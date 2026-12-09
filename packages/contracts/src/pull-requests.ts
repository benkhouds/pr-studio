import { z } from 'zod';
import {
  fileChangeStatusSchema,
  fileContentKindSchema,
  repoSegmentSchema,
} from './identifiers.js';

export const pullRequestStateSchema = z.enum(['OPEN', 'CLOSED', 'MERGED']);
export type PullRequestState = z.infer<typeof pullRequestStateSchema>;

export const pullRequestSummarySchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.number().int().positive(),
  title: z.string(),
  state: pullRequestStateSchema,
  draft: z.boolean(),
  author: z.string(),
  authorAvatarUrl: z.string().nullable().optional(),
  baseRef: z.string(),
  headRef: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
  changedFiles: z.number().int().nonnegative().optional(),
  complexityTier: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  complexityScore: z.number().int().min(1).max(100).optional(),
  estimatedReviewMinutes: z.number().int().min(1).optional(),
  labels: z.array(z.string()).optional(),
  requestedTeams: z.array(z.string()).optional(),
  requestedReviewers: z.array(z.string()).optional(),
});
export type PullRequestSummary = z.infer<typeof pullRequestSummarySchema>;

export const diffHunkRangeSchema = z.object({
  index: z.number().int().nonnegative(),
  oldStart: z.number().int().nonnegative(),
  oldCount: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newCount: z.number().int().nonnegative(),
  header: z.string(),
  leftLines: z.array(z.number().int().positive()),
  rightLines: z.array(z.number().int().positive()),
});
export type DiffHunkRange = z.infer<typeof diffHunkRangeSchema>;

export const reviewableLinesSchema = z.object({
  left: z.array(z.number().int().positive()),
  right: z.array(z.number().int().positive()),
  hunks: z.array(diffHunkRangeSchema),
});
export type ReviewableLines = z.infer<typeof reviewableLinesSchema>;

export const pullRequestFileSummarySchema = z.object({
  path: z.string().min(1),
  previousPath: z.string().nullable(),
  status: fileChangeStatusSchema,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changes: z.number().int().nonnegative(),
  blobSha: z.string().nullable(),
  patch: z.string().nullable(),
  hasPatch: z.boolean(),
  isTruncatedPatch: z.boolean(),
  reviewableLines: reviewableLinesSchema,
  viewed: z.boolean(),
  viewedRevisionMatch: z.boolean(),
});
export type PullRequestFileSummary = z.infer<typeof pullRequestFileSummarySchema>;

export const pullRequestSnapshotSchema = z.object({
  snapshotId: z.string().min(1),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  state: pullRequestStateSchema,
  draft: z.boolean(),
  author: z.string(),
  baseRef: z.string(),
  baseSha: z.string().min(1),
  mergeBaseSha: z.string().min(1),
  headRef: z.string(),
  headSha: z.string().min(1),
  url: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFilesCount: z.number().int().nonnegative(),
  files: z.array(pullRequestFileSummarySchema),
  fetchedAt: z.string(),
});
export type PullRequestSnapshot = z.infer<typeof pullRequestSnapshotSchema>;

export const fileContentPayloadSchema = z.object({
  snapshotId: z.string().min(1),
  path: z.string().min(1),
  previousPath: z.string().nullable(),
  status: fileChangeStatusSchema,
  baseKind: fileContentKindSchema,
  headKind: fileContentKindSchema,
  baseContent: z.string().nullable(),
  headContent: z.string().nullable(),
  baseSize: z.number().int().nonnegative().nullable(),
  headSize: z.number().int().nonnegative().nullable(),
  baseNote: z.string().optional(),
  headNote: z.string().optional(),
  lineEnding: z.enum(['LF', 'CRLF', 'MIXED', 'NONE']),
  languageHint: z.string(),
  patch: z.string().nullable(),
  reviewableLines: reviewableLinesSchema,
  permalinkUrl: z.string(),
});
export type FileContentPayload = z.infer<typeof fileContentPayloadSchema>;

export const toggleViewedInputSchema = z.object({
  path: z.string().min(1),
  snapshotId: z.string().min(1),
  blobSha: z.string().nullable(),
  viewed: z.boolean(),
});
export type ToggleViewedInput = z.infer<typeof toggleViewedInputSchema>;
