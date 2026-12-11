CREATE TABLE "event_declaration_requests" (
	"actor_id" uuid NOT NULL,
	"key" varchar(128) NOT NULL,
	"fingerprint" varchar(64) NOT NULL,
	"event_id" uuid,
	CONSTRAINT "event_declaration_requests_actor_id_key_pk" PRIMARY KEY("actor_id","key")
);
--> statement-breakpoint
CREATE TABLE "event_forecast_refreshes" (
	"event_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	CONSTRAINT "event_forecast_refreshes_event_id_version_pk" PRIMARY KEY("event_id","version")
);
--> statement-breakpoint
DROP INDEX "forecast_runs_scope_issued_idx";--> statement-breakpoint
ALTER TABLE "hourly_volumes" DROP CONSTRAINT "hourly_volumes_bank_id_channel_hour_start_pk";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "is_replay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD COLUMN "is_replay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hourly_volumes" ADD COLUMN "is_replay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hourly_volumes" ADD CONSTRAINT "hourly_volumes_bank_id_channel_is_replay_hour_start_pk" PRIMARY KEY("bank_id","channel","is_replay","hour_start");--> statement-breakpoint
ALTER TABLE "event_declaration_requests" ADD CONSTRAINT "event_declaration_requests_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_declaration_requests" ADD CONSTRAINT "event_declaration_requests_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_forecast_refreshes" ADD CONSTRAINT "event_forecast_refreshes_version_fk" FOREIGN KEY ("event_id","version") REFERENCES "public"."event_versions"("event_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecast_runs_scope_issued_idx" ON "forecast_runs" USING btree ("bank_id","channel","is_replay","issued_at" DESC NULLS LAST);
