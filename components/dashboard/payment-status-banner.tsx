import { AlertCircle } from "lucide-react";

/**
 * Shown on the plans page after a checkout that didn't complete. A failed or
 * cancelled gateway return must land the buyer back on plan selection with an
 * explanation — never on the profile step, and never on a silent blank page.
 */
export function paymentStatusMessage(status: string | null | undefined): string | null {
  if (status === "failed") {
    return "We couldn't complete that payment. No charge was made — choose a plan to try again.";
  }
  if (status === "cancelled" || status === "canceled") {
    return "Payment cancelled. No charge was made — choose a plan whenever you're ready.";
  }
  return null;
}

export function PaymentStatusBanner({ status }: { status?: string | null }) {
  const message = paymentStatusMessage(status);
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mx-auto mb-6 flex w-full max-w-2xl items-start gap-3 rounded-xl border border-[#f0c36d] bg-[#fff8e6] px-4 py-3 text-left text-[13px] leading-relaxed text-[#6b4e00] dark:border-[#ffd716]/30 dark:bg-[#ffd716]/10 dark:text-[#ffd716]"
    >
      <AlertCircle size={17} className="mt-0.5 flex-shrink-0" />
      <p>{message}</p>
    </div>
  );
}
