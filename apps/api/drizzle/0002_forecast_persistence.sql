CREATE TABLE "banks" (
	"id" varchar(64) PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_channels" (
	"code" varchar(32) PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO "banks" ("id", "name") VALUES ('bank_a', 'Bank A'), ('bank_b', 'Bank B');
--> statement-breakpoint
INSERT INTO "banks" ("id", "name")
SELECT "bank_id", "bank_id"
FROM (
  SELECT "bank_id" FROM "users"
  UNION SELECT "bank_id" FROM "events"
  UNION SELECT "bank_id" FROM "alerts"
) AS legacy_banks
WHERE "bank_id" IS NOT NULL
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "payment_channels" ("code")
SELECT "code"
FROM (
  VALUES ('all'), ('internet'), ('mobile'), ('pos'), ('atm'), ('cards')
) AS channels("code")
UNION SELECT "channel" FROM "alert_thresholds"
UNION SELECT "channel" FROM "alerts";
--> statement-breakpoint
CREATE TABLE "event_versions" (
	"event_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"eligible_at" timestamp with time zone,
	"snapshot" jsonb NOT NULL,
	CONSTRAINT "event_versions_event_id_version_pk" PRIMARY KEY("event_id","version"),
	CONSTRAINT "event_versions_number_check" CHECK ("event_versions"."version" > 0),
	CONSTRAINT "event_versions_eligibility_check" CHECK ("event_versions"."eligible_at" >= "event_versions"."recorded_at")
);
--> statement-breakpoint
CREATE TABLE "forecast_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" varchar(64),
	"channel" varchar(32) NOT NULL,
	"horizon" varchar(8) NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"model_version" varchar(120) NOT NULL,
	"baseline_name" varchar(120) NOT NULL,
	"mape" numeric(12, 4),
	"baseline_mape" numeric(12, 4),
	"peak_hits" integer NOT NULL,
	"actual_peaks" integer NOT NULL,
	"false_alarms" integer NOT NULL,
	"actual_non_peaks" integer NOT NULL,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecast_evaluations_window_check" CHECK (
    "forecast_evaluations"."horizon" IN ('1h', '24h', '7d') AND "forecast_evaluations"."window_end" > "forecast_evaluations"."window_start"
  ),
	CONSTRAINT "forecast_evaluations_values_check" CHECK (
    ("forecast_evaluations"."mape" IS NULL OR "forecast_evaluations"."mape" >= 0)
    AND ("forecast_evaluations"."baseline_mape" IS NULL OR "forecast_evaluations"."baseline_mape" >= 0)
    AND "forecast_evaluations"."peak_hits" BETWEEN 0 AND "forecast_evaluations"."actual_peaks"
    AND "forecast_evaluations"."false_alarms" BETWEEN 0 AND "forecast_evaluations"."actual_non_peaks"
  )
);
--> statement-breakpoint
CREATE TABLE "forecast_event_comparisons" (
	"run_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"hour_start" timestamp with time zone NOT NULL,
	"forecast_without_event" integer NOT NULL,
	CONSTRAINT "forecast_event_comparisons_run_id_event_id_hour_start_pk" PRIMARY KEY("run_id","event_id","hour_start"),
	CONSTRAINT "forecast_event_comparisons_volume_check" CHECK ("forecast_event_comparisons"."forecast_without_event" >= 0)
);
--> statement-breakpoint
CREATE TABLE "forecast_points" (
	"run_id" uuid NOT NULL,
	"hour_start" timestamp with time zone NOT NULL,
	"forecast_volume" integer NOT NULL,
	"lower_bound" integer NOT NULL,
	"upper_bound" integer NOT NULL,
	"usual_volume" integer,
	CONSTRAINT "forecast_points_run_id_hour_start_pk" PRIMARY KEY("run_id","hour_start"),
	CONSTRAINT "forecast_points_range_check" CHECK (
    "forecast_points"."lower_bound" >= 0
    AND "forecast_points"."lower_bound" <= "forecast_points"."forecast_volume"
    AND "forecast_points"."forecast_volume" <= "forecast_points"."upper_bound"
    AND ("forecast_points"."usual_volume" IS NULL OR "forecast_points"."usual_volume" >= 0)
  ),
	CONSTRAINT "forecast_points_bucket_check" CHECK (date_trunc('hour', "forecast_points"."hour_start", 'UTC') = "forecast_points"."hour_start")
);
--> statement-breakpoint
CREATE TABLE "forecast_run_events" (
	"run_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "forecast_run_events_run_id_event_id_pk" PRIMARY KEY("run_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "forecast_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_key" varchar(160) NOT NULL,
	"bank_id" varchar(64) NOT NULL,
	"channel" varchar(32) NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"forecast_start" timestamp with time zone NOT NULL,
	"horizon_hours" integer NOT NULL,
	"model_version" varchar(120) NOT NULL,
	"interval_level" numeric(5, 4) NOT NULL,
	CONSTRAINT "forecast_runs_request_key_unique" UNIQUE("request_key"),
	CONSTRAINT "forecast_runs_id_scope_unique" UNIQUE("id","bank_id","channel"),
	CONSTRAINT "forecast_runs_scope_check" CHECK ("forecast_runs"."channel" <> 'all'),
	CONSTRAINT "forecast_runs_window_check" CHECK (
    "forecast_runs"."horizon_hours" > 0
    AND "forecast_runs"."forecast_start" >= "forecast_runs"."issued_at"
    AND date_trunc('hour', "forecast_runs"."forecast_start", 'UTC') = "forecast_runs"."forecast_start"
  ),
	CONSTRAINT "forecast_runs_interval_check" CHECK ("forecast_runs"."interval_level" > 0 AND "forecast_runs"."interval_level" < 1)
);
--> statement-breakpoint
CREATE TABLE "hourly_volumes" (
	"bank_id" varchar(64) NOT NULL,
	"channel" varchar(32) NOT NULL,
	"hour_start" timestamp with time zone NOT NULL,
	"volume" integer NOT NULL,
	CONSTRAINT "hourly_volumes_bank_id_channel_hour_start_pk" PRIMARY KEY("bank_id","channel","hour_start"),
	CONSTRAINT "hourly_volumes_value_check" CHECK ("hourly_volumes"."channel" <> 'all' AND "hourly_volumes"."volume" >= 0),
	CONSTRAINT "hourly_volumes_bucket_check" CHECK (date_trunc('hour', "hourly_volumes"."hour_start", 'UTC') = "hourly_volumes"."hour_start")
);
--> statement-breakpoint
CREATE TABLE "audit_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" varchar(64) NOT NULL,
	"target_type" varchar(64) NOT NULL,
	"target_id" text NOT NULL,
	"bank_id" varchar(64),
	"actor_id" uuid,
	"actor_email" varchar(255),
	"actor_role" varchar(32),
	"before" jsonb,
	"after" jsonb,
	"comment" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_thresholds" DROP CONSTRAINT "alert_thresholds_channel_unique";--> statement-breakpoint
