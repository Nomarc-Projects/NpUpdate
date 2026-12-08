"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Loader2, Clock } from "lucide-react";
import { verifyAndApply } from "@/lib/services/billing";
import { isExhibitorPlan } from "@/lib/entitlements";

/**
 * Gateway callback. Verifies the transaction, then continues the Showcase
 * Product flow automatically:
 *   - success + exhibitor plan → /dashboard/add-product (which shows company
 *     profile setup when it hasn't been completed yet, or the product form if
 *     it has);
 *   - failed/cancelled → back to plan selection with a clear message, never to
 *     the profile step;
 *   - no reference at all is treated as a cancelled checkout.
 */
export default function BillingVerifyPage() {
  const router = useRouter();
  const params = useSearchParams();
  const reference = params.get("reference") || params.get("tx_ref") || params.get("paymentReference") || "";
  // The plan is on the callback URL as well as the transaction, so a cancel
  // that arrives with no reference still returns the buyer to the right plans
  // screen (exhibitor vs professional).
  const planParam = params.get("plan");
  const [state, setState] = useState<"checking" | "success" | "failed" | "pending">("checking");
  const [plan, setPlan] = useState<string | null>(planParam);

  const plansHref = isExhibitorPlan(plan) ? "/dashboard/plans/exhibitor" : "/dashboard/plans";
  // Stable fallback for early exits (no reference / verification threw), based
  // on the plan carried on the callback URL rather than the state we may not
  // have set yet.
  const fallbackHref = isExhibitorPlan(planParam) ? "/dashboard/plans/exhibitor" : "/dashboard/plans";

  useEffect(() => {
    // A gateway cancel can omit the reference entirely. Send the buyer back to
    // plan selection with the same notice a failed verification gets.
    if (!reference) {
      setState("failed");
      const id = setTimeout(() => router.replace(`${fallbackHref}?payment=cancelled`), 1200);
      return () => clearTimeout(id);
    }

    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let redirect: ReturnType<typeof setTimeout> | undefined;

    const run = () => verifyAndApply(reference).then((r) => {
      if (r.status === "success") {
        setState("success");
        setPlan(r.plan ?? null);
        if (isExhibitorPlan(r.plan)) {
          redirect = setTimeout(() => router.replace("/dashboard/add-product"), 1400);
        }
      } else if (r.status === "failed") {
        setState("failed");
        setPlan(r.plan ?? null);
        const target = isExhibitorPlan(r.plan) ? "/dashboard/plans/exhibitor" : "/dashboard/plans";
        redirect = setTimeout(() => router.replace(`${target}?payment=failed`), 1800);
      } else if (tries++ < 4) {
        setState("pending");
        retry = setTimeout(run, 2500); // webhook may still be in flight
      } else {
        setState("pending");
      }
    }).catch(() => {
      setState("failed");
      redirect = setTimeout(() => router.replace(`${fallbackHref}?payment=failed`), 1800);
    });

    run();
    return () => {
      if (retry) clearTimeout(retry);
      if (redirect) clearTimeout(redirect);
    };
  }, [reference, router, fallbackHref]);

  const successExhibitor = state === "success" && isExhibitorPlan(plan);
  const ui = {
    checking: { icon: <Loader2 className="animate-spin" size={28} />, title: "Confirming your payment…", body: "Hang tight while we verify the transaction." },
    success: {
      icon: <CheckCircle2 size={28} className="text-[#16803c]" />,
      title: "Payment confirmed 🎉",
      body: successExhibitor
        ? "Your plan is active. Taking you to company profile setup…"
        : "Your plan is now active. Enjoy the new features!",
    },
    pending: { icon: <Clock size={28} className="text-[#caa400]" />, title: "Payment is processing", body: "This can take a moment. We'll activate your plan automatically once it clears." },
    failed: { icon: <XCircle size={28} className="text-[#e5484d]" />, title: "We couldn't confirm this payment", body: "No charge was made. Taking you back to plan selection…" },
  }[state];

  return (
    <div className="px-6 md:px-8 py-20 flex flex-col items-center text-center max-w-[480px] mx-auto">
      <div className="w-16 h-16 rounded-2xl bg-[#f5f5f5] dark:bg-white/5 flex items-center justify-center">{ui.icon}</div>
      <h1 className="mt-5 text-xl font-bold text-[#1e1e1e] dark:text-white">{ui.title}</h1>
      <p className="mt-2 text-sm text-[#9a9a9a]">{ui.body}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {successExhibitor && (
          <Link href="/dashboard/add-product" className="px-5 py-2.5 rounded-lg bg-[#ffd716] text-[#1e1e1e] text-sm font-semibold hover:bg-[#e6c114] transition-colors">Continue to profile setup</Link>
        )}
        {state === "failed" ? (
          <Link href={`${plansHref}?payment=failed`} className="px-5 py-2.5 rounded-lg bg-[#ffd716] text-[#1e1e1e] text-sm font-semibold hover:bg-[#e6c114] transition-colors">Back to plans</Link>
        ) : !successExhibitor ? (
          <Link href={plansHref} className="px-5 py-2.5 rounded-lg bg-[#ffd716] text-[#1e1e1e] text-sm font-semibold hover:bg-[#e6c114] transition-colors">View plans</Link>
        ) : null}
        {state !== "failed" && (
          <Link href="/dashboard/billing" className="px-5 py-2.5 rounded-lg border border-[#e3e3e3] dark:border-white/15 text-sm font-medium text-[#1e1e1e] dark:text-white hover:bg-[#f7f7f7] dark:hover:bg-white/5 transition-colors">Billing history</Link>
        )}
      </div>
    </div>
  );
}
