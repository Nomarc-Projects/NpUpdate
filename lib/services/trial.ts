"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db/client";
import { ensureRecentColumns, isUndefinedColumn } from "@/lib/db/ensure-columns";
import { userRole } from "@/lib/db/schema";
import { requireUserId } from "@/lib/server-user";
import { getOnboardingStep, getOwnCompany } from "@/lib/company-internal";
import { isStackableRole, type StackableRole } from "@/lib/roles-internal";
import { type Plan, asExhibitorPlan, isExhibitorPlan } from "@/lib/entitlements";
import {
  TRIAL_DAYS,
  DAY_MS,
  type TrialEligibility,
} from "@/lib/services/trial-rules";

/** One free trial per account — shared by every plan ladder. */
export type TrialStatus = {
  /** A trial has ever been started on this account, including the active one. */
  used: boolean;
  inTrial: boolean;
  plan: Plan | null;
  role: StackableRole | null;
  daysLeft: number;
};

type TrialUsage = {
  used: boolean;
  active: { plan: Plan; role: StackableRole; endsAt: Date } | null;
};

/**
 * Reads every role row for the account. Trials are account-wide: one row
 * starting a trial spends the only free trial, so the professional ladder
 * can't offer another after the exhibitor ladder used it (or vice versa).
 * Revoked rows still count — a deleted profile doesn't restore the trial.
 */
type TrialRow = {
  role: string;
  status: string;
  trialEndsAt: Date | null;
  trialPlan: string | null;
  trialUsedAt: Date | null;
};

async function resolveTrialUsage(uid: string): Promise<TrialUsage> {
  // `trial_used_at` (0070) may not exist yet on an environment that deployed
  // before the migration was applied. Try to add the additive columns, then
  // fall back to the older stamps so a plans page still renders — a stale
  // schema must never surface as "Something went wrong".
  await ensureRecentColumns();

  let rows: TrialRow[];
  try {
    rows = await db
      .select({
        role: userRole.role,
        status: userRole.status,
        trialEndsAt: userRole.trialEndsAt,
        trialPlan: userRole.trialPlan,
        trialUsedAt: userRole.trialUsedAt,
      })
      .from(userRole)
      .where(eq(userRole.userId, uid));
  } catch (error) {
    if (!isUndefinedColumn(error)) throw error;
    const legacy = await db
      .select({
        role: userRole.role,
        status: userRole.status,
        trialEndsAt: userRole.trialEndsAt,
        trialPlan: userRole.trialPlan,
      })
      .from(userRole)
      .where(eq(userRole.userId, uid));
    rows = legacy.map((row) => ({ ...row, trialUsedAt: null }));
  }

  const now = Date.now();
  let used = false;
  let active: TrialUsage["active"] = null;

  for (const row of rows) {
    // trial_used_at survives subscription (which clears the active trial
    // stamps), so it is the permanent record that the trial was spent.
    if (row.trialUsedAt !== null || row.trialEndsAt !== null || row.trialPlan !== null) {
      used = true;
    }
    if (
      row.status === "active" &&
      row.trialPlan &&
      row.trialEndsAt &&
      row.trialEndsAt.getTime() > now
    ) {
      active = {
        plan: row.trialPlan as Plan,
        role: row.role as StackableRole,
        endsAt: row.trialEndsAt,
      };
    }
  }

  return { used, active };
}

/**
 * Whether an exhibitor can still start the account's one free trial. A trial
 * that is active or has already run is spent, and an active paid exhibitor
 * plan doesn't need one. Users with no exhibitor role yet are still eligible:
 * they see the trial CTA, then complete registration before it can start.
 */
async function resolveExhibitorTrialEligibility(uid: string): Promise<TrialEligibility> {
  const usage = await resolveTrialUsage(uid);
  if (usage.active) return { eligible: false, reason: "active_trial" };
  if (usage.used) return { eligible: false, reason: "trial_used" };

  const [row] = await db
    .select({
      plan: userRole.plan,
      currentPeriodEnd: userRole.currentPeriodEnd,
    })
    .from(userRole)
    .where(and(eq(userRole.userId, uid), eq(userRole.role, "exhibitor"), eq(userRole.status, "active")))
    .limit(1);

  // A live paid plan already covers the account; don't offer a trial on top.
  if (row) {
    const now = Date.now();
    const plan = asExhibitorPlan(row.plan);
    const periodEnd = row.currentPeriodEnd?.getTime() ?? null;
    if (plan !== "free" && (periodEnd === null || periodEnd > now)) {
      return { eligible: false, reason: "subscribed" };
    }
  }

  return { eligible: true, reason: "eligible" };
}

/** Trial eligibility for the signed-in user — drives the monthly plan cards. */
export async function getMyExhibitorTrialEligibility(): Promise<TrialEligibility> {
  const uid = await requireUserId();
  try {
    return await resolveExhibitorTrialEligibility(uid);
  } catch (error) {
    // The exhibitor plans page must still render if the trial read fails
    // (stale schema, transient DB error). Don't offer a trial we can't verify.
    console.error("[trial] could not read exhibitor trial eligibility:", error instanceof Error ? error.message : error);
    return { eligible: false, reason: "trial_used" };
  }
}

