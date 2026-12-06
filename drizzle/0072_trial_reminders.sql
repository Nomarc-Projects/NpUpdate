-- Per-milestone markers for the day-10 and day-13 free-trial reminders.
--
-- Each reminder is delivered once by both email and in-app notification. The
-- lazy sweep claims the matching marker with a conditional UPDATE before it
-- sends, so two drain ticks (or a tick racing a dashboard read) cannot deliver
-- the same reminder twice. Paying clears trial_ends_at, which takes the row out
-- of the sweep entirely; these markers are never reset.
--
-- Apply: DATABASE_URL='postgresql://…' node scripts/apply-migration.cjs drizzle/0072_trial_reminders.sql

ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_reminder_10_sent_at" timestamptz;
ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_reminder_13_sent_at" timestamptz;
