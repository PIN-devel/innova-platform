import { z } from "zod";
import { classificationMoneySchema, classificationViewSchema } from "./finance-classification.js";
import { reviewMonthSchema } from "./finance-review.js";
const stats = z.object({
  net: classificationMoneySchema,
  grossPurchases: classificationMoneySchema,
  refundAmount: classificationMoneySchema,
  fees: classificationMoneySchema,
  purchaseCount: z.number().int().nonnegative(),
  refundCount: z.number().int().nonnegative(),
  transactionCount: z.number().int().nonnegative(),
  averagePurchase: classificationMoneySchema.nullable(),
  eventIds: z.array(z.uuid()),
});
export const financeAnalysisSchema = z.object({
  sources: z
    .object({
      card: classificationMoneySchema.nullable(),
      manual: classificationMoneySchema.nullable(),
    })
    .default({ card: null, manual: null }),
  month: reviewMonthSchema,
  previousMonth: z.string(),
  computedAt: z.string(),
  classificationRevision: z.number().int().nonnegative(),
  coverage: z.enum(["missing", "unknown"]),
  sourceReview: z.boolean(),
  excludedCount: z.number().int().nonnegative(),
  total: classificationMoneySchema.nullable(),
  stats,
  categories: z.array(
    stats.extend({
      id: z.string(),
      name: z.string(),
      shareBasisPoints: z.number().int().min(0).max(10000).nullable(),
      observedChange: classificationMoneySchema.nullable(),
      observedChangeBasisPoints: z
        .string()
        .regex(/^-?\d{1,32}$/)
        .nullable(),
    }),
  ),
  merchants: z.array(
    stats.extend({
      name: z.string(),
      categoryIds: z.array(z.string()),
      allocations: z.array(
        z.object({
          categoryId: z.string(),
          amount: classificationMoneySchema,
          transactionCount: z.number().int().nonnegative(),
        }),
      ),
    }),
  ),
  trend: z.array(
    z.object({
      month: z.string(),
      total: classificationMoneySchema.nullable(),
      excludedCount: z.number().int().nonnegative(),
      sourceReview: z.boolean(),
      categories: z.array(z.object({ categoryId: z.string(), amount: classificationMoneySchema })),
    }),
  ),
  transactions: classificationViewSchema.shape.transactions,
  recurrence: z.literal("unknown"),
  calculationVersion: z.literal("spending-analysis-v1"),
});
export type FinanceAnalysis = z.infer<typeof financeAnalysisSchema>;
export function buildFinanceAnalysis(
  month: string,
  view: z.infer<typeof classificationViewSchema>,
  computedAt: string,
): FinanceAnalysis {
  reviewMonthSchema.parse(month);
  const monthAt = (offset: number) =>
      new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + offset, 1))
        .toISOString()
        .slice(0, 7),
    forMonth = (m: string) =>
      view.transactions.filter((t) => (t.effective?.occurredOn ?? t.basisDate)?.slice(0, 7) === m),
    transactions = forMonth(month),
    before = forMonth(monthAt(-1)),
    known = transactions.filter((t) => t.effective),
    previousKnown = before.filter((t) => t.effective);
  type Transaction = (typeof known)[number];
  const aggregate = (rows: Transaction[], category?: string) => {
    let net = 0n,
      gross = 0n,
      refund = 0n,
      fees = 0n;
    const purchases = new Set<string>(),
      refunds = new Set<string>(),
      ids = new Set<string>();
    for (const t of rows) {
      if (!t.effective) continue;
      const amount = category
        ? t.effective.allocations
            .filter((a) => a.categoryId === category)
            .reduce((s, a) => s + BigInt(a.amount), 0n)
        : BigInt(t.effective.amount);
      if (category && amount === 0n && BigInt(t.effective.amount) !== 0n) continue;
      net += amount;
      ids.add(t.event.id);
      if (amount < 0n) {
        refund -= amount;
        refunds.add(t.event.id);
      } else if (t.event.kind === "card-fee") fees += amount;
      else if (t.event.kind === "card-purchase" || t.event.kind === "manual-expense") {
        gross += amount;
        purchases.add(t.event.id);
      }
    }
    const count = BigInt(purchases.size);
    return {
      net: net.toString(),
      grossPurchases: gross.toString(),
      refundAmount: refund.toString(),
      fees: fees.toString(),
      purchaseCount: purchases.size,
      refundCount: refunds.size,
      transactionCount: ids.size,
      averagePurchase: count ? ((gross + count / 2n) / count).toString() : null,
      eventIds: [...ids],
    };
  };
  const statsResult = aggregate(known),
    total = known.length ? statsResult.net : null,
    excludedCount = transactions.length - known.length,
    sourceReview = transactions.some((t) => t.sourceReview),
    compare =
      known.length > 0 &&
      previousKnown.length > 0 &&
      !excludedCount &&
      !before.some((t) => !t.effective || t.sourceReview) &&
      !sourceReview;
  const ids = [
      ...new Set(
        [...known, ...previousKnown].flatMap((t) =>
          t.effective!.allocations.map((a) => a.categoryId),
        ),
      ),
    ],
    base = ids.map((id) => ({
      id,
      name: view.categories.find((c) => c.id === id)?.name ?? "미분류",
      ...aggregate(known, id),
    })),
    canShare =
      total !== null &&
      BigInt(total) > 0n &&
      !excludedCount &&
      !sourceReview &&
      base.every((c) => BigInt(c.net) >= 0n);
  const categories = base.map((c) => {
    const prev = aggregate(previousKnown, c.id),
      diff = BigInt(c.net) - BigInt(prev.net);
    return {
      ...c,
      shareBasisPoints: canShare ? Number((BigInt(c.net) * 10000n) / BigInt(total!)) : null,
      observedChange: compare ? diff.toString() : null,
      observedChangeBasisPoints:
        compare && BigInt(prev.net) > 0n ? ((diff * 10000n) / BigInt(prev.net)).toString() : null,
    };
  });
  const merchantNames = [...new Set(known.map((t) => t.event.description || "원천 가맹점 미기재"))];
  const merchants = merchantNames.map((name) => {
    const rows = known.filter((t) => (t.event.description || "원천 가맹점 미기재") === name),
      categoryIds = [
        ...new Set(rows.flatMap((t) => t.effective!.allocations.map((a) => a.categoryId))),
      ];
    return {
      name,
      ...aggregate(rows),
      categoryIds,
      allocations: categoryIds.map((categoryId) => {
        const s = aggregate(rows, categoryId);
        return { categoryId, amount: s.net, transactionCount: s.transactionCount };
      }),
    };
  });
  const sourceTotal = (source: "card" | "manual") => {
    const rows = known.filter((t) =>
      source === "manual" ? t.event.source === "manual" : t.event.source !== "manual",
    );
    return rows.length ? aggregate(rows).net : null;
  };
  return financeAnalysisSchema.parse({
    sources: { card: sourceTotal("card"), manual: sourceTotal("manual") },
    month,
    previousMonth: monthAt(-1),
    computedAt,
    classificationRevision: view.revision,
    coverage: transactions.length ? "unknown" : "missing",
    sourceReview,
    excludedCount,
    total,
    stats: statsResult,
    categories,
    merchants,
    trend: Array.from({ length: 6 }, (_, i) => {
      const m = monthAt(i - 5),
        rows = forMonth(m),
        known = rows.filter((t) => t.effective);
      return {
        month: m,
        total: known.length ? aggregate(known).net : null,
        excludedCount: rows.length - known.length,
        sourceReview: rows.some((t) => t.sourceReview),
        categories: [
          ...new Set(known.flatMap((t) => t.effective!.allocations.map((a) => a.categoryId))),
        ].map((categoryId) => ({ categoryId, amount: aggregate(known, categoryId).net })),
      };
    }),
    transactions,
    recurrence: "unknown",
    calculationVersion: "spending-analysis-v1",
  });
}
