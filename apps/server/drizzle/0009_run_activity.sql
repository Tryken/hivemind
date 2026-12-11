CREATE TABLE "run_activity" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "run_activity_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"run_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"tool" text,
	"summary" text NOT NULL,
	"detail" text,
	"ok" boolean
);
--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "live" jsonb;--> statement-breakpoint
ALTER TABLE "run_activity" ADD CONSTRAINT "run_activity_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_activity_run_idx" ON "run_activity" USING btree ("run_id","id");