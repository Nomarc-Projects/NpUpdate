import Link from "next/link";
import { AlertTriangle, ArrowUpRight } from "lucide-react";

/**
 * Shown on the exhibitor dashboard and My Products once a 14-day trial has
 * elapsed without a paid plan. The catalogue is hidden from buyers at this
 * point but kept in the account — this banner is the way back.
 */
export function TrialEndedBanner({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ffd716] bg-[#fffdf2] px-4 py-3 dark:border-[#ffd716]/40 dark:bg-[#ffd716]/[0.06] ${className}`}>
      <div className="flex items-start gap-2.5">
        <AlertTriangle size={16} className="mt-0.5 flex-shrink-0 text-[#caa400]" />
        <p className="text-[12.5px] font-semibold text-[#1e1e1e] dark:text-white">
          Your free trial has ended. Subscribe to show your products again.
        </p>
      </div>
      <Link
        href="/dashboard/plans/exhibitor"
        className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-[#1e1e1e] px-3.5 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#333] dark:bg-[#ffd716] dark:text-[#1e1e1e] dark:hover:bg-[#e6c114]"
      >
        Subscribe <ArrowUpRight size={14} />
      </Link>
    </div>
  );
}
