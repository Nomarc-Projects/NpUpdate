-- One-time marker for the "your free trial has ended" email.
--
-- The product-hiding rule is evaluated live from trial_ends_at, so the email is
-- the only part that needs a persisted marker. The lazy sweep (and the mail
-- drain tick) sends it once and stamps this column. Paying clears the trial
-- stamps but never this marker.
--
-- Apply: DATABASE_URL='postgresql://…' node scripts/apply-migration.cjs drizzle/0071_trial_ended_email.sql

ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_ended_email_sent_at" timestamptz;
