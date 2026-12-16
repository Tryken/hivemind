CREATE TABLE "agent_prompt_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"prompt" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"builtin_role" text,
	"base_prompt" text DEFAULT '' NOT NULL,
	"model_rule" jsonb NOT NULL,
	"permissions" jsonb NOT NULL,
	"run_location" text DEFAULT 'local' NOT NULL,
	"slot_reserve" integer DEFAULT 0 NOT NULL,
	"slot_max" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agents_name_unique" UNIQUE("name"),
	CONSTRAINT "agents_builtin_role_unique" UNIQUE("builtin_role")
);
--> statement-breakpoint
CREATE TABLE "project_agent_column_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_agent_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"prompt" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_prompt_versions" ADD CONSTRAINT "agent_prompt_versions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agent_column_prompts" ADD CONSTRAINT "project_agent_column_prompts_project_agent_id_project_agents_id_fk" FOREIGN KEY ("project_agent_id") REFERENCES "public"."project_agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agent_column_prompts" ADD CONSTRAINT "project_agent_column_prompts_column_id_board_columns_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."board_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agents" ADD CONSTRAINT "project_agents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agents" ADD CONSTRAINT "project_agents_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_prompt_versions_idx" ON "agent_prompt_versions" USING btree ("agent_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "project_agent_column_prompts_idx" ON "project_agent_column_prompts" USING btree ("project_agent_id","column_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_agents_idx" ON "project_agents" USING btree ("project_id","agent_id");