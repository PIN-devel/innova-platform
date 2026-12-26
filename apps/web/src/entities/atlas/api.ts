import {
  aiChatStreamEventSchema,
  apiErrorResponseSchema,
  atlasCreateCustomNodeRequestSchema,
  atlasCreateCustomNodeResponseSchema,
  atlasCreateEdgeRequestSchema,
  atlasDeleteEdgeResponseSchema,
  atlasDeleteNodeResponseSchema,
  atlasGraphEdgeSchema,
  atlasGraphNodeSchema,
  atlasGraphResponseSchema,
  atlasUpsertNodeRequestSchema,
  type AiChatStreamEvent,
  type ApiErrorCode,
  type AtlasAiFillNodeRequest,
  type AtlasCreateCustomNodeRequest,
  type AtlasCreateCustomNodeResponse,
  type AtlasCreateEdgeRequest,
  type AtlasDeleteEdgeResponse,
  type AtlasDeleteNodeResponse,
  type AtlasGraphEdge,
  type AtlasGraphNode,
  type AtlasGraphResponse,
  type AtlasUpsertNodeRequest,
} from "@innova/contracts";
import { apiClient, resolveApiUrl } from "@/shared/api/client";

export class AtlasAiStreamError extends Error {
  readonly status: number;
  readonly code?: ApiErrorCode;
  readonly retryAfterMs?: number;

