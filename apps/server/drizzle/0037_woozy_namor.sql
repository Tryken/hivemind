CREATE TABLE "release_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"tag" text,
	"key" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"type" "ticket_type" DEFAULT 'story' NOT NULL,
	"story_points" integer,
	"incomplete" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "release_tickets" ADD CONSTRAINT "release_tickets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "release_tickets_tag_idx" ON "release_tickets" USING btree ("project_id","tag");