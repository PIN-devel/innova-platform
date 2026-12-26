import { useEffect, useState, type FormEvent } from "react";
import { Sparkles, Square, Trash2, Link2, Plus } from "lucide-react";
import {
  ATLAS_CROSS_CUTTING_TAGS,
  ATLAS_CROSS_CUTTING_TAG_MAP,
  type AtlasCrossCuttingTag,
  type AtlasEdgeRelation,
  type AtlasGraphEdge,
  type AtlasGraphNode,
  type AtlasNodeStatus,
} from "@innova/contracts";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { AtlasStatusBadge } from "./atlas-graph-canvas";
import { useAtlasAiDraft } from "./use-atlas-ai-draft";

const RELATION_LABEL: Record<AtlasEdgeRelation, string> = {
  prerequisite: "선행 개념",
  related: "연관 개념",
  tradeoff: "트레이드오프",
  applies_to: "실무 적용",
  cross_cutting: "계층 관통",
};

export interface AtlasNodeInspectorProps {
  node: AtlasGraphNode | null;
  allNodes: readonly AtlasGraphNode[];
  allEdges: readonly AtlasGraphEdge[];
  isAdmin: boolean;
  isBusy: boolean;
  errorMessage: string | null;
  onSelectNode: (nodeId: string) => void;
  onSaveNode: (
    nodeId: string,
    payload: {
      title?: string;
      decisionBoundary?: string;
      theorySummary: string | null;
      theorySource: "manual" | "ai_confirmed" | null;
      status: AtlasNodeStatus;
      expectedRevision: number;
    },
  ) => Promise<void>;
  onCreateChildNode: (payload: {
    parentTopicId: string;
    title: string;
    keywords: string[];
    decisionBoundary: string;
    tags: AtlasCrossCuttingTag[];
    theorySummary: string | null;
  }) => Promise<void>;
  onDeleteCustomNode: (nodeId: string) => Promise<void>;
  onCreateEdge: (payload: {
    sourceNodeId: string;
    targetNodeId: string;
    relationType: AtlasEdgeRelation;
    tag: AtlasCrossCuttingTag | null;
    note: string | null;
  }) => Promise<void>;
  onDeleteEdge: (edgeId: string) => Promise<void>;
}

