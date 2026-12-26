import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setupServer } from "msw/node";
import { createServer } from "vite";
import { handlers, resetAuthMock } from "../../src/mocks/handlers.ts";

const server = setupServer(...handlers);
const nativeFetch = globalThis.fetch;
const admin = {
  id: "00000000-0000-4000-8000-000000000010",
  email: "admin@example.com",
  approvalStatus: "approved",
  role: "admin",
};
const member = {
  id: "00000000-0000-4000-8000-000000000011",
  email: "member@example.com",
  approvalStatus: "approved",
  role: "member",
};

let vite;
let login;
let fetchAtlasGraph;
let createAtlasNode;
let upsertAtlasNode;
let deleteAtlasNode;
let createAtlasEdge;
let deleteAtlasEdge;
let streamAtlasFillNode;

before(async () => {
  server.listen({ onUnhandledRequest: "error" });
  const intercepted = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, "http://localhost");
    return intercepted(url, init);
  };
  vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  ({ login } = await vite.ssrLoadModule("/src/entities/auth/api.ts"));
  ({
    fetchAtlasGraph,
    createAtlasNode,
    upsertAtlasNode,
    deleteAtlasNode,
    createAtlasEdge,
    deleteAtlasEdge,
    streamAtlasFillNode,
  } = await vite.ssrLoadModule("/src/entities/atlas/api.ts"));
});

after(async () => {
  globalThis.fetch = nativeFetch;
  await vite?.close();
  server.close();
});

beforeEach(() => {
  resetAuthMock([
    { user: admin, password: "password123" },
    { user: member, password: "password123" },
  ]);
});

test("IT Atlas API client & MSW enforce 28-topic skeleton, CRUD, owner isolation, and admin-only AI stream", async () => {
  await login({ email: admin.email, password: "password123" });
  const initial = await fetchAtlasGraph(admin.id);
  assert.equal(initial.nodes.length, 28);
  assert.equal(initial.nodes.filter((n) => n.layer === "L1").length, 5);
  assert.equal(initial.nodes.filter((n) => n.layer === "L2").length, 16);
  assert.equal(initial.nodes.filter((n) => n.layer === "L3").length, 7);

  // Create Tier 2 node + custom cross-layer edge + update + delete
  const created = await createAtlasNode(admin.id, {
    parentTopicId: "l2-code-module-design",
    title: "Hexagonal Architecture",
    keywords: ["Ports", "Adapters"],
    decisionBoundary: "외부 프레임워크 교체 비용이 도메인 안정성을 위협하는가?",
    tags: ["tradeoff"],
    theorySummary: null,
    references: [],
  });
  assert.equal(created.node.tier, "tier2_custom");

  const edge = await createAtlasEdge(admin.id, {
    sourceNodeId: created.node.id,
    targetNodeId: "l3-sdlc-test-strategy",
    relationType: "cross_cutting",
    tag: "automation",
    note: "포트 모킹으로 빠른 단위 테스트 확보",
  });

  // Stream AI fill-node draft as admin
  let streamed = "";
  let done = false;
  await streamAtlasFillNode({
    input: {
      nodeId: created.node.id,
      layer: created.node.layer,
      pillar: created.node.pillar,
      title: created.node.title,
      keywords: created.node.keywords,
      decisionBoundary: created.node.decisionBoundary,
      tags: created.node.tags,
      reasoningEffort: "low",
    },
    onEvent: (event) => {
      if (event.type === "content") streamed += event.delta;
      if (event.type === "done") done = true;
    },
  });
  assert.equal(done, true);
  assert.match(streamed, /핵심 원리 요약/);

  const saved = await upsertAtlasNode(admin.id, created.node.id, {
    theorySummary: streamed,
    theorySource: "ai_confirmed",
    status: "theory_ready",
    expectedRevision: 1,
  });
  assert.equal(saved.status, "theory_ready");
  assert.equal(saved.revision, 2);

  await deleteAtlasEdge(admin.id, edge.id);
  await deleteAtlasNode(admin.id, created.node.id);

  // Member sees only canonical 28 nodes and is blocked from AI stream
  await login({ email: member.email, password: "password123" });
  const memberGraph = await fetchAtlasGraph(member.id);
  assert.equal(memberGraph.nodes.length, 28);
  await assert.rejects(
    streamAtlasFillNode({
      input: {
        nodeId: "l1-problem-framing",
        layer: "L1",
        pillar: "Design Thinking & 문제 정의",
        title: "문제 프레이밍 · 탐색",
        keywords: [],
        decisionBoundary: "문제 프레이밍 기준",
        tags: ["tradeoff"],
        reasoningEffort: "low",
      },
      onEvent: () => {},
    }),
    (err) => err.status === 403,
  );
});