/** Account-wide trial state — drives the plans page and subscription hand-off. */
export async function getMyTrialStatus(): Promise<TrialStatus> {
  const uid = await requireUserId();
  try {
    const usage = await resolveTrialUsage(uid);
    if (!usage.active) {
      return { used: usage.used, inTrial: false, plan: null, role: null, daysLeft: 0 };
    }
    return {
      used: true,
      inTrial: true,
      plan: usage.active.plan,
      role: usage.active.role,
      daysLeft: Math.max(0, Math.ceil((usage.active.endsAt.getTime() - Date.now()) / DAY_MS)),
    };
  } catch (error) {
    // Last line of defence for the plans page. If the read fails, report the
    // trial as unavailable (no "Start trial" CTA) rather than throwing into the
    // dashboard error boundary.
    console.error("[trial] could not read trial status:", error instanceof Error ? error.message : error);
    return { used: true, inTrial: false, plan: null, role: null, daysLeft: 0 };
  }
}

/**
 * Starts the account's one 14-day trial for the given plan. No payment step:
 * the role row itself carries the trial entitlement, and the plan slug gives
 * the account that tier's limits until the trial lapses.
 * Returns the trial end date.
 */
export type StartTrialResult =
  /** `next` is where the flow continues: profile setup, or My Products when the
   *  company profile is already complete. */
  | { trialEndsAt: Date; next: "/dashboard/add-product" | "/dashboard/my-products" }
  | { error: string };

export async function startTrial(plan: Plan): Promise<StartTrialResult> {
  const uid = await requireUserId();

  // The trial row writes `trial_used_at`; make sure the additive column exists
  // before the insert on an environment that is a migration behind.
  await ensureRecentColumns();

  // Determine which role this plan belongs to
  const role = isExhibitorPlan(plan) ? "exhibitor" : "professional";

  if (!isStackableRole(role)) {
    return { error: "Invalid role for trial" };
  }

  // A trial does not require the role (or company profile) to exist yet. The
  // Showcase Product flow chooses a plan before company setup, so the trial row
  // itself is what grants the exhibitor role; the profile is collected next.
  // Previously this rejected every first-time buyer and sent them back to the
  // profile step, creating the plans ↔ registration loop.

  const usage = await resolveTrialUsage(uid);
  if (usage.used) {
    return usage.active
      ? { error: "You already have an active free trial." }
      : { error: "You've already used your free trial. Choose a plan to subscribe." };
  }

  const trialStartsAt = new Date();
  const trialEndsAt = new Date(trialStartsAt.getTime() + TRIAL_DAYS * DAY_MS);

  await db
    .insert(userRole)
    .values({
      userId: uid,
      role,
      status: "active",
      source: "trial",
      plan,
      trialEndsAt,
      trialPlan: plan,
      trialUsedAt: trialStartsAt,
    })
    .onConflictDoUpdate({
      target: [userRole.userId, userRole.role],
      set: {
        status: "active",
        plan,
        trialEndsAt,
        trialPlan: plan,
        trialUsedAt: sql`coalesce(${userRole.trialUsedAt}, ${trialStartsAt})`,
        pendingPlan: null,
      },
    });

  // Where the flow continues. A finished company profile goes straight to My
  // Products; everything else continues with profile setup. Decided here (not
  // in the client) so a completed profile is never sent back through the wizard.
  let next: "/dashboard/add-product" | "/dashboard/my-products" = "/dashboard/add-product";
  if (isExhibitorPlan(plan)) {
    try {
      const company = await getOwnCompany(uid);
      if (company) {
        const step = await getOnboardingStep(uid);
        // `step-3` is the wizard's completion stamp. Profiles created before
        // the column existed read as null; treat a populated business identity
        // as complete so legacy exhibitors aren't sent back through setup.
        const legacyComplete =
          step === null &&
          !!company.name &&
          (!!company.companyType || (company.categories?.length ?? 0) > 0);
        if (step === "step-3" || legacyComplete) next = "/dashboard/my-products";
      }
    } catch {
      // Never block a started trial on the routing lookup — default to setup.
    }
  }

  // The next request should see the new role/trial immediately (the plans
  // screen navigates straight on to profile setup or My Products).
  revalidatePath("/dashboard/add-product");
  revalidatePath("/dashboard/my-products");
  revalidatePath("/dashboard/plans");
  revalidatePath("/dashboard/plans/exhibitor");
  return { trialEndsAt, next };
}

/**
 * Checks if the user has an active trial for the given role.
 * Returns the trial plan and end date if active, null otherwise.
 */
export async function getActiveTrial(userId: string, role: StackableRole): Promise<{ plan: Plan; endsAt: Date } | null> {
  const [row] = await db
    .select({ plan: userRole.plan, trialEndsAt: userRole.trialEndsAt, trialPlan: userRole.trialPlan })
    .from(userRole)
    .where(and(eq(userRole.userId, userId), eq(userRole.role, role), eq(userRole.status, "active")))
    .limit(1);

  if (!row || !row.trialEndsAt || !row.trialPlan) return null;
  if (row.trialEndsAt.getTime() <= Date.now()) return null;

  return { plan: row.trialPlan as Plan, endsAt: row.trialEndsAt };
}

/**
 * Clears the active trial for a role (used when the user subscribes). The
 * permanent `trial_used_at` stamp is deliberately left intact.
 */
export async function clearTrial(userId: string, role: StackableRole): Promise<void> {
  await db
    .update(userRole)
    .set({ trialEndsAt: null, trialPlan: null })
    .where(and(eq(userRole.userId, userId), eq(userRole.role, role)));
}