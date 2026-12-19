import { randomUUID } from "node:crypto";
import type { CacheStore } from "@innova/auth-kit";
import type { ExamBank, ExamBankRecord } from "@innova/contracts";
import { eq, sql } from "drizzle-orm";
import type { createDatabase } from "./client.js";
import { examBanks, examConcepts, examScenarios } from "./schema.js";

export const DEFAULT_EXAM_BANK_ID = "aws-sap";
const DEFAULT_EXAM_BANK_CACHE_TTL_MS = 300_000;

export function resolveExamBankCacheTtlMs(configuredTtlMs?: number): number {
  if (configuredTtlMs !== undefined) {
    return Number.isFinite(configuredTtlMs) && configuredTtlMs >= 0
      ? configuredTtlMs
      : DEFAULT_EXAM_BANK_CACHE_TTL_MS;
  }
  const raw = process.env.EXAM_BANK_CACHE_TTL_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_EXAM_BANK_CACHE_TTL_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_EXAM_BANK_CACHE_TTL_MS;
}

export function examBankCacheKey(id: string): string {
  return `learning:exam-bank:${id}`;
}

export interface ExamRepository {
  find(id: string): Promise<ExamBankRecord | undefined>;
  create(bank: ExamBank, options?: { replaceBankId?: string }): Promise<ExamBankRecord>;
}

export function createExamRepository(db: ReturnType<typeof createDatabase>): ExamRepository {
  return {
    async find(id) {
      const [row] = await db.select().from(examBanks).where(eq(examBanks.id, id));
      if (!row) return undefined;
      const [concepts, scenarios] = await Promise.all([
        db
          .select({ content: examConcepts.content })
          .from(examConcepts)
          .where(eq(examConcepts.bankId, id))
          .orderBy(examConcepts.id),
        db
          .select({ content: examScenarios.content })
          .from(examScenarios)
          .where(eq(examScenarios.bankId, id))
          .orderBy(examScenarios.id),
      ]);
      return {
        id,
        bank: {
          schema: row.schema as ExamBank["schema"],
          subject: row.subject,
          source: row.source,
          generatedAt: row.generatedAt,
          ...(row.notes === null ? {} : { notes: row.notes }),
          concepts: concepts.map((concept) => concept.content),
          scenarios: scenarios.map((scenario) => scenario.content),
        },
      };
    },
    async create(bank, options) {
      const id = randomUUID();
      const replaceId =
        options?.replaceBankId && options.replaceBankId !== DEFAULT_EXAM_BANK_ID
          ? options.replaceBankId
          : null;
      const conceptRows = bank.concepts.map((concept) => ({
        id: concept.id,
        chapter: concept.chapter,
        deck: concept.deck,
        term: concept.term,
        content: concept,
      }));
      const scenarioRows = bank.scenarios.map((scenario) => ({
        id: scenario.id,
        chapter: scenario.chapter,
        content: scenario,
      }));

      await db.execute(sql`
        with deleted_old as (
          delete from exam_banks
          where ${replaceId}::text is not null
            and id = ${replaceId}
            and id <> ${DEFAULT_EXAM_BANK_ID}
          returning id
        ),
        inserted_bank as (
          insert into exam_banks (id, schema, subject, source, generated_at, notes)
          values (${id}, ${bank.schema}, ${bank.subject}, ${bank.source}, ${bank.generatedAt}, ${bank.notes ?? null})
          returning id
        ),
        inserted_concepts as (
          insert into exam_concepts (bank_id, id, chapter, deck, term, content)
          select inserted_bank.id, c.id, c.chapter, c.deck, c.term, c.content
          from inserted_bank
          cross join jsonb_to_recordset(${JSON.stringify(conceptRows)}::jsonb) as c(
            id text,
            chapter integer,
            deck text,
            term text,
            content jsonb
          )
          returning id
        ),
        inserted_scenarios as (
          insert into exam_scenarios (bank_id, id, chapter, content)
          select inserted_bank.id, s.id, s.chapter, s.content
          from inserted_bank
          cross join jsonb_to_recordset(${JSON.stringify(scenarioRows)}::jsonb) as s(
            id text,
            chapter integer,
            content jsonb
          )
          returning id
        )
        select id from inserted_bank
      `);
      return { id, bank };
    },
  };
}

/**
 * Wraps an `ExamRepository` with Cache-Aside reads and invalidation on create.
 * Cache failures fall open to the underlying repository.
 */
export function createCachedExamRepository(
  delegate: ExamRepository,
  cacheStore: CacheStore,
  ttlMs?: number,
): ExamRepository {
  const effectiveTtlMs = resolveExamBankCacheTtlMs(ttlMs);
  return {
    async find(id) {
      if (effectiveTtlMs <= 0) return delegate.find(id);
      const key = examBankCacheKey(id);
      const cached = await cacheStore.get<ExamBankRecord>(key).catch(() => undefined);
      if (cached) return cached;

      const record = await delegate.find(id);
      if (record) {
        await cacheStore.set(key, record, effectiveTtlMs).catch(() => undefined);
      }
      return record;
    },

    async create(bank, options) {
      const created = await delegate.create(bank, options);
      if (effectiveTtlMs > 0) {
        if (options?.replaceBankId && options.replaceBankId !== DEFAULT_EXAM_BANK_ID) {
          await cacheStore.del(examBankCacheKey(options.replaceBankId)).catch(() => undefined);
        }
        await cacheStore
          .set(examBankCacheKey(created.id), created, effectiveTtlMs)
          .catch(() => undefined);
      }
      return created;
    },
  };
}
