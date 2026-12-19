import { readFile } from "node:fs/promises";
import type { TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { NeonQueryFunction } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";

const defaultDrizzleDir = new URL("../../drizzle/", import.meta.url);
const migrationCache = new Map<string, Promise<string[]>>();

interface DrizzleJournal {
  entries: Array<{ tag: string }>;
}

export interface PgliteNeonQuery {
  sql: string;
  params: unknown[];
  options?: { arrayMode?: boolean };
}

function normalizeDirUrl(dir: URL): URL {
  return dir.href.endsWith("/") ? dir : new URL(`${dir.href}/`);
}

function loadMigrations(drizzleDir: URL): Promise<string[]> {
  const normalized = normalizeDirUrl(drizzleDir);
  const key = normalized.href;
  const cached = migrationCache.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const journalText = await readFile(new URL("meta/_journal.json", normalized), "utf8");
    const journal = JSON.parse(journalText) as DrizzleJournal;
    return Promise.all(
      journal.entries.map((entry) => readFile(new URL(`${entry.tag}.sql`, normalized), "utf8")),
    );
  })();
  migrationCache.set(key, pending);
  pending.catch(() => {
    if (migrationCache.get(key) === pending) {
      migrationCache.delete(key);
    }
  });
  return pending;
}

export async function applyDrizzleMigrations(
  pg: PGlite,
  drizzleDir: URL = defaultDrizzleDir,
): Promise<void> {
  const statements = await loadMigrations(drizzleDir);
  for (const sql of statements) {
    await pg.exec(sql);
  }
}

export interface PgliteNeonClientOptions {
  onTransaction?: (queries: PgliteNeonQuery[]) => void;
}

export function createPgliteNeonClient(
  pg: PGlite,
  options: PgliteNeonClientOptions = {},
): NeonQueryFunction<false, false> {
  const execute = async (tx: Pick<PGlite, "query">, q: PgliteNeonQuery) => {
    const result = await tx.query(q.sql, q.params);
    return {
      ...result,
      rowCount: result.affectedRows ?? result.rows.length,
      rows: q.options?.arrayMode
        ? result.rows.map((row) =>
            result.fields.map((field) => (row as Record<string, unknown>)[field.name]),
          )
        : result.rows,
    };
  };
  const query = (sql: string, params: unknown[], queryOptions?: PgliteNeonQuery["options"]) => {
    const q: PgliteNeonQuery = { sql, params, options: queryOptions };
    return {
      ...q,
      then: (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) =>
        execute(pg, q).then(resolve, reject),
    };
  };
  return Object.assign(query, {
    query,
    async transaction(queries: PgliteNeonQuery[]) {
      options.onTransaction?.(queries);
      return pg.transaction(async (tx) => {
        const results = [];
        for (const q of queries) {
          results.push(await execute(tx, q));
        }
        return results;
      });
    },
  }) as unknown as NeonQueryFunction<false, false>;
}

export interface PgliteDatabase {
  pg: PGlite;
  db: NeonHttpDatabase;
  close: () => Promise<void>;
}

export interface CreatePgliteDatabaseOptions extends PgliteNeonClientOptions {
  drizzleDir?: URL;
  testContext?: Pick<TestContext, "after">;
}

export async function createPgliteDatabase(
  options: CreatePgliteDatabaseOptions = {},
): Promise<PgliteDatabase> {
  const pg = new PGlite();
  try {
    await applyDrizzleMigrations(pg, options.drizzleDir ?? defaultDrizzleDir);
  } catch (error) {
    await pg.close().catch(() => {});
    throw error;
  }
  const db = drizzle({
    client: createPgliteNeonClient(pg, { onTransaction: options.onTransaction }),
  });
  const close = () => pg.close();
  if (options.testContext) {
    options.testContext.after(close);
  }
  return { pg, db, close };
}