export function AtlasNodeInspector({
  node,
  allNodes,
  allEdges,
  isAdmin,
  isBusy,
  errorMessage,
  onSelectNode,
  onSaveNode,
  onCreateChildNode,
  onDeleteCustomNode,
  onCreateEdge,
  onDeleteEdge,
}: AtlasNodeInspectorProps) {
  const aiDraft = useAtlasAiDraft();
  const [summaryDraft, setSummaryDraft] = useState("");
  const [statusDraft, setStatusDraft] = useState<AtlasNodeStatus>("empty");
  const [theorySourceDraft, setTheorySourceDraft] = useState<"manual" | "ai_confirmed" | null>(
    null,
  );
  const [focusQuestion, setFocusQuestion] = useState("");
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Child node form
  const [showAddChild, setShowAddChild] = useState(false);
  const [childTitle, setChildTitle] = useState("");
  const [childBoundary, setChildBoundary] = useState("");
  const [childKeywords, setChildKeywords] = useState("");
  const [childTags, setChildTags] = useState<AtlasCrossCuttingTag[]>([]);

  // Custom edge form
  const [showAddEdge, setShowAddEdge] = useState(false);
  const [edgeTargetId, setEdgeTargetId] = useState("");
  const [edgeRelation, setEdgeRelation] = useState<AtlasEdgeRelation>("related");
  const [edgeTag, setEdgeTag] = useState<AtlasCrossCuttingTag | "">("");
  const [edgeNote, setEdgeNote] = useState("");

  useEffect(() => {
    aiDraft.reset();
    setSaveNotice(null);
    setFocusQuestion("");
    setShowAddChild(false);
    setShowAddEdge(false);
    if (node) {
      setSummaryDraft(node.theorySummary ?? "");
      setStatusDraft(node.status);
      setTheorySourceDraft(node.theorySource);
    } else {
      setSummaryDraft("");
      setStatusDraft("empty");
      setTheorySourceDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset editor strictly when selected node or revision changes
  }, [node?.id, node?.revision]);

  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));

  const connectedEdges = node
    ? allEdges.filter((e) => e.sourceNodeId === node.id || e.targetNodeId === node.id)
    : [];

  const edgeTargetOptions = node ? allNodes.filter((n) => n.id !== node.id) : [];

  if (!node) {
    return (
      <Card className="h-fit">
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          그래프 또는 목록에서 노드를 선택하면 핵심 의사결정 기준과 이론을 정리하고 세부 개념을
          확장할 수 있습니다.
        </CardContent>
      </Card>
    );
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setSaveNotice(null);
    const trimmed = summaryDraft.trim();
    const nextSummary = trimmed.length > 0 ? trimmed : null;
    const nextStatus: AtlasNodeStatus =
      nextSummary === null ? "empty" : statusDraft === "empty" ? "theory_ready" : statusDraft;
    const nextSource = nextSummary === null ? null : (theorySourceDraft ?? "manual");

    await onSaveNode(node.id, {
      theorySummary: nextSummary,
      theorySource: nextSource,
      status: nextStatus,
      expectedRevision: node.revision,
    });
    setSaveNotice("저장되었습니다.");
  };

  const handleGenerateAiDraft = async () => {
    setSaveNotice(null);
    const generated = await aiDraft.generate({
      nodeId: node.id,
      layer: node.layer,
      pillar: node.pillar,
      title: node.title,
      keywords: node.keywords,
      decisionBoundary: node.decisionBoundary,
      tags: node.tags,
      existingSummary: summaryDraft.trim() || null,
      focusQuestion: focusQuestion.trim() || undefined,
      reasoningEffort: "low",
    });
    if (generated.trim().length > 0) {
      setSummaryDraft(generated);
      setTheorySourceDraft("ai_confirmed");
      if (statusDraft === "empty") setStatusDraft("theory_ready");
    }
  };

  const handleCreateChild = async (event: FormEvent) => {
    event.preventDefault();
    if (!childTitle.trim() || !childBoundary.trim()) return;
    const parentTopicId = node.tier === "tier1_seed" ? node.id : (node.parentTopicId ?? node.id);
    const keywords = childKeywords
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    await onCreateChildNode({
      parentTopicId,
      title: childTitle.trim(),
      keywords,
      decisionBoundary: childBoundary.trim(),
      tags: childTags.length > 0 ? childTags : [...node.tags],
      theorySummary: null,
    });
    setChildTitle("");
    setChildBoundary("");
    setChildKeywords("");
    setChildTags([]);
    setShowAddChild(false);
  };

  const handleCreateEdge = async (event: FormEvent) => {
    event.preventDefault();
    if (!edgeTargetId) return;
    await onCreateEdge({
      sourceNodeId: node.id,
      targetNodeId: edgeTargetId,
      relationType: edgeRelation,
      tag: edgeTag === "" ? null : edgeTag,
      note: edgeNote.trim() || null,
    });
    setEdgeTargetId("");
    setEdgeTag("");
    setEdgeNote("");
    setShowAddEdge(false);
  };

  return (
    <Card className="flex h-fit min-w-0 flex-col gap-0">
      <CardHeader className="border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded border border-border bg-secondary px-2 py-0.5 text-xs font-semibold text-secondary-foreground">
              {node.layer}
            </span>
            <span className="text-xs text-muted-foreground">{node.pillar}</span>
          </div>
          <AtlasStatusBadge status={node.status} />
        </div>
        <CardTitle className="pt-1 text-lg">{node.title}</CardTitle>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {node.tier === "tier2_custom" && (
            <span className="rounded bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
              Tier 2 개인 세부 개념
            </span>
          )}
          {node.tags.map((tag) => (
            <span key={tag} className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {ATLAS_CROSS_CUTTING_TAG_MAP.get(tag)?.hashtag ?? tag}
            </span>
          ))}
        </div>
      </CardHeader>

      <CardContent className="grid min-w-0 gap-5 pt-4">
        {errorMessage && (
          <Alert variant="destructive">
            <AlertTitle>처리 실패</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        <div className="rounded-lg border border-primary/25 bg-accent/50 p-3">
          <p className="type-meta uppercase text-primary">핵심 의사결정 기준 (경계선)</p>
          <p className="mt-1 text-sm font-medium leading-relaxed text-foreground">
            {node.decisionBoundary}
          </p>
        </div>

        {node.keywords.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-muted-foreground">세부 개념 · 키워드</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {node.keywords.map((keyword) => (
                <span
                  key={keyword}
                  className="rounded-md border border-border bg-background px-2 py-0.5 text-xs text-foreground"
                >
                  {keyword}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* AI Fill Node Section (Admin Only) */}
        {isAdmin && (
          <section className="grid gap-3 rounded-lg border border-border bg-secondary/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Sparkles className="size-4 text-primary" aria-hidden="true" />
                <span>AI 이론 공백 채우기</span>
              </div>
              <span className="rounded bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                Admin · K-EXAONE 2.5
              </span>
            </div>

            <Alert variant="warning">
              <AlertDescription className="text-xs">
                회사 코드, 내부 시스템명, 고객 데이터, 비공개 교재 원문은 입력하지 말고 추상화된
                설계/학습 질문만 입력하세요.
              </AlertDescription>
            </Alert>

            <div className="grid gap-1.5">
              <Label htmlFor="atlas-ai-focus" className="text-xs">
                보강 초점 질문 (선택)
              </Label>
              <Input
                id="atlas-ai-focus"
                value={focusQuestion}
                onChange={(event) => setFocusQuestion(event.target.value)}
                placeholder="예: 운영 중 무중단 변경 시 트레이드오프 중심"
                disabled={aiDraft.status === "streaming"}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              {aiDraft.status === "streaming" ? (
                <Button type="button" variant="outline" size="sm" onClick={aiDraft.stop}>
                  <Square className="size-3.5" aria-hidden="true" />
                  <span>생성 중지</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={aiDraft.isCoolingDown || isBusy}
                  onClick={() => void handleGenerateAiDraft()}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>{aiDraft.isCoolingDown ? "잠시 대기 중…" : "AI로 이론 초안 채우기"}</span>
                </Button>
              )}
              {aiDraft.status === "streaming" && (
                <span role="status" className="self-center text-xs text-muted-foreground">
                  초안 생성 중…
                </span>
              )}
            </div>

            {aiDraft.status === "error" && aiDraft.errorMessage && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">{aiDraft.errorMessage}</AlertDescription>
              </Alert>
            )}
          </section>
        )}

        {/* Theory Summary Editor */}
        <form onSubmit={(event) => void handleSave(event)} className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="atlas-theory-summary" className="text-sm font-semibold">
              이론 정리 (Markdown)
            </Label>
            <select
              aria-label="노드 학습 상태"
              value={statusDraft}
              onChange={(event) => setStatusDraft(event.target.value as AtlasNodeStatus)}
              className="rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
            >
              <option value="empty">뼈대 공백</option>
              <option value="theory_ready">이론 정리됨</option>
              <option value="defended">실무 디펜스 완료</option>
            </select>
          </div>
          <textarea
            id="atlas-theory-summary"
            value={summaryDraft}
            onChange={(event) => {
              setSummaryDraft(event.target.value);
              if (theorySourceDraft === null) setTheorySourceDraft("manual");
              setSaveNotice(null);
            }}
            rows={8}
            placeholder="핵심 원리, 의사결정 기준, 트레이드오프, 참고 IT 도서 키워드를 정리해 보세요."
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {theorySourceDraft === "ai_confirmed"
                ? "출처: AI 초안 검토·수정"
                : theorySourceDraft === "manual"
                  ? "출처: 직접 작성"
                  : "미작성"}
              {" · "}rev.{node.revision}
            </span>
            <Button type="submit" size="sm" disabled={isBusy || aiDraft.status === "streaming"}>
              {theorySourceDraft === "ai_confirmed" ? "초안 확정 저장" : "이론 저장"}
            </Button>
          </div>
          {saveNotice && (
            <p role="status" className="text-xs font-medium text-success-foreground">
              {saveNotice}
            </p>
          )}
        </form>

        {/* Connected Nodes */}
        <section className="grid min-w-0 gap-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              연결된 노드 ({connectedEdges.length})
            </h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowAddEdge((open) => !open)}
            >
              <Link2 className="size-3.5" aria-hidden="true" />
              <span>연결 추가</span>
            </Button>
          </div>

          {showAddEdge && (
            <form
              onSubmit={(event) => void handleCreateEdge(event)}
              className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3"
            >
              <Label htmlFor="atlas-edge-target" className="text-xs">
                대상 노드
              </Label>
              <select
                id="atlas-edge-target"
                value={edgeTargetId}
                onChange={(event) => setEdgeTargetId(event.target.value)}
                required
                className="w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
              >
                <option value="">노드를 선택하세요</option>
                {edgeTargetOptions.map((target) => (
                  <option key={target.id} value={target.id}>
                    [{target.layer}] {target.title}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="관계 유형"
                  value={edgeRelation}
                  onChange={(event) => setEdgeRelation(event.target.value as AtlasEdgeRelation)}
                  className="w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                >
                  {Object.entries(RELATION_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="횡단 관심사 태그"
                  value={edgeTag}
                  onChange={(event) => setEdgeTag(event.target.value as AtlasCrossCuttingTag | "")}
                  className="w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="">태그 없음</option>
                  {ATLAS_CROSS_CUTTING_TAGS.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.hashtag}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                aria-label="연결 메모"
                value={edgeNote}
                onChange={(event) => setEdgeNote(event.target.value)}
                placeholder="연결 이유 한 줄 메모 (선택)"
              />
              <Button type="submit" size="sm" disabled={isBusy || !edgeTargetId}>
                관계선 저장
              </Button>
            </form>
          )}

          <div className="grid min-w-0 gap-1.5">
            {connectedEdges.map((edge) => {
              const otherId = edge.sourceNodeId === node.id ? edge.targetNodeId : edge.sourceNodeId;
              const other = nodeMap.get(otherId);
              if (!other) return null;
              return (
                <div
                  key={edge.id}
                  className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(other.id)}
                    className="touch-target flex min-w-0 flex-1 flex-col items-start overflow-hidden text-left"
                  >
                    <span className="w-full truncate text-xs font-medium text-foreground">
                      [{other.layer}] {other.title}
                    </span>
                    <span className="w-full truncate text-[11px] text-muted-foreground">
                      {RELATION_LABEL[edge.relationType]}
                      {edge.tag ? ` · ${ATLAS_CROSS_CUTTING_TAG_MAP.get(edge.tag)?.hashtag}` : ""}
                      {edge.note ? ` — ${edge.note}` : ""}
                    </span>
                  </button>
                  {!edge.isCanonical && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${other.title} 연결 삭제`}
                      disabled={isBusy}
                      onClick={() => void onDeleteEdge(edge.id)}
                    >
                      <Trash2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Tier 2 Child Node Creation & Deletion */}
        <section className="grid min-w-0 gap-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowAddChild((open) => !open)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>세부 개념 노드 추가</span>
            </Button>

            {node.tier === "tier2_custom" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={isBusy}
                onClick={() => void onDeleteCustomNode(node.id)}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>노드 삭제</span>
              </Button>
            )}
          </div>

          {showAddChild && (
            <form
              onSubmit={(event) => void handleCreateChild(event)}
              className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3"
            >
              <p className="text-xs text-muted-foreground">
                IT 도서·실무·세미나에서 다룬 세부 개념을 Tier 2 노드로 추가합니다.
              </p>
              <div className="grid gap-1">
                <Label htmlFor="atlas-child-title" className="text-xs">
                  세부 개념 이름
                </Label>
                <Input
                  id="atlas-child-title"
                  value={childTitle}
                  onChange={(event) => setChildTitle(event.target.value)}
                  placeholder="예: DDD Aggregate"
                  required
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="atlas-child-boundary" className="text-xs">
                  핵심 의사결정 기준
                </Label>
                <Input
                  id="atlas-child-boundary"
                  value={childBoundary}
                  onChange={(event) => setChildBoundary(event.target.value)}
                  placeholder="예: 트랜잭션 일관성 경계를 어디까지 묶을 것인가?"
                  required
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="atlas-child-keywords" className="text-xs">
                  키워드 (쉼표 구분)
                </Label>
                <Input
                  id="atlas-child-keywords"
                  value={childKeywords}
                  onChange={(event) => setChildKeywords(event.target.value)}
                  placeholder="예: 루트 엔티티, 불변식, 낙관적 락"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {ATLAS_CROSS_CUTTING_TAGS.map((tag) => {
                  const active = childTags.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setChildTags((prev) =>
                          active ? prev.filter((item) => item !== tag.id) : [...prev, tag.id],
                        )
                      }
                      className={
                        active
                          ? "touch-target rounded-full border border-primary bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground"
                          : "touch-target rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground"
                      }
                    >
                      {tag.hashtag}
                    </button>
                  );
                })}
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={isBusy || !childTitle.trim() || !childBoundary.trim()}
              >
                Tier 2 노드 추가
              </Button>
            </form>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
