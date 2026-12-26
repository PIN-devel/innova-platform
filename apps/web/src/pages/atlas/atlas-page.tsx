import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ATLAS_CROSS_CUTTING_TAGS,
  ATLAS_LAYERS,
  type AtlasCrossCuttingTag,
  type AtlasEdgeRelation,
  type AtlasLayer,
  type AtlasNodeStatus,
} from "@innova/contracts";
import { atlasGraphQuery } from "@/entities/atlas/queries";
import { useCurrentUser, useSessionScope } from "@/features/auth/hooks";
import { AtlasGraphCanvas } from "@/features/atlas/atlas-graph-canvas";
import { AtlasNodeInspector } from "@/features/atlas/atlas-node-inspector";
import {
  addAtlasEdgeCommand,
  addCustomAtlasNodeCommand,
  removeAtlasEdgeCommand,
  removeCustomAtlasNodeCommand,
  saveAtlasNodeCommand,
} from "@/features/atlas/commands";
import { useRouteRefresh } from "@/shared/lib/router-query/use-route-refresh";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { ErrorState } from "@/shared/ui/error-state";
import { Input } from "@/shared/ui/input";
import { PageHeader } from "@/shared/ui/page-header";
import { AtlasLoading } from "./atlas-loading";
import { cn } from "cn";

