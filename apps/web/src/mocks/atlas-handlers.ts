import { http, HttpResponse } from "msw";
import {
  ATLAS_CANONICAL_EDGES,
  ATLAS_CANONICAL_TOPICS,
  ATLAS_CANONICAL_TOPIC_MAP,
  apiErrorResponseSchema,
  atlasAiFillNodeRequestSchema,
  atlasCreateCustomNodeRequestSchema,
  atlasCreateEdgeRequestSchema,
  atlasUpsertNodeRequestSchema,
  toValidationErrorDetails,
  type ApiErrorCode,
  type AtlasGraphEdge,
  type AtlasGraphNode,
  type AuthUser,
  type ValidationErrorDetail,
} from "@innova/contracts";

const headers = { "Cache-Control": "no-store", Vary: "Cookie" };

function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: ValidationErrorDetail[],
) {
  return HttpResponse.json(
    apiErrorResponseSchema.parse({
      error: { code, message, ...(details ? { details } : {}) },
    }),
    { status, headers },
  );
}

interface OwnerAtlasStore {
  overlays: Map<string, AtlasGraphNode>;
  customNodes: Map<string, AtlasGraphNode>;
  customEdges: Map<string, AtlasGraphEdge>;
}

const stores = new Map<string, OwnerAtlasStore>();

export function resetAtlasMock() {
  stores.clear();
}

function getStore(ownerId: string): OwnerAtlasStore {
  let store = stores.get(ownerId);
  if (!store) {
    store = {
      overlays: new Map(),
      customNodes: new Map(),
      customEdges: new Map(),
    };
    stores.set(ownerId, store);
  }
  return store;
}

function baseCanonicalNode(topicId: string): AtlasGraphNode {
  const topic = ATLAS_CANONICAL_TOPIC_MAP.get(topicId)!;
  return {
    id: topic.id,
    tier: "tier1_seed",
    parentTopicId: null,
    layer: topic.layer,
    pillar: topic.pillar,
    title: topic.title,
    keywords: [...topic.keywords],
    decisionBoundary: topic.decisionBoundary,
    tags: [...topic.tags],
    status: "empty",
    theorySummary: null,
    theorySource: null,
    references: [],
    revision: 0,
    updatedAt: null,
  };
}

function checkAtlasAccess(request: Request, user: AuthUser | null, mutation = false) {
  if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required");
  if (user.approvalStatus === "rejected")
    return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
  if (user.approvalStatus !== "approved")
    return apiError(403, "APPROVAL_PENDING", "Account approval is pending");
  if (request.headers.get("x-expected-user") !== user.id)
    return apiError(403, "FORBIDDEN", "Session changed");
  if (mutation && request.headers.get("x-atlas-request") !== "1")
    return apiError(403, "FORBIDDEN", "Origin not allowed");
  return null;
}

