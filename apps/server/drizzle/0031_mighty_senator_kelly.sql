ALTER TABLE "comments" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "deleted_by" text;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "purged_at" timestamp with time zone;