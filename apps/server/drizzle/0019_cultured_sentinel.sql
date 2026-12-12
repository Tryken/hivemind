CREATE TYPE "public"."ticket_type" AS ENUM('story', 'bug');--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "type" "ticket_type" DEFAULT 'story' NOT NULL;