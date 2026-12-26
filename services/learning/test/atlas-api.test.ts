import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { ATLAS_CANONICAL_TOPICS, ATLAS_CROSS_CUTTING_TAGS } from "@innova/contracts";
import { buildApp } from "../src/app.js";
import { createAtlasRepository, type AtlasRepository } from "../src/db/atlas.js";
import type { Database } from "../src/db/client.js";
import { atlasDeletedNodes } from "../src/db/schema.js";
import type { UserLookup } from "../src/db/users.js";

const JWT_SECRET = "synthetic-atlas-test-secret-with-32-chars";
const ORIGIN = "http://localhost:5173";
const USER_A = "00000000-0000-4000-8000-000000000011";
const USER_B = "00000000-0000-4000-8000-000000000022";
const ADMIN_USER = "00000000-0000-4000-8000-000000000099";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migration0000Path = path.resolve(__dirname, "../drizzle/0000_living_princess_powerful.sql");
const migration0001Path = path.resolve(__dirname, "../drizzle/0001_atlas_init.sql");

async function execMigration(pg: PGlite, filePath: string) {
  const sqlText = await readFile(filePath, "utf8");
  const statements = sqlText
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await pg.exec(statement);
  }
}

async function createTestHarness(overrideRepo?: AtlasRepository) {
  const pg = new PGlite();
  await execMigration(pg, migration0000Path);
  await execMigration(pg, migration0001Path);

  const db = drizzle(pg) as unknown as Database;
  const usersById = new Map([
    [
      USER_A,
      {
        id: USER_A,
        email: "alice@example.com",
        role: "member" as const,
        approvalStatus: "approved" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    [
      USER_B,
      {
        id: USER_B,
        email: "bob@example.com",
        role: "member" as const,
        approvalStatus: "approved" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    [
      ADMIN_USER,
      {
        id: ADMIN_USER,
        email: "admin@example.com",
        role: "admin" as const,
        approvalStatus: "approved" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
  ]);

  const userLookup: UserLookup = {
    async findById(id) {
      return usersById.get(id);
    },
  };

  const app = buildApp({
    logger: false,
    jwtSecret: JWT_SECRET,
    userLookup,
    atlasRepository: overrideRepo ?? createAtlasRepository(db),
    atlasAllowedOrigins: [ORIGIN],
    readinessCheck: async () => ({ status: "ready" }),
  });
  await app.ready();

  const headersFor = (uid: string, mutation = false) => ({
    cookie: `innova_auth=${app.jwt.sign({ sub: uid })}`,
    "x-expected-user": uid,
    ...(mutation
      ? {
          origin: ORIGIN,
          "x-atlas-request": "1",
          "content-type": "application/json",
        }
      : {}),
  });

  return { pg, db, app, headersFor };
}

test("atlas-api: drops legacy exam_* tables, creates atlas_* tables, and serves 28 topics + 6 cross-cutting tags", async (t) => {
  const { pg, app, headersFor } = await createTestHarness();
  t.after(async () => {
    await app.close();
    await pg.close();
  });

  const tableRes = await pg.query<{ table_name: string }>(
    `select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );
  const tables = tableRes.rows.map((r) => r.table_name);
  assert.deepEqual(tables, ["atlas_deleted_nodes", "atlas_edges", "atlas_nodes"]);

  const res = await app.inject({
    method: "GET",
    url: "/api/atlas/graph",
    headers: headersFor(USER_A),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers.vary, "Cookie");

  const body = res.json();
  assert.equal(body.nodes.length, 28);
  assert.equal(ATLAS_CANONICAL_TOPICS.length, 28);
  assert.equal(ATLAS_CROSS_CUTTING_TAGS.length, 6);
  assert.equal(body.nodes.filter((n: { layer: string }) => n.layer === "L1").length, 5);
  assert.equal(body.nodes.filter((n: { layer: string }) => n.layer === "L2").length, 16);
  assert.equal(body.nodes.filter((n: { layer: string }) => n.layer === "L3").length, 7);
  assert.ok(body.edges.length > 0);
});

test("atlas-api: enforces owner_id isolation, admin exclusion, CAS 409, CSRF headers, and deletion tombstone", async (t) => {
  const { pg, db, app, headersFor } = await createTestHarness();
  t.after(async () => {
    await app.close();
    await pg.close();
  });

  // Missing Origin / X-Atlas-Request rejected
  const missingCsrf = await app.inject({
    method: "POST",
    url: "/api/atlas/nodes",
    headers: {
      cookie: `innova_auth=${app.jwt.sign({ sub: USER_A })}`,
      "x-expected-user": USER_A,
      "content-type": "application/json",
    },
    payload: {
      parentTopicId: "l2-code-module-design",
      title: "DDD Aggregate",
      decisionBoundary: "트랜잭션 일관성 경계를 어디로 잡을 것인가?",
    },
  });
  assert.equal(missingCsrf.statusCode, 403);

  // Reject ownerId smuggling (.strict())
  const smuggleRes = await app.inject({
    method: "POST",
    url: "/api/atlas/nodes",
    headers: headersFor(USER_A, true),
    payload: {
      ownerId: USER_B,
      parentTopicId: "l2-code-module-design",
      title: "Bad Node",
      decisionBoundary: "Should fail validation",
    },
  });
  assert.equal(smuggleRes.statusCode, 400);

  // User A creates Tier 2 custom node
  const createRes = await app.inject({
    method: "POST",
    url: "/api/atlas/nodes",
    headers: headersFor(USER_A, true),
    payload: {
      parentTopicId: "l2-code-module-design",
      title: "DDD Aggregate",
      keywords: ["일관성 경계", "루트 엔티티"],
      decisionBoundary: "트랜잭션 일관성 경계를 어디까지 묶을 것인가?",
      tags: ["tradeoff", "resilience"],
      theorySummary: "합성 이론 요약입니다.",
      theorySource: "manual",
    },
  });
  assert.equal(createRes.statusCode, 201);
  const created = createRes.json();
  assert.equal(created.node.tier, "tier2_custom");
  assert.equal(created.node.status, "theory_ready");
  assert.equal(created.node.revision, 1);

  // User B and Admin cannot see, edit, link, or delete User A's custom node
  for (const viewer of [USER_B, ADMIN_USER]) {
    const graphRes = await app.inject({
      method: "GET",
      url: "/api/atlas/graph",
      headers: headersFor(viewer),
    });
    assert.equal(graphRes.statusCode, 200);
    assert.equal(
      graphRes.json().nodes.some((n: { id: string }) => n.id === created.node.id),
      false,
    );

    const updateOther = await app.inject({
      method: "PUT",
      url: `/api/atlas/nodes/${created.node.id}`,
      headers: headersFor(viewer, true),
      payload: { theorySummary: "intrusion" },
    });
    assert.equal(updateOther.statusCode, 404);

    const edgeOther = await app.inject({
      method: "POST",
      url: "/api/atlas/edges",
      headers: headersFor(viewer, true),
      payload: {
        sourceNodeId: "l1-problem-framing",
        targetNodeId: created.node.id,
        relationType: "related",
      },
    });
    assert.equal(edgeOther.statusCode, 404);

    const deleteOther = await app.inject({
      method: "DELETE",
      url: `/api/atlas/nodes/${created.node.id}`,
      headers: {
        cookie: `innova_auth=${app.jwt.sign({ sub: viewer })}`,
        "x-expected-user": viewer,
        origin: ORIGIN,
        "x-atlas-request": "1",
      },
    });
    assert.equal(deleteOther.statusCode, 404);
  }

  // User A updates Tier 1 overlay and hits CAS 409 on stale revision
  const tier1Upsert = await app.inject({
    method: "PUT",
    url: "/api/atlas/nodes/l2-rdbms-operations",
    headers: headersFor(USER_A, true),
    payload: {
      theorySummary: "MVCC와 인덱스 튜닝 핵심 정리",
      theorySource: "ai_confirmed",
      expectedRevision: 0,
    },
  });
  assert.equal(tier1Upsert.statusCode, 200);
  assert.equal(tier1Upsert.json().revision, 1);
  assert.equal(tier1Upsert.json().status, "theory_ready");

  const staleUpsert = await app.inject({
    method: "PUT",
    url: "/api/atlas/nodes/l2-rdbms-operations",
    headers: headersFor(USER_A, true),
    payload: {
      theorySummary: "stale overwrite",
      expectedRevision: 0,
    },
  });
  assert.equal(staleUpsert.statusCode, 409);

  // User B still sees canonical Tier 1 as empty (overlay is per-owner)
  const bobGraph = await app.inject({
    method: "GET",
    url: "/api/atlas/graph",
    headers: headersFor(USER_B),
  });
  const bobRdbms = bobGraph
    .json()
    .nodes.find((n: { id: string }) => n.id === "l2-rdbms-operations");
  assert.equal(bobRdbms.status, "empty");
  assert.equal(bobRdbms.theorySummary, null);

  // Cannot delete canonical Tier 1 topic
  const delTier1 = await app.inject({
    method: "DELETE",
    url: "/api/atlas/nodes/l2-rdbms-operations",
    headers: {
      cookie: `innova_auth=${app.jwt.sign({ sub: USER_A })}`,
      "x-expected-user": USER_A,
      origin: ORIGIN,
      "x-atlas-request": "1",
    },
  });
  assert.equal(delTier1.statusCode, 400);

  // User A creates and deletes custom edge, then deletes Tier 2 node (tombstone recorded)
  const edgeRes = await app.inject({
    method: "POST",
    url: "/api/atlas/edges",
    headers: headersFor(USER_A, true),
    payload: {
      sourceNodeId: created.node.id,
      targetNodeId: "l2-rdbms-operations",
      relationType: "applies_to",
      tag: "resilience",
      note: "트랜잭션 경계와 락 범위",
    },
  });
  assert.equal(edgeRes.statusCode, 201);

  const deleteCustom = await app.inject({
    method: "DELETE",
    url: `/api/atlas/nodes/${created.node.id}`,
    headers: {
      cookie: `innova_auth=${app.jwt.sign({ sub: USER_A })}`,
      "x-expected-user": USER_A,
      origin: ORIGIN,
      "x-atlas-request": "1",
    },
  });
  assert.equal(deleteCustom.statusCode, 200);
  assert.equal(deleteCustom.json().deletedNodeId, created.node.id);
  assert.equal(deleteCustom.json().removedEdgeIds.length, 2);

  const tombstones = await db.select().from(atlasDeletedNodes);
  assert.equal(tombstones.length, 1);
  assert.equal(tombstones[0]!.nodeId, created.node.id);
  assert.equal(tombstones[0]!.ownerId, USER_A);
});

test("atlas-api: sanitizes unexpected errors into static 500 INTERNAL_ERROR without leaking details", async (t) => {
  const failingRepo: AtlasRepository = {
    async getGraph() {
      throw new Error("SECRET_DB_DETAIL_LEAK");
    },
    async upsertNode() {
      throw new Error("unused");
    },
    async createCustomNode() {
      throw new Error("unused");
    },
    async deleteCustomNode() {
      throw new Error("unused");
    },
    async createEdge() {
      throw new Error("unused");
    },
    async deleteEdge() {
      throw new Error("unused");
    },
  };

  const { pg, app, headersFor } = await createTestHarness(failingRepo);
  t.after(async () => {
    await app.close();
    await pg.close();
  });

  const res = await app.inject({
    method: "GET",
    url: "/api/atlas/graph",
    headers: headersFor(USER_A),
  });
  assert.equal(res.statusCode, 500);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers.vary, "Cookie");
  assert.deepEqual(res.json(), {
    error: { code: "INTERNAL_ERROR", message: "Atlas operation failed" },
  });
});
