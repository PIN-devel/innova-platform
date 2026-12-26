import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { List, Network, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import {
  ATLAS_CROSS_CUTTING_TAG_MAP,
  ATLAS_LAYERS,
  type AtlasGraphEdge,
  type AtlasGraphNode,
  type AtlasLayer,
} from "@innova/contracts";
import { Button } from "@/shared/ui/button";
import { cn } from "cn";

interface SimNode extends SimulationNodeDatum {
  id: string;
  layer: AtlasLayer;
  node: AtlasGraphNode;
  x: number;
  y: number;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  edge: AtlasGraphEdge;
}

const WIDTH = 960;
const HEIGHT = 660;

const LAYER_TARGET_Y: Record<AtlasLayer, number> = {
  L1: 115,
  L2: 330,
  L3: 555,
};

const LAYER_BADGE_CLASS: Record<AtlasLayer, string> = {
  L1: "bg-accent text-accent-foreground border-primary/25",
  L2: "bg-secondary text-secondary-foreground border-border",
  L3: "bg-muted text-muted-foreground border-border",
};

const STATUS_LABEL: Record<AtlasGraphNode["status"], string> = {
  empty: "뼈대 공백",
  theory_ready: "이론 정리됨",
  defended: "실무 디펜스 완료",
};

export function AtlasStatusBadge({ status }: { status: AtlasGraphNode["status"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
        status === "empty" && "border-dashed border-border bg-background text-muted-foreground",
        status === "theory_ready" && "border-primary/40 bg-accent text-accent-foreground",
        status === "defended" && "border-success-border bg-success text-success-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block size-2 rounded-full",
          status === "empty" && "border border-dashed border-muted-foreground bg-transparent",
          status === "theory_ready" && "bg-primary",
          status === "defended" && "bg-success-foreground",
        )}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function computeInitialLayout(
  nodes: readonly AtlasGraphNode[],
  edges: readonly AtlasGraphEdge[],
): Map<string, { x: number; y: number }> {
  const byLayer: Record<AtlasLayer, AtlasGraphNode[]> = { L1: [], L2: [], L3: [] };
  for (const node of nodes) {
    byLayer[node.layer].push(node);
  }

  const simNodes: SimNode[] = nodes.map((node) => {
    const list = byLayer[node.layer];
    const index = Math.max(
      0,
      list.findIndex((item) => item.id === node.id),
    );
    const cols = Math.min(Math.max(list.length, 1), node.layer === "L2" ? 6 : 7);
    const col = index % cols;
    const row = Math.floor(index / cols);
    const rowCount = Math.ceil(list.length / cols);
    const xSpacing = (WIDTH - 140) / Math.max(cols - 1, 1);
    const jitter = ((hashSeed(node.id) % 21) - 10) * 1.4;
    const x = list.length === 1 ? WIDTH / 2 : 70 + col * xSpacing + jitter;
    const yOffset = (row - (rowCount - 1) / 2) * 86;
    const y = LAYER_TARGET_Y[node.layer] + yOffset;
    return { id: node.id, layer: node.layer, node, x, y };
  });

  const nodeMap = new Map(simNodes.map((n) => [n.id, n]));
  const simLinks: SimLink[] = [];
  for (const edge of edges) {
    const source = nodeMap.get(edge.sourceNodeId);
    const target = nodeMap.get(edge.targetNodeId);
    if (source && target) {
      simLinks.push({ source, target, edge });
    }
  }

  const simulation = forceSimulation(simNodes)
    .force(
      "link",
      forceLink<SimNode, SimLink>(simLinks)
        .id((d) => d.id)
        .distance((link) => (link.edge.isCanonical ? 135 : 90))
        .strength((link) => (link.edge.isCanonical ? 0.14 : 0.32)),
    )
    .force("charge", forceManyBody<SimNode>().strength(-230))
    .force("collide", forceCollide<SimNode>(42).iterations(3))
    .force("x", forceX<SimNode>(WIDTH / 2).strength(0.05))
    .force("y", forceY<SimNode>((d) => LAYER_TARGET_Y[d.layer]).strength(0.55))
    .stop();

  for (let i = 0; i < 180; i += 1) {
    simulation.tick();
  }

  const result = new Map<string, { x: number; y: number }>();
  for (const simNode of simNodes) {
    result.set(simNode.id, {
      x: Math.min(WIDTH - 52, Math.max(52, simNode.x)),
      y: Math.min(HEIGHT - 44, Math.max(44, simNode.y)),
    });
  }
  return result;
}

export interface AtlasGraphCanvasProps {
  nodes: readonly AtlasGraphNode[];
  edges: readonly AtlasGraphEdge[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function AtlasGraphCanvas({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
}: AtlasGraphCanvasProps) {
  const [viewMode, setViewMode] = useState<"graph" | "list">(() =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 767px)").matches
      ? "list"
      : "graph",
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [draggedPositions, setDraggedPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const dragStateRef = useRef<{
    type: "pan" | "node";
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const computedPositions = computeInitialLayout(nodes, edges);

  const getPosition = (nodeId: string) =>
    draggedPositions[nodeId] ?? computedPositions.get(nodeId) ?? { x: WIDTH / 2, y: HEIGHT / 2 };

  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const neighborIds = new Set<string>();
  if (activeFocusId) {
    neighborIds.add(activeFocusId);
    for (const edge of edges) {
      if (edge.sourceNodeId === activeFocusId) neighborIds.add(edge.targetNodeId);
      if (edge.targetNodeId === activeFocusId) neighborIds.add(edge.sourceNodeId);
    }
  }

  const toSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const scaleX = WIDTH / Math.max(rect.width, 1);
    const scaleY = HEIGHT / Math.max(rect.height, 1);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  };

  const handleSvgPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if ((event.target as Element).closest("[data-atlas-node='true']")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStateRef.current = {
      type: "pan",
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
  };

  const handleNodePointerDown = (event: PointerEvent<SVGGElement>, nodeId: string) => {
    event.stopPropagation();
    const pos = getPosition(nodeId);
    svgRef.current?.setPointerCapture(event.pointerId);
    dragStateRef.current = {
      type: "node",
      nodeId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
  };

  const handleSvgPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dxPx = event.clientX - drag.startClientX;
    const dyPx = event.clientY - drag.startClientY;
    if (Math.hypot(dxPx, dyPx) > 3) drag.moved = true;

    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const dx = (dxPx * WIDTH) / Math.max(rect.width, 1);
    const dy = (dyPx * HEIGHT) / Math.max(rect.height, 1);

    if (drag.type === "pan") {
      setPan({ x: drag.originX + dx, y: drag.originY + dy });
    } else if (drag.nodeId) {
      const startPt = toSvgCoords(drag.startClientX, drag.startClientY);
      const currPt = toSvgCoords(event.clientX, event.clientY);
      const nextX = drag.originX + (currPt.x - startPt.x) / zoom;
      const nextY = drag.originY + (currPt.y - startPt.y) / zoom;
      setDraggedPositions((prev) => ({
        ...prev,
        [drag.nodeId!]: {
          x: Math.min(WIDTH - 40, Math.max(40, nextX)),
          y: Math.min(HEIGHT - 36, Math.max(36, nextY)),
        },
      }));
    }
  };

  const handleSvgPointerUp = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (drag?.type === "node" && drag.nodeId && !drag.moved) {
      onSelectNode(drag.nodeId);
    }
  };

  const handleNodeKeyDown = (event: KeyboardEvent<SVGGElement>, nodeId: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectNode(nodeId);
    }
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDraggedPositions({});
  };

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  const visibleEdges = edges.filter(
    (e) => nodeIdSet.has(e.sourceNodeId) && nodeIdSet.has(e.targetNodeId),
  );

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">
            노드 {nodes.length} · 연결 {visibleEdges.length}
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-full border border-dashed border-muted-foreground"
            />
            뼈대 공백
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="inline-block size-2.5 rounded-full bg-primary" />
            이론 정리됨
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-full border-2 border-success-foreground bg-success"
            />
            디펜스 완료
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {viewMode === "graph" && (
            <>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="그래프 확대"
                onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
              >
                <ZoomIn className="size-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="그래프 축소"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.2).toFixed(2))))}
              >
                <ZoomOut className="size-4" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="그래프 위치 초기화"
                onClick={resetView}
              >
                <RotateCcw className="size-4" aria-hidden="true" />
              </Button>
            </>
          )}
          <Button
            type="button"
            variant={viewMode === "graph" ? "default" : "outline"}
            size="sm"
            aria-pressed={viewMode === "graph"}
            onClick={() => setViewMode("graph")}
          >
            <Network className="size-4" aria-hidden="true" />
            <span>그래프</span>
          </Button>
          <Button
            type="button"
            variant={viewMode === "list" ? "default" : "outline"}
            size="sm"
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
          >
            <List className="size-4" aria-hidden="true" />
            <span>목록</span>
          </Button>
        </div>
      </div>

      {nodes.length === 0 ? (
        <div className="px-6 py-16 text-center text-sm text-muted-foreground">
          선택한 필터 조건에 맞는 노드가 없습니다. 필터를 완화하거나 초기화해 주세요.
        </div>
      ) : viewMode === "list" ? (
        <div className="grid gap-4 p-4">
          {ATLAS_LAYERS.map((layer) => {
            const layerNodes = nodes.filter((n) => n.layer === layer.id);
            if (layerNodes.length === 0) return null;
            return (
              <section key={layer.id} className="grid gap-2" aria-label={layer.label}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {layer.label} ({layer.subtitle}) · {layerNodes.length}
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {layerNodes.map((node) => {
                    const isSelected = node.id === selectedNodeId;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => onSelectNode(node.id)}
                        className={cn(
                          "touch-target flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors",
                          isSelected
                            ? "border-primary bg-accent/60"
                            : "border-border bg-background hover:border-primary/50",
                        )}
                      >
                        <div className="flex w-full flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground">{node.pillar}</span>
                          <AtlasStatusBadge status={node.status} />
                        </div>
                        <span className="text-sm font-semibold text-foreground">{node.title}</span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {node.decisionBoundary}
                        </span>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {node.tier === "tier2_custom" && (
                            <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
                              세부 개념
                            </span>
                          )}
                          {node.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                            >
                              {ATLAS_CROSS_CUTTING_TAG_MAP.get(tag)?.hashtag ?? tag}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-b-xl bg-background">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="h-[520px] w-full cursor-grab touch-none select-none active:cursor-grabbing lg:h-[620px]"
            role="region"
            aria-label="IT Atlas 3층 지식 네트워크 그래프"
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerCancel={handleSvgPointerUp}
            onWheel={(event) => {
              event.preventDefault();
              const delta = event.deltaY < 0 ? 0.1 : -0.1;
              setZoom((z) => Math.min(2.2, Math.max(0.55, Number((z + delta).toFixed(2)))));
            }}
          >
            <g
              transform={`translate(${pan.x}, ${pan.y}) translate(${WIDTH / 2}, ${HEIGHT / 2}) scale(${zoom}) translate(${-WIDTH / 2}, ${-HEIGHT / 2})`}
            >
              {/* Soft layer bands */}
              <rect
                x={16}
                y={24}
                width={WIDTH - 32}
                height={182}
                rx={16}
                fill="var(--accent)"
                opacity={0.35}
              />
              <rect
                x={16}
                y={222}
                width={WIDTH - 32}
                height={216}
                rx={16}
                fill="var(--secondary)"
                opacity={0.45}
              />
              <rect
                x={16}
                y={454}
                width={WIDTH - 32}
                height={184}
                rx={16}
                fill="var(--muted)"
                opacity={0.55}
              />

              <text x={32} y={46} fontSize={11} fontWeight={700} fill="var(--muted-foreground)">
                L1 · 문제 정의와 접점 (Why &amp; Who)
              </text>
              <text x={32} y={244} fontSize={11} fontWeight={700} fill="var(--muted-foreground)">
                L2 · 기술 코어 (What &amp; How)
              </text>
              <text x={32} y={476} fontSize={11} fontWeight={700} fill="var(--muted-foreground)">
                L3 · 사회-기술 시스템, 조직과 실행 (Where &amp; With Whom)
              </text>

              {/* Edges */}
              {visibleEdges.map((edge) => {
                const source = getPosition(edge.sourceNodeId);
                const target = getPosition(edge.targetNodeId);
                const isConnected =
                  activeFocusId !== null &&
                  (edge.sourceNodeId === activeFocusId || edge.targetNodeId === activeFocusId);
                const dimmed = activeFocusId !== null && !isConnected;
                return (
                  <line
                    key={edge.id}
                    x1={source.x}
                    y1={source.y}
                    x2={target.x}
                    y2={target.y}
                    stroke={
                      isConnected
                        ? "var(--primary)"
                        : edge.isCanonical
                          ? "var(--border)"
                          : "var(--ring)"
                    }
                    strokeWidth={isConnected ? 2.2 : edge.isCanonical ? 1.2 : 1.7}
                    strokeDasharray={edge.relationType === "cross_cutting" ? "5 4" : undefined}
                    opacity={dimmed ? 0.14 : isConnected ? 0.95 : 0.72}
                  />
                );
              })}

              {/* Nodes */}
              {nodes.map((node) => {
                const pos = getPosition(node.id);
                const isSelected = node.id === selectedNodeId;
                const isNeighbor = neighborIds.has(node.id);
                const dimmed = activeFocusId !== null && !isNeighbor;
                const radius = node.tier === "tier1_seed" ? 16 : 11;

                const fillColor =
                  node.status === "defended"
                    ? "var(--success)"
                    : node.status === "theory_ready"
                      ? "var(--primary)"
                      : "var(--card)";
                const strokeColor = isSelected
                  ? "var(--ring)"
                  : node.status === "defended"
                    ? "var(--success-foreground)"
                    : node.status === "theory_ready"
                      ? "var(--primary)"
                      : "var(--muted-foreground)";

                return (
                  <g
                    key={node.id}
                    data-atlas-node="true"
                    transform={`translate(${pos.x}, ${pos.y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${node.layer} ${node.title} (${STATUS_LABEL[node.status]})`}
                    aria-pressed={isSelected}
                    className="cursor-pointer outline-none"
                    opacity={dimmed ? 0.25 : 1}
                    onPointerDown={(event) => handleNodePointerDown(event, node.id)}
                    onPointerEnter={() => setHoveredNodeId(node.id)}
                    onPointerLeave={() =>
                      setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                    }
                    onKeyDown={(event) => handleNodeKeyDown(event, node.id)}
                  >
                    {(isSelected || node.status === "defended") && (
                      <circle
                        r={radius + 5}
                        fill="none"
                        stroke={isSelected ? "var(--ring)" : "var(--success-border)"}
                        strokeWidth={isSelected ? 2.5 : 2}
                      />
                    )}
                    <circle
                      r={radius}
                      fill={fillColor}
                      stroke={strokeColor}
                      strokeWidth={node.tier === "tier1_seed" ? 2 : 1.75}
                      strokeDasharray={node.status === "empty" ? "3 2" : undefined}
                    />
                    {node.tier === "tier2_custom" && (
                      <circle
                        r={3.5}
                        fill={
                          node.status === "theory_ready"
                            ? "var(--primary-foreground)"
                            : "var(--primary)"
                        }
                      />
                    )}
                    <text
                      y={radius + 14}
                      textAnchor="middle"
                      fontSize={node.tier === "tier1_seed" ? 11 : 10}
                      fontWeight={isSelected ? 700 : 500}
                      fill="var(--foreground)"
                    >
                      {node.title.length > 15 ? `${node.title.slice(0, 14)}…` : node.title}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card/80 px-4 py-2 text-xs text-muted-foreground">
            <span>
              노드를 드래그해 배치하거나 클릭해 상세를 확인하세요. 휠/버튼으로 확대·축소할 수
              있습니다.
            </span>
            <span className="flex flex-wrap gap-1.5">
              {ATLAS_LAYERS.map((layer) => (
                <span
                  key={layer.id}
                  className={cn(
                    "rounded border px-1.5 py-0.5 font-medium",
                    LAYER_BADGE_CLASS[layer.id],
                  )}
                >
                  {layer.id}
                </span>
              ))}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
