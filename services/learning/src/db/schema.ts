import {
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
  AtlasCrossCuttingTag,
  AtlasEdgeRelation,
  AtlasLayer,
  AtlasNodeStatus,
  AtlasReference,
  AtlasTheorySource,
} from "@innova/contracts";

export type AtlasDbNodeTier = "tier1_overlay" | "tier2_custom";

export const atlasNodes = pgTable(
  "atlas_nodes",
  {
    ownerId: text("owner_id").notNull(),
    id: text("id").notNull(),
    tier: text("tier").$type<AtlasDbNodeTier>().notNull(),
    parentTopicId: text("parent_topic_id"),
    layer: text("layer").$type<AtlasLayer>().notNull(),
    pillar: text("pillar").notNull(),
    title: text("title").notNull(),
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
    decisionBoundary: text("decision_boundary").notNull(),
    tags: jsonb("tags").$type<AtlasCrossCuttingTag[]>().notNull().default([]),
    status: text("status").$type<AtlasNodeStatus>().notNull().default("empty"),
    theorySummary: text("theory_summary"),
    theorySource: text("theory_source").$type<AtlasTheorySource>(),
    references: jsonb("references").$type<AtlasReference[]>().notNull().default([]),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.id] }),
    check("atlas_nodes_tier_check", sql`${t.tier} in ('tier1_overlay', 'tier2_custom')`),
    check("atlas_nodes_layer_check", sql`${t.layer} in ('L1', 'L2', 'L3')`),
    check("atlas_nodes_status_check", sql`${t.status} in ('empty', 'theory_ready', 'defended')`),
    check(
      "atlas_nodes_theory_source_check",
      sql`${t.theorySource} is null or ${t.theorySource} in ('manual', 'ai_confirmed')`,
    ),
    check(
      "atlas_nodes_tier2_parent_check",
      sql`${t.tier} <> 'tier2_custom' or ${t.parentTopicId} is not null`,
    ),
    check("atlas_nodes_revision_check", sql`${t.revision} >= 1`),
  ],
);

export const atlasEdges = pgTable(
  "atlas_edges",
  {
    ownerId: text("owner_id").notNull(),
    id: text("id").notNull(),
    sourceNodeId: text("source_node_id").notNull(),
    targetNodeId: text("target_node_id").notNull(),
    relationType: text("relation_type").$type<AtlasEdgeRelation>().notNull(),
    tag: text("tag").$type<AtlasCrossCuttingTag>(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.id] }),
    unique("atlas_edges_owner_unique").on(
      t.ownerId,
      t.sourceNodeId,
      t.targetNodeId,
      t.relationType,
    ),
    check("atlas_edges_no_self_loop_check", sql`${t.sourceNodeId} <> ${t.targetNodeId}`),
    check(
      "atlas_edges_relation_check",
      sql`${t.relationType} in ('prerequisite', 'related', 'tradeoff', 'applies_to', 'cross_cutting')`,
    ),
    check(
      "atlas_edges_tag_check",
      sql`${t.tag} is null or ${t.tag} in ('performance', 'resilience', 'cost', 'tradeoff', 'compliance', 'automation')`,
    ),
  ],
);

export const atlasDeletedNodes = pgTable(
  "atlas_deleted_nodes",
  {
    ownerId: text("owner_id").notNull(),
    nodeId: text("node_id").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
    deletedBy: text("deleted_by").notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.nodeId] })],
);
