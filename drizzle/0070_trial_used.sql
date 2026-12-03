-- Persistent marker for a spent free trial.
--
-- trial_ends_at / trial_plan are cleared when a user subscribes, so a lapsed
-- subscription could otherwise make the account look trial-eligible again.
-- trial_used_at is set when a trial starts and never cleared, so "one free
-- trial per account" survives cancellation and re-subscription.
--
-- Apply: DATABASE_URL='postgresql://…' node scripts/apply-migration.cjs drizzle/0070_trial_used.sql

ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_used_at" timestamptz;

-- Backfill accounts that already trialed before this column existed.
UPDATE "user_role"
SET "trial_used_at" = COALESCE("trial_ends_at", "granted_at")
WHERE "trial_used_at" IS NULL
  AND ("trial_ends_at" IS NOT NULL OR "trial_plan" IS NOT NULL);
