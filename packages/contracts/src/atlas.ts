import { z } from "zod";
import { aiReasoningEffortSchema } from "./ai.js";

export const atlasLayerSchema = z.enum(["L1", "L2", "L3"]);
export type AtlasLayer = z.infer<typeof atlasLayerSchema>;

export const atlasCrossCuttingTagSchema = z.enum([
  "performance",
  "resilience",
  "cost",
  "tradeoff",
  "compliance",
  "automation",
]);
export type AtlasCrossCuttingTag = z.infer<typeof atlasCrossCuttingTagSchema>;

export const atlasNodeTierSchema = z.enum(["tier1_seed", "tier2_custom"]);
export type AtlasNodeTier = z.infer<typeof atlasNodeTierSchema>;

export const atlasNodeStatusSchema = z.enum(["empty", "theory_ready", "defended"]);
export type AtlasNodeStatus = z.infer<typeof atlasNodeStatusSchema>;

export const atlasTheorySourceSchema = z.enum(["manual", "ai_confirmed"]);
export type AtlasTheorySource = z.infer<typeof atlasTheorySourceSchema>;

export const atlasEdgeRelationSchema = z.enum([
  "prerequisite",
  "related",
  "tradeoff",
  "applies_to",
  "cross_cutting",
]);
export type AtlasEdgeRelation = z.infer<typeof atlasEdgeRelationSchema>;

export const atlasNodeIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Node ID must use lowercase letters, numbers, and hyphens");

export const atlasReferenceSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    url: z.string().trim().url().max(500).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type AtlasReference = z.infer<typeof atlasReferenceSchema>;

export const atlasGraphNodeSchema = z
  .object({
    id: atlasNodeIdSchema,
    tier: atlasNodeTierSchema,
    parentTopicId: atlasNodeIdSchema.nullable(),
    layer: atlasLayerSchema,
    pillar: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(120),
    keywords: z.array(z.string().trim().min(1).max(80)).max(30),
    decisionBoundary: z.string().trim().min(1).max(400),
    tags: z.array(atlasCrossCuttingTagSchema).max(6),
    status: atlasNodeStatusSchema,
    theorySummary: z.string().max(20_000).nullable(),
    theorySource: atlasTheorySourceSchema.nullable(),
    references: z.array(atlasReferenceSchema).max(20),
    revision: z.number().int().nonnegative(),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
export type AtlasGraphNode = z.infer<typeof atlasGraphNodeSchema>;

export const atlasGraphEdgeSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    sourceNodeId: atlasNodeIdSchema,
    targetNodeId: atlasNodeIdSchema,
    relationType: atlasEdgeRelationSchema,
    tag: atlasCrossCuttingTagSchema.nullable(),
    note: z.string().max(400).nullable(),
    isCanonical: z.boolean(),
    createdAt: z.string().datetime().nullable(),
  })
  .strict();
export type AtlasGraphEdge = z.infer<typeof atlasGraphEdgeSchema>;

export const atlasGraphResponseSchema = z
  .object({
    nodes: z.array(atlasGraphNodeSchema),
    edges: z.array(atlasGraphEdgeSchema),
  })
  .strict();
export type AtlasGraphResponse = z.infer<typeof atlasGraphResponseSchema>;

export const atlasUpsertNodeRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    keywords: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    decisionBoundary: z.string().trim().min(1).max(400).optional(),
    tags: z.array(atlasCrossCuttingTagSchema).max(6).optional(),
    status: atlasNodeStatusSchema.optional(),
    theorySummary: z.string().max(20_000).nullable().optional(),
    theorySource: atlasTheorySourceSchema.nullable().optional(),
    references: z.array(atlasReferenceSchema).max(20).optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .strict();
export type AtlasUpsertNodeRequest = z.infer<typeof atlasUpsertNodeRequestSchema>;

export const atlasCreateCustomNodeRequestSchema = z
  .object({
    parentTopicId: atlasNodeIdSchema,
    title: z.string().trim().min(1).max(120),
    keywords: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
    decisionBoundary: z.string().trim().min(1).max(400),
    tags: z.array(atlasCrossCuttingTagSchema).max(6).default([]),
    theorySummary: z.string().max(20_000).nullable().optional(),
    theorySource: atlasTheorySourceSchema.nullable().optional(),
    references: z.array(atlasReferenceSchema).max(20).default([]),
  })
  .strict();
export type AtlasCreateCustomNodeRequest = z.infer<typeof atlasCreateCustomNodeRequestSchema>;

export const atlasCreateCustomNodeResponseSchema = z
  .object({
    node: atlasGraphNodeSchema,
    edge: atlasGraphEdgeSchema,
  })
  .strict();
export type AtlasCreateCustomNodeResponse = z.infer<typeof atlasCreateCustomNodeResponseSchema>;

export const atlasDeleteNodeResponseSchema = z
  .object({
    deletedNodeId: atlasNodeIdSchema,
    removedEdgeIds: z.array(z.string().min(1)),
  })
  .strict();
export type AtlasDeleteNodeResponse = z.infer<typeof atlasDeleteNodeResponseSchema>;

export const atlasCreateEdgeRequestSchema = z
  .object({
    sourceNodeId: atlasNodeIdSchema,
    targetNodeId: atlasNodeIdSchema,
    relationType: atlasEdgeRelationSchema,
    tag: atlasCrossCuttingTagSchema.nullable().optional(),
    note: z.string().trim().max(400).nullable().optional(),
  })
  .strict()
  .refine((data) => data.sourceNodeId !== data.targetNodeId, {
    message: "Source and target nodes must differ",
    path: ["targetNodeId"],
  });
export type AtlasCreateEdgeRequest = z.infer<typeof atlasCreateEdgeRequestSchema>;

export const atlasDeleteEdgeResponseSchema = z
  .object({
    deletedEdgeId: z.string().min(1),
  })
  .strict();
export type AtlasDeleteEdgeResponse = z.infer<typeof atlasDeleteEdgeResponseSchema>;

export const atlasAiFillNodeRequestSchema = z
  .object({
    nodeId: atlasNodeIdSchema,
    layer: atlasLayerSchema,
    pillar: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(120),
    keywords: z.array(z.string().trim().min(1).max(80)).max(30),
    decisionBoundary: z.string().trim().min(1).max(400),
    tags: z.array(atlasCrossCuttingTagSchema).max(6),
    existingSummary: z.string().max(20_000).nullable().optional(),
    focusQuestion: z.string().trim().max(1_000).optional(),
    reasoningEffort: aiReasoningEffortSchema.optional().default("low"),
  })
  .strict();
export type AtlasAiFillNodeRequest = z.infer<typeof atlasAiFillNodeRequestSchema>;
