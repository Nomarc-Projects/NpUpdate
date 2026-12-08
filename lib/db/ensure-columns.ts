import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";

/**
 * Columns that shipped in migrations after an environment may have gone live.
 *
 * The deploy pipeline builds an image but does not run `drizzle/*.sql` (the
 * runtime image doesn't even contain the `drizzle/` directory), so a deploy can
 * reach production one migration ahead of the database. That is exactly how the
 * plans page broke: `getMyTrialStatus()` started selecting `user_role.trial_used_at`
 * before `0070_trial_used.sql` had been applied, the unguarded query threw
 * `42703 column "trial_used_at" does not exist`, and the dashboard error
 * boundary rendered "Something went wrong".
 *
 * Every statement below is `ADD COLUMN IF NOT EXISTS`, so it is safe to run on a
 * database that already has the column. We run it lazily (once per process,
 * with a short backoff on failure) instead of at boot: it only costs anything on
 * the first request that needs one of these columns, and it can never block a
 * render if the database briefly rejects DDL.
 */
const COLUMNS = [
  `ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_used_at" timestamptz`,
  `ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_ended_email_sent_at" timestamptz`,
  `ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_reminder_10_sent_at" timestamptz`,
  `ALTER TABLE "user_role" ADD COLUMN IF NOT EXISTS "trial_reminder_13_sent_at" timestamptz`,
  `ALTER TABLE "company" ADD COLUMN IF NOT EXISTS "onboarding_step" text`,
];

let ready = false;
let running: Promise<void> | null = null;
let failedAt = 0;
/** Don't hammer DDL on every request if the database user lacks ALTER rights. */
const RETRY_MS = 5 * 60 * 1000;

/** True for Postgres/CockroachDB's "column does not exist" error. */
export function isUndefinedColumn(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "42703"
  );
}

/**
 * Ensure the recent additive columns exist. Resolves `true` when the schema is
 * known-good, `false` when the DDL could not be applied (callers then fall back
 * to their previous behaviour instead of throwing).
 */
export function ensureRecentColumns(): Promise<boolean> {
  if (ready) return Promise.resolve(true);
  if (running) return running.then(() => ready);
  if (failedAt && Date.now() - failedAt < RETRY_MS) return Promise.resolve(false);

  running = (async () => {
    for (const statement of COLUMNS) {
      await db.execute(sql.raw(statement));
    }
    ready = true;
  })()
    .catch((error) => {
      failedAt = Date.now();
      console.error(
        "[db] could not ensure recent columns — falling back to legacy reads:",
        error instanceof Error ? error.message : error,
      );
    })
    .finally(() => {
      running = null;
    });

  return running.then(() => ready);
}
