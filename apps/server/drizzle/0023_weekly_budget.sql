ALTER TABLE "server_settings" ADD COLUMN "weekly_budget" integer;--> statement-breakpoint
ALTER TABLE "server_settings" ADD COLUMN "daily_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "server_settings" ADD COLUMN "daily_state" text;