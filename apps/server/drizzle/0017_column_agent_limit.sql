ALTER TABLE "board_columns" ADD COLUMN "agent_limit" integer;--> statement-breakpoint
UPDATE "board_columns" SET "queue_priority" = "position" WHERE "queue_priority" = 0;
