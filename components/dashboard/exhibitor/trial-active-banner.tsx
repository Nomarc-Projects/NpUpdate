import Link from "next/link";
import { Clock, ArrowUpRight } from "lucide-react";

/**
 * Shown on the exhibitor dashboard while a 14-day trial is running, so the
 * remaining days are visible at a glance. Subscribing converts the trial to a
 * paid plan at any time.
 */
export function TrialActiveBanner({
  daysLeft,
  planLabel,
  className = "",
}: {
  daysLeft: number;
  planLabel: string;
  className?: string;
}) {
  const day = daysLeft === 1 ? "day" : "days";
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#16a34a]/30 bg-[#f0fdf4] px-4 py-3 dark:border-[#16a34a]/30 dark:bg-[#16a34a]/10 ${className}`}>
      <div className="flex items-start gap-2.5">
        <Clock size={16} className="mt-0.5 flex-shrink-0 text-[#15803d] dark:text-[#4ade80]" />
        <p className="text-[12.5px] font-semibold text-[#166534] dark:text-[#4ade80]">
          {daysLeft} {day} left in your free trial · {planLabel} features
        </p>
      </div>
      <Link
        href="/dashboard/plans/exhibitor"
        className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-[#16a34a] px-3.5 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#15803d]"
      >
        Subscribe <ArrowUpRight size={14} />
      </Link>
    </div>
  );
}
