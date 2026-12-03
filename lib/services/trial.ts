"use server";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { userRole } from "@/lib/db/schema";
import { requireUserId } from "@/lib/server-user";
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
async function resolveTrialUsage(uid: string): Promise<TrialUsage> {
  const rows = await db
    .select({
      role: userRole.role,
      status: userRole.status,
      trialEndsAt: userRole.trialEndsAt,
      trialPlan: userRole.trialPlan,
      trialUsedAt: userRole.trialUsedAt,
    })
    .from(userRole)
    .where(eq(userRole.userId, uid));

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
  return resolveExhibitorTrialEligibility(uid);
}

/** Account-wide trial state — drives the plans page and subscription hand-off. */
export async function getMyTrialStatus(): Promise<TrialStatus> {
  const uid = await requireUserId();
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
}

/**
 * Starts the account's one 14-day trial for the given plan. No payment step:
 * the role row itself carries the trial entitlement, and the plan slug gives
 * the account that tier's limits until the trial lapses.
 * Returns the trial end date.
 */
export async function startTrial(plan: Plan): Promise<{ trialEndsAt: Date } | { error: string }> {
  const uid = await requireUserId();

  // Determine which role this plan belongs to
  const role = isExhibitorPlan(plan) ? "exhibitor" : "professional";

  if (!isStackableRole(role)) {
    return { error: "Invalid role for trial" };
  }

  // Check if user holds this role
  const held = await db
    .select({ role: userRole.role })
    .from(userRole)
    .where(and(eq(userRole.userId, uid), eq(userRole.role, role), eq(userRole.status, "active")))
    .limit(1);

  if (held.length === 0) {
    return { error: `You need to be a ${role} to trial this plan. Complete the ${role} setup first.` };
  }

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

  return { trialEndsAt };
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