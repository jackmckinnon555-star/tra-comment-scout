import { z } from 'zod';
import { FREE_PLATFORMS, PLATFORMS } from './tra.js';

export const commentSourceSchema = z.enum(PLATFORMS);

// Server only accepts free-tier platforms. If a user manages to POST a
// paid-only platform (shouldn't be possible from the UI, but the schema
// is the source of truth), it gets rejected before any work happens.
export const scanFiltersSchema = z.object({
  platforms: z.array(z.enum(FREE_PLATFORMS)).default([]),
  maxPostsPerPlatform: z.number().int().min(-1).max(500).default(20),
  maxCommentsPerPost: z.number().int().min(1).max(500).default(100),
  includeReplies: z.boolean().default(false),
  skipSeen: z.boolean().optional(),
}).superRefine((val, ctx) => {
  if (val.platforms.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'at least one platform must be selected' });
  }
});

export const enqueueScanSchema = z.object({
  filters: scanFiltersSchema,
});

export type EnqueueScanInput = z.infer<typeof enqueueScanSchema>;
export type ScanFiltersInput = z.infer<typeof scanFiltersSchema>;

export const notifyConfigSchema = z.object({
  notifyEmails: z.array(z.string().email()).default([]),
  notifyThreshold: z.number().int().min(0).max(100).default(80),
});

export const upsertScheduledScanSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().min(1).max(200),
  filters: scanFiltersSchema,
  enabled: z.boolean().default(true),
  notifyEmails: z.array(z.string().email()).default([]),
  notifyThreshold: z.number().int().min(0).max(100).default(80),
});

export const deleteScheduledScanSchema = z.object({ id: z.string().uuid() });

export const intentTagSchema = z.enum([
  'asking_minimum',
  'asking_returns',
  'accredited_self_id',
  'wants_call',
  'wants_deal_flow',
  'general_curiosity',
  'eligibility_question',
  'compares_alternatives',
  'other_interest',
]);

export const llmClassificationSchema = z.object({
  commentId: z.string(),
  score: z.number().min(0).max(100),
  intentTags: z.array(intentTagSchema).default([]),
  reason: z.string().max(300),
});

export const llmBatchResponseSchema = z.object({
  classifications: z.array(llmClassificationSchema),
});
