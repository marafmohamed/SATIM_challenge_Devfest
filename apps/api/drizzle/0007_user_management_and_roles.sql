ALTER TABLE "users" DROP CONSTRAINT "users_role_scope_check";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "status" varchar(16) DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_login_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_scope_check" CHECK (
    ("users"."role" IN ('SATIM_ADMIN', 'OPERATOR') AND "users"."bank_id" IS NULL)
    OR ("users"."role" IN ('BANK_ADMIN', 'BANK_USER') AND "users"."bank_id" IS NOT NULL)
  );