  constructor(message: string, status: number, code?: ApiErrorCode, retryAfterMs?: number) {
    super(message);
    this.name = "AtlasAiStreamError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

function atlasHeaders(ownerId: string, mutation = false): HeadersInit {
  return {
    "X-Expected-User": ownerId,
    ...(mutation ? { "X-Atlas-Request": "1" } : {}),
  };
}

export async function fetchAtlasGraph(
  ownerId: string,
  signal?: AbortSignal,
): Promise<AtlasGraphResponse> {
  const data = await apiClient.get<unknown>("/atlas/graph", {
    signal,
    cache: "no-store",
    headers: atlasHeaders(ownerId),
  });
  return atlasGraphResponseSchema.parse(data);
}

export async function createAtlasNode(
  ownerId: string,
  input: AtlasCreateCustomNodeRequest,
  signal?: AbortSignal,
): Promise<AtlasCreateCustomNodeResponse> {
  const body = atlasCreateCustomNodeRequestSchema.parse(input);
  const data = await apiClient.post<unknown>("/atlas/nodes", body, {
    signal,
    cache: "no-store",
    headers: atlasHeaders(ownerId, true),
  });
  return atlasCreateCustomNodeResponseSchema.parse(data);
}

export async function upsertAtlasNode(
  ownerId: string,
  nodeId: string,
  input: AtlasUpsertNodeRequest,
  signal?: AbortSignal,
): Promise<AtlasGraphNode> {
  const body = atlasUpsertNodeRequestSchema.parse(input);
  const data = await apiClient.put<unknown>(`/atlas/nodes/${encodeURIComponent(nodeId)}`, body, {
    signal,
    cache: "no-store",
    headers: atlasHeaders(ownerId, true),
  });
  return atlasGraphNodeSchema.parse(data);
}

export async function deleteAtlasNode(
  ownerId: string,
  nodeId: string,
  signal?: AbortSignal,
): Promise<AtlasDeleteNodeResponse> {
  const data = await apiClient.delete<unknown>(`/atlas/nodes/${encodeURIComponent(nodeId)}`, {
    signal,
    cache: "no-store",
    headers: atlasHeaders(ownerId, true),
  });
  return atlasDeleteNodeResponseSchema.parse(data);
}

export async function createAtlasEdge(
  ownerId: string,
  input: AtlasCreateEdgeRequest,
  signal?: AbortSignal,
): Promise<AtlasGraphEdge> {
  const body = atlasCreateEdgeRequestSchema.parse(input);
  const data = await apiClient.post<unknown>("/atlas/edges", body, {
    signal,
    cache: "no-store",
    headers: atlasHeaders(ownerId, true),
  });
  return atlasGraphEdgeSchema.parse(data);
}

export async function deleteAtlasEdge(
  ownerId: string,
  edgeId: string,
  signal?: AbortSignal,
): Promise<AtlasDeleteEdgeResponse> {
  const data = await apiClient.delete<unknown>(`/atlas/edges/${encodeURIComponent(edgeId)}`, {
    signal,
    cache: "no-store",
    headers: atlasHeaders(ownerId, true),
  });
  return atlasDeleteEdgeResponseSchema.parse(data);
}

export interface StreamAtlasFillNodeOptions {
  input: AtlasAiFillNodeRequest;
  signal?: AbortSignal;
  onEvent: (event: AiChatStreamEvent) => void;
}

export async function streamAtlasFillNode({
  input,
  signal,
  onEvent,
}: StreamAtlasFillNodeOptions): Promise<void> {
  const response = await fetch(resolveApiUrl("/ai/atlas/fill-node/stream"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    credentials: "include",
    cache: "no-store",
    body: JSON.stringify(input),
    signal,
  });

  if (!response.ok) {
    const retryAfterMsHeader = response.headers.get("retry-after-ms");
    const retryAfterSecHeader = response.headers.get("retry-after");
    let retryAfterMs: number | undefined;
    if (retryAfterMsHeader && !Number.isNaN(Number(retryAfterMsHeader))) {
      retryAfterMs = Number(retryAfterMsHeader);
    } else if (retryAfterSecHeader && !Number.isNaN(Number(retryAfterSecHeader))) {
      retryAfterMs = Number(retryAfterSecHeader) * 1_000;
    }

    let errorData: unknown;
    try {
      const rawText = await response.text();
      if (rawText) {
        try {
          errorData = JSON.parse(rawText);
        } catch {
          errorData = rawText;
        }
      }
    } catch {
      errorData = undefined;
    }

    const parsed = apiErrorResponseSchema.safeParse(errorData);
    const code = parsed.success ? parsed.data.error.code : undefined;
    let message = parsed.success ? parsed.data.error.message : undefined;
    if (!message) {
      if (response.status === 429) {
        const seconds = retryAfterMs ? Math.ceil(retryAfterMs / 1_000) : 1;
        message = `AI 요청 한도(1 RPS)를 초과했습니다. ${seconds}초 후 다시 시도해 주세요.`;
      } else if (response.status === 401) {
        message = "로그인이 필요합니다.";
      } else if (response.status === 403) {
        message = "AI 이론 초안 채우기는 승인된 관리자 전용 기능입니다.";
      } else {
        message = `AI 응답 오류가 발생했습니다 (${response.status}).`;
      }
    }
    throw new AtlasAiStreamError(message, response.status, code, retryAfterMs);
  }

  if (!response.body) {
    throw new AtlasAiStreamError("스트리밍 응답 본문이 비어 있습니다.", response.status);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let sawDone = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return false;
    const payload = line.slice(5).trim();
    try {
      const parsedEvent = aiChatStreamEventSchema.safeParse(JSON.parse(payload));
      if (parsedEvent.success) {
        const event = parsedEvent.data;
        if (event.type === "error") {
          throw new AtlasAiStreamError(event.message, 500, event.code, event.retryAfterMs);
        }
        onEvent(event);
        if (event.type === "done") {
          sawDone = true;
          return true;
        }
      }
    } catch (err) {
      if (err instanceof AtlasAiStreamError) throw err;
    }
    return false;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        if (processLine(rawLine)) return;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const rawLine of buffer.split("\n")) {
        if (processLine(rawLine)) return;
      }
    }
    if (!sawDone && !signal?.aborted) {
      throw new AtlasAiStreamError(
        "스트리밍 응답이 완료되기 전에 연결이 끊어졌습니다. 다시 시도해 주세요.",
        502,
      );
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
