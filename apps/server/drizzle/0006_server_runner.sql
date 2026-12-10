CREATE TABLE "server_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"claude_token_enc" text,
	"claude_token_updated_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "run_location" text DEFAULT 'local' NOT NULL;