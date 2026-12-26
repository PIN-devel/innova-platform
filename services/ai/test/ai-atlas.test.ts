import assert from "node:assert/strict";
import { test } from "node:test";
import type { AiChatStreamEvent } from "@innova/contracts";
import { buildApp } from "../src/app.js";
import type { AiChatProvider, AiChatStreamRequestParams } from "../src/providers/types.js";
import type { UserLookup } from "../src/users.js";

const JWT_SECRET = "synthetic-ai-atlas-secret-with-32-chars";
const ADMIN_ID = "00000000-0000-4000-8000-000000000001";
const MEMBER_ID = "00000000-0000-4000-8000-000000000002";

const validPayload = {
  nodeId: "l2-rdbms-operations",
  layer: "L2" as const,
  pillar: "4. 데이터 & 스토리지",
  title: "RDBMS 내부 · 무중단 운영",
  keywords: ["ACID·트랜잭션 격리 수준(MVCC)", "무중단 DDL/DML"],
  decisionBoundary:
    "트래픽이 흐르는 상태에서 스키마 변경과 대용량 처리가 락 장애를 유발하지 않는가?",
  tags: ["performance" as const, "resilience" as const],
  focusQuestion: "온라인 DDL 전략 중심",
  reasoningEffort: "low" as const,
};

function createUserLookup(): UserLookup {
  return {
    async findById(id) {
      if (id === ADMIN_ID) {
        return {
          id: ADMIN_ID,
          email: "admin@example.com",
          role: "admin",
          approvalStatus: "approved",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
      if (id === MEMBER_ID) {
        return {
          id: MEMBER_ID,
          email: "member@example.com",
          role: "member",
          approvalStatus: "approved",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
      return undefined;
    },
  };
}

test("ai-atlas: enforces admin-only access, validates payload, rate-limits, and streams structured draft", async (t) => {
  let capturedParams: AiChatStreamRequestParams | undefined;
  let allowRateGate = true;

  const mockProvider: AiChatProvider = {
    providerName: "mock",
    modelId: "mock-model",
    rateGate: {
      tryAcquire() {
        return allowRateGate ? { allowed: true } : { allowed: false, retryAfterMs: 1_500 };
      },
    },
    async *streamChat(params): AsyncGenerator<AiChatStreamEvent> {
      capturedParams = params;
      yield { type: "content", delta: "### 핵심 원리 요약\n" };
      yield { type: "content", delta: "MVCC 기반 격리와 무중단 DDL 전략." };
      yield { type: "done" };
    },
  };

  const app = buildApp({
    logger: false,
    jwtSecret: JWT_SECRET,
    userLookup: createUserLookup(),
    chatProvider: mockProvider,
  });
  t.after(() => app.close());
  await app.ready();

  // Member denied with 403
  const memberRes = await app.inject({
    method: "POST",
    url: "/api/ai/atlas/fill-node/stream",
    headers: { cookie: `innova_auth=${app.jwt.sign({ sub: MEMBER_ID })}` },
    payload: validPayload,
  });
  assert.equal(memberRes.statusCode, 403);
  assert.equal(memberRes.headers["cache-control"], "no-store");
  assert.equal(memberRes.headers.vary, "Cookie");

  // Invalid payload rejected with 400
  const invalidRes = await app.inject({
    method: "POST",
    url: "/api/ai/atlas/fill-node/stream",
    headers: { cookie: `innova_auth=${app.jwt.sign({ sub: ADMIN_ID })}` },
    payload: { ...validPayload, extraField: true },
  });
  assert.equal(invalidRes.statusCode, 400);

  // Rate limit returns 429 with retry-after-ms
  allowRateGate = false;
  const limitedRes = await app.inject({
    method: "POST",
    url: "/api/ai/atlas/fill-node/stream",
    headers: { cookie: `innova_auth=${app.jwt.sign({ sub: ADMIN_ID })}` },
    payload: validPayload,
  });
  assert.equal(limitedRes.statusCode, 429);
  assert.equal(limitedRes.headers["retry-after-ms"], "1500");

  // Admin succeeds and receives structured SSE events with system prompt
  allowRateGate = true;
  const okRes = await app.inject({
    method: "POST",
    url: "/api/ai/atlas/fill-node/stream",
    headers: { cookie: `innova_auth=${app.jwt.sign({ sub: ADMIN_ID })}` },
    payload: validPayload,
  });
  assert.equal(okRes.statusCode, 200);
  assert.match(okRes.headers["content-type"] ?? "", /text\/event-stream/);
  assert.match(okRes.body, /핵심 원리 요약/);
  assert.match(okRes.body, /"type":"done"/);
  assert.equal(capturedParams?.messages[0]?.role, "system");
  assert.equal(capturedParams?.messages[1]?.role, "user");
  assert.match(capturedParams?.messages[1]?.content ?? "", /#성능/);
  assert.match(capturedParams?.messages[1]?.content ?? "", /온라인 DDL 전략 중심/);
});
