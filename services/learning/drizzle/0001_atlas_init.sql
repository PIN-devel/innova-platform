CREATE TABLE "atlas_deleted_nodes" (
	"owner_id" text NOT NULL,
	"node_id" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_by" text NOT NULL,
	CONSTRAINT "atlas_deleted_nodes_owner_id_node_id_pk" PRIMARY KEY("owner_id","node_id")
);
--> statement-breakpoint
CREATE TABLE "atlas_edges" (
	"owner_id" text NOT NULL,
	"id" text NOT NULL,
	"source_node_id" text NOT NULL,
	"target_node_id" text NOT NULL,
	"relation_type" text NOT NULL,
	"tag" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "atlas_edges_owner_id_id_pk" PRIMARY KEY("owner_id","id"),
	CONSTRAINT "atlas_edges_owner_unique" UNIQUE("owner_id","source_node_id","target_node_id","relation_type"),
	CONSTRAINT "atlas_edges_no_self_loop_check" CHECK ("atlas_edges"."source_node_id" <> "atlas_edges"."target_node_id"),
	CONSTRAINT "atlas_edges_relation_check" CHECK ("atlas_edges"."relation_type" in ('prerequisite', 'related', 'tradeoff', 'applies_to', 'cross_cutting')),
	CONSTRAINT "atlas_edges_tag_check" CHECK ("atlas_edges"."tag" is null or "atlas_edges"."tag" in ('performance', 'resilience', 'cost', 'tradeoff', 'compliance', 'automation'))
);
--> statement-breakpoint
CREATE TABLE "atlas_nodes" (
	"owner_id" text NOT NULL,
	"id" text NOT NULL,
	"tier" text NOT NULL,
	"parent_topic_id" text,
	"layer" text NOT NULL,
	"pillar" text NOT NULL,
	"title" text NOT NULL,
	"keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decision_boundary" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'empty' NOT NULL,
	"theory_summary" text,
	"theory_source" text,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL,
	CONSTRAINT "atlas_nodes_owner_id_id_pk" PRIMARY KEY("owner_id","id"),
	CONSTRAINT "atlas_nodes_tier_check" CHECK ("atlas_nodes"."tier" in ('tier1_overlay', 'tier2_custom')),
	CONSTRAINT "atlas_nodes_layer_check" CHECK ("atlas_nodes"."layer" in ('L1', 'L2', 'L3')),
	CONSTRAINT "atlas_nodes_status_check" CHECK ("atlas_nodes"."status" in ('empty', 'theory_ready', 'defended')),
	CONSTRAINT "atlas_nodes_theory_source_check" CHECK ("atlas_nodes"."theory_source" is null or "atlas_nodes"."theory_source" in ('manual', 'ai_confirmed')),
	CONSTRAINT "atlas_nodes_tier2_parent_check" CHECK ("atlas_nodes"."tier" <> 'tier2_custom' or "atlas_nodes"."parent_topic_id" is not null),
	CONSTRAINT "atlas_nodes_revision_check" CHECK ("atlas_nodes"."revision" >= 1)
);
--> statement-breakpoint
DROP TABLE "exam_chapters" CASCADE;--> statement-breakpoint
DROP TABLE "exam_knowledge_point_sources" CASCADE;--> statement-breakpoint
DROP TABLE "exam_knowledge_points" CASCADE;--> statement-breakpoint
DROP TABLE "exam_question_knowledge_points" CASCADE;--> statement-breakpoint
DROP TABLE "exam_question_sources" CASCADE;--> statement-breakpoint
DROP TABLE "exam_questions" CASCADE;--> statement-breakpoint
DROP TABLE "exam_sections" CASCADE;--> statement-breakpoint
DROP TABLE "exam_source_blocks" CASCADE;--> statement-breakpoint
DROP TABLE "exam_source_documents" CASCADE;--> statement-breakpoint
DROP TABLE "exam_subjects" CASCADE;--> statement-breakpoint
DROP TABLE "exam_banks" CASCADE;--> statement-breakpoint
DROP TABLE "exam_concepts" CASCADE;--> statement-breakpoint
DROP TABLE "exam_scenarios" CASCADE;