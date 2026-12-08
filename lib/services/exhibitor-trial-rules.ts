/**
 * Constants and types for the exhibitor publishing state.
 *
 * Deliberately a plain module, not "use server": a "use server" file may only
 * export async functions, and exporting a const from one strips every export
 * from the module. The async side lives in ./exhibitor-trial.ts.
 */

import type { BillingCycle, ExhibitorPlan } from "@/lib/entitlements";

export const TRIAL_DAYS = 30;

/**
 * The paid exhibitor subscription in force, for the plan picker's
 * "Your current plan" card. A trial is reported separately (`inTrial`) so the
 * picker can keep the conversion CTA on the trial tier instead of disabling it.
 */
export type ExhibitorSubscription = {
  /** The tier in force; "free" when nothing is paid and no trial is running. */
  plan: ExhibitorPlan;
  planLabel: string;
  /** The plan is a running 14-day trial rather than a settled purchase. */
  inTrial: boolean;
  /** Billing option of the latest settled purchase; null for a grandfathered or trial plan. */
  billingCycle: BillingCycle | null;
  /** End of the paid term — the date the plan renews. Null when not recorded. */
  renewsAt: Date | null;
};

export type TrialState = {
  /** No company yet — the caller isn't an exhibitor. */
  isExhibitor: boolean;
  /** Holds an active, unexpired PAID exhibitor plan. False during a 14-day trial. */
  subscribed: boolean;
  /** Paid plan OR active 14-day trial — the entitlement to run a showroom. */
  hasActivePlan: boolean;
  /** The 14-day trial ran out and no paid plan replaced it. */
  trialEnded: boolean;
  /** The exhibitor tier this account is on; "free" when unsubscribed. */
  plan: ExhibitorPlan;
  inTrial: boolean;
  /** Whole days left in the window; 0 once it has lapsed. */
  daysLeft: number;
  publishedCount: number;
  /** Published listings allowed right now — 0 with no plan or trial. */
  listingCap: number;
  /** May this exhibitor publish one more product right now? */
  canPublish: boolean;
  /** Why not, when canPublish is false — drives the plan prompt the UI raises. */
  reason: "ok" | "plan_limit_reached" | "plan_required" | "not_exhibitor";
};

/** Active listings currently sitting in one registered shop/category. */
export type ExhibitorCategoryUsage = { name: string; count: number };

/**
 * A flat read of the exhibitor's plan and how much of it is already used, for
 * the plan/limit banners. Caps themselves are owned by contributor
 * ./exhibitor-plan-rules.ts and resolved through `getExhibitorLimitSummary()`.
 */
export type ExhibitorLimitSummary = {
  plan: ExhibitorPlan;
  planLabel: string;
  /** Categories (shops) the plan allows, and how many are registered. */
  categoryCap: number;
  categoryUsed: number;
  /** Total active listing allowance, freely split across categories. */
  totalCap: number;
  totalActive: number;
  /** Per-category active counts for the registered shops. */
  categories: ExhibitorCategoryUsage[];
  /** Every category slot is taken. */
  atCategoryLimit: boolean;
  /** The overall listing allowance is used up. */
  atUploadLimit: boolean;
  /** The next tier up, if any — for the upgrade CTA. */
  nextPlanLabel: string | null;
};
