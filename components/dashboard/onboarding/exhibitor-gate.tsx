import { redirect } from "next/navigation";
import { hasAcceptedExhibitorGuidelines } from "@/lib/services/exhibitor-onboarding";
import { getExhibitorPlanForCurrentUser } from "@/lib/services/company";
import { ExhibitorOnboardingWizard } from "./exhibitor-onboarding-wizard";

/**
 * Shown in place of an exhibitor-track page when the viewer isn't an exhibitor
 * yet. Users who have not accepted the current exhibitor guidelines are sent to
 * the Showcase Product guidelines step first — that screen is the single place
 * acceptance happens, and it routes accepted users on to the plans page.
 *
 * Otherwise this renders the one company-profile setup flow (business identity
 * → documents → summary). The final step calls saveCompany
 * (lib/services/company.ts) which grants the exhibitor role. The chosen plan is
 * read here so the wizard's category cap matches the trial or paid tier the
 * user picked before profile setup. `title`/`description` are retained for
 * backwards-compatibility with existing callers.
 *
 * `initialStep` allows resuming the onboarding wizard at a specific step
 * (1=business identity, 2=documents, 3=complete). When provided, the wizard
 * starts at that step with the user's previously saved details.
 * `initialPlan` is the plan the user chose, for category cap purposes.
 */
export type InitialCompany = {
  name?: string;
  headquarters?: string;
  about?: string;
  companySize?: string;
  companyType?: string;
  categories?: string[];
  registrationNumber?: string;
  avatarUrl?: string;
};

export async function ExhibitorGate(_props?: {
  title?: string;
  description?: string;
  initialStep?: number;
  initialPlan?: "sme" | "exhibitor" | "key_player";
  initialCompany?: InitialCompany;
}) {
  const accepted = await hasAcceptedExhibitorGuidelines();
  if (!accepted) redirect("/dashboard/add-product");
  const plan = await getExhibitorPlanForCurrentUser().catch(() => "free" as const);
  const initialStep = _props?.initialStep ?? 1;
  const initialPlan = _props?.initialPlan ?? (plan === "free" ? undefined : plan);
  return (
    <ExhibitorOnboardingWizard
      initialPlan={initialPlan}
      initialStep={initialStep}
      initialCompany={_props?.initialCompany}
    />
  );
}
