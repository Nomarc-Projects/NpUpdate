import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { escapeHtml, emailLayout, sendEmail, siteUrl } from "@/lib/email/mailer";
import { notify } from "@/lib/notify-internal";

/**
 * One-time "your trial ended" notice.
 *
 * There is no cron in the app's core request path, so this is swept lazily:
 * the mail-drain tick calls it every few minutes, and exhibitor dashboard reads
 * call it for the signed-in account. Either way the marker column is claimed
 * with a conditional UPDATE before the send, so two ticks (or a tick and a page
 * render) can never email the same account twice.
 *
 * Only accounts whose trial has actually elapsed and who have no live paid
 * period are picked up. `setRolePlan` clears `trial_ends_at`, so paying before
 * the sweep runs takes the row out of scope entirely.
 */
const TRIAL_ENDED_SUBJECT = "Your free trial has ended";
const TRIAL_ENDED_COPY = "Your free trial has ended. Your products are hidden. Subscribe to show them again.";

type Candidate = { user_id: string; email: string | null; name: string | null };

export async function sweepTrialEndedEmails(userId?: string): Promise<void> {
  try {
    const result = await db.execute(sql`
      SELECT ur.user_id, u.email, u.name
      FROM user_role ur
      JOIN "user" u ON u.id = ur.user_id
      WHERE ur.role = 'exhibitor'
        AND ur.status = 'active'
        AND ur.trial_ends_at IS NOT NULL
        AND ur.trial_ends_at <= now()
        AND ur.trial_ended_email_sent_at IS NULL
        AND (ur.current_period_end IS NULL OR ur.current_period_end <= now())
        ${userId ? sql`AND ur.user_id = ${userId}` : sql``}
      LIMIT 50
    `);
    const candidates = result.rows as unknown as Candidate[];

    for (const candidate of candidates) {
      if (!candidate.email) continue;

      // Claim the notice first. If another request won the race this returns no
      // rows and we skip the send, which is what makes "sent once" hold.
      const claimed = await db.execute(sql`
        UPDATE user_role
        SET trial_ended_email_sent_at = now(), updated_at = now()
        WHERE user_id = ${candidate.user_id}
          AND role = 'exhibitor'
          AND status = 'active'
          AND trial_ends_at IS NOT NULL
          AND trial_ends_at <= now()
          AND trial_ended_email_sent_at IS NULL
          AND (current_period_end IS NULL OR current_period_end <= now())
        RETURNING user_id
      `);
      if (claimed.rows.length === 0) continue;

      try {
        await sendEmail({
          to: candidate.email,
          subject: TRIAL_ENDED_SUBJECT,
          html: emailLayout({
            eyebrow: "Free trial ended",
            heading: TRIAL_ENDED_SUBJECT,
            body: `<p style="margin:0;">${escapeHtml(TRIAL_ENDED_COPY)}</p>`,
            ctaLabel: "Subscribe",
            ctaUrl: `${siteUrl()}/dashboard/plans/exhibitor`,
            preheader: TRIAL_ENDED_COPY,
          }),
        });
      } catch (error) {
        // Release the claim so the next tick retries instead of losing the
        // notice because the provider was briefly unavailable.
        await db.execute(sql`
          UPDATE user_role
          SET trial_ended_email_sent_at = NULL, updated_at = now()
          WHERE user_id = ${candidate.user_id}
            AND role = 'exhibitor'
            AND trial_ended_email_sent_at IS NOT NULL
        `).catch(() => {});
        console.error("[trial-expiry] could not send trial-ended email", error);
      }
    }
  } catch (error) {
    // A mail sweep must never break the caller (dashboard render or drain tick).
    console.error("[trial-expiry] sweep failed", error);
  }
}

/* ── Day-10 / day-13 trial reminders ───────────────────────────────────── */

const PLANS_PATH = "/dashboard/plans/exhibitor";
const PLANS_URL = `${siteUrl()}${PLANS_PATH}`;

type Reminder = {
  /** Persisted marker; a conditional UPDATE claims it before delivery. */
  markerColumn: "trial_reminder_10_sent_at" | "trial_reminder_13_sent_at";
  /** SQL predicate selecting rows this reminder is due for. */
  claimCondition: string;
  subject: string;
  message: (firstName: string) => string;
};

/**
 * The two in-trial nudges, keyed to the days remaining. A 14-day trial hits
 * day 10 at 4 days left and day 13 at 1 day left. The day-10 window has an
 * upper bound of "more than 1 day left" so an outage that skips it does not
 * deliver both reminders in the same tick — once day 13 arrives only that
 * reminder is due.
 */
