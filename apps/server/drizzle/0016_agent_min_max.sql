ALTER TABLE "projects" ADD COLUMN "min_parallel_agents" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "override_parallel_agents" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "override_day" text;--> statement-breakpoint
UPDATE "projects" SET "min_parallel_agents" = "max_parallel_agents";