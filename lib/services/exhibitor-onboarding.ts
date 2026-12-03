"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { exhibitorGuidelineAcceptance } from "@/lib/db/schema";
import { CURRENT_EXHIBITOR_GUIDELINE_VERSION } from "@/lib/exhibitor-guidelines";
import { requireUserId } from "@/lib/server-user";

type GuidelineAcceptance = {
  accepted: boolean;
  version: string | null;
  acceptedAt: Date | null;
};

/** Reads the acceptance row and reports whether it matches the current copy.
 *  Internal to this module so callers can't accidentally treat a stale
 *  acceptance as valid. */
async function readAcceptance(): Promise<GuidelineAcceptance> {
  const uid = await requireUserId();
  const rows = await db
    .select({
      version: exhibitorGuidelineAcceptance.guidelineVersion,
      acceptedAt: exhibitorGuidelineAcceptance.acceptedAt,
    })
    .from(exhibitorGuidelineAcceptance)
    .where(eq(exhibitorGuidelineAcceptance.userId, uid))
    .limit(1);
  const row = rows[0];
  if (!row) return { accepted: false, version: null, acceptedAt: null };
  return {
    accepted: row.version === CURRENT_EXHIBITOR_GUIDELINE_VERSION,
    version: row.version,
    acceptedAt: row.acceptedAt,
  };
}

/**
 * Acceptance status for the current user, including the stored version and
 * timestamp. A row for an older guideline version is not "accepted": the user
 * must review and accept the current copy again.
 *
 * Fails closed (not accepted) on a missing table (migration 0067 unapplied) so
 * the funnel keeps showing the guidelines page.
 */
export async function getMyExhibitorGuidelineAcceptanceStatus(): Promise<GuidelineAcceptance> {
  try {
    return await readAcceptance();
  } catch {
    return { accepted: false, version: null, acceptedAt: null };
  }
}

/**
 * Whether the current user has accepted the current version of the exhibitor
 * guidelines. Users who already accepted an older version are prompted again
 * once the copy changes.
 */
export async function hasAcceptedExhibitorGuidelines(): Promise<boolean> {
  try {
    const status = await readAcceptance();
    return status.accepted;
  } catch {
    return false;
  }
}

/**
 * Records the current user's acceptance of the exhibitor guidelines.
 *
 * Returns a serializable result rather than throwing: an unhandled throw from
 * a server action is redacted by Next.js in production into the generic
 * "Server Components render" error, which is what the modal's catch was
 * surfacing as a red toast. Keeping the error inside a returned value means the
 * caller can show a useful message while the real cause is logged server-side.
 */
export async function acceptExhibitorGuidelines(): Promise<
  { success: true } | { success: false; error: string }
> {
  try {
    const uid = await requireUserId();
    const acceptedAt = new Date();
    await db
      .insert(exhibitorGuidelineAcceptance)
      .values({
        userId: uid,
        guidelineVersion: CURRENT_EXHIBITOR_GUIDELINE_VERSION,
        acceptedAt,
      })
      .onConflictDoUpdate({
        target: exhibitorGuidelineAcceptance.userId,
        set: {
          guidelineVersion: CURRENT_EXHIBITOR_GUIDELINE_VERSION,
          acceptedAt,
        },
      });
    revalidatePath("/dashboard/add-product");
    revalidatePath("/dashboard/my-products");
    return { success: true };
  } catch (error) {
    console.error("Could not record exhibitor guideline acceptance", error);
    return {
      success: false,
      error: "We couldn't record your acceptance. Please try again, or contact support if it keeps happening.",
    };
  }
}
