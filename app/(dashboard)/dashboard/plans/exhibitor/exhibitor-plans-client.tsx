"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "@/components/theme";
import { Check, ChevronDown, ChevronUp, Clock } from "lucide-react";
import { naira, planPrice, cycleSaving, PLAN_LABEL, type BillingCycle, type ExhibitorPlan } from "@/lib/entitlements";
import {
  EXHIBITOR_CATEGORY_CAP,
  getExhibitorTotalListingCap,
} from "@/lib/services/exhibitor-plan-rules";
import { startTrial } from "@/lib/services/trial";
import { toast } from "sonner";
import { PaymentStatusBanner } from "@/components/dashboard/payment-status-banner";

const CYCLES: { key: BillingCycle; label: string }[] = [
  { key: "monthly", label: "Monthly" },
  { key: "biannual", label: "Bi-Annually" },
  { key: "annual", label: "Annually" },
];

const TIERS: { plan: ExhibitorPlan; popular?: boolean }[] = [
  { plan: "sme" },
  { plan: "exhibitor", popular: true },
  { plan: "key_player" },
];

function getFeatures(plan: ExhibitorPlan): string[] {
  const catCap = EXHIBITOR_CATEGORY_CAP[plan];
  const total = getExhibitorTotalListingCap(plan);
  const features = [
    `${catCap} categor${catCap === 1 ? "y" : "ies"}`,
    `${total} product uploads, split across categories as you like`,
  ];
  if (plan === "exhibitor" || plan === "key_player") features.push("Performance Insight");
  if (plan === "key_player") features.push("Monthly Industry Report");
  return features;
}

function getTagline(plan: ExhibitorPlan): string {
  switch (plan) {
    case "sme": return "For small suppliers finding their feet";
    case "exhibitor": return "For growing teams and active networkers";
    case "key_player": return "For established firms maximizing their reach";
    default: return "";
  }
}

export type ExhibitorSubscriptionView = {
  plan: ExhibitorPlan;
  planLabel: string;
  inTrial: boolean;
  billingCycle: BillingCycle | null;
  /** ISO timestamp so the Date survives the server → client boundary. */
  renewsAt: string | null;
};

const CYCLE_LABEL: Record<BillingCycle, string> = {
  monthly: "Monthly",
  biannual: "Bi-annual",
  annual: "Annual",
};