export default function AtlasPage() {
  const client = useQueryClient();
  const currentUser = useCurrentUser();
  const { epoch } = useSessionScope();
  const ownerId = currentUser.data!.id;
  const isAdmin =
    currentUser.data?.role === "admin" && currentUser.data.approvalStatus === "approved";

  const queryOptions = atlasGraphQuery(ownerId, epoch);
  const { data, isPending, isFetching, isError } = useQuery({
    ...queryOptions,
    enabled: false,
  });
  const refresh = useRouteRefresh([queryOptions.queryKey]);

  const [layerFilter, setLayerFilter] = useState<AtlasLayer | "all">("all");
  const [tagFilter, setTagFilter] = useState<AtlasCrossCuttingTag | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const nodes = data?.nodes ?? [];
  const query = search.trim().toLowerCase();
  const filteredNodes = nodes.filter((node) => {
    if (layerFilter !== "all" && node.layer !== layerFilter) return false;
    if (tagFilter !== "all" && !node.tags.includes(tagFilter)) return false;
    if (!query) return true;
    return (
      node.title.toLowerCase().includes(query) ||
      node.pillar.toLowerCase().includes(query) ||
      node.decisionBoundary.toLowerCase().includes(query) ||
      node.keywords.some((kw) => kw.toLowerCase().includes(query))
    );
  });

  const selectedNode =
    (selectedNodeId ? nodes.find((node) => node.id === selectedNodeId) : undefined) ??
    filteredNodes[0] ??
    nodes[0] ??
    null;

  const summary = {
    total: nodes.length,
    empty: nodes.filter((n) => n.status === "empty").length,
    theoryReady: nodes.filter((n) => n.status === "theory_ready").length,
    defended: nodes.filter((n) => n.status === "defended").length,
  };

  if (isPending && !data) {
    return <AtlasLoading />;
  }

  if (isError && !data) {
    return (
      <ErrorState
        title="지식 지도를 불러오지 못했습니다"
        description="네트워크 연결이나 서버 상태를 확인한 뒤 다시 시도해 주세요."
        action={<Button onClick={() => void refresh()}>다시 시도</Button>}
      />
    );
  }

  const runAction = async <T,>(task: (signal: AbortSignal) => Promise<T>) => {
    setIsMutating(true);
    setActionError(null);
    const controller = new AbortController();
    try {
      return await task(controller.signal);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "요청을 처리하지 못했습니다. 다시 시도해 주세요.";
      setActionError(message);
      throw error;
    } finally {
      setIsMutating(false);
    }
  };

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="IT Atlas · Slice 1"
        title="현대 IT Engineering 지식 지도"
        description="3층(L1~L3) 28개 표준 토픽과 6개 횡단 관심사 축으로 지식의 연결과 빈틈을 탐색하고, 이론 공백을 채워 나갑니다."
      />

      {isFetching && data && (
        <p role="status" className="text-xs text-muted-foreground">
          지식 지도 갱신 중…
        </p>
      )}
      {isError && data && (
        <Alert variant="warning">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>최신 조회에 실패해 마지막 조회 결과를 표시합니다.</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
              다시 시도
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Filter & Summary Bar */}
      <div className="grid gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="계층 필터">
            <button
              type="button"
              aria-pressed={layerFilter === "all"}
              onClick={() => setLayerFilter("all")}
              className={cn(
                "touch-target rounded-lg border px-3 text-xs font-semibold transition-colors",
                layerFilter === "all"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-foreground hover:bg-muted",
              )}
            >
              전체 계층 ({summary.total})
            </button>
            {ATLAS_LAYERS.map((layer) => (
              <button
                key={layer.id}
                type="button"
                aria-pressed={layerFilter === layer.id}
                onClick={() => setLayerFilter(layer.id)}
                className={cn(
                  "touch-target rounded-lg border px-3 text-xs font-semibold transition-colors",
                  layerFilter === layer.id
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-background text-foreground hover:bg-muted",
                )}
              >
                {layer.id} · {layer.subtitle}
              </button>
            ))}
          </div>

          <Input
            type="search"
            aria-label="토픽 및 키워드 검색"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="토픽·키워드·의사결정 기준 검색"
            className="w-full sm:w-64"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="횡단 태그 필터"
          >
            <button
              type="button"
              aria-pressed={tagFilter === "all"}
              onClick={() => setTagFilter("all")}
              className={cn(
                "touch-target rounded-full border px-3 text-xs font-medium transition-colors",
                tagFilter === "all"
                  ? "border-primary bg-accent text-accent-foreground"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              모든 태그
            </button>
            {ATLAS_CROSS_CUTTING_TAGS.map((tag) => (
              <button
                key={tag.id}
                type="button"
                aria-pressed={tagFilter === tag.id}
                onClick={() => setTagFilter(tag.id)}
                title={tag.perspective}
                className={cn(
                  "touch-target rounded-full border px-3 text-xs font-medium transition-colors",
                  tagFilter === tag.id
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {tag.hashtag}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>공백 {summary.empty}</span>
            <span>정리됨 {summary.theoryReady}</span>
            <span>디펜스 완료 {summary.defended}</span>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <AtlasGraphCanvas
          nodes={filteredNodes}
          edges={data!.edges}
          selectedNodeId={selectedNode?.id ?? null}
          onSelectNode={(nodeId) => {
            setSelectedNodeId(nodeId);
            setActionError(null);
          }}
        />
        <AtlasNodeInspector
          node={selectedNode}
          allNodes={data!.nodes}
          allEdges={data!.edges}
          isAdmin={isAdmin}
          isBusy={isMutating}
          errorMessage={actionError}
          onSelectNode={(nodeId) => {
            setSelectedNodeId(nodeId);
            setActionError(null);
          }}
          onSaveNode={async (
            nodeId,
            payload: {
              title?: string;
              decisionBoundary?: string;
              theorySummary: string | null;
              theorySource: "manual" | "ai_confirmed" | null;
              status: AtlasNodeStatus;
              expectedRevision: number;
            },
          ) => {
            await runAction((signal) =>
              saveAtlasNodeCommand(client, ownerId, epoch, nodeId, payload, signal),
            );
          }}
          onCreateChildNode={async (payload: {
            parentTopicId: string;
            title: string;
            keywords: string[];
            decisionBoundary: string;
            tags: AtlasCrossCuttingTag[];
            theorySummary: string | null;
          }) => {
            const created = await runAction((signal) =>
              addCustomAtlasNodeCommand(
                client,
                ownerId,
                epoch,
                { ...payload, references: [] },
                signal,
              ),
            );
            setSelectedNodeId(created.node.id);
          }}
          onDeleteCustomNode={async (nodeId) => {
            const fallbackId = selectedNode?.parentTopicId ?? null;
            await runAction((signal) =>
              removeCustomAtlasNodeCommand(client, ownerId, epoch, nodeId, signal),
            );
            setSelectedNodeId(fallbackId);
          }}
          onCreateEdge={async (payload: {
            sourceNodeId: string;
            targetNodeId: string;
            relationType: AtlasEdgeRelation;
            tag: AtlasCrossCuttingTag | null;
            note: string | null;
          }) => {
            await runAction((signal) =>
              addAtlasEdgeCommand(client, ownerId, epoch, payload, signal),
            );
          }}
          onDeleteEdge={async (edgeId) => {
            await runAction((signal) =>
              removeAtlasEdgeCommand(client, ownerId, epoch, edgeId, signal),
            );
          }}
        />
      </div>
    </div>
  );
}
