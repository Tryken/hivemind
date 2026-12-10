CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "archive_after_days" integer;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
UPDATE "tickets" SET "done_at" = "updated_at" WHERE "column_id" IN (SELECT "id" FROM "board_columns" WHERE lower("name") = 'fertig');