"use server";

import { and, count, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { ensureRecentColumns } from "@/lib/db/ensure-columns";
import { company, paymentTransaction, product, userRole } from "@/lib/db/schema";
import { requireUserId } from "@/lib/server-user";
import { asExhibitorPlan, getNextPlan, PLAN_LABEL, type ExhibitorPlan } from "@/lib/entitlements";
import { type ExhibitorLimitSummary, type ExhibitorSubscription, type TrialState } from "@/lib/services/exhibitor-trial-rules";
import {
  EXHIBITOR_CATEGORY_CAP,
  getExhibitorTotalListingCap,
} from "@/lib/services/exhibitor-plan-rules";
import { getActiveTrial } from "@/lib/services/trial";
import { sweepTrialEndedEmails, sweepTrialReminders } from "@/lib/services/trial-expiry";

/**
 * Exhibitor publishing requires an active paid plan OR an active 14-day trial.
 * Account setup (the onboarding wizard) grants the exhibitor role; "Start
 * 14-day trial" activates the trial on the plans screen. When a trial lapses
 * unpaid, new publishing is blocked AND the catalogue is withheld from public
 * reads (see product-visibility.ts) — the products themselves are kept and
 * remain editable in the owner's dashboard.
 *
 * The rule lives here alone. `createProduct`, `setProductStatus`, the catalog
 * UI and the billing panel all defer to `getTrialState()` — a second copy of
 * "is this allowed" would drift from this one within a release. Constants and
 * types are in ./exhibitor-trial-rules.ts, since a "use server" module may only
 * export async functions.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The active paid exhibitor tier this account is on, or "free". An expired
 * period no longer counts — the gate must not let a lapsed subscription
 * through. `asExhibitorPlan` also absorbs rows still holding a professional
 * slug from before the exhibitor ladder existed; those grant nothing rather
 * than being mistaken for a paid tier.
 *
 * Also checks for active 14-day trial (trial_ends_at + trial_plan on user_role).
 */
export async function resolveExhibitorPlan(uid: string): Promise<ExhibitorPlan> {
  // Check for active trial first
  const trial = await getActiveTrial(uid, "exhibitor");
  if (trial) return trial.plan as ExhibitorPlan;

  const rows = await db
    .select({ plan: userRole.plan, currentPeriodEnd: userRole.currentPeriodEnd, trialEndsAt: userRole.trialEndsAt })
    .from(userRole)
    .where(and(eq(userRole.userId, uid), eq(userRole.role, "exhibitor"), eq(userRole.status, "active")));
  for (const r of rows) {
    const p = asExhibitorPlan(r.plan);
    if (p === "free") continue;
    // A null period end is a pre-0038 subscription — grandfathered. A past one
    // is lapsed, so it grants nothing until renewed.
    if (r.currentPeriodEnd && r.currentPeriodEnd.getTime() <= Date.now()) continue;
    // A trial writes the plan slug but no period end. Once it lapses, its row
    // looks like a grandfathered subscription unless the trial stamp rules it
    // out — purchasing clears trialEndsAt, so this only rejects expired trials.
    if (!r.currentPeriodEnd && r.trialEndsAt) continue;
    return p;
  }
  return "free";
}

/**
 * Current publishing standing for the signed-in exhibitor.
 *
 * Expiry is read lazily (there is no cron in this app). When the trial lapses
 * unpaid, `trialEnded` turns on the dashboard banner and public reads hide the
 * catalogue via `publicShowroomVisibility()`; the rows stay in the owner's
 * account and remain editable. The same read opportunistically sends the
 * one-time "products are hidden" email if it hasn't gone out yet.
 */
export async function getTrialState(): Promise<TrialState> {
  const uid = await requireUserId();

  // The reminder markers (0071/0072) are selected below. Make sure they exist
  // on a database that deployed before those migrations were applied.
  await ensureRecentColumns();

  const [co] = await db
    .select({ id: company.id })
    .from(company)
    .where(eq(company.ownerUserId, uid))
    .limit(1);

  if (!co) {
    return { isExhibitor: false, subscribed: false, hasActivePlan: false, trialEnded: false, plan: "free", inTrial: false, daysLeft: 0, publishedCount: 0, listingCap: 0, canPublish: false, reason: "not_exhibitor" };
  }

  // Check for active 14-day plan trial
  const trial = await getActiveTrial(uid, "exhibitor");
  const inPlanTrial = !!trial;
  const plan = inPlanTrial ? (trial.plan as ExhibitorPlan) : await resolveExhibitorPlan(uid);
  const subscribed = plan !== "free" && !inPlanTrial;

  // A trial that ran out without a paid plan taking over — drives the
  // "subscribe to continue" prompt and the one-time notice email. Purchasing
  // clears trialEndsAt.
  // If the reminder columns are somehow still absent (DDL rejected), treat the
  // row as having no trial stamps rather than failing the whole page.
  const roleRows = await db
    .select({
      trialEndsAt: userRole.trialEndsAt,
      trialEndedEmailSentAt: userRole.trialEndedEmailSentAt,
      trialReminder10SentAt: userRole.trialReminder10SentAt,
      trialReminder13SentAt: userRole.trialReminder13SentAt,
    })
    .from(userRole)
    .where(and(eq(userRole.userId, uid), eq(userRole.role, "exhibitor"), eq(userRole.status, "active")))
    .limit(1)
    .catch(() => []);
  const role = roleRows[0];
  const trialEnded = !inPlanTrial && !!role?.trialEndsAt && role.trialEndsAt.getTime() <= Date.now();

  // Only pay for the sweep query when this account is newly lapsed and the
  // notice hasn't been claimed yet.
  if (trialEnded && !role?.trialEndedEmailSentAt) {
    await sweepTrialEndedEmails(uid);
  }

  // Day-10/day-13 reminders are swept lazily from this read as well as the
  // mail-drain tick. Only the final four days can have one due, and the
  // persisted markers stop the query once both have been delivered.
  const trialDaysLeft = inPlanTrial && trial
    ? Math.max(0, Math.ceil((trial.endsAt.getTime() - Date.now()) / DAY_MS))
    : 0;
  if (
    inPlanTrial &&
    trialDaysLeft <= 4 &&
    (!role?.trialReminder10SentAt || !role?.trialReminder13SentAt)
  ) {
    await sweepTrialReminders(uid);
  }

  const [pub] = await db
    .select({ n: count() })
    .from(product)
    .where(and(eq(product.companyId, co.id), eq(product.status, "active")));
  const publishedCount = Number(pub?.n ?? 0);

  // A 14-day trial grants the plan's full listing allowance. Losing that
  // entitlement only blocks NEW listings — existing ones stay public.
  const hasActivePlan = subscribed || inPlanTrial;
  const listingCap = hasActivePlan ? getExhibitorTotalListingCap(plan) : 0;
  const canPublish = publishedCount < listingCap;
  const reason: TrialState["reason"] = canPublish
    ? "ok"
    : hasActivePlan ? "plan_limit_reached"
    : "plan_required";

  return {
    isExhibitor: true,
    subscribed,
    hasActivePlan,
    trialEnded,
    plan,
    inTrial: inPlanTrial,
    daysLeft: trialDaysLeft,
    publishedCount,
    listingCap,
    canPublish,
    reason
  };
}

/**
 * The exhibitor's paid subscription, as the plan picker needs it: current tier,
 * billing option and renewal date. A trial wins over any stale plan slug on the
 * row, and a lapsed trial/term is reported as free so the picker never badges a
 * plan the account no longer holds.
 */
export async function getExhibitorSubscription(): Promise<ExhibitorSubscription> {
  const uid = await requireUserId();

  const trial = await getActiveTrial(uid, "exhibitor");
  if (trial) {
    const plan = trial.plan as ExhibitorPlan;
    return { plan, planLabel: PLAN_LABEL[plan], inTrial: true, billingCycle: null, renewsAt: null };
  }

  const [row] = await db
    .select({
      plan: userRole.plan,
      currentPeriodEnd: userRole.currentPeriodEnd,
      trialEndsAt: userRole.trialEndsAt,
    })
    .from(userRole)
    .where(and(eq(userRole.userId, uid), eq(userRole.role, "exhibitor"), eq(userRole.status, "active")))
    .limit(1);

  const plan = asExhibitorPlan(row?.plan);
  const periodEnd = row?.currentPeriodEnd ?? null;
  // A trial writes the plan slug but no period end; its old stamp proves the
  // row is a used trial, not a grandfathered subscription. This mirrors the
  // expiry rule in resolveExhibitorPlan().
  const lapsedTrial = !periodEnd && !!row?.trialEndsAt;
  const live = plan !== "free" && !lapsedTrial && (!periodEnd || periodEnd.getTime() > Date.now());
  if (!live) {
    return { plan: "free", planLabel: PLAN_LABEL.free, inTrial: false, billingCycle: null, renewsAt: null };
  }

  // The billing option isn't stored on the role row — it belongs to the
  // purchase. Use the latest settled purchase of this tier; a subscription that
  // predates the transactions table has no row and reports null.
  const [tx] = await db
    .select({ cycle: paymentTransaction.cycle })
    .from(paymentTransaction)
    .where(and(
      eq(paymentTransaction.userId, uid),
      eq(paymentTransaction.plan, plan),
      eq(paymentTransaction.status, "success"),
    ))
    .orderBy(desc(paymentTransaction.createdAt))
    .limit(1)
    .catch(() => []);

  const cycle = tx?.cycle;
  const billingCycle = cycle === "monthly" || cycle === "biannual" || cycle === "annual" ? cycle : null;
  return { plan, planLabel: PLAN_LABEL[plan], inTrial: false, billingCycle, renewsAt: periodEnd };
}

/**
 * Throws when the caller may not publish. Called by createProduct and
 * setProductStatus so the limit holds even if the request never touched our UI.
 */
export async function assertCanPublish(): Promise<void> {
  const t = await getTrialState();
  if (t.canPublish) return;
  throw new Error(
    t.reason === "plan_limit_reached"
      ? `You've reached your plan's total product limit — ${t.listingCap} active product${t.listingCap === 1 ? "" : "s"} allowed in total, in any category.${upgradeHint(t.plan)} Unpublish one to make room.`
      : "Choose an exhibitor plan to publish products to your showroom.",
  );
}

/** ", Upgrade to Exhibitors to add more." — empty once on the top tier. */
function upgradeHint(plan: ExhibitorPlan): string {
  const next = getNextPlan(plan, "exhibitor");
  return next ? ` Upgrade to ${PLAN_LABEL[next]} to add more.` : "";
}

/**
 * The exhibitor's plan plus how much of it is used — powers the plan-limit
 * banner. Null when there's no company (the caller isn't an exhibitor yet).
 */
export async function getExhibitorLimitSummary(): Promise<ExhibitorLimitSummary | null> {
  const uid = await requireUserId();
  const [co] = await db
    .select({ id: company.id, categories: company.categories })
    .from(company)
    .where(eq(company.ownerUserId, uid))
    .limit(1);
  if (!co) return null;

  const plan = await resolveExhibitorPlan(uid);
  const categoryCap = EXHIBITOR_CATEGORY_CAP[plan];
  const totalCap = getExhibitorTotalListingCap(plan);

  const grouped = await db
    .select({ category: product.category, n: count() })
    .from(product)
    .where(and(eq(product.companyId, co.id), eq(product.status, "active")))
    .groupBy(product.category);
  const byCategory = new Map<string, number>();
  for (const g of grouped) if (g.category) byCategory.set(g.category, Number(g.n ?? 0));
  // Count every grouped row, including products with no category. Enforcement
  // in getTrialState() counts all active products, so the banner must agree or
  // an exhibitor could be blocked without ever seeing the total-limit message.
  const totalActive = grouped.reduce((sum, g) => sum + Number(g.n ?? 0), 0);

  const registered = co.categories ?? [];
  const categories = registered.map((name) => ({ name, count: byCategory.get(name) ?? 0 }));
  const atCategoryLimit = registered.length >= categoryCap;
  const atUploadLimit = totalActive >= totalCap;

  const next = getNextPlan(plan, "exhibitor");
  return {
    plan,
    planLabel: PLAN_LABEL[plan],
    categoryCap,
    categoryUsed: registered.length,
    totalCap,
    totalActive,
    categories,
    atCategoryLimit,
    atUploadLimit,
    nextPlanLabel: next ? PLAN_LABEL[next] : null,
  };
}
