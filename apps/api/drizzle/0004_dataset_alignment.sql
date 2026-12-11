CREATE TABLE "historical_peak_labels" (
	"id" varchar(32) PRIMARY KEY NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"bank_id" varchar(64),
	"channel" varchar(32) NOT NULL,
	"label_type" varchar(32) NOT NULL,
	"linked_event_id" uuid,
	CONSTRAINT "historical_peak_labels_time_check" CHECK ("historical_peak_labels"."end_at" > "historical_peak_labels"."start_at")
);
--> statement-breakpoint
ALTER TABLE "banks" ADD COLUMN "external_code" varchar(32);--> statement-breakpoint
ALTER TABLE "banks" ADD COLUMN "bank_type" varchar(48);--> statement-breakpoint
ALTER TABLE "banks" ADD COLUMN "card_network" varchar(24);--> statement-breakpoint
ALTER TABLE "banks" ADD COLUMN "capacity_tx_per_hour" integer;--> statement-breakpoint
ALTER TABLE "banks" ADD COLUMN "primary_regions" jsonb;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "external_id" varchar(32);--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "source_type" varchar(16) DEFAULT 'declared' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "ml_event_type" varchar(80);--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "scope_region" varchar(120) DEFAULT 'national' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "estimated_lift_pct" double precision;--> statement-breakpoint
ALTER TABLE "forecast_points" ADD COLUMN "peak_score" double precision;--> statement-breakpoint
ALTER TABLE "forecast_points" ADD COLUMN "is_peak" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "forecast_points" ADD COLUMN "peak_drivers" jsonb;--> statement-breakpoint
ALTER TABLE "historical_peak_labels" ADD CONSTRAINT "historical_peak_labels_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_peak_labels" ADD CONSTRAINT "historical_peak_labels_channel_payment_channels_code_fk" FOREIGN KEY ("channel") REFERENCES "public"."payment_channels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_peak_labels" ADD CONSTRAINT "historical_peak_labels_linked_event_id_events_id_fk" FOREIGN KEY ("linked_event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "historical_peak_labels_window_idx" ON "historical_peak_labels" USING btree ("start_at","end_at","bank_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "events_external_id_unique" ON "events" USING btree ("external_id") WHERE "events"."external_id" IS NOT NULL AND "events"."is_replay" = false;--> statement-breakpoint
ALTER TABLE "banks" ADD CONSTRAINT "banks_external_code_unique" UNIQUE("external_code");