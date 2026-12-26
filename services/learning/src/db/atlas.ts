import { randomUUID } from "node:crypto";
import { and, eq, or } from "drizzle-orm";
import {
  ATLAS_CANONICAL_EDGES,
  ATLAS_CANONICAL_TOPICS,
  ATLAS_CANONICAL_TOPIC_MAP,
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
import { AppError } from "@innova/auth-kit";
import type { Database } from "./client.js";
import { atlasDeletedNodes, atlasEdges, atlasNodes } from "./schema.js";

export interface AtlasRepository {
  getGraph(ownerId: string): Promise<AtlasGraphResponse>;
  upsertNode(
    ownerId: string,
    nodeId: string,
    input: AtlasUpsertNodeRequest,
  ): Promise<AtlasGraphNode>;
  createCustomNode(
    ownerId: string,
    input: AtlasCreateCustomNodeRequest,
  ): Promise<AtlasCreateCustomNodeResponse>;
  deleteCustomNode(ownerId: string, nodeId: string): Promise<AtlasDeleteNodeResponse>;
  createEdge(ownerId: string, input: AtlasCreateEdgeRequest): Promise<AtlasGraphEdge>;
  deleteEdge(ownerId: string, edgeId: string): Promise<AtlasDeleteEdgeResponse>;
}

type NodeRow = typeof atlasNodes.$inferSelect;
type EdgeRow = typeof atlasEdges.$inferSelect;

const CANONICAL_EDGE_IDS = new Set(ATLAS_CANONICAL_EDGES.map((edge) => edge.id));

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; cause?: { code?: unknown } };
  return record.code === "23505" || record.cause?.code === "23505";
}

