CREATE TABLE "ticket_dependencies" (
	"ticket_id" uuid NOT NULL,
	"blocked_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_dependencies_ticket_id_blocked_by_id_pk" PRIMARY KEY("ticket_id","blocked_by_id")
);
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "force_start" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_dependencies" ADD CONSTRAINT "ticket_dependencies_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_dependencies" ADD CONSTRAINT "ticket_dependencies_blocked_by_id_tickets_id_fk" FOREIGN KEY ("blocked_by_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_deps_blocker_idx" ON "ticket_dependencies" USING btree ("blocked_by_id");