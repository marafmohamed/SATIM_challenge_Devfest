CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"skill" varchar(64) NOT NULL,
	"user_email" varchar(255) NOT NULL,
	"user_role" varchar(32) NOT NULL,
	"bank_id" varchar(64),
	"client_request_id" varchar(64),
	"locale" varchar(8) NOT NULL,
	"input" text NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(24) NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" jsonb,
	"provider" varchar(64),
	"model" varchar(128),
	"prompt_version" varchar(64),
	"error" text,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_runs_user_request_idx" ON "agent_runs" USING btree ("user_email","client_request_id");