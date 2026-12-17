ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_messages_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "chat_messages" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;