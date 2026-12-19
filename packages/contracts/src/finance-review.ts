import { z } from "zod";
import {
  businessEventSchema,
  businessDocumentSchema,
  businessListSchema,
} from "./finance-business.js";
import { classificationMoneySchema, classificationViewSchema } from "./finance-classification.js";
export const reviewMonthSchema = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/);
const amount = classificationMoneySchema.nullable();
export const reviewFlowIdSchema = z.enum([
  "in-salary",
  "in-transfer",
  "in-other",
  "out-card",
  "out-transfer",
  "out-other",
]);
const manualSummary = z
  .object({
    income: classificationMoneySchema,
    expense: classificationMoneySchema,
    transactionCount: z.number().int().nonnegative(),
  })
  .default({ income: "0", expense: "0", transactionCount: 0 });
const monthSummary = z.object({
  manual: manualSummary,
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  bank: z.object({
    state: z.enum(["missing", "partial", "reported-month", "conflict"]),
    periods: z.array(z.object({ documentId: z.uuid(), start: z.string(), end: z.string() })),
    opening: amount,
    inflow: amount,
    outflow: amount,
    closing: amount,
    change: amount,
    flows: z.array(
      z.object({
        id: reviewFlowIdSchema,
        amount: classificationMoneySchema,
        eventIds: z.array(z.uuid()),
      }),
    ),
  }),
  card: z.object({
    coverage: z.enum(["missing", "unknown"]),
    observedTotal: amount,
    transactionCount: z.number().int().nonnegative(),
    excludedCount: z.number().int().nonnegative(),
    sourceReview: z.boolean(),
    categories: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        amount: classificationMoneySchema,
        eventIds: z.array(z.uuid()),
      }),
    ),
  }),
});
export const financeReviewSchema = z.object({
  calculationVersion: z.literal("monthly-review-v1"),
  computedAt: z.string(),
  classificationRevision: z.number().int().nonnegative(),
  sourceDocumentIds: z.array(z.uuid()),
  months: z.array(reviewMonthSchema),
  current: monthSummary,
  previous: monthSummary,
  observedDifference: amount,
  monthlyComparison: z.literal("insufficient-coverage"),
  categoryChanges: z.array(
    z.object({ categoryId: z.string(), name: z.string(), amount: classificationMoneySchema }),
  ),
  bankEvidence: z.array(z.object({ documentId: z.uuid(), event: businessEventSchema })),
  cardEvidence: classificationViewSchema.shape.transactions,
  billing: z.array(
    z.object({
      documentId: z.uuid(),
      billingMonth: z.string().nullable(),
      dueDate: z.string().nullable(),
      billedTotal: amount,
      settlement: businessListSchema.shape.settlements.element.nullable(),
    }),
  ),
  attention: z.array(businessDocumentSchema),
});
export type FinanceReview = z.infer<typeof financeReviewSchema>;
export type ReviewFlowId = z.infer<typeof reviewFlowIdSchema>;
