CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_role" varchar(16) NOT NULL,
	"recipient_bank_id" varchar(64),
	"type" varchar(32) NOT NULL,
	"title" varchar(240) NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"event_id" uuid,
	"actor_email" varchar(255) NOT NULL,
	"href" varchar(240) NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_scope_check" CHECK (
    ("notifications"."recipient_role" = 'OPERATOR' AND "notifications"."recipient_bank_id" IS NULL)
    OR ("notifications"."recipient_role" = 'BANK' AND "notifications"."recipient_bank_id" IS NOT NULL)
  )
);
--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_visibility_scope_check";--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_bank_id_banks_id_fk" FOREIGN KEY ("recipient_bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_recipient_time_idx" ON "notifications" USING btree ("recipient_role","recipient_bank_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_visibility_scope_check" CHECK (
    ("events"."visibility" = 'org_private' AND "events"."status" IN ('org_private', 'withdrawn') AND "events"."bank_id" IS NOT NULL)
    OR ("events"."visibility" = 'global' AND "events"."status" IN ('pending_approval', 'approved', 'rejected', 'withdrawn'))
  );