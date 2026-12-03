import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { escapeHtml, emailLayout, sendEmail, siteUrl } from "@/lib/email/mailer";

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
