CREATE TABLE "alert_thresholds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" varchar(32) NOT NULL,
	"absolute_volume" integer NOT NULL,
	"surge_pct" double precision NOT NULL,
	"updated_by" varchar(255) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_thresholds_channel_unique" UNIQUE("channel")
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" varchar(64) DEFAULT 'expected_volume_peak' NOT NULL,
	"severity" varchar(16) NOT NULL,
	"horizon" varchar(8) NOT NULL,
	"channel" varchar(32) NOT NULL,
	"bank_id" varchar(64),
	"event_id" uuid,
	"peak_at" timestamp with time zone NOT NULL,
	"forecast_volume" integer NOT NULL,
	"threshold_value" integer NOT NULL,
	"reason" text NOT NULL,
	"suggested_action" text NOT NULL,
	"status" varchar(24) DEFAULT 'active' NOT NULL,
	"acknowledged_by" varchar(255),
	"acknowledged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"action" varchar(32) NOT NULL,
	"actor_email" varchar(255) NOT NULL,
	"actor_role" varchar(32) NOT NULL,
	"previous_status" varchar(32),
	"new_status" varchar(32) NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" varchar(200) NOT NULL,
	"category" varchar(64) NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"channels" jsonb NOT NULL,
	"expected_impact" varchar(16) NOT NULL,
	"confidence" varchar(16) NOT NULL,
	"visibility" varchar(24) NOT NULL,
	"status" varchar(32) NOT NULL,
	"bank_id" varchar(64),
	"description" text DEFAULT '' NOT NULL,
	"created_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"name" varchar(120) NOT NULL,
	"role" varchar(32) NOT NULL,
	"bank_id" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_history" ADD CONSTRAINT "event_history_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;