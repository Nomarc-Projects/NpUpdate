/**
 * Trial constants — plain module so it can be imported by both
 * server and client code without "use server" restrictions.
 */

export const TRIAL_DAYS = 14;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function getTrialDays(): number {
  return TRIAL_DAYS;
}

/** Whether the signed-in account may still start its one free trial, and why not. */
export type TrialEligibility = {
  eligible: boolean;
  reason: "eligible" | "active_trial" | "trial_used" | "subscribed";
};