export function createAtlasHandlers(getCurrentUser: () => AuthUser | null) {
  return [
    http.get("*/api/atlas/graph", ({ request }) => {
      const user = getCurrentUser();
      const denied = checkAtlasAccess(request, user);
      if (denied) return denied;
      const store = getStore(user!.id);

      const nodes: AtlasGraphNode[] = [
        ...ATLAS_CANONICAL_TOPICS.map(
          (topic) => store.overlays.get(topic.id) ?? baseCanonicalNode(topic.id),
        ),
        ...store.customNodes.values(),
      ];
      const edges: AtlasGraphEdge[] = [
        ...ATLAS_CANONICAL_EDGES.map((edge) => ({
          ...edge,
          isCanonical: true,
          createdAt: null,
        })),
        ...store.customEdges.values(),
      ];
      return HttpResponse.json({ nodes, edges }, { headers });
    }),

    http.post("*/api/atlas/nodes", async ({ request }) => {
      const user = getCurrentUser();
      const denied = checkAtlasAccess(request, user, true);
      if (denied) return denied;

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiError(400, "INVALID_INPUT", "Invalid Atlas node request");
      }
      const parsed = atlasCreateCustomNodeRequestSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          400,
          "INVALID_INPUT",
          "Invalid Atlas node request",
          toValidationErrorDetails(parsed.error, body),
        );
      }

      const parent = ATLAS_CANONICAL_TOPIC_MAP.get(parsed.data.parentTopicId);
      if (!parent) {
        return apiError(
          400,
          "BUSINESS_RULE_VIOLATION",
          "Parent topic must be a canonical L1-L3 topic",
        );
      }

      const store = getStore(user!.id);
      const now = new Date().toISOString();
      const id = `custom-${crypto.randomUUID()}`;
      const summary = parsed.data.theorySummary?.trim() || null;
      const node: AtlasGraphNode = {
        id,
        tier: "tier2_custom",
        parentTopicId: parent.id,
        layer: parent.layer,
        pillar: parent.pillar,
        title: parsed.data.title,
        keywords: parsed.data.keywords,
        decisionBoundary: parsed.data.decisionBoundary,
        tags: parsed.data.tags.length > 0 ? parsed.data.tags : [...parent.tags],
        status: summary ? "theory_ready" : "empty",
        theorySummary: summary,
        theorySource: summary ? (parsed.data.theorySource ?? "manual") : null,
        references: parsed.data.references,
        revision: 1,
        updatedAt: now,
      };
      const edge: AtlasGraphEdge = {
        id: `edge-${crypto.randomUUID()}`,
        sourceNodeId: parent.id,
        targetNodeId: id,
        relationType: "related",
        tag: node.tags[0] ?? null,
        note: `${parent.title} 하위 세부 개념`,
        isCanonical: false,
        createdAt: now,
      };
      store.customNodes.set(node.id, node);
      store.customEdges.set(edge.id, edge);
      return HttpResponse.json({ node, edge }, { status: 201, headers });
    }),

    http.put("*/api/atlas/nodes/:nodeId", async ({ params, request }) => {
      const user = getCurrentUser();
      const denied = checkAtlasAccess(request, user, true);
      if (denied) return denied;

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiError(400, "INVALID_INPUT", "Invalid Atlas node update");
      }
      const parsed = atlasUpsertNodeRequestSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          400,
          "INVALID_INPUT",
          "Invalid Atlas node update",
          toValidationErrorDetails(parsed.error, body),
        );
      }

      const nodeId = String(params.nodeId);
      const store = getStore(user!.id);
      const isCanonical = ATLAS_CANONICAL_TOPIC_MAP.has(nodeId);
      const existing = isCanonical ? store.overlays.get(nodeId) : store.customNodes.get(nodeId);
      if (!isCanonical && !existing) {
        return apiError(404, "NOT_FOUND", "Atlas node not found");
      }

      const currentRev = existing?.revision ?? 0;
      if (
        parsed.data.expectedRevision !== undefined &&
        parsed.data.expectedRevision !== currentRev
      ) {
        return apiError(409, "CONFLICT", "Node has been updated by another request");
      }

      const base = existing ?? baseCanonicalNode(nodeId);
      const nextSummary =
        parsed.data.theorySummary !== undefined
          ? parsed.data.theorySummary?.trim() || null
          : base.theorySummary;
      const nextStatus =
        parsed.data.status ??
        (nextSummary ? (base.status === "empty" ? "theory_ready" : base.status) : "empty");
      const updated: AtlasGraphNode = {
        ...base,
        ...(isCanonical
          ? {}
          : {
              title: parsed.data.title ?? base.title,
              keywords: parsed.data.keywords ?? base.keywords,
              decisionBoundary: parsed.data.decisionBoundary ?? base.decisionBoundary,
              tags: parsed.data.tags ?? base.tags,
            }),
        status: nextStatus,
        theorySummary: nextSummary,
        theorySource:
          nextSummary === null
            ? null
            : parsed.data.theorySource !== undefined
              ? parsed.data.theorySource
              : (base.theorySource ?? "manual"),
        references: parsed.data.references ?? base.references,
        revision: currentRev + 1,
        updatedAt: new Date().toISOString(),
      };
      if (isCanonical) {
        store.overlays.set(nodeId, updated);
      } else {
        store.customNodes.set(nodeId, updated);
      }
      return HttpResponse.json(updated, { headers });
    }),

    http.delete("*/api/atlas/nodes/:nodeId", ({ params, request }) => {
      const user = getCurrentUser();
      const denied = checkAtlasAccess(request, user, true);
      if (denied) return denied;
      const nodeId = String(params.nodeId);
      if (ATLAS_CANONICAL_TOPIC_MAP.has(nodeId)) {
        return apiError(400, "BUSINESS_RULE_VIOLATION", "Canonical L1-L3 topics cannot be deleted");
      }
      const store = getStore(user!.id);
      if (!store.customNodes.delete(nodeId)) {
        return apiError(404, "NOT_FOUND", "Atlas node not found");
      }
      const removedEdgeIds: string[] = [];
      for (const [edgeId, edge] of store.customEdges) {
        if (edge.sourceNodeId === nodeId || edge.targetNodeId === nodeId) {
          store.customEdges.delete(edgeId);
          removedEdgeIds.push(edgeId);
        }
      }
      return HttpResponse.json({ deletedNodeId: nodeId, removedEdgeIds }, { headers });
    }),

    http.post("*/api/atlas/edges", async ({ request }) => {
      const user = getCurrentUser();
      const denied = checkAtlasAccess(request, user, true);
      if (denied) return denied;

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiError(400, "INVALID_INPUT", "Invalid Atlas edge request");
      }
      const parsed = atlasCreateEdgeRequestSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          400,
          "INVALID_INPUT",
          "Invalid Atlas edge request",
          toValidationErrorDetails(parsed.error, body),
        );
      }
      const store = getStore(user!.id);
      const exists = (id: string) => ATLAS_CANONICAL_TOPIC_MAP.has(id) || store.customNodes.has(id);
      if (!exists(parsed.data.sourceNodeId) || !exists(parsed.data.targetNodeId)) {
        return apiError(404, "NOT_FOUND", "Atlas node not found");
      }
      const edge: AtlasGraphEdge = {
        id: `edge-${crypto.randomUUID()}`,
        sourceNodeId: parsed.data.sourceNodeId,
        targetNodeId: parsed.data.targetNodeId,
        relationType: parsed.data.relationType,
        tag: parsed.data.tag ?? null,
        note: parsed.data.note ?? null,
        isCanonical: false,
        createdAt: new Date().toISOString(),
      };
      store.customEdges.set(edge.id, edge);
      return HttpResponse.json(edge, { status: 201, headers });
    }),

    http.delete("*/api/atlas/edges/:edgeId", ({ params, request }) => {
      const user = getCurrentUser();
      const denied = checkAtlasAccess(request, user, true);
      if (denied) return denied;
      const edgeId = String(params.edgeId);
      if (ATLAS_CANONICAL_EDGES.some((edge) => edge.id === edgeId)) {
        return apiError(400, "BUSINESS_RULE_VIOLATION", "Canonical edges cannot be deleted");
      }
      const store = getStore(user!.id);
      if (!store.customEdges.delete(edgeId)) {
        return apiError(404, "NOT_FOUND", "Atlas edge not found");
      }
      return HttpResponse.json({ deletedEdgeId: edgeId }, { headers });
    }),

    http.post("*/api/ai/atlas/fill-node/stream", async ({ request }) => {
      const user = getCurrentUser();
      if (!user) return apiError(401, "UNAUTHORIZED", "Authentication required");
      if (user.approvalStatus === "rejected")
        return apiError(403, "SIGNUP_REJECTED", "Signup request was rejected");
      if (user.role !== "admin") return apiError(403, "FORBIDDEN", "Administrator access required");
      if (user.approvalStatus !== "approved")
        return apiError(403, "APPROVAL_PENDING", "Account approval is pending");

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return apiError(400, "INVALID_INPUT", "Invalid request");
      }
      const parsed = atlasAiFillNodeRequestSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(
          400,
          "INVALID_INPUT",
          "요청 데이터가 올바르지 않습니다.",
          toValidationErrorDetails(parsed.error, body),
        );
      }

      const encoder = new TextEncoder();
      const text = [
        `### 1. 핵심 원리 요약`,
        `${parsed.data.title}(${parsed.data.layer})는 ${parsed.data.pillar} 영역의 합성 예시 이론 초안입니다.`,
        ``,
        `### 2. 핵심 의사결정 기준(경계선) 해석`,
        `- 기준: ${parsed.data.decisionBoundary}`,
        ``,
        `### 3. 주요 트레이드오프 · 안티패턴`,
        `- 과도한 추상화 또는 변경 경계 누락을 주의합니다.`,
      ].join("\n");

      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: "content", delta: text })}\n\n`),
          );
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done" })}\n\n`));
          controller.close();
        },
      });
      return new HttpResponse(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }),
  ];
}