const REMINDERS: Reminder[] = [
  {
    markerColumn: "trial_reminder_10_sent_at",
    claimCondition:
      "trial_ends_at > now() + interval '1 day' AND trial_ends_at <= now() + interval '4 days'",
    subject: "Your free trial ends in 4 days",
    message: (name) =>
      `Hi ${name}, your Nomarc free trial ends in 4 days. When it ends, your products will be hidden from the Exhibition Hub. Subscribe now to keep them visible to buyers.`,
  },
  {
    markerColumn: "trial_reminder_13_sent_at",
    claimCondition: "trial_ends_at <= now() + interval '1 day'",
    subject: "Your free trial ends tomorrow",
    message: (name) =>
      `Hi ${name}, your free trial ends tomorrow. After that, your products will be hidden from the Exhibition Hub. Subscribe today to keep them showing.`,
  },
];

type ReminderCandidate = {
  user_id: string;
  email: string | null;
  name: string | null;
  due_10: boolean;
  due_13: boolean;
};

function firstName(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first || "there";
}

/**
 * Insert the in-app copy at most once per milestone. The marker claim already
 * serialises sweeps, but a retry after a failed email must not add a second
 * notification, so the insert is guarded by a title check.
 */
async function notifyReminderOnce(userId: string, title: string, body: string): Promise<void> {
  const existing = await db.execute(sql`
    SELECT 1 FROM notification
    WHERE user_id = ${userId}
      AND type = 'trial_reminder'
      AND title = ${title}
    LIMIT 1
  `);
  if (existing.rows.length > 0) return;
  await notify(userId, { type: "trial_reminder", title, body, href: PLANS_PATH });
}

/**
 * Send the day-10 and day-13 reminders by email and in-app notification.
 *
 * Lazy like the expiry notice: called from the mail-drain tick and from the
 * exhibitor's own `getTrialState()` read. Each milestone is claimed atomically
 * first, so exactly one worker can deliver it. Paying clears `trial_ends_at`,
 * which removes the row from the candidate query — a subscriber never gets a
 * reminder due after their purchase.
 */
export async function sweepTrialReminders(userId?: string): Promise<void> {
  try {
    const result = await db.execute(sql`
      SELECT ur.user_id, u.email, u.name,
        (ur.trial_ends_at <= now() + interval '4 days') AS due_10,
        (ur.trial_ends_at <= now() + interval '1 day') AS due_13
      FROM user_role ur
      JOIN "user" u ON u.id = ur.user_id
      WHERE ur.role = 'exhibitor'
        AND ur.status = 'active'
        AND ur.trial_ends_at IS NOT NULL
        AND ur.trial_ends_at > now()
        AND ur.trial_plan IS NOT NULL
        AND (ur.current_period_end IS NULL OR ur.current_period_end <= now())
        AND (ur.trial_reminder_10_sent_at IS NULL OR ur.trial_reminder_13_sent_at IS NULL)
        ${userId ? sql`AND ur.user_id = ${userId}` : sql``}
      LIMIT 50
    `);
    const candidates = result.rows as unknown as ReminderCandidate[];

    for (const candidate of candidates) {
      if (!candidate.email) continue;

      for (const [index, reminder] of REMINDERS.entries()) {
        const due = index === 0 ? candidate.due_10 : candidate.due_13;
        if (!due) continue;

        // Claim the milestone first. No rows means another sweep delivered it
        // (or the account paid/expired between the read and the update).
        const claimed = await db.execute(sql`
          UPDATE user_role
          SET ${sql.raw(reminder.markerColumn)} = now(), updated_at = now()
          WHERE user_id = ${candidate.user_id}
            AND role = 'exhibitor'
            AND status = 'active'
            AND trial_ends_at IS NOT NULL
            AND trial_ends_at > now()
            AND (current_period_end IS NULL OR current_period_end <= now())
            AND ${sql.raw(reminder.markerColumn)} IS NULL
            AND ${sql.raw(reminder.claimCondition)}
          RETURNING user_id
        `);
        if (claimed.rows.length === 0) continue;

        const message = reminder.message(firstName(candidate.name));
        try {
          // In-app first: if the mail provider is briefly down the claim is
          // released and the retry re-sends the email, while the guarded insert
          // keeps the notification single.
          await notifyReminderOnce(candidate.user_id, reminder.subject, message);
          await sendEmail({
            to: candidate.email,
            subject: reminder.subject,
            html: emailLayout({
              eyebrow: "Free trial reminder",
              heading: reminder.subject,
              body: `<p style="margin:0;">${escapeHtml(message)}</p>`,
              ctaLabel: "Subscribe now",
              ctaUrl: PLANS_URL,
              preheader: message,
            }),
          });
        } catch (error) {
          await db.execute(sql`
            UPDATE user_role
            SET ${sql.raw(reminder.markerColumn)} = NULL, updated_at = now()
            WHERE user_id = ${candidate.user_id}
              AND role = 'exhibitor'
              AND ${sql.raw(reminder.markerColumn)} IS NOT NULL
          `).catch(() => {});
          console.error(`[trial-expiry] could not send day-${index === 0 ? "10" : "13"} reminder`, error);
        }
      }
    }
  } catch (error) {
    // Never break the caller (dashboard render or drain tick).
    console.error("[trial-expiry] reminder sweep failed", error);
  }
}
