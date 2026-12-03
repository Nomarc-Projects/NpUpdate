import { sql } from "drizzle-orm";
import { company } from "@/lib/db/schema";

/**
 * SQL predicate for "this product's showroom is still public".
 *
 * The 14-day trial is the only thing that hides an existing catalogue: when it
 * lapses unpaid we stop showing that exhibitor's products on the Hub and in
 * search. The rows themselves are untouched, and the rule is evaluated on every
 * public read, so paying makes them visible again on the next request — no
 * background job has to restore anything.
 *
 * Predicate (correlated on `company.owner_user_id`):
 *   hidden when an active exhibitor row has a trial that has elapsed and no
 *   live paid period. `setRolePlan` clears `trial_ends_at` on purchase, so a
 *   successful subscription drops out of this condition immediately.
 *
 * Products from accounts that never trialed stay visible: legacy catalogues
 * predate the trial gate, and this change must not silently empty them.
 */
export function publicShowroomVisibility() {
  return sql`NOT EXISTS (
    SELECT 1
    FROM "user_role" ur
    WHERE ur."user_id" = ${company.ownerUserId}
      AND ur."role" = 'exhibitor'
      AND ur."status" = 'active'
      AND ur."trial_ends_at" IS NOT NULL
      AND ur."trial_ends_at" <= now()
      AND (ur."current_period_end" IS NULL OR ur."current_period_end" <= now())
  )`;
}
