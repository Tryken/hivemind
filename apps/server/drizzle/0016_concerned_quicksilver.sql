ALTER TABLE "board_columns" ADD COLUMN "queue_priority" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "reserve_review_slot" boolean DEFAULT false NOT NULL;