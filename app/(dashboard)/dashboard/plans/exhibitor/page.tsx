import { getMyExhibitorTrialEligibility } from "@/lib/services/trial";
import { getExhibitorSubscription } from "@/lib/services/exhibitor-trial";
import ExhibitorPlansPage from "./exhibitor-plans-client";

export default async function Page() {
  const [trial, subscription] = await Promise.all([
    getMyExhibitorTrialEligibility(),
    // The picker still renders when this read fails; it just can't badge a
    // current plan, so no Subscribe button is locked by mistake.
    getExhibitorSubscription().catch(() => null),
  ]);
  return (
    <ExhibitorPlansPage
      canStartTrial={trial.eligible}
      subscription={subscription ? {
        plan: subscription.plan,
        planLabel: subscription.planLabel,
        inTrial: subscription.inTrial,
        billingCycle: subscription.billingCycle,
        renewsAt: subscription.renewsAt?.toISOString() ?? null,
      } : null}
    />
  );
}
