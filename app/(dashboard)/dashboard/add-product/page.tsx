import { redirect } from "next/navigation";
import { AddProductForm } from "./add-product-form";
import { ExhibitorGuidelinesStep } from "./guidelines-step";
import { getViewer } from "@/lib/viewer-server";
import { getExhibitorLimitSummary, getTrialState, resolveExhibitorPlan } from "@/lib/services/exhibitor-trial";
import { getMyCompany } from "@/lib/services/company";
import { getMyExhibitorGuidelineAcceptanceStatus } from "@/lib/services/exhibitor-onboarding";
import { getOwnCompany } from "@/lib/company-internal";
import { requireUserId } from "@/lib/server-user";
import { ExhibitorGate } from "@/components/dashboard/onboarding/exhibitor-gate";
import { PLAN_LABEL } from "@/lib/entitlements";

export const metadata = { title: "Showcase Product" };

/**
 * Showcase Product funnel, in the order the buyer actually needs it:
 * guidelines → subscription plan/trial → company profile → the Add Product
 * form.
 *
 * - Guidelines are accepted here once. A missing acceptance or an older
 *   version sends the user to that step before anything else.
 * - The plan comes BEFORE the profile. `resolveExhibitorPlan` reads the role
 *   row directly, so an active trial or paid period counts even when no company
 *   row exists yet — which is exactly the state a buyer is in immediately after
 *   starting a trial or paying.
 * - The company profile (business identity + documents) is the single
 *   "exhibitor registration" step. Existing exhibitors who already have both a
 *   plan and a profile land straight on the product form.
 * - A lapsed/absent plan redirects to plan selection; `createProduct` enforces
 *   the same entitlement independently because the URL is typeable.
 */
export default async function AddProductPage() {
  const viewer = await getViewer();
  const isExhibitor = viewer.heldRoles.has("exhibitor") || viewer.activeRole === "exhibitor";
  const guidelineStatus = await getMyExhibitorGuidelineAcceptanceStatus();
  // A stale version always re-prompts. A missing row only blocks non-exhibitors;
  // legacy exhibitors predate this consent record and shouldn't be interrupted.
  const needsGuidelines =
    !guidelineStatus.accepted && (!isExhibitor || guidelineStatus.version !== null);

  if (needsGuidelines) return <ExhibitorGuidelinesStep />;

  const uid = await requireUserId();

  // Plan first: trial or paid. This is deliberately before the company check so
  // a buyer who just activated a plan is sent to profile setup, not back to the
  // plans page to "come back later".
  const plan = await resolveExhibitorPlan(uid);
  if (plan === "free") redirect("/dashboard/plans/exhibitor");

  // Company profile is the one exhibitor-registration step. No company row yet
  // means setup is still pending, regardless of whether the role row exists.
  const companyRow = await getOwnCompany(uid);
  if (!companyRow) return <ExhibitorGate />;

  // Defensive: a plan can lapse between the read above and this point (or a
  // stale trial stamp can race a payment). The form must never render without
  // a live entitlement.
  const trial = await getTrialState().catch(() => null);
  if (!trial?.hasActivePlan) redirect("/dashboard/plans/exhibitor");

  const [company, limits] = await Promise.all([
    getMyCompany().catch(() => null),
    getExhibitorLimitSummary().catch(() => null),
  ]);
  const allowedCategories = company?.data?.categories ?? [];

  return (
    <AddProductForm
      allowedCategories={allowedCategories}
      limits={limits}
      trial={trial?.inTrial ? { daysLeft: trial.daysLeft, planLabel: PLAN_LABEL[trial.plan] } : null}
    />
  );
}
