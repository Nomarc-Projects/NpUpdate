import { ProductsManager } from "@/components/dashboard/exhibitor/products-manager";
import { ExhibitorGate } from "@/components/dashboard/onboarding/exhibitor-gate";
import { getMyProducts } from "@/lib/services/products";
import { getExhibitorLimitSummary, getTrialState } from "@/lib/services/exhibitor-trial";
import { getViewer } from "@/lib/viewer-server";
import { can, PLAN_LABEL } from "@/lib/entitlements";

export const metadata = { title: "Products" };

export default async function MyProductsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const initialTab = tab === "draft" || tab === "drafts" ? "draft"
    : tab === "active" || tab === "catalog" ? "active"
    : tab === "archived" ? "archived"
    : "all";
  const viewer = await getViewer();
  if (!can(viewer, "exhibitorDashboard")) {
    return (
      <ExhibitorGate
        title="Become an Exhibitor to list products"
        description="Add your company name and primary industry to open your showroom — takes less than a minute."
      />
    );
  }
  const [products, limits, trial] = await Promise.all([
    getMyProducts(),
    getExhibitorLimitSummary().catch(() => null),
    getTrialState().catch(() => null),
  ]);
  return (
    <ProductsManager
      products={products}
      limits={limits}
      initialTab={initialTab}
      trialEnded={trial?.trialEnded ?? false}
      inTrial={trial?.inTrial ?? false}
      trial={trial?.inTrial ? { daysLeft: trial.daysLeft, planLabel: PLAN_LABEL[trial.plan] } : null}
    />
  );
}
