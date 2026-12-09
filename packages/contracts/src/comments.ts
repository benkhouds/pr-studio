import { z } from 'zod';
import { diffSideSchema, repoSegmentSchema } from './identifiers.js';

export const remoteCommentSchema = z.object({
  id: z.string(),
  databaseId: z.number().int().nullable(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
});
export type RemoteComment = z.infer<typeof remoteCommentSchema>;

export const reviewThreadSchema = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number().int().nullable(),
  startLine: z.number().int().nullable(),
  originalLine: z.number().int().nullable(),
  side: diffSideSchema,
  startSide: diffSideSchema.nullable(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  comments: z.array(remoteCommentSchema),
});
export type ReviewThread = z.infer<typeof reviewThreadSchema>;

export const generalCommentSchema = z.object({
  id: z.string(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string(),
  kind: z.enum(['issue_comment', 'review']),
  state: z.string().optional(),
});
export type GeneralComment = z.infer<typeof generalCommentSchema>;

export const prConversationsSchema = z.object({
  reviewThreads: z.array(reviewThreadSchema),
  generalComments: z.array(generalCommentSchema),
  fetchedAt: z.string(),
});
export type PrConversations = z.infer<typeof prConversationsSchema>;

export const draftCommentSchema = z.object({
  id: z.string().min(1),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  prNumber: z.number().int().positive(),
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  kind: z.enum(['inline', 'general']),
  path: z.string().nullable(),
  side: diffSideSchema.nullable(),
  startLine: z.number().int().positive().nullable(),
  endLine: z.number().int().positive().nullable(),
  anchorContext: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DraftComment = z.infer<typeof draftCommentSchema>;

export const createDraftInputSchema = z.object({
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  kind: z.enum(['inline', 'general']).default('inline'),
  path: z.string().nullable().default(null),
  side: diffSideSchema.nullable().default(null),
  startLine: z.number().int().positive().nullable().default(null),
  endLine: z.number().int().positive().nullable().default(null),
  anchorContext: z.string().nullable().default(null),
  body: z.string().min(1, 'Comment body cannot be empty'),
});
export type CreateDraftInput = z.infer<typeof createDraftInputSchema>;

export const updateDraftInputSchema = z.object({
  body: z.string().min(1, 'Comment body cannot be empty'),
  snapshotId: z.string().min(1).optional(),
  headSha: z.string().min(1).optional(),
  startLine: z.number().int().positive().nullable().optional(),
  endLine: z.number().int().positive().nullable().optional(),
  side: diffSideSchema.nullable().optional(),
});
export type UpdateDraftInput = z.infer<typeof updateDraftInputSchema>;

export const reviewSummaryDraftSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  prNumber: z.number().int().positive(),
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  body: z.string(),
  updatedAt: z.string(),
});
export type ReviewSummaryDraft = z.infer<typeof reviewSummaryDraftSchema>;

export const upsertReviewSummarySchema = z.object({
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  body: z.string(),
});
export type UpsertReviewSummaryInput = z.infer<typeof upsertReviewSummarySchema>;

export const publishAttemptStatusSchema = z.enum([
  'pending',
  'published',
  'failed',
  'ambiguous',
]);
export type PublishAttemptStatus = z.infer<typeof publishAttemptStatusSchema>;

export const reviewEventSchema = z.enum(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']);
export type ReviewEvent = z.infer<typeof reviewEventSchema>;

export const publishAttemptSchema = z.object({
  id: z.string().min(1),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  prNumber: z.number().int().positive(),
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  status: publishAttemptStatusSchema,
  remoteReviewId: z.string().nullable(),
  remoteReviewUrl: z.string().nullable(),
  errorMessage: z.string().nullable(),
  draftIds: z.array(z.string()),
  overallBody: z.string(),
  event: reviewEventSchema.default('COMMENT'),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PublishAttempt = z.infer<typeof publishAttemptSchema>;

export const publishReviewInputSchema = z.object({
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  overallBody: z.string().default(''),
  draftIds: z.array(z.string()),
  event: reviewEventSchema.default('COMMENT'),
});
export type PublishReviewInput = z.infer<typeof publishReviewInputSchema>;

export const resolveAmbiguousAttemptInputSchema = z.object({
  resolution: z.enum(['reconcile', 'mark_published', 'mark_failed']),
});
export type ResolveAmbiguousAttemptInput = z.infer<
  typeof resolveAmbiguousAttemptInputSchema
>;

export const publishReviewResultSchema = z.object({
  attempt: publishAttemptSchema,
  staleHead: z
    .object({
      expectedHeadSha: z.string(),
      currentHeadSha: z.string(),
    })
    .optional(),
  invalidDrafts: z
    .array(
      z.object({
        draftId: z.string(),
        reason: z.string(),
      }),
    )
    .optional(),
  reconciled: z.boolean().optional(),
});
export type PublishReviewResult = z.infer<typeof publishReviewResultSchema>;
