ALTER TABLE "tickets" ADD COLUMN "ci_branch" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "ci_sha" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "ci_wait_started_at" timestamp with time zone;