function toCanonicalNode(topicId: string): AtlasGraphNode {
  const topic = ATLAS_CANONICAL_TOPIC_MAP.get(topicId);
  if (!topic) {
    throw new AppError(404, "NOT_FOUND", "Atlas node not found");
  }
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

function mergeTier1Node(topicId: string, row?: NodeRow): AtlasGraphNode {
  const base = toCanonicalNode(topicId);
  if (!row) return base;
  return {
    ...base,
    status: row.status,
    theorySummary: row.theorySummary,
    theorySource: row.theorySource,
    references: row.references ?? [],
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toCustomNode(row: NodeRow): AtlasGraphNode {
  return {
    id: row.id,
    tier: "tier2_custom",
    parentTopicId: row.parentTopicId,
    layer: row.layer,
    pillar: row.pillar,
    title: row.title,
    keywords: row.keywords ?? [],
    decisionBoundary: row.decisionBoundary,
    tags: row.tags ?? [],
    status: row.status,
    theorySummary: row.theorySummary,
    theorySource: row.theorySource,
    references: row.references ?? [],
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toEdge(row: EdgeRow): AtlasGraphEdge {
  return {
    id: row.id,
    sourceNodeId: row.sourceNodeId,
    targetNodeId: row.targetNodeId,
    relationType: row.relationType,
    tag: row.tag ?? null,
    note: row.note ?? null,
    isCanonical: false,
    createdAt: row.createdAt.toISOString(),
  };
}

function canonicalEdgeToGraphEdge(edge: (typeof ATLAS_CANONICAL_EDGES)[number]): AtlasGraphEdge {
  return {
    id: edge.id,
    sourceNodeId: edge.sourceNodeId,
    targetNodeId: edge.targetNodeId,
    relationType: edge.relationType,
    tag: edge.tag,
    note: edge.note,
    isCanonical: true,
    createdAt: null,
  };
}

function resolveNextStatus(
  explicitStatus: AtlasUpsertNodeRequest["status"],
  currentStatus: AtlasGraphNode["status"],
  summary: string | null,
): AtlasGraphNode["status"] {
  if (explicitStatus) return explicitStatus;
  if (summary && summary.trim().length > 0) {
    return currentStatus === "empty" ? "theory_ready" : currentStatus;
  }
  return "empty";
}

function normalizeSummary(
  value: string | null | undefined,
  fallback: string | null,
): string | null {
  if (value === undefined) return fallback;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createAtlasRepository(db: Database): AtlasRepository {
  async function findOwnerNode(ownerId: string, nodeId: string): Promise<NodeRow | undefined> {
    const rows = await db
      .select()
      .from(atlasNodes)
      .where(and(eq(atlasNodes.ownerId, ownerId), eq(atlasNodes.id, nodeId)))
      .limit(1);
    return rows[0];
  }

  async function nodeExistsForOwner(ownerId: string, nodeId: string): Promise<boolean> {
    if (ATLAS_CANONICAL_TOPIC_MAP.has(nodeId)) return true;
    const row = await findOwnerNode(ownerId, nodeId);
    return Boolean(row);
  }

  return {
    async getGraph(ownerId) {
      const [nodeRows, edgeRows] = await Promise.all([
        db.select().from(atlasNodes).where(eq(atlasNodes.ownerId, ownerId)),
        db.select().from(atlasEdges).where(eq(atlasEdges.ownerId, ownerId)),
      ]);

      const overlayById = new Map<string, NodeRow>();
      const customNodes: AtlasGraphNode[] = [];
      for (const row of nodeRows) {
        if (row.tier === "tier1_overlay") {
          overlayById.set(row.id, row);
        } else {
          customNodes.push(toCustomNode(row));
        }
      }

      const nodes: AtlasGraphNode[] = [
        ...ATLAS_CANONICAL_TOPICS.map((topic) =>
          mergeTier1Node(topic.id, overlayById.get(topic.id)),
        ),
        ...customNodes,
      ];
      const edges: AtlasGraphEdge[] = [
        ...ATLAS_CANONICAL_EDGES.map(canonicalEdgeToGraphEdge),
        ...edgeRows.map(toEdge),
      ];

      return { nodes, edges };
    },

    async upsertNode(ownerId, nodeId, input) {
      const canonical = ATLAS_CANONICAL_TOPIC_MAP.get(nodeId);
      const existing = await findOwnerNode(ownerId, nodeId);

      if (!canonical && !existing) {
        throw new AppError(404, "NOT_FOUND", "Atlas node not found");
      }

      const currentRevision = existing?.revision ?? 0;
      if (input.expectedRevision !== undefined && input.expectedRevision !== currentRevision) {
        throw new AppError(409, "CONFLICT", "Node has been updated by another request");
      }

      const now = new Date();
      if (canonical) {
        const currentNode = mergeTier1Node(canonical.id, existing);
        const nextSummary = normalizeSummary(input.theorySummary, currentNode.theorySummary);
        const nextSource =
          nextSummary === null
            ? null
            : input.theorySource !== undefined
              ? input.theorySource
              : (currentNode.theorySource ?? "manual");
        const nextStatus = resolveNextStatus(input.status, currentNode.status, nextSummary);
        const nextReferences = input.references ?? currentNode.references;

        if (!existing) {
          try {
            const [inserted] = await db
              .insert(atlasNodes)
              .values({
                ownerId,
                id: canonical.id,
                tier: "tier1_overlay",
                parentTopicId: null,
                layer: canonical.layer,
                pillar: canonical.pillar,
                title: canonical.title,
                keywords: [...canonical.keywords],
                decisionBoundary: canonical.decisionBoundary,
                tags: [...canonical.tags],
                status: nextStatus,
                theorySummary: nextSummary,
                theorySource: nextSource,
                references: nextReferences,
                revision: 1,
                createdAt: now,
                createdBy: ownerId,
                updatedAt: now,
                updatedBy: ownerId,
              })
              .returning();
            return mergeTier1Node(canonical.id, inserted);
          } catch (error) {
            if (isUniqueViolation(error)) {
              throw new AppError(409, "CONFLICT", "Node has been updated by another request");
            }
            throw error;
          }
        }

        const [updated] = await db
          .update(atlasNodes)
          .set({
            status: nextStatus,
            theorySummary: nextSummary,
            theorySource: nextSource,
            references: nextReferences,
            revision: existing.revision + 1,
            updatedAt: now,
            updatedBy: ownerId,
          })
          .where(
            and(
              eq(atlasNodes.ownerId, ownerId),
              eq(atlasNodes.id, canonical.id),
              eq(atlasNodes.revision, existing.revision),
            ),
          )
          .returning();

        if (!updated) {
          throw new AppError(409, "CONFLICT", "Node has been updated by another request");
        }
        return mergeTier1Node(canonical.id, updated);
      }

      const row = existing!;
      const nextSummary = normalizeSummary(input.theorySummary, row.theorySummary);
      const nextSource =
        nextSummary === null
          ? null
          : input.theorySource !== undefined
            ? input.theorySource
            : (row.theorySource ?? "manual");
      const nextStatus = resolveNextStatus(input.status, row.status, nextSummary);

      const [updated] = await db
        .update(atlasNodes)
        .set({
          title: input.title ?? row.title,
          keywords: input.keywords ?? row.keywords,
          decisionBoundary: input.decisionBoundary ?? row.decisionBoundary,
          tags: input.tags ?? row.tags,
          status: nextStatus,
          theorySummary: nextSummary,
          theorySource: nextSource,
          references: input.references ?? row.references,
          revision: row.revision + 1,
          updatedAt: now,
          updatedBy: ownerId,
        })
        .where(
          and(
            eq(atlasNodes.ownerId, ownerId),
            eq(atlasNodes.id, row.id),
            eq(atlasNodes.revision, row.revision),
          ),
        )
        .returning();

      if (!updated) {
        throw new AppError(409, "CONFLICT", "Node has been updated by another request");
      }
      return toCustomNode(updated);
    },

    async createCustomNode(ownerId, input) {
      const parentTopic = ATLAS_CANONICAL_TOPIC_MAP.get(input.parentTopicId);
      if (!parentTopic) {
        throw new AppError(
          400,
          "BUSINESS_RULE_VIOLATION",
          "Parent topic must be a canonical L1-L3 topic",
        );
      }

      const nodeId = `custom-${randomUUID()}`;
      const edgeId = `edge-${randomUUID()}`;
      const now = new Date();
      const summary = normalizeSummary(input.theorySummary, null);
      const source = summary === null ? null : (input.theorySource ?? "manual");
      const status = summary === null ? "empty" : "theory_ready";
      const tags = input.tags.length > 0 ? input.tags : [...parentTopic.tags];

      const [insertedNode] = await db
        .insert(atlasNodes)
        .values({
          ownerId,
          id: nodeId,
          tier: "tier2_custom",
          parentTopicId: parentTopic.id,
          layer: parentTopic.layer,
          pillar: parentTopic.pillar,
          title: input.title,
          keywords: input.keywords,
          decisionBoundary: input.decisionBoundary,
          tags,
          status,
          theorySummary: summary,
          theorySource: source,
          references: input.references,
          revision: 1,
          createdAt: now,
          createdBy: ownerId,
          updatedAt: now,
          updatedBy: ownerId,
        })
        .returning();

      const [insertedEdge] = await db
        .insert(atlasEdges)
        .values({
          ownerId,
          id: edgeId,
          sourceNodeId: parentTopic.id,
          targetNodeId: nodeId,
          relationType: "related",
          tag: tags[0] ?? null,
          note: `${parentTopic.title} 하위 세부 개념`,
          createdAt: now,
          createdBy: ownerId,
        })
        .returning();

      return {
        node: toCustomNode(insertedNode!),
        edge: toEdge(insertedEdge!),
      };
    },

    async deleteCustomNode(ownerId, nodeId) {
      if (ATLAS_CANONICAL_TOPIC_MAP.has(nodeId)) {
        throw new AppError(
          400,
          "BUSINESS_RULE_VIOLATION",
          "Canonical L1-L3 topics cannot be deleted",
        );
      }

      const existing = await findOwnerNode(ownerId, nodeId);
      if (!existing || existing.tier !== "tier2_custom") {
        throw new AppError(404, "NOT_FOUND", "Atlas node not found");
      }

      const removedEdges = await db
        .delete(atlasEdges)
        .where(
          and(
            eq(atlasEdges.ownerId, ownerId),
            or(eq(atlasEdges.sourceNodeId, nodeId), eq(atlasEdges.targetNodeId, nodeId)),
          ),
        )
        .returning({ id: atlasEdges.id });

      await db
        .delete(atlasNodes)
        .where(and(eq(atlasNodes.ownerId, ownerId), eq(atlasNodes.id, nodeId)));

      await db
        .insert(atlasDeletedNodes)
        .values({
          ownerId,
          nodeId,
          deletedAt: new Date(),
          deletedBy: ownerId,
        })
        .onConflictDoNothing();

      return {
        deletedNodeId: nodeId,
        removedEdgeIds: removedEdges.map((edge) => edge.id),
      };
    },

    async createEdge(ownerId, input) {
      const [sourceExists, targetExists] = await Promise.all([
        nodeExistsForOwner(ownerId, input.sourceNodeId),
        nodeExistsForOwner(ownerId, input.targetNodeId),
      ]);
      if (!sourceExists || !targetExists) {
        throw new AppError(404, "NOT_FOUND", "Atlas node not found");
      }

      const duplicateCanonical = ATLAS_CANONICAL_EDGES.some(
        (edge) =>
          edge.sourceNodeId === input.sourceNodeId &&
          edge.targetNodeId === input.targetNodeId &&
          edge.relationType === input.relationType,
      );
      if (duplicateCanonical) {
        throw new AppError(409, "CONFLICT", "An identical canonical edge already exists");
      }

      try {
        const [inserted] = await db
          .insert(atlasEdges)
          .values({
            ownerId,
            id: `edge-${randomUUID()}`,
            sourceNodeId: input.sourceNodeId,
            targetNodeId: input.targetNodeId,
            relationType: input.relationType,
            tag: input.tag ?? null,
            note: input.note ?? null,
            createdAt: new Date(),
            createdBy: ownerId,
          })
          .returning();
        return toEdge(inserted!);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError(409, "CONFLICT", "Edge already exists");
        }
        throw error;
      }
    },

    async deleteEdge(ownerId, edgeId) {
      if (CANONICAL_EDGE_IDS.has(edgeId)) {
        throw new AppError(400, "BUSINESS_RULE_VIOLATION", "Canonical edges cannot be deleted");
      }

      const [deleted] = await db
        .delete(atlasEdges)
        .where(and(eq(atlasEdges.ownerId, ownerId), eq(atlasEdges.id, edgeId)))
        .returning({ id: atlasEdges.id });

      if (!deleted) {
        throw new AppError(404, "NOT_FOUND", "Atlas edge not found");
      }
      return { deletedEdgeId: deleted.id };
    },
  };
}
