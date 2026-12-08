import { redirect } from "next/navigation";
import { AddProductForm } from "./add-product-form";
import { ExhibitorGuidelinesStep } from "./guidelines-step";
import { getViewer } from "@/lib/viewer-server";
import { getExhibitorLimitSummary, getTrialState, resolveExhibitorPlan } from "@/lib/services/exhibitor-trial";
import { getMyCompany } from "@/lib/services/company";
import { getMyExhibitorGuidelineAcceptanceStatus } from "@/lib/services/exhibitor-onboarding";
import { getOnboardingStep, getOwnCompany } from "@/lib/company-internal";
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
 * - On return from a partial save, the user resumes at the saved step
 *   with their details filled in (see onboarding_step in the company row).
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

  // Company profile check. If a company row exists, check if the user has
  // partially completed onboarding. If so, resume at the saved step with
  // their details filled in. If onboarding is complete, go straight to
  // the product form.
  const companyRow = await getOwnCompany(uid);
  if (!companyRow) return <ExhibitorGate />;

  // Read the saved onboarding step (raw SQL — the column is not in the
  // Drizzle table so an un-migrated environment can't break company reads).
  const savedStep = await getOnboardingStep(uid);

  // If onboarding is marked complete (step-3), go straight to the product form
  if (savedStep === "step-3") {
    // Defensive: a plan can lapse between reads. Re-check trial state.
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

  // Resume at the saved step with the details already stored on the company
  // row. "step-1" = business identity, "step-2" = documents; "step-3" is
  // handled above (finished → product form).
  const parsedStep = savedStep ? Number(savedStep.split("-")[1]) : 1;
  const step = Number.isFinite(parsedStep) ? Math.min(Math.max(parsedStep, 1), 2) : 1;
  const initialPlan = plan === "sme" || plan === "exhibitor" || plan === "key_player" ? plan : undefined;

  return (
    <ExhibitorGate
      initialStep={step}
      initialPlan={initialPlan}
      initialCompany={{
        name: companyRow.name ?? "",
        headquarters: companyRow.headquarters ?? "",
        about: companyRow.about ?? "",
        companySize: companyRow.companySize ?? "",
        companyType: companyRow.companyType ?? "",
        categories: companyRow.categories ?? [],
        registrationNumber: companyRow.registrationNumber ?? "",
        avatarUrl: companyRow.avatarUrl ?? "",
      }}
    />
  );
}