const fmtRenewal = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function ExhibitorPlansPage({ canStartTrial, subscription = null }: {
  canStartTrial: boolean;
  subscription?: ExhibitorSubscriptionView | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState<ExhibitorPlan | null>(null);
  const paymentStatus = searchParams.get("payment");

  // Only a real tier is "current"; "free" keeps every card on the Subscribe path.
  const current = subscription && subscription.plan !== "free" ? subscription : null;
  const currentIsPaid = !!current && !current.inTrial;
  const currentDetails = current
    ? [
        current.inTrial
          ? "Free trial"
          : current.billingCycle
            ? `Billed ${CYCLE_LABEL[current.billingCycle].toLowerCase()}`
            : null,
        !current.inTrial && current.renewsAt ? `Renews ${fmtRenewal(current.renewsAt)}` : null,
      ].filter(Boolean)
    : [];

  useEffect(() => {
    setMounted(true);
    const fromUrl = searchParams.get("billing");
    if (fromUrl && (fromUrl === "monthly" || fromUrl === "biannual" || fromUrl === "annual")) {
      setCycle(fromUrl);
    } else if (subscription?.billingCycle) {
      // Open on the term they already bought; the other tabs still compare.
      setCycle(subscription.billingCycle);
    }
  }, [searchParams, subscription?.billingCycle]);

  const handleCycleChange = (next: BillingCycle) => {
    setCycle(next);
    router.replace(`/dashboard/plans/exhibitor?billing=${next}`, { scroll: false });
  };

  const isDark = resolvedTheme === "dark";

  async function startTrialForPlan(plan: ExhibitorPlan) {
    setBusy(plan);
    try {
      const res = await startTrial(plan);
      if ("error" in res) {
        toast.error(res.error);
        setBusy(null);
        return;
      }
      toast.success("Your 14-day free trial has started.");
      // Profile already complete → My Products; otherwise continue with company
      // profile setup. The server picks the destination so a completed profile
      // is never sent back through the wizard.
      router.push(res.next);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't start trial");
      setBusy(null);
    }
  }

  if (!mounted) return <div className="min-h-screen flex items-center justify-center" aria-hidden="true" />;

  return (
    <div className={`min-h-screen flex items-start justify-center px-4 py-6 transition-colors md:py-8 ${isDark ? "bg-[#111] text-white" : "bg-white text-neutral-900"}`}>
      <div className="w-full max-w-5xl mx-auto">
        <div className="text-center max-w-2xl mx-auto mb-6">
          <h2 className="text-3xl md:text-4xl font-extrabold mb-2 tracking-tight">
            Subscription Plan
          </h2>
          <p className="text-sm md:text-base text-neutral-500 dark:text-neutral-400">
            Pick a plan to start selling
          </p>
        </div>

        <PaymentStatusBanner status={paymentStatus} />

        {current && (
          <div className={`mb-6 rounded-2xl border px-4 py-3 text-[12.5px] leading-relaxed ${
            isDark
              ? "border-[#FFD400]/40 bg-[#FFD400]/10 text-neutral-200"
              : "border-[#FFD400] bg-[#fffbe6] text-neutral-800"
          }`}>
            <p className="font-bold">Your current plan: {current.planLabel}</p>
            {currentDetails.length > 0 && <p className="mt-0.5 opacity-80">{currentDetails.join(" · ")}</p>}
          </div>
        )}

        <div className="flex justify-center mb-8">
          <div className={`flex w-full max-w-md sm:inline-flex sm:w-auto bg-white border border-neutral-200 rounded-full p-1 shadow-xs ${isDark ? "bg-[#1e1e1e] border-neutral-800" : ""}`}>
            {CYCLES.map((c) => {
              const on = cycle === c.key;
              return (
                <button
                  key={c.key}
                  onClick={() => handleCycleChange(c.key)}
                  className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-6 py-2 rounded-full text-[11px] sm:text-sm font-medium transition-all duration-200 cursor-pointer ${
                    on
                      ? "bg-[#FFD400] text-neutral-900"
                      : isDark
                      ? "text-neutral-400 hover:text-white"
                      : "text-neutral-500 hover:text-neutral-900"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
          {TIERS.map((tier) => {
            const plan = tier.plan;
            const isCurrent = currentIsPaid && current?.plan === plan;
            const isTrialTier = !!current?.inTrial && current.plan === plan;
            // The current plan's price must describe the term they actually
            // bought, even while the visitor is comparing other billing tabs.
            const cardCycle = isCurrent && current?.billingCycle ? current.billingCycle : cycle;
            const price = planPrice(plan, cardCycle);
            const saving = cycleSaving(plan, cardCycle);
            const features = getFeatures(plan);
            const isPopular = tier.popular;
            const isKeyPlayer = plan === "key_player";

            const cardBase = "rounded-2xl overflow-hidden flex flex-col justify-between transition-all duration-200";
            const cardStyles = isCurrent
              ? "bg-white border-2 border-[#16a34a] shadow-md relative ring-2 ring-[#16a34a]/20"
              : isPopular
              ? "bg-white border-2 border-[#FFD400] shadow-md relative"
              : isKeyPlayer
              ? "bg-neutral-900 border border-neutral-800 shadow-lg text-white"
              : isDark
              ? "bg-[#1e1e1e] border border-neutral-800 shadow-xs"
              : "bg-white border border-neutral-200 shadow-xs";

            const isSME = plan === "sme";

            const headerStyles = isCurrent
              ? "bg-[#f0fdf4] p-5 border-b border-[#16a34a]/30"
              : isPopular
              ? "bg-[#FFD400] p-5 border-b border-[#FFD400]"
              : isKeyPlayer
              ? "bg-[#1C1C1C] p-5 border-b border-neutral-800"
              : isSME
              ? "bg-black p-5 border-b border-neutral-800"
              : isDark
              ? "bg-neutral-800 p-5 border-b border-neutral-700"
              : "bg-neutral-100 p-5 border-b border-neutral-200";

            const titleColor = isCurrent ? "text-neutral-900" : isKeyPlayer ? "text-[#FFD400]" : isSME ? "text-white" : "text-neutral-900";
            const subtitleColor = isCurrent ? "text-neutral-600" : isSME ? "text-black" : isKeyPlayer ? "text-neutral-400" : isDark ? "text-neutral-500" : "text-neutral-600";
            const bodyBg = isCurrent ? "bg-white" : isSME ? "bg-neutral-100" : "";
            const featureColor = isCurrent ? "text-neutral-700" : isKeyPlayer ? "text-neutral-300" : isSME ? "text-neutral-700" : isDark ? "text-neutral-400" : "text-neutral-700";
            const checkColor = isCurrent ? "text-[#16803c]" : isKeyPlayer ? "text-neutral-400" : isDark ? "text-neutral-600" : "text-neutral-800";
            const priceColor = isCurrent ? "text-neutral-900" : isSME ? "text-black" : isKeyPlayer ? "text-white" : "text-neutral-900";
            const intervalColor = isCurrent ? "text-neutral-500" : isSME ? "text-black" : isKeyPlayer ? "text-neutral-400" : "text-neutral-400";
            const buttonStyles = isPopular
              ? "w-full bg-[#FFD400] hover:bg-[#ebd000] text-neutral-900 font-semibold py-2.5 rounded-xl transition-colors text-xs mb-8 cursor-pointer"
              : isKeyPlayer
              ? "w-full border border-neutral-700 bg-transparent hover:bg-neutral-800 text-white font-semibold py-2.5 rounded-xl transition-colors text-xs mb-8 cursor-pointer"
              : isSME
              ? "w-full bg-[#FFD400] hover:bg-[#ebd000] text-neutral-900 font-semibold py-2.5 rounded-xl transition-colors text-xs mb-8 cursor-pointer"
              : isDark
              ? "w-full border border-neutral-700 hover:bg-neutral-800 text-white font-semibold py-2.5 rounded-xl transition-colors text-xs mb-8 cursor-pointer"
              : "w-full border border-neutral-200 hover:bg-neutral-50 text-neutral-900 font-semibold py-2.5 rounded-xl transition-colors text-xs mb-8 cursor-pointer";

            const badgeColor = isKeyPlayer
              ? "bg-emerald-900/80 text-emerald-300 border border-emerald-700"
              : "bg-emerald-100 text-emerald-800";

            return (
              <div key={plan} className={`${cardBase} ${cardStyles}`}>
                <div className={headerStyles}>
                  <h3 className={`text-lg font-bold ${titleColor}`}>{PLAN_LABEL[plan]}</h3>
                </div>

                <div className={`p-6 flex-1 flex flex-col justify-between ${bodyBg}`}>
                  <div>
                    {(isCurrent || isTrialTier) && (
                      <div className="mb-3 flex flex-wrap gap-2">
                        {isCurrent && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dcfce7] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#16803c]">
                            <Check size={11} /> Your current plan
                          </span>
                        )}
                        {isTrialTier && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fef3c7] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8a7400]">
                            <Clock size={11} /> Trial active
                          </span>
                        )}
                      </div>
                    )}

                    <p className={`text-xs mb-3 font-medium ${subtitleColor}`}>{getTagline(plan)}</p>

                    {!isCurrent && (cardCycle === "biannual" || cardCycle === "annual") && (
                      <div className="mb-2">
                        <span className={`${badgeColor} text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider`}>
                          {cardCycle === "annual" ? "2 Months Free" : "1 Month Free"}
                        </span>
                      </div>
                    )}

                    <div className="flex items-baseline gap-1.5 mb-6">
                      <span className={`text-3xl font-extrabold ${priceColor}`}>{naira(price)}</span>
                      <span className={`text-xs ${intervalColor}`}>{cardCycle === "monthly" ? "billed monthly" : cardCycle === "biannual" ? "billed bi-annually" : "billed annually"}</span>
                    </div>

                    {isCurrent && (
                      <div className="mb-4 rounded-xl border border-[#dcfce7] bg-[#f0fdf4] px-3 py-2 text-[11.5px] leading-relaxed text-[#16803c]">
                        <p className="font-semibold">
                          {current?.billingCycle ? `Billed ${CYCLE_LABEL[current.billingCycle].toLowerCase()}` : "Billing option not recorded"}
                        </p>
                        <p>{current?.renewsAt ? `Renews ${fmtRenewal(current.renewsAt)}` : "Renewal date not recorded"}</p>
                      </div>
                    )}

                    <div className="space-y-2">
                      {isCurrent ? (
                        // The plan they already hold is not a purchase target.
                        <div className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#dcfce7] bg-[#dcfce7] py-2.5 text-xs font-semibold text-[#16803c]">
                          <Check size={13} /> Current plan
                        </div>
                      ) : (
                        <>
                          {canStartTrial && (
                            <button
                              disabled={busy === plan}
                              onClick={() => startTrialForPlan(plan)}
                              className="w-full py-2.5 rounded-xl text-xs font-semibold transition-colors disabled:cursor-not-allowed bg-[#16a34a] text-white hover:bg-[#15803d]"
                            >
                              {busy === plan
                                ? "Starting…"
                                : <span className="inline-flex items-center justify-center gap-1.5"><Clock size={12} /> Start 14-day free trial</span>}
                            </button>
                          )}
                          <button
                            disabled={busy === plan}
                            // Carry the chosen plan and billing cycle to the payment
                            // page so the buyer never has to pick them again.
                            onClick={() => router.push(`/dashboard/plans/checkout?plan=${plan}&billing=${cycle}`)}
                            className={buttonStyles}
                          >
                            {busy === plan ? "Processing…" : "Subscribe"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className={`border-t pt-6 ${isKeyPlayer ? "border-neutral-800" : isDark ? "border-neutral-800" : "border-neutral-100"}`}>
                    <ul className="space-y-3 text-xs">
                      {features.map((feature, idx) => (
                        <li key={idx} className="flex items-center gap-2">
                          <svg className={`w-3.5 h-3.5 ${checkColor}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                          </svg>
                          <span className={featureColor}>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}