ALTER TABLE "alert_thresholds" ADD COLUMN "window_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "forecast_run_id" uuid;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "trigger" varchar(16);--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "threshold_window_hours" integer;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "absolute_threshold" integer;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "surge_threshold_pct" double precision;--> statement-breakpoint
ALTER TABLE "event_versions" ADD CONSTRAINT "event_versions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_evaluations" ADD CONSTRAINT "forecast_evaluations_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_evaluations" ADD CONSTRAINT "forecast_evaluations_channel_payment_channels_code_fk" FOREIGN KEY ("channel") REFERENCES "public"."payment_channels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_event_comparisons" ADD CONSTRAINT "forecast_event_comparisons_run_event_fk" FOREIGN KEY ("run_id","event_id") REFERENCES "public"."forecast_run_events"("run_id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_event_comparisons" ADD CONSTRAINT "forecast_event_comparisons_run_point_fk" FOREIGN KEY ("run_id","hour_start") REFERENCES "public"."forecast_points"("run_id","hour_start") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_points" ADD CONSTRAINT "forecast_points_run_id_forecast_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."forecast_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_run_events" ADD CONSTRAINT "forecast_run_events_run_id_forecast_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."forecast_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_run_events" ADD CONSTRAINT "forecast_run_events_event_version_fk" FOREIGN KEY ("event_id","version") REFERENCES "public"."event_versions"("event_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_channel_payment_channels_code_fk" FOREIGN KEY ("channel") REFERENCES "public"."payment_channels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hourly_volumes" ADD CONSTRAINT "hourly_volumes_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hourly_volumes" ADD CONSTRAINT "hourly_volumes_channel_payment_channels_code_fk" FOREIGN KEY ("channel") REFERENCES "public"."payment_channels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecast_evaluations_scope_time_idx" ON "forecast_evaluations" USING btree ("bank_id","channel","horizon","evaluated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "forecast_run_events_version_idx" ON "forecast_run_events" USING btree ("event_id","version");--> statement-breakpoint
CREATE INDEX "forecast_runs_scope_issued_idx" ON "forecast_runs" USING btree ("bank_id","channel","issued_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_entries_time_idx" ON "audit_entries" USING btree ("occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_entries_action_time_idx" ON "audit_entries" USING btree ("action","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_entries_target_idx" ON "audit_entries" USING btree ("target_type","target_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "alert_thresholds" ADD CONSTRAINT "alert_thresholds_channel_payment_channels_code_fk" FOREIGN KEY ("channel") REFERENCES "public"."payment_channels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_channel_payment_channels_code_fk" FOREIGN KEY ("channel") REFERENCES "public"."payment_channels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_forecast_scope_fk" FOREIGN KEY ("forecast_run_id","bank_id","channel") REFERENCES "public"."forecast_runs"("id","bank_id","channel") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_forecast_point_fk" FOREIGN KEY ("forecast_run_id","peak_at") REFERENCES "public"."forecast_points"("run_id","hour_start") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_bank_id_banks_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."banks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_forecast_peak_unique" ON "alerts" USING btree ("bank_id","channel","peak_at","type") WHERE "alerts"."forecast_run_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "alerts_bank_status_time_idx" ON "alerts" USING btree ("bank_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "alerts_history_time_idx" ON "alerts" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "alerts_event_idx" ON "alerts" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_history_event_time_idx" ON "event_history" USING btree ("event_id","created_at");--> statement-breakpoint
CREATE INDEX "events_calendar_idx" ON "events" USING btree ("start_at","end_at");--> statement-breakpoint
CREATE INDEX "events_bank_calendar_idx" ON "events" USING btree ("bank_id","start_at");--> statement-breakpoint
CREATE INDEX "events_review_queue_idx" ON "events" USING btree ("created_at") WHERE "events"."status" = 'pending_approval';--> statement-breakpoint
CREATE INDEX "users_bank_idx" ON "users" USING btree ("bank_id");--> statement-breakpoint
ALTER TABLE "alert_thresholds" ADD CONSTRAINT "alert_thresholds_channel_window_unique" UNIQUE("channel","window_hours");--> statement-breakpoint
ALTER TABLE "alert_thresholds" ADD CONSTRAINT "alert_thresholds_values_check" CHECK (
    "alert_thresholds"."window_hours" > 0 AND "alert_thresholds"."absolute_volume" >= 0
    AND "alert_thresholds"."surge_pct" >= 0 AND "alert_thresholds"."surge_pct" < 'Infinity'::double precision
  );--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_values_check" CHECK ("alerts"."forecast_volume" >= 0 AND "alerts"."threshold_value" >= 0);--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_workflow_check" CHECK (
    ("alerts"."status" = 'active' AND "alerts"."acknowledged_by" IS NULL AND "alerts"."acknowledged_at" IS NULL)
    OR ("alerts"."status" = 'acknowledged' AND "alerts"."acknowledged_by" IS NOT NULL AND "alerts"."acknowledged_at" IS NOT NULL)
  );--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_forecast_evidence_check" CHECK (
    "alerts"."forecast_run_id" IS NULL
    OR (
      "alerts"."bank_id" IS NOT NULL AND "alerts"."threshold_window_hours" IS NOT NULL
      AND "alerts"."threshold_window_hours" = 1 AND "alerts"."trigger" IS NOT NULL
      AND "alerts"."trigger" IN ('absolute', 'surge', 'both')
      AND ("alerts"."trigger" = 'surge' OR "alerts"."absolute_threshold" IS NOT NULL)
      AND ("alerts"."trigger" = 'absolute' OR "alerts"."surge_threshold_pct" IS NOT NULL)
      AND ("alerts"."absolute_threshold" IS NULL OR "alerts"."absolute_threshold" >= 0)
      AND ("alerts"."surge_threshold_pct" IS NULL OR (
        "alerts"."surge_threshold_pct" >= 0 AND "alerts"."surge_threshold_pct" < 'Infinity'::double precision
      ))
    )
  );--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_time_order_check" CHECK ("events"."end_at" > "events"."start_at");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_channels_check" CHECK (
    CASE WHEN jsonb_typeof("events"."channels") = 'array'
      THEN jsonb_array_length("events"."channels") > 0
      ELSE false
    END
  );--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_visibility_scope_check" CHECK (
    ("events"."visibility" = 'org_private' AND "events"."status" = 'org_private' AND "events"."bank_id" IS NOT NULL)
    OR ("events"."visibility" = 'global' AND "events"."status" IN ('pending_approval', 'approved', 'rejected'))
  );--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_scope_check" CHECK (
    ("users"."role" = 'OPERATOR' AND "users"."bank_id" IS NULL)
    OR ("users"."role" IN ('BANK_ADMIN', 'BANK_USER') AND "users"."bank_id" IS NOT NULL)
  );
--> statement-breakpoint
INSERT INTO "event_versions" ("event_id", "version", "recorded_at", "eligible_at", "snapshot")
SELECT e."id", 1, e."updated_at",
  CASE
    WHEN e."status" = 'approved'
      AND e."confidence" IN ('confirmed', 'estimated')
      AND h."published_at" IS NOT NULL
    THEN GREATEST(e."updated_at", h."published_at")
  END,
  jsonb_build_object(
    'title', e."title", 'category', e."category", 'start_at', e."start_at",
    'end_at', e."end_at", 'channels', e."channels", 'expected_impact', e."expected_impact",
    'confidence', e."confidence", 'visibility', e."visibility", 'status', e."status",
    'bank_id', e."bank_id", 'description', e."description"
  )
FROM "events" AS e
LEFT JOIN LATERAL (
  SELECT max("created_at") AS "published_at"
  FROM "event_history"
  WHERE "event_id" = e."id" AND "new_status" = 'approved'
) AS h ON true;
--> statement-breakpoint
INSERT INTO "audit_entries" (
  "action", "target_type", "target_id", "bank_id", "actor_id", "actor_email",
  "actor_role", "before", "after", "comment", "occurred_at"
)
SELECT 'event_' || h."action", 'event', h."event_id"::text, e."bank_id", u."id",
  h."actor_email", h."actor_role",
  CASE WHEN h."previous_status" IS NOT NULL THEN jsonb_build_object('status', h."previous_status") END,
  jsonb_build_object('status', h."new_status"), h."comment", h."created_at"
FROM "event_history" AS h
JOIN "events" AS e ON e."id" = h."event_id"
LEFT JOIN "users" AS u ON u."email" = h."actor_email";
--> statement-breakpoint
INSERT INTO "audit_entries" (
  "action", "target_type", "target_id", "bank_id", "actor_id", "actor_email",
  "before", "after", "occurred_at"
)
SELECT 'alert_acknowledged', 'alert', a."id"::text, a."bank_id", u."id", a."acknowledged_by",
  '{"status":"active"}'::jsonb, '{"status":"acknowledged"}'::jsonb, a."acknowledged_at"
FROM "alerts" AS a
LEFT JOIN "users" AS u ON u."email" = a."acknowledged_by"
WHERE a."status" = 'acknowledged';
