ALTER TABLE "tickets" ADD COLUMN "last_head_sha" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "error_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "loop_reason" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "loop_sha" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "loop_since" timestamp with time zone;
