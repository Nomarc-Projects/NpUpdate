import { getMyExhibitorTrialEligibility } from "@/lib/services/trial";
import ExhibitorPlansPage from "./exhibitor-plans-client";

export default async function Page() {
  const trial = await getMyExhibitorTrialEligibility();
  return <ExhibitorPlansPage canStartTrial={trial.eligible} />;
}
