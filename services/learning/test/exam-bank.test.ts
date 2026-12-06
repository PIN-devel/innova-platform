import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { ExamBank } from "@innova/contracts";
import type { NeonQueryFunction } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { buildApp } from "../src/app.js";
import type { CurriculumReadRepository } from "../src/db/curriculum-read.js";
import { createExamRepository, DEFAULT_EXAM_BANK_ID } from "../src/db/exam.js";
import type { UserLookup } from "../src/db/users.js";

const jwtSecret = "test-only-jwt-secret-with-at-least-32-characters";
const userId = "00000000-0000-4000-8000-000000000010";

const emptyCurriculum: CurriculumReadRepository = {
  async subjects() { return []; },
  async subject() { return undefined; },
  async chapters() { return []; },
  async chapter() { return undefined; },
  async questions() { return []; },
};

const userLookup: UserLookup = {
  async findById(id) {
    return id === userId
      ? { id, email: "learner@example.invalid", role: "member", approvalStatus: "approved" }
      : undefined;
  },
};

function makeBank(subject: string, conceptId = "concept-1"): ExamBank {
  return {
    schema: "sap-drill-bank.v1",
    subject,
    source: "synthetic",
    generatedAt: "2026-12-06T00:00:00.000Z",
    concepts: [
      {
        id: conceptId,
        chapter: 1,
        deck: "synthetic",
        term: `Term ${subject}`,
        termAliases: [],
        definition: `Def ${subject}`,
        rationale: "Synthetic rationale",
        tags: [],
        difficulty: 1,
      },
    ],
    scenarios: [
      {
        id: `${conceptId}-scenario`,
        chapter: 1,
        stem: `Scenario ${subject}`,
        choices: ["A", "B", "C"],
        answerIndex: 0,
        rationale: "Synthetic scenario rationale",
        tags: [],
      },
    ],
  };
}

async function createPgliteExamFixture() {
  const pg = new PGlite();
  const journal = JSON.parse(await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (const entry of journal.entries) {
    await pg.exec(await readFile(new URL(`../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
  }
  const query = async (sqlText: string, params: unknown[], options?: { arrayMode?: boolean }) => {
    const result = await pg.query(sqlText, params);
    return {
      ...result,
      rowCount: result.affectedRows ?? result.rows.length,
      rows: options?.arrayMode ? result.rows.map((row) => Object.values(row as object)) : result.rows,
    };
  };
  const db = drizzle({ client: Object.assign(query, { query }) as unknown as NeonQueryFunction<false, false> });
  return { pg, db, repo: createExamRepository(db) };
}

test("ExamRepository.create replaces user bank atomically, protects default bank, and rolls back on failure", async (t) => {
  const f = await createPgliteExamFixture();
  t.after(() => f.pg.close());

  await f.pg.query(
    "insert into exam_banks (id, schema, subject, source, generated_at) values ($1, $2, $3, $4, $5)",
    [DEFAULT_EXAM_BANK_ID, "sap-drill-bank.v1", "Default", "synthetic", "2026-12-06T00:00:00.000Z"],
  );

  const first = await f.repo.create(makeBank("First", "c-1"));
  assert.ok(await f.repo.find(first.id));

  // Replacing a user bank removes the old bank and inserts the new bank atomically
  const second = await f.repo.create(makeBank("Second", "c-2"), { replaceBankId: first.id });
  assert.equal(await f.repo.find(first.id), undefined);
  const foundSecond = await f.repo.find(second.id);
  assert.equal(foundSecond?.bank.subject, "Second");
  assert.equal(foundSecond?.bank.concepts.length, 1);
  assert.equal(foundSecond?.bank.scenarios.length, 1);

  // Attempting to pass default bank ID as replaceBankId never deletes default bank
  const third = await f.repo.create(makeBank("Third", "c-3"), { replaceBankId: DEFAULT_EXAM_BANK_ID });
  assert.ok(await f.repo.find(DEFAULT_EXAM_BANK_ID));
  assert.ok(await f.repo.find(third.id));

  // Failing insert rolls back delete of second bank as well (duplicate concept PK within same bank)
  const brokenBank = makeBank("Broken", "dup-id");
  brokenBank.concepts.push({ ...brokenBank.concepts[0]! });
  await assert.rejects(() => f.repo.create(brokenBank, { replaceBankId: second.id }));
  assert.ok(await f.repo.find(second.id));
});

test("Exam routes validate schema array bounds, replaceBankId format, and body size limits with 400 INVALID_INPUT", async (t) => {
  const f = await createPgliteExamFixture();
  t.after(() => f.pg.close());

  const app = buildApp({
    logger: false,
    jwtSecret,
    userLookup,
    examRepository: f.repo,
    curriculumRepository: emptyCurriculum,
  });
  t.after(() => app.close());
  await app.ready();

  const headers = { cookie: `innova_auth=${app.jwt.sign({ sub: userId })}` };

  // Invalid replaceBankId format -> 400 INVALID_INPUT
  const badReplace = await app.inject({
    method: "POST",
    url: "/api/exam/banks?replaceBankId=not-a-uuid",
    headers,
    payload: makeBank("Valid"),
  });
  assert.equal(badReplace.statusCode, 400);
  assert.equal(badReplace.json().error.code, "INVALID_INPUT");

  // Schema array bound exceeded (tags > 50) -> 400 INVALID_INPUT
  const oversizedTags = makeBank("TooManyTags");
  oversizedTags.concepts[0]!.tags = Array.from({ length: 51 }, (_, i) => `tag-${i}`);
  const badTags = await app.inject({
    method: "POST",
    url: "/api/exam/banks",
    headers,
    payload: oversizedTags,
  });
  assert.equal(badTags.statusCode, 400);
  assert.equal(badTags.json().error.code, "INVALID_INPUT");

  // Fastify FST_ERR_CTP_BODY_TOO_LARGE (>1 MiB) -> 400 INVALID_INPUT
  const oversizedBody = JSON.stringify({ pad: "x".repeat(1_060_000) });
  const tooLarge = await app.inject({
    method: "POST",
    url: "/api/exam/banks",
    headers: { ...headers, "content-type": "application/json" },
    payload: oversizedBody,
  });
  assert.equal(tooLarge.statusCode, 400);
  assert.equal(tooLarge.json().error.code, "INVALID_INPUT");

  // Valid replaceBankId replaces existing bank cleanly via HTTP
  const firstRes = await app.inject({
    method: "POST",
    url: "/api/exam/banks",
    headers,
    payload: makeBank("HttpFirst", "http-1"),
  });
  assert.equal(firstRes.statusCode, 201);
  const firstId = firstRes.json().id as string;

  const replaceRes = await app.inject({
    method: "POST",
    url: `/api/exam/banks?replaceBankId=${firstId}`,
    headers,
    payload: makeBank("HttpSecond", "http-2"),
  });
  assert.equal(replaceRes.statusCode, 201);
  assert.equal((await app.inject({ method: "GET", url: `/api/exam/banks/${firstId}`, headers })).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: `/api/exam/banks/${replaceRes.json().id}`, headers })).statusCode, 200);
  assert.ok(randomUUID());
});
