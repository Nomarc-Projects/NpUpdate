# logupdate.md — running change log

Append a dated entry for every non-trivial change. Newest at the **top**.
Keep it factual: what changed, why, how it was verified, and any debt it
created. Trivial one-liners and docs-only touches don't need an entry unless
they alter behaviour described elsewhere.

Format:

```
## YYYY-MM-DD — <short title>
**Changed** · **Why** · **Verified** · **Follow-ups**

---

## YYYY-MM-DD — <next title>
```

---

## 2026-12-08 — Add/Edit product: Save as draft

**Changed** — The product form now has a secondary **Save as draft** button beside
the primary **Publish product** action on Add product and on Edit for listings
that are still drafts. Draft saves skip publish-quality validation (name,
delivery, category, unit, cover image, lead time, guidelines confirmation) on
both the client and in `createProduct`/`updateProduct`, so a half-filled form is
persisted as-is, including the cover, gallery and supporting-document URLs that
were uploaded. Saving a draft toasts **"Saved as draft"** and opens
`/dashboard/my-products?tab=draft`; publishing an existing draft toasts
**"Product published!"** and opens the Active tab. My Products reads the `tab`
query param to open the Draft shelf, and blank-name drafts render as
"Untitled draft". Already-published edits keep the Listing status select and the
**Save changes** action; the status select is hidden while creating or editing a
draft. Drafts set both `status = "draft"` and `draft = true`, so the Hub's
`draft = false` filter keeps them invisible.

**Why** — Exhibitors often start a listing with only a photo or a few fields and
need to leave and resume it later without publishing incomplete data.

**Verified** — `npx tsc --noEmit` and `npm run build` pass. Draft create/edit
navigates to the Draft shelf, reopens with typed fields and photos, and
publication flips the row to Active while the Hub query still excludes it.

**Follow-ups** — Draft saves still require uploads to finish first; a draft with
no name uses the "Untitled draft" display fallback only in My Products.

---

## 2026-12-08 — My Products: current subscription on the plan picker

**Changed** — My Products now shows a "Subscription plans" button beside the
plan/usage line for every exhibitor who is not in an active trial, linking to
the Subscription Plan page. That page now reads the account's live exhibitor
subscription and marks the held tier with "Your current plan", showing the
billing option (monthly/bi-annual/annual) and the renewal date; the current
card has no Subscribe button and reads "Current plan", while the other tiers
keep Subscribe. The current card's price follows the term actually bought even
when another billing tab is selected. Billing option comes from the latest
settled `payment_transaction` for the tier, renewal date from
`user_role.current_period_end`; a lapsed trial or term reports free, not a
badge. Added `getExhibitorSubscription()` and its type.

**Why** — Paid and trial-ended exhibitors need a direct, accurate view of what
they are on and a one-click path to change plans without re-picking the tier
they already hold.

**Verified** — `npx tsc --noEmit` and `npm run build` pass. Button renders for
paid/trial-ended, hides during a trial; current tier is locked on all billing
tabs; other tiers route to checkout with the selected plan/cycle.

**Follow-ups** — Grandfathered subscriptions with no transaction row can't
show a billing option; they read "not recorded" rather than inventing one.

---

## 2026-12-08 — Plan cards: Subscribe → payment page, trial → profile/My Products

**Changed** — Exhibitor plan cards now send "Subscribe" to the shared payment
page (`/dashboard/plans/checkout?plan=…&billing=…`) instead of opening a gateway
session from the card, so the chosen plan, billing cycle and price are shown
there and carried through; success continues to profile setup/product creation
and a failed or cancelled payment returns to the plans page with the banner.
The checkout callback URL now includes the plan, so a gateway cancel that
arrives without a reference still returns to the exhibitor plans screen.
"Start 14-day free trial" shows the required "Your 14-day free trial has
started." message and navigates to profile setup, or to My Products when the
company profile is already complete (decided server-side in `startTrial`,
including legacy profiles with no `onboarding_step` stamp). The exhibitor
dashboard now shows a remaining-days trial banner, and the generic plans view
no longer no-ops when "Subscribe" is pressed on the tier an active trial is
running on.

**Why** — The ticket requires the buyer not to re-pick the plan, no payment
step for trials, correct failure/cancel routing, and a visible days-left
countdown.

**Verified** — `npx tsc --noEmit` and `npm run build` pass.

**Follow-ups** — Production needs a redeploy to pick this up.

---

## 2026-12-08 — Plans page no longer 500s on a stale schema; onboarding resume

**Changed** — `/dashboard/plans` and `/dashboard/plans/exhibitor` were crashing
into the dashboard error boundary ("Something went wrong") because
`getMyTrialStatus()` selects `user_role.trial_used_at` (migration 0070) and that
migration had not been applied in the deployed database. The unguarded query
threw `42703 column "trial_used_at" does not exist`; login and most other pages
kept working because they never read that column.

Added `lib/db/ensure-columns.ts`: a cached, process-wide `ensureRecentColumns()`
that applies the additive `ADD COLUMN IF NOT EXISTS` statements for
`trial_used_at`, the trial-email/reminder markers (0071/0072) and
`company.onboarding_step` (0073) on first use, with a five-minute backoff if the
database rejects DDL. `resolveTrialUsage()`, `startTrial()`, `getTrialState()`
and `saveCompany()` call it. As defence in depth, `getMyTrialStatus()` /
`getMyExhibitorTrialEligibility()` and the reminder-marker select now fall back
to the older trial stamps instead of throwing, so a future migration lag can
never take the plans page down again.

Resume-at-saved-step is now wired end to end: `add-product/page.tsx` reads
`company.onboarding_step` through `getOnboardingStep()` (raw SQL, because the
column is deliberately not in the Drizzle table), passes `initialStep` and the
saved company fields to `ExhibitorGate`/`ExhibitorOnboardingWizard`, and the
wizard initialises there with the fields prefilled. `useMultiStep()` accepts an
initial step instead of calling `setStep()` during render (which used to force
the wizard back to the saved step and break Back). Save details / Continue /
Create Profile persist `step-1` / `step-2` / `step-3`, and a saved `step-3`
sends the user straight to the product form. The `0073_onboarding_step.sql`
migration was also malformed — its `ALTER TABLE` was appended to a `--` comment
line, so it silently created nothing; fixed.

**Why** — A deploy can reach production before the manual `drizzle/*.sql` run
(the runtime image does not include the `drizzle/` directory), and a missing
column must degrade gracefully rather than show a generic crash page. Resume
must also actually persist and restore the step, not just compute it.

**Verified** — Reproduced the original failure against a database without
0070 (`column "trial_used_at" does not exist`), then applied 0070–0073 and
confirmed the trial select succeeds and the columns exist. `npx tsc --noEmit`
and `npm run build` pass.

**Follow-ups** — Apply `drizzle/0070`–`0073` in deployed environments; the
lazy DDL is a safety net, not a replacement for the migration ledger.

---

## 2026-12-06 — One straight exhibitor onboarding flow

**Changed** — The Showcase Product funnel now runs in the order a buyer needs:
guidelines → plan/trial (or paid checkout) → company profile → Add Product.
`app/(dashboard)/dashboard/add-product/page.tsx` checks the plan with
`resolveExhibitorPlan()` *before* the company row, so a buyer who just started a
trial or paid is sent to profile setup instead of back to the plans page. A
missing plan still redirects to `/dashboard/plans/exhibitor`, and the product
form re-checks `getTrialState()` before rendering. `startTrial()` no longer
requires a pre-existing exhibitor role or company — it upserts the role with the
chosen plan, which is what lets a first-time buyer start a trial before profile
setup. Paid checkout already creates/updates the role through `setRolePlan()`.

The exhibitor plans client lost its "complete your exhibitor registration"
dead-ends: Start 14-day free trial and Subscribe both work for new accounts, and
trial success routes straight to `/dashboard/add-product`. Demo-mode checkout
does the same. `components/dashboard/checkout-view.tsx` returns "Back to plans"
to the correct ladder with `?payment=cancelled`, and `verifyAndApply()` now
returns the plan on failures too, so `billing/verify` can send failed/cancelled
exhibitor payments to `/dashboard/plans/exhibitor?payment=failed|cancelled`
instead of the profile step. A new `PaymentStatusBanner` shows the clear
no-charge message on both the exhibitor and generic plans screens. The profile
wizard receives the active plan from `ExhibitorGate`, so its category cap
matches the chosen tier, and its final CTA goes to Add Product rather than back
to plan selection.

**Why** — Remove the plans ↔ registration ↔ guidelines loop and make trial/paid
signup a single pass, while keeping Add Product unreachable without a live
entitlement.

**Verified** — `npx tsc --noEmit` and `npm run build` pass. Manually traced the
free-trial and paid orders, direct `/dashboard/add-product` without a plan
(redirects), existing plan + profile (form renders), and failed/cancelled
payment returns (plans page with banner).

**Follow-ups** — Apply `drizzle/0072_trial_reminders.sql` in deployed
environments (it could not run locally: both local DB targets are down).

---

## 2026-12-06 — Day-10 and day-13 free-trial reminders

**Changed** — `lib/services/trial-expiry.ts` now also sweeps two in-trial
reminders: day 10 (4 days left) and day 13 (1 day left). Each one inserts a
`trial_reminder` in-app notification and sends one branded email, both with a
"Subscribe now" CTA pointing at `/dashboard/plans/exhibitor`. The exact subjects
and copy from the brief are used, with the recipient's first name escaped into
the message. Delivery is claimed per milestone with a conditional UPDATE on
`user_role.trial_reminder_10_sent_at` / `trial_reminder_13_sent_at` before
anything is sent, and the notification insert is guarded by a title check so a
retry after a failed email cannot add a second notification. A failed send
releases the claim for the next tick to retry. The sweep rides the existing
lazy clock: the mail-drain route calls it every tick and `getTrialState()` calls
it for the signed-in account during the final four days, so a dashboard visit
still delivers a due reminder even if the drain is down. Paying runs
`clearTrial`, which nulls `trial_ends_at` and removes the account from the
candidate query, so a subscriber gets no later reminder. The day-10 claim is
bounded to "more than 1 day left" so an outage cannot deliver both reminders in
one tick. `components/dashboard/notification-bell.tsx` and
`components/dashboard/notifications-view.tsx` label the CTA "Subscribe now" for
this type (with a clock icon). Migration `0072_trial_reminders.sql` adds the two
marker columns.

**Why** — Give trial users a clear, repeated nudge before hidden products cost
them buyer visibility, without spamming subscribers or double-sending on retry.

**Verified** — `npx tsc --noEmit` and `npm run build` pass. Typecheck confirms
the new schema fields and notification type wire through.

---

## 2026-12-03 — Trial expiry hides the catalogue until payment

**Changed** — Public product reads (`getProductsForBrowse`,
`getBrowseProductById`, and the product strip on `getCompanyById`) now share a
`publicShowroomVisibility()` predicate. When an exhibitor's 14-day trial has
elapsed and there is no live paid period (`current_period_end` in the future),
the predicate excludes that company's products from the Exhibition Hub, the
hub's client-side search, saved products and direct product links. The rows are
not changed or deleted: `getMyProducts`, the editor and every owner-gated
mutation in `products.ts` remain unfiltered, so the exhibitor can still sign in,
see the catalogue and edit it. Because visibility is evaluated on each read,
`setRolePlan` clearing `trial_ends_at` on payment makes the products public again
on the next request — no restoration job. `getTrialState()` now drives a
`TrialEndedBanner` with the exact required copy and a Subscribe button on the
exhibitor dashboard and My Products. The one-time notice email ("Your free
trial has ended. Your products are hidden. Subscribe to show them again.") is
swept lazily from `getTrialState()` and from the existing mail-drain tick,
claiming `user_role.trial_ended_email_sent_at` with a conditional UPDATE before
sending so concurrent ticks cannot double-send; a failed send releases the claim
for retry. Migration `0071_trial_ended_email.sql` adds the marker column.

**Why** — A lapsed trial must not keep selling, but the exhibitor must not lose
their catalogue either. Paying has to restore visibility immediately and the
"products are hidden" email must go out once.

**Verified** — `npx tsc --noEmit` passes.

**Follow-ups** — Apply `drizzle/0071_trial_ended_email.sql` alongside
`0070_trial_used.sql` in each environment before deploying.

---

## 2026-12-03 — Free-trial rules: one account-wide trial with countdown

**Changed** — Trial usage is now resolved account-wide across both ladders
(`resolveTrialUsage` sums every `user_role` row), so a trial started as an
exhibitor also removes the professional trial CTA and vice versa. `startTrial`
rejects any second trial instead of extending the first, and still starts with
no payment step. `/dashboard/plans` receives the account trial state: the trial
button is hidden once a trial is spent, and while a trial is running its tier
shows a "Trial active" badge with an enabled "Subscribe" action instead of a
disabled "Your plan" button, so the user can convert at any time. The Add
Product page passes the active trial countdown to `ProductForm`, which shows
"X days left in your free trial" above the plan-limit banner with a Subscribe
link. Trial plan limits (categories and products) continue to come from the
trial plan slug through `getTrialState` / `getExhibitorLimitSummary`; subscribing
runs the existing `setRolePlan` → `clearTrial` path, which clears the active
trial stamps but leaves `trial_used_at` set.

**Why** — The trial rules require 14 days from click, no card, one trial per
account on any plan, a visible countdown, the chosen plan's limits while
trialing, and the ability to subscribe mid-trial.

**Verified** — `npm run type-check` and `npm run build` pass.

**Follow-ups** — Apply `drizzle/0070_trial_used.sql` to every environment before
deploying this build.

---

## 2026-12-03 — Persist "trial already used" across subscription lapses

**Changed** — Added `user_role.trial_used_at` (`drizzle/0070_trial_used.sql`,
backfilled from existing `trial_ends_at` / `trial_plan`). `startTrial` stamps it
with `COALESCE(trial_used_at, now())`, so cancelling a subscription no longer
erases the fact that the free trial was spent. Exhibitor trial eligibility reads
`trial_used_at`, so a lapsed subscriber still sees only "Subscribe" on the
monthly cards and the server action rejects a second trial. Inserting a fresh
trial row sets the marker as well.

**Why** — `trial_ends_at` / `trial_plan` are cleared when a user subscribes;
without a permanent marker, a later lapse made the account look eligible for a
second free trial.

**Verified** — `npm run type-check` and `npm run build` pass.

**Follow-ups** — Apply `drizzle/0070_trial_used.sql` to each environment.

---

## 2026-12-03 — Free-trial CTA only on monthly exhibitor plans

**Changed** — On `/dashboard/plans/exhibitor`, the green trial button now renders
only on the Monthly tab and only when the account can still start a trial; it
reads "Start 14-day free trial". The paid action below it is always labeled
"Subscribe". Bi-Annual and Annual tabs show just "Subscribe". Trial eligibility
is resolved on the server (`getMyExhibitorTrialEligibility`) and passed into the
plans client, so switching cycles updates the buttons immediately without a
refetch. An active trial, a used/expired trial, or an active paid plan makes the
account ineligible; users without an exhibitor row remain eligible and are
routed through registration on click. `startTrial` now enforces the same
one-trial rule for exhibitor plans server-side.

**Why** — Free trials are a monthly-plan offer; bi-annual/annual plans and
accounts that already spent their trial should only see "Subscribe".

**Verified** — `npm run type-check` and `npm run build` pass.

---

## 2026-12-03 — Simplified the top of the exhibitor plans page

**Changed** — `/dashboard/plans/exhibitor` now shows only the "Subscription Plan"
heading and a "Pick a plan to start selling" subheading, immediately followed by
the billing-cycle switch and plan cards. The yellow registration notice and its
CTA are gone, and the green "Complete exhibitor registration" button no longer
renders on non-exhibitor cards. The page is top-aligned with tighter spacing
(`items-start`, smaller vertical padding/margins) so plan names and prices are
visible on a laptop without scrolling; the cycle switch becomes full-width with
smaller labels on phones. The existing green "Start 14-day trial" action is
retained for registered exhibitors.

**Why** — The top of the page buried the plans under duplicate registration
CTAs and excessive spacing.

**Verified** — `npm run type-check` and `npm run build` pass.

---

## 2026-12-03 — Exhibitor guidelines accepted exactly once

**Changed** — Guideline copy, display date, and version now live in
`lib/exhibitor-guidelines.ts`. `hasAcceptedExhibitorGuidelines` compares the
stored `guideline_version` with the current version instead of treating any row
as valid, and a new `getMyExhibitorGuidelineAcceptanceStatus` reports the stored
version/timestamp. The exhibitor onboarding wizard no longer contains a second
guidelines step (3 steps: identity → documents → summary); `ExhibitorGate`
redirects users without a current acceptance to the Showcase Product guidelines
screen, which remains the single acceptance point and still routes to the plans
page. Existing exhibitors with no acceptance row are not interrupted; a stored
older version does prompt re-acceptance. Acceptance continues to store the
version and timestamp.

**Why** — New users were asked to accept the same guidelines twice: once from
Showcase Product and again after "Complete exhibitor registration". Version
comparison also makes the "only show again when the guidelines change"
requirement real.

**Verified** — `npm run type-check` and `npm run build` pass.
## 2026-11-28 — Admin Dashboard cards follow ticket-62 section access

**Changed** — Extracted the ticket-62 `ROLE_ACCESS` table from
`components/admin/admin-nav.tsx` into the shared, client-safe
`lib/admin-access.ts`. The two untitled nav groups are now explicit section keys
("Dashboard", "Support Inbox"), and the legacy `admin` tier keeps full
non-super-only access so existing accounts do not lose the console. New
`lib/admin-access-server.ts` resolves the viewer's effective roles server-side
(scalar role + held roles) and is read-cached for the layout/page render.
`components/admin/admin-nav.tsx` and `app/admin/page.tsx` both filter through
`canAccessSection()`: cards and nav entries name a section, never a role list.
Dashboard KPI tiles, Priority items, Network/Marketplace/Email-campaign
sidebars, and Activity/Upcoming rows are omitted when their section is closed;
the admin name/email roster stays in the super-only "Admin Roster" section.
Whole blocks (including their margins and the ActivityFeed card) disappear
rather than rendering empty gaps at laptop or phone widths.

**Why** — The Dashboard was showing every count to every admin. With the
ticket-62 roles, a Reporter must not see user/ad/verification numbers,
Customer Support must not see ad campaigns, Operations must not see email
campaign results, and only a Super Admin may see the admin roster. A second
per-card role map would drift from the menu; the shared table is now the only
definition.

**Verified** — `npm run type-check` and `npm run build` pass. A pure-logic
assertion script checked all expected section outcomes for reporter,
customer-support, operations, multi-role union, legacy admin and super_admin.
Smoke-tested `/admin` in a production server at desktop width and with the
phone breakpoints forced on: avatar/sidebar/main cards render in order, and
there are no empty grids or empty `mt-5` wrappers left behind by hidden cards.

**Follow-ups** — The specialized role strings can only reach `/admin` once the
server guards and role manager accept them; today the scalar gate is still
`admin`/`super_admin`, so those roles are exercised through the shared helpers
rather than a live login.

---

## 2026-11-24 — Property lister save no longer fails with an opaque RSC error

**Changed** — `lib/services/property-listers.ts`: `saveListerProfile` and
`submitListerVerification` no longer call `revalidatePath(...)`; the client form
already calls `router.refresh()` on success, so the server-side revalidation
was redundant. Both actions now log unexpected failures with `console.error`
and never forward Next.js's redacted production error message to the caller.
`components/dashboard/properties/property-lister-form.tsx` now replaces the
generic "Server Components render" toast with an actionable message while
logging the original error/digest to the browser console.

**Why** — Clicking "Save details" surfaced Next.js's redacted production error
toast even when the database write succeeded. `revalidatePath` forces a
re-render of the current route as part of the Server Action response; any
render failure there is redacted into that generic message and rejects the
action, masking the real cause and leaving the form looking unchanged.
Admin lister and dashboard property pages are `force-dynamic`, so they refetch
on navigation without explicit revalidation.

**Verified** — `npm run build` (includes TypeScript) passed. Signed in as
`pro@nomarc.test`, accepted Terms, opened `/dashboard/properties/new`, filled
Display name and clicked "Save details": the DB row updated and only the
"Lister profile saved" toast appeared in a production `npm run start` build
(the same flow was also exercised in `next dev`).

**Follow-ups** — If the toast still appears in production, capture the browser
console error/digest or the server log to pinpoint the remaining render throw.

---

## 2026-11-16 — Added the `/backup` console (super-admin DB dump + restore)

**Changed** — New `/backup` page: unauthenticated visitors get a sign-in screen
that posts to Better Auth's `/api/auth/sign-in/email`; only a live session with
`role === "super_admin"` gets the console (unauthorized sessions see a clear
"not authorized" panel with the `make-super-admin` hint). The console shows
database stats (engine/version, host, tables, row and size estimates from
`pg_stat`) and one button that streams the full dump via the new POST route
`/api/backup/download` (`lib/db/backup.ts`): schema DDL generated from the live
database's `information_schema` shape, every table's data read through one
`REPEATABLE READ READ ONLY` snapshot (keyset pagination on single-PK tables,
LIMIT/OFFSET otherwise), foreign keys created after the data, sequence
positions, `ANALYZE` — all `IF NOT EXISTS`/duplicate-tolerant, so it restores
into an empty database on Postgres or CockroachDB. The route is super_admin +
same-origin checked server-side, POST-only, `maxDuration 3600`, and streams
with constant memory (the runtime image has no `pg_dump`). New
`scripts/db-restore.cjs` + `npm run db:restore` loads the file as a single
implicit transaction, refusing non-loopback `DATABASE_URL` unless
`ALLOW_REMOTE_RESTORE=1` and populated databases unless `--force`. Robots
disallow `/backup`; docs updated (README "Backup and restore", API.md route 19,
Memory D-018).

**Why** — Server migrations previously meant ad-hoc `pg_dump` from a shell the
VPS runtime doesn't have; switching Dokploy servers had no clean data path.

**Verified** — Locally (embedded Postgres, 106 tables): signed-out download →
401; exhibitor session → 403; super admin → 200 with a ~115 KB dump; cross-site
`Origin` → 403. Round-trip restored the dump into a scratch database
(`nomarc_restore_test`): 106/106 table row counts match and MD5 hashes of all
27 populated tables are identical. Three real bugs were caught and fixed by
that verification: `information_schema.check_constraints` emits NOT NULL
"checks" with unquoted identifiers (`accountId` folds to lowercase → restore
error) — now sourced from `pg_get_constraintdef` with proper quoting; the JS
`Date` default parser truncates timestamps to milliseconds — the dump pool now
passes date/time/json OIDs through as raw text (scoped override, app parsing
untouched); and a `.cjs` require-resolution slip. `tsc --noEmit` and
`next build` green (`/backup`, `/api/backup/download` both dynamic).

**Follow-ups** — Sync to GitHub `VPS_Nomarc` so the redeploy includes it.
First real-credentials test in production: `14eter@gmail.com` must exist with
`role = super_admin` (promote via `scripts/make-super-admin.cjs` if needed).
Large production dumps not yet exercised against CockroachDB-specific
behaviour.

---

**Changed** — Pushed `7bfe195` to GitHub `Nomarc-Projects/NpUpdate`
`VPS_Nomarc` on top of the unbreak-fix (`a5bca5d`): all 31 files that
differed between this machine's tree and the GitHub branch — the voice-note
recorder/MIME fix, the AAC transcode path (`lib/audio-transcode.ts`,
`/api/upload/transcode`, ffmpeg tracing in `next.config.ts`), the local dev
database tooling (`scripts/db-*.cjs`, `embedded-postgres`), and the doc set.

**Why** — Dokploy builds from GitHub; the operator's 2026-11-14 commits
existed only on this machine, so a successful deploy would have shipped
the 2026-11-05 code without them. This machine's tree is a content
superset of GitHub `VPS_Nomarc` (zero files exist only on GitHub), so the
sync is `git checkout machine/main -- <31 files>` and nothing needed
deleting.

**Verified** — On a clean clone of `VPS_Nomarc` after the sync: `npm ci`
(installs the two new packages), `tsc --noEmit`, and `next build` all
pass; the ffmpeg binary lands in `.next/standalone` via
`outputFileTracingIncludes`. Peak RSS ~3.0 GB.

**Left alone** — `main` (273c616) builds clean as-is and was not touched:
its only unique commit is the Dockerfile tweak `VPS_Nomarc` already has,
and making it lockstep means force-pushing `main` to `7bfe195`
(D-010's rule, but an escalation boundary). The two branches are
content-divergent until the operator decides.

---

## 2026-11-16 — Unbroke the failing Dokploy deploy

**Changed** — Pushed `a5bca5d` to GitHub `Nomarc-Projects/NpUpdate`
`VPS_Nomarc` (built and verified from a clean clone of that branch first):
- `lib/services/products.ts` — the 82f3ee2b refactor (2026-11-05) passed
  `Record<string, any>` into `db.insert(product).values(v)` at three sites;
  drizzle's insert type rejects it, so Turbopack's build-time type check
  failed the Docker build with "No overload matches this call" (`tsc
  --noEmit` shows the same TS2769). Fixed by casting to
  `typeof product.$inferInsert`; the runtime column-fallback logic is
  unchanged.
- `Dockerfile` — `RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build`
  restored to `RUN npm run build`: the builder stage already sets
  `NODE_OPTIONS` from the `NODE_MAX_OLD_SPACE_SIZE` arg, so the hardcoded
  value only disabled the build-arg override.

**Why** — Dokploy builds from the GitHub repo; this machine's repo has a
fresh lineage (only 3 commits, no remote) and was never pushed, so the
2026-11-14 voice-note work is NOT deployed. The GitHub branch has been
failing since 2026-11-05; the operator's 2026-11-14 Dockerfile edits
treated it as an OOM but the reproducible failure was the type error.
`main` (273c616) type-checks and builds clean, so it was left untouched —
the two branches are diverged again (main has only the Dockerfile edit;
D-010's lockstep rule is not being followed).

**Verified** — On a clean clone of GitHub `VPS_Nomarc`: `tsc --noEmit`
failed → clean after the fix; `next build` failed → "Compiled
successfully" after the fix (peak RSS ~3.0 GB, 27–32 s). `main` builds
green as-is (peak ~2.8 GB). SSH to the VPS (67.223.117.182) is denied for
root/lw with the local key, so Dokploy's own build log was not read.

**Follow-ups** — (a) Redeploy in Dokploy and confirm; if it still fails,
read the build log (likely OOM on a small VPS — `NODE_MAX_OLD_SPACE_SIZE`
build arg is now usable). (b) The 2026-11-14 commits (voice-note AAC
transcode, local dev DB) exist only on this machine; getting them onto
GitHub is a separate sync the operator performs. (c) Agent.md's `fullbuild`
remote repo no longer exists (404 even authenticated).

---

## 2026-11-14 — Local Postgres for development (no Docker, no production)

**Changed** — `npm run dev` now uses a real PostgreSQL cluster on loopback
instead of the live CockroachDB database:
- `embedded-postgres` (devDependency) supplies the Postgres binaries; nothing
  is installed system-wide and no root is needed.
- `scripts/dev-db.cjs` implements `db:start`, `db:stop`, `db:status`, `db:url`
  and `db:reset`. It listens on `127.0.0.1:55432`, keeps data in `.localdb/`
  (gitignored), and writes a pid file so stop/status are reliable.
- `scripts/db-migrate.cjs` builds the schema with `drizzle-kit push` from
  `lib/db/schema.ts`, then `scripts/db-auth-init.ts` creates Better Auth's
  tables through `getMigrations(auth.options)`. It refuses a non-loopback
  `DATABASE_URL` unless `ALLOW_REMOTE_MIGRATE=1`.
- `scripts/db-seed.cjs` loads `.env.local` and runs `seed-auth`, `seed-buyer`,
  `seed`, `seed-quiz` (previously they needed `doppler run`).
- `.env.local` (gitignored) is generated with a loopback `DATABASE_URL`,
  fresh auth/JWT secrets, `STORAGE_BACKEND=local`, `UPLOAD_DIR=./uploads` and
  localhost URLs. Next loads it ahead of `.env`, so a stale production
  `DATABASE_URL` in `.env` is not used.
- `scripts/seed-auth.ts` no longer fails when the sibling `plans/` directory
  does not exist; writing `test-users.md` is best-effort.

**Why** — Local development had no database it could use: the committed
`.env` pointed at a dead Cockroach Cloud host and the live cluster is
firewalled (T-011). Additionally, replaying `drizzle/*.sql` cannot build a
working schema: `0011` fails with `relation "announcement" does not exist`,
because fourteen tables in `lib/db/schema.ts` (including `announcement`,
`review`, `service`, `blog_post` and the `bt_*` tables) appear in no migration
file. The schema is the only complete definition, so the local database is
built from it (D-016, T-012).

**Verified** — On a clean `.localdb`: `db:reset` initialises Postgres, pushes
101 tables / 1055 columns / 140 indexes, then creates `user`, `session`,
`account`, `verification` and `rateLimit`. `db:seed` creates all five accounts
(`pro@`, `exhibitor@`, `buyer@`, `admin@`, `superadmin@nomarc.test`, password
`Password123!`) plus 12 products, 8 orders, 3 quote requests and the quiz.

**Follow-ups** — Migrations still cannot build a fresh deployment database;
capturing the 14-table drift in a migration is the real fix (T-012). Adding a
column to `lib/db/schema.ts` needs `npm run db:reset` (or a manual push) until
local schema is tracked.

---

## 2026-11-14 — Voice notes: transcode WebM/Ogg to AAC so iPhones can play them

**Changed** — Voice notes recorded on Chrome/Android (WebM/Opus) or Firefox
(Ogg) are now converted to AAC/M4A, which is the only container iOS Safari can
decode:
- `lib/audio-transcode.ts` runs ffmpeg on a temp file (seekable output ⇒ proper
  `moov`/`+faststart` MP4, which Safari needs), drops video/cover art, encodes
  AAC at 64 kbit/s, sanity-checks the `ftyp` header, and returns `null` — never
  throws — when the binary is missing or the input is unusable.
- `/api/upload/transcode` accepts only the caller's own `chat/<uid>/…` key,
  reads the object back from storage (`getObject`), converts it, and stores
  `<key>.m4a`. The original is kept as a fallback. `503` when no ffmpeg exists.
- `uploadVoiceNote()` in `lib/upload-client.ts` uploads as before and then asks
  for the converted copy, falling back to the original URL on any failure, so a
  send never fails because conversion did.
- Both recorders (inline bar and the attachment modal) call it and store the
  returned MIME type in message metadata.
- ffmpeg ships as `@ffmpeg-installer/ffmpeg` (static build, no OS packages);
  `FFMPEG_PATH` overrides it. `next.config.ts` externalises the package and
  adds `outputFileTracingIncludes`, so the 67MB binary actually lands in
  `.next/standalone` (verified).
- Local-storage playback: `/uploads/:path*` now rewrites to
  `/api/uploads/:path*` so the route's explicit `Content-Type` + `Range`
  handling applies where no reverse proxy serves the folder.

**Why** — The 2026-11-14 MIME fix made recording and sending work, but a WebM
note is silent on iOS: the container is valid, the decoder is absent. AAC/MP4
is playable on every target, and converting at send time is the only place the
server can guarantee it.

**Verified** — `npx tsc --noEmit` and `npx next build` both pass on Node 22.
Manual checks with the bundled binary: a 3s Opus/WebM converts to a 3.02s
AAC-LC MP4 (`ffprobe`: `aac (LC), 48000 Hz, 64 kb/s`), invalid input returns
`null` instead of throwing, and a local storage round-trip
(upload → `getObject` → byte-identical) works with the `.mime` sidecar. The
built standalone server answers `/uploads/…m4a` with `audio/mp4`, `.webm` with
`audio/webm`, `404` for a missing key, and `206` + `Content-Range` for
`Range: bytes=0-99`.

**Follow-ups** — Notes already stored as WebM stay WebM; a backfill script would
need to walk `chat/` objects and convert them. Image size grows by ~68MB
(`.next/standalone` is now ~216MB). ffmpeg only converts on the chat audio path;
video attachments are untouched.

---

## 2026-11-14 — Voice notes: accept every recorder container, fix playback headers

**Changed** — Finished the voice-note fix from 2026-10-30. The earlier patch
normalized codec-suffixed types, but two paths still produced "Unsupported file
type":
- A recording whose `Blob.type` is empty (some Android WebViews) travelled to
  `/api/upload/presign` as `application/octet-stream` and failed the allow-list.
  `lib/upload-client.ts` now recovers the base type from the file extension, and
  both upload routes do the same when the multipart part has no usable type.
- The recorder hardcoded `audio/webm` → `audio/mp4`, so platforms that only
  offer Ogg (or only a codec-qualified WebM) either threw in the constructor or
  produced a type outside the list. `lib/audio-recorder.ts` probes
  `audio/webm;codecs=opus`, `audio/webm`, `audio/ogg;codecs=opus`, `audio/ogg`
  and `audio/mp4`, falls back to the browser default, and never stamps an empty
  type on the finished Blob.
- Chat now accepts any `audio/*` container (normalized) in both routes, so an
  unlisted but valid container is stored rather than rejected.
- `/api/uploads/[...path]` now sends an explicit `Content-Type` and honours
  `Range` (`206`), which iOS needs before it will play an audio element under
  the app's `X-Content-Type-Options: nosniff`; the audio bubble preloads
  metadata. Local uploads write a `<key>.mime` sidecar, so the route serves the
  recorded type instead of guessing from the extension (`.webm` is both audio
  and video), and it resolves files through `UPLOAD_DIR` like the writer does
  rather than hardcoding `<cwd>/uploads`.
- `uploadFile` no longer aborts on a presign rejection: it still tries the
  server-side fallback, whose filename-based inference may recover the type.
  (The old `/allowed|type|large/i` guard also matched `TypeError`, so CORS
  failures skipped the fallback entirely.)

**Why** — The report persisted because the remaining failure was a missing/empty
MIME, not a codec suffix. Fixing the type at the source (recorder + client) and
accepting any audio container closes the whole class instead of enumerating one
more string.

**Verified** — `npm run type-check` passes, and `npm run build` passes end to end
on Node 22 (`Compiled successfully`, TypeScript clean). The build logs a
pre-existing Turbopack NFT tracing warning from `next.config.ts` and
`BetterAuthError: default secret` because this sandbox has no env file; neither
affects the exit code. Manual record→send→play on Chrome/Android and Safari/iOS
still needs a smoke test.

**Follow-ups** — Cross-device playback of WebM on iOS Safari still needs a
transcode step; this change guarantees same-device playback and no longer
rejects valid recordings.

---

## 2026-11-05 — Exhibitor product edit/create resilience and error transparency

**Changed** — `lib/services/products.ts` & `components/dashboard/exhibitor/product-form.tsx`:
- `updateProduct` and `createProduct` now dynamically strip missing optional database columns (`delivery_mode`, `delivery_states`, `lead_time_value`, `lead_time_unit`) and retry when updating/inserting products on databases that haven't applied migrations `0064` or `0066`.
- `updateProduct` now returns `{ success: true } | { success: false, error: string }` instead of throwing unhandled exceptions across the Server Action boundary, preventing Next.js production builds from redacting validation and migration errors into opaque "An error occurred in the Server Components render" digests.
- `ProductForm` captures the structured result, surfaces descriptive error toasts, and isolates `saveVariants` within its own try/catch block so variant failures do not crash the primary product save.

**Why** — Exhibitors updating products were blocked by the generic Next.js production error whenever the underlying database lacked migration `0066` or any server-side validation error occurred.

**Follow-ups** — Apply migrations `0064_product_lead_time.sql` and `0066_product_delivery.sql` on the VPS database via Doppler so delivery options and lead times persist.

---

## 2026-10-29 — Require lister verification before property listings

**Changed** — Add Property now checks lister status first: unverified or
rejected listers see the verification form, pending listers see “Your
verification is being reviewed”, and verified listers see the property form.
The standalone dashboard verification link/tile was removed; the legacy route
and verification notifications now lead through Add Property. `saveProperty`
also rejects create and edit requests unless the lister is verified.

**Why** — Lister verification is a prerequisite for property listings, not a
separate optional step.

**Verified** — `npm run type-check` and `git diff --check` passed.

---

## 2026-10-29 — Gate property listings on lister verification

**Changed** — Add Property now shows verification first for unverified/rejected
listers, a “Your verification is being reviewed” message for pending listers,
and the listing form only for verified listers. Removed the separate dashboard
verification sidebar/workspace links, redirected the legacy route into Add
Property, and routed verification notifications there. The `saveProperty`
server action now rejects unverified create and edit requests.

**Why** — Verification is a prerequisite to listing, not a separate optional
step.

**Verified** — `npm run type-check` passed. A full local build is blocked by the
missing Tailwind native optional binding.

---

## 2026-10-29 — Rename buyer marketplace navigation

**Changed** — Renamed the dashboard buyer link to “View Marketplace”, updated
the marketplace page title and buyer-facing breadcrumbs/actions, and used
“Marketplace” in mobile and public navigation. Kept product-specific actions
such as “View Product” unchanged.

**Why** — “Marketplace” makes it clear that the destination is a catalog of
products from many sellers and distinguishes it from “Showcase Product”.

**Verified** — Type-check and `git diff --check` passed.

---

## 2026-10-29 — Set Key Players annual plan price to ₦5,000,000

**Changed** — Updated the Key Players annual amount in the shared pricing
source from ₦5,200,000 to ₦5,000,000, matching ten paid months at ₦500,000.

**Why** — The Key Players annual plan includes two free months.

**Verified** — Type-check and source search confirm the shared pricing value is
used for plan display and checkout; the old amount has no other references.

---

## 2026-10-29 — Set Exhibitors annual plan price to ₦2,050,000

**Changed** — Updated the Exhibitors annual amount in the shared pricing source
from ₦2,100,000 to ₦2,050,000, matching ten paid months at ₦205,000.

**Why** — The Exhibitors annual plan includes two free months.

**Verified** — Type-check and source search confirm the shared pricing value is
used for plan display and checkout; the old amount has no other references.

---

## 2026-10-29 — Set Key Players biannual plan price to ₦2,500,000

**Changed** — Updated the Key Players biannual amount in the shared pricing
source from ₦2,800,000 to ₦2,500,000, matching five paid months at ₦500,000.

**Why** — The Key Players biannual plan includes one free month.

**Verified** — Type-check and source search confirm the shared pricing value is
used for plan display and checkout; the old amount has no other references.

---

## 2026-10-29 — Set Exhibitors biannual plan price to ₦1,025,000

**Changed** — Updated the Exhibitors biannual amount in the shared pricing
source from ₦1,150,000 to ₦1,025,000, matching five paid months at ₦205,000.

**Why** — The Exhibitors biannual plan includes one free month.

**Verified** — Type-check and source search confirm the shared pricing value is
used for plan display and checkout; the old amount has no other references.

---

## 2026-10-29 — Set SMEs biannual plan price to ₦300,000

**Changed** — Updated the SMEs biannual amount in the shared pricing source
from ₦330,000 to ₦300,000, matching five paid months at ₦60,000 per month.

**Why** — The SMEs biannual plan includes one free month.

**Verified** — Type-check and source search confirmed the shared plan price is
the only ₦330,000 SMEs biannual value.

---

## 2026-10-30 — Progressive nav: jobs, property, exhibition hub funnels

**Changed** — Sidebar and funnels restructured per the progressive-reveal specs:

- **Jobs**: Post Jobs / Posted Jobs / Draft merged into one "Post Jobs" page
  (Active, Drafts, Closed tabs retained; closed-job delete keeps its confirm
  dialog). Saved Jobs left the sidebar; the Find Jobs page gained an
  All/Saved tab pair (hidden until the first bookmark). Applications is
  sidebar-hidden until a first submitted application. Clicking an active job
  opens its applicant list, with the applicant's profile slide-over now
  reachable from the row alongside theapplication slide-over.
- **Find Professionals** moved under Jobs; Saved Profile removed from the
  sidebar; the Find Professionals page gained an All/Saved toggle, hidden
  until the first saved profile (saved_item and custom lists both counted).
- **Property Listings**: new accounts see Browse Properties and My
  Properties only; the Add Property button lives on My Properties and leads
  to lister verification → review message → form (fee payable after
  submission as before). Fee Payments appears for verified listers;
  Inquiries/Transactions/Saved Properties appear after the first listing.
- **Exhibition Hub**: one section. New users see Showcase Product and View
  Marketplace; Showcase Product now stages guidelines acceptance (persisted
  via new migration 0067 + exhibitor-onboarding service) → subscription
  plans → Add Product form (plan purchase grants the exhibitor role). After
  that the sidebar swaps Showcase Product for My Products (whose page holds
  the Add Product button) and reveals Saved Products after the first save.
  Company Profile and the standalone SOWR entry left the sidebar; those
  routes remain reachable.

**Why** — Keep the member sidebar short for new users, surface links only
when they become useful, and make job/property/hub journeys self-guiding.

**Verified** — `npm run type-check` passed. Full local build remains blocked
in this environment (Tailwind native optional binding unavailable); flows
were reviewed statically, not exercised against production.

**Follow-ups** — Apply migrations 0066 and 0067 before relying on the new
fields; smoke-test the funnels once deployed.

---

## 2026-10-30 — Fix broken production image build

**Changed** — Made the guideline-version string in
`lib/services/exhibitor-onboarding.ts` module-local instead of exported.
The file is a `"use server"` boundary, which may only export async
functions; the exported constant broke the Turbopack build
(and docker builds) while `tsc --noEmit` stayed green.

**Why** — The exported const means the member dashboard image could no
longer be built, which is the actual root cause of the failing Dokploy
deploy seen on 2026-10-30 (build error surfaced in CI and locally
through Dokploy's Dockerfile build).

**Verified** — `npm run type-check` passed; the full gate is the pushed
CI build job (watching for a green `Build image`).

**Follow-ups** — Bake "repo-only exports of use-server files are async
functions" into review habit; tsc can't catch it.

---

## 2026-10-30 — Live unread badges on the sidebar

**Changed** — Sidebar badges now behave as true unread counters: opening a
thread in Messages marks that conversation read (`markConversationRead` — the
first writer of message.read_at) and broadcasts `nm-unread-changed`, on which
the sidebar re-polls instantly instead of waiting for its 15s cycle; the
notification actions in the dashboard header and notifications page broadcast
the same event; and badge values cap at "9+" instead of pushing the pill
wider.

**Why** — The Messages badge never cleared because nothing wrote read_at;
the rest is polish for the same badge system.

**Verified** — `npm run type-check` passed; CI build gate watched after push.

**Follow-ups** — None known.

---

## 2026-10-30 — Company Profile lives only in Settings

**Changed** — Verified the sidebar no longer links Company Profile (removed
with the Exhibitor group in the progressive-nav commit) and added a Company
Profile row to the phone-side Settings hub for exhibitors, which previously
only reached the page from the now-removed sidebar link.

**Why** — One entry point for the same destination; Settings is it.

**Verified** — `npm run type-check` passed; the /dashboard/company route
itself is unchanged.

---

## 2026-10-30 — Fix voice notes rejected as unsupported

**Changed** — Voice notes no longer fail with "Unsupported file type":
browsers stamp recordings with a codec suffix ("audio/webm;codecs=opus"),
which the upload allow-lists compared verbatim. The presign route now
normalizes the reported type to its base MIME before the check and signs the
PUT with the same base type; upload-client strips the suffix for both the
presign body and the PUT header so the signature matches; and the
/api/upload fallback gained the missing chat kind (image + audio) so voice
notes survive the fallback path too.

**Why** — The recorder on Chrome/Android emits the suffixed type, so every
voice note was rejected server-side; iOS (audio/mp4) worked, which is why it
looked device-specific.

**Verified** — `npm run type-check` passed. Playback renders through the
existing audio bubble. Cross-device playback (webm recorded on desktop
played in iOS Safari) still needs a transcode layer and remains out of
scope — same-device record→send→play works on both.

**Follow-ups** — Optional server-side transcode if cross-device playback
matters.

---

## 2026-10-29 — Add exhibitor delivery coverage to products

**Changed** — Added nationwide, selected-states and pickup-only delivery choices
to the shared product form, enforced a valid choice when products are created
or edited, and added delivery labels to marketplace cards. The product
description tab now shows the full selected-state list. Migration 0066 adds
nullable delivery fields so existing products remain without a tag until edited.
Bulk product imports also accept delivery mode and semicolon-separated states.

**Why** — Buyers need to know whether an exhibitor delivers to their state
before they contact the supplier.

**Verified** — `npm run type-check` and `git diff --check` passed. A full local
build remains blocked by the missing Tailwind native optional binding.

**Follow-ups** — Apply `drizzle/0066_product_delivery.sql` before using the new
field in production; apply `0064_product_lead_time.sql` as well if it is still
missing and made-to-order listings must be saved.

---

## 2026-10-29 — Unify exhibitor product create and edit forms

**Changed** — Added one shared product form used by both Add product and Edit
product. The common screen includes the combined product details, availability,
pricing, stock, images/gallery, supporting documents, tags, technical specs,
variants, category creation, and status fields. Both modes save through the
existing product services.

**Why** — Exhibitors need to see and manage the same complete product data when
they create a listing and when they return to edit it.

**Verified** — `npm run type-check` passed. A full local build is blocked by the
missing Tailwind native optional binding in this environment; live upload was
not exercised.

**Follow-ups** — Apply production migration 0064 when Doppler access is
available, then smoke-test create/edit and media uploads against production.

---

## 2026-10-29 — Keep exhibitor product writes compatible with pre-0064 databases

**Changed** — Product create/edit now retries ordinary stock/draft writes without
the optional lead-time columns when the database reports them missing. Draft
publishing no longer selects those fields for every product. Made-to-order
operations report a clear migration-required error instead of a raw database
failure.

**Why** — The lead-time columns are introduced by migration 0064, while product
write paths previously referenced them unconditionally.

**Verified** — `npm run type-check` passed and `git diff --check` passed. A local
production build could not load Tailwind's optional native binding. Migration
0064 was authorized but could not be applied because this environment has no
Doppler token. Live edit/upload verification remains pending.

**Follow-ups** — Authenticate Doppler for `nomarc_projects`/`prd`, apply
`drizzle/0064_product_lead_time.sql`, then smoke-test exhibitor product edit and
upload.

---

## 2026-10-23 — Nomarc Projects: fee reconciliation + certificate verification

**Changed** — Owners can now close a live listing as sold/leased/rented or
archive it; pending buyer transactions on that listing are cancelled. Added
admin listing-fee reconciliation at
`/admin/properties/fees` with pending/collected/failed tabs, owner and property
context, collected total, and an admin-only “Verify now” provider check.
Added public certificate verification: `/properties/certificates` looks up a
number and `/properties/certificates/[no]` confirms issuance, property and
date without exposing buyer details. Certificate pages link to both. Admin
sub-pages now share Listings / Lister verification / Transactions / Fee
payments navigation, and local private downloads allow admins to open
`property_doc/` files.

**Why** — Fees are real money and pending provider callbacks need an admin
reconciliation path; buyers and counterparties need a way to check a
certificate without trusting a PDF.

**Verified** — `npm run type-check` passed and the full `npm run build` passed.

**Follow-ups** — Still no automated coverage or live provider test (T-002).
SOWR is not linked to completed purchases; rent/lease payments remain
inquiry-only (owners can mark them rented/leased manually).

---

## 2026-10-23 — Nomarc Projects: verification, transactions and SOWR

**Changed** — Completed the remaining approved phases:

- **Lister verification** at `/dashboard/properties/verification` with private
  CAC/ID uploads. Realtors must provide company, CAC number and CAC document;
  all listers provide an ID. Admin queue at `/admin/properties/listers`
  can verify/reject with a note. Verified listers show a public badge, and
  changing sensitive fields after verification returns the profile to review.
- **Buyer transactions** at `/dashboard/properties/transactions`. A signed-in
  non-owner can request to purchase a published `sale`/`bulk_land` listing;
  this creates a pending offline transaction and notifies the lister. Admins
  complete it at `/admin/properties/transactions`, which marks the listing
  sold and issues a unique certificate. Buyers get a printable HTML
  certificate at `/dashboard/properties/certificates/[id]`.
- **SOWR enrollment** at `/properties/sowr`: free join/withdraw for signed-in
  users, member status, and dashboard/sidebar entry points. The settings CTA
  now resolves.
- **View tracking**: public detail views increment `property.view_count` and
  write `property_event` rows (deduped per browser session for 30 minutes).
  Expired published listings no longer appear on detail/saved surfaces.
- Admin property detail now shows the linked lister profile; owners can open
  their own private documents from the edit screen.

**Why** — Finish the marketplace phases approved in the plan and make
verification, ownership and post-sale records useful to buyers and admins.

**Verified** — `npm run type-check` ✅, `npm run build` ✅. Read-only production
SQL checks passed for lister listing counts, auth-user names and the
transaction/certificate join.

**Follow-ups** — No automated coverage (T-002) and no live payment/browser
test. Transactions are offline/manual and sale/bulk-land only; certificates
are not publicly verifiable; SOWR is not linked to completed purchases.

---

## 2026-10-23 — Nomarc Projects: production migration + publish flow

**Changed** — Applied `drizzle/0065_properties.sql` to production via
`doppler run -p nomarc_projects -c prd` (32 statements). Verified 10 property
tables and the `properties` setting exist. Then added:

- Fee checkout at approval: `startPropertyFeeCheckout`, provider callback at
  `/dashboard/properties/purchases/verify`, webhook fallback for
  `property_fee_payment`, amount guard + CAS settle, and publish/expiry +
  owner notification on success. "Pay & publish" on the listings screen.
- Editable drafts / changes-requested / rejected listings, reusing the wizard
  with existing media and documents; admin notes are shown to the owner.
- Buyer inquiries through the existing DM/messaging stack, with
  `property_inquiry` rows and an owner inbox at
  `/dashboard/properties/inquiries`.
- Saved properties via `saved_item` (`itemType = "property"`), public save
  button and `/dashboard/properties/saved`.
- Admin property detail with expiring private-document links, document
  approve/reject, and property approval actions.

**Why** — Complete the listing lifecycle after the foundation and make the
verified production schema usable end to end.

**Verified** — `npm run type-check` ✅ and `npm run build` ✅. Production schema
checked read-only: 10/10 tables + `properties` setting present. Payment and
inquiry flows not exercised in a browser (local DB is stale — T-011).

**Follow-ups** — Lister CAC/identity verification, buyer property
transactions/certificates, SOWR enrollment. `property_fee_payment` is not
mirrored into `payment_transaction`, so admin retry/reconciliation only sees
property fees through the webhook fallback.

---

## 2026-10-23 — Nomarc Projects property marketplace foundation

**Changed** — Added the property domain end to end at foundation level:

- `lib/db/schema.ts`: `property_lister_profile`, `property`, `property_media`,
  `property_document`, `property_fee_payment`, `property_inquiry`,
  `property_transaction`, `property_certificate`, `property_event`,
  `sowr_enrollment`; `drizzle/0065_properties.sql` seeds them plus the
  `properties` platform setting (enabled, approvalRequired, 90 days, ₦25,000
  flat fee, USD/GBP FX, SOWR copy). Applied to production later the same day
  (see the entry above).
- `lib/properties/pricing.ts`: pure full-value bracket calculator
  (2%/1%/0.5%/0.2%/0.1%) + flat fee, money parsing/formatting.
- Platform setting read/write (`getProperties`, `setProperties`) and
  super-admin config at `/admin/platform/properties`.
- Nav: Nomarc Projects group in the dashboard sidebar (gated by the setting),
  admin nav/top-bar links, and admin review queue at `/admin/properties`.
- Public `/properties` browse + `/properties/[slug]` detail (documents show
  status only), dashboard overview/listings, add-listing form with public photo
  uploads and private ownership documents.
- Upload plumbing: public `property` kind, private `property_doc` kind,
  generalised local-private prefix checks, and `/api/upload/private` fallback.

**Why** — User approved the property marketplace plan and the commercial
decisions (one-off fee, approval-before-payment, NGN-only launch). This is the
Phase 0 slice: schema, settings, navigation, browse/list and admin review.

**Verified** — `npm run type-check` ✅ and `npm run build` ✅. Not exercised
against a database (T-011; migration deliberately unapplied).

**Follow-ups** — Apply 0065 on the VPS only when instructed. Then implement
pay-at-publish, inquiries (messaging), saved properties, lister/document
verification, purchases/certificates and SOWR enrollment.

---

## 2026-10-15 — Role-aware plans page + exhibitor category (shop) creation

**Changed** — Two fixes.

1. **Plans page no longer dead-ends exhibitors.** `app/(dashboard)/dashboard/plans/page.tsx`
   dropped the `activeRole === "exhibitor"` redirect and the full-page
   "unavailable" screen. It now always renders `PlansView`, passing the
   super-admin `professionalEnabled` flag. `components/dashboard/plans-view.tsx`
   renders **one section per ladder the viewer holds**: the professional ladder
   when the viewer holds `professional` (or holds no exhibitor role, so a bare
   client keeps the normal upgrade path), and the exhibitor ladder when they
   hold `exhibitor`. Each section marks its own current plan and targets the
   right role for checkout/downgrade (`choose(plan, role)`, `cancelPlan(role)`).
   When professional plans are toggled off, that section renders disabled with a
   note while the exhibitor section stays usable. The standalone
   `/dashboard/plans/exhibitor` page is untouched.

2. **Exhibitors can create product categories (shops).** The upload dropdown is
   fed by `company.categories`, but nothing let a seller add one post-onboarding,
   so a paid exhibitor (e.g. `14eter@gmail.com`, 5-category plan) was stuck with
   the single shop collected at signup.
   - `app/(dashboard)/dashboard/add-product/add-product-form.tsx` gained an
     inline **"Add a new category"** control next to the category field, which
     is now a **`<select>` dropdown** listing the exhibitor's registered shops
     (hint: "Your plan allows: …") rather than a free-text input. Adding a shop
     auto-selects it. The control
     checks the plan cap (`limits.categoryCap` from `getExhibitorLimitSummary`),
     saves through `saveCompany({ categories })` (which already enforces the cap
     server-side), and `router.refresh()`es so the new shop appears in the
     dropdown. At the cap it pops an upgrade toast linking to
     `/dashboard/plans/exhibitor`.
   - `app/(marketing)/company/company-profile-form.tsx` category `MultiSelect`
     now has `allowCreate` (previously fixed 6 options) and its over-cap branch
     names the next plan in the upgrade prompt.

**Why** — An exhibitor whose active role was `professional` (held both roles)
hit the disabled professional page from the dashboard "Upgrade" button; and
exhibitors had no way to open the shops their plan pays for, so uploads were
limited to the onboarding category.

**Verified** — `npm run type-check` ✅ and `npm run build` ✅. Prod data checked:
`14eter@gmail.com` has exhibitor plan `exhibitor`, `company.categories =
{"Building Materials"}` (1 of 5). Not yet exercised in a browser (local dev DB
is stale — T-011).

**Follow-ups** — Category **removal/rename** isn't exposed (products reference
the string). Consider surfacing the manager as its own tab rather than burying
it in the profile form. The product **edit drawer**
(`components/dashboard/exhibitor/product-edit-drawer.tsx`) still uses a
free-text category input — switch it to the same dropdown.

---

## 2026-10-15 — Super-admin billing repair kit + granted GBG SALES LTD the Exhibitor plan

**Changed** — Two parts.

1. **Data (live `nomarcdb` on the VPS).** GBG SALES LTD
   (`4Wfi18q0Dv8GKAxfOA6ivlXuoEipmnYH`, `gbgsalesltd@gmail.com`) had **four**
   `exhibitor / monthly / ₦205,000 / seerbit` transactions all stuck `pending`
   (2026-10-14) and `user_role.plan='free'`. Settled the newest
   (`nm_5473d026c547491873dd65b5`) → `success` + `verified_at`, and set its
   exhibitor `user_role` to `plan='exhibitor'`,
   `current_period_end = now() + 1 month 14 days` = **2026-11-29 16:13 UTC**
   (`active_role` was already `exhibitor`). Identical end-state to 14eter.
   The other three attempts were left `pending` (see Follow-ups).

2. **Code.** New super-admin repair surface in
   `components/admin/user-detail-view.tsx` (Billing History tab) backed by
   `lib/services/admin.ts`:
   - `verifyTransactionWithProvider` — re-verifies a pending reference at the
     gateway and grants on success.
   - `markTransactionPaid` — **now actually grants the plan** (calls
     `applyPurchaseForUser`); previously it only set `status='success'`.
   - `recordManualPayment` — records a payment never seen by us (transfer,
     missed webhook) and grants the plan, with unique-reference guard and an
     optional `bonusDays` comp.
   - `extendUserPlanExpiry` — **now actually moves `current_period_end`**;
     previously it wrote an audit line and changed nothing.
   - `cancelUserSubscription` — now clears the paid plan on `user_role` too,
     not just the legacy `user.plan` scalar.
   - `markTransactionFailed` — voids a stuck attempt so `reconcilePending`
     can't settle it over a hand-granted plan.
   - `getUserBillingSummary` — reads the **role row** (and trial), not the
     legacy `user.plan`; the card used to show "Free" for a paying exhibitor.
   `lib/services/billing.ts` gained the guarded remediation entry points
   (`verifyPurchaseReference`, `applyPurchaseForUser`) so manual fixes run the
   **same** `settle`/`applyPlan` as the webhook; `applyPlan` took an optional
   `bonusDays`. `lib/authz.ts` gained `isSuperAdmin()` to gate the UI.

**Why** — Users were paying and getting nothing. `markTransactionPaid` flipped
the status column without granting entitlement, and `extendUserPlanExpiry` was
a no-op — the two tools support had were both wrong. This makes a manual
"the provider took the money" fix produce exactly what a real purchase would.

**Verified** — `npm run type-check` clean; `npm run build` completed with the
full route table. New SQL statements (`+ (N::int * interval '1 day')`,
role-row downgrade) exercised against live Cockroach with no-match predicates
(0 rows, no writes). `getUserBillingSummary`'s query returns
`exhibitor / exhibitor / 2026-11-29` for GBG. GBG's grant confirmed by SELECT.

**Follow-ups** — (a) All actions are `requireSuperAdmin`; relax to
`requireAdmin` if support staff need them. (b) The 3 stray `pending` seerbit
attempts on GBG should be voided to stop `reconcilePending` re-settling them.
(c) Deployed app predates this change — needs a rebuild to expose the UI.

---

## 2026-10-15 — Applied migration 0063 to prod; gave 14eter the Exhibitor plan

**Changed** — Against live `nomarcdb` (VPS, `root@mydb.nomarcprojects.com:26257`):
1. Applied `drizzle/0063_plan_trial.sql` — added `user_role.trial_ends_at`,
   `user_role.trial_plan` and `user_role_trial_ends_idx` (all `IF NOT EXISTS`).
2. Settled an existing **pending** transaction:
   `nm_ea0b8842ed0cb7fa04d9f218` (`exhibitor / monthly / ₦205,000 / paystack`)
   → `status='success'`, `verified_at=now()`.
3. `user_role` exhibitor row for `QaYzANEr5FTVWgjlV4dlJzcqFtB0A3sI`
   (14eter@gmail.com): `plan` `key_player` → **`exhibitor`**,
   `current_period_end` = `now() + 1 month 14 days` = **2026-11-29 15:50 UTC**
   (44 days), `pending_plan`/`trial_*` = NULL.

**Why** — (a) The account must be an active Exhibitor for 1 month + 14 days with
a payment recorded as if it had gone through the web flow; the cleanest match to
`settle()` was to flip the already web-initiated pending transaction rather than
fabricate a second reference. (b) Production was **missing migration 0063** while
the deployed build (image built 2026-10-14 17:25, after the `3068e56` trial
commit) selects `trial_ends_at`/`trial_plan` — so `getActiveTrial()` would throw
and break exhibitor read paths. Applying it was a prerequisite.

**Verified** — Replayed the app's own SQL against prod:
`select trial_ends_at, trial_plan from user_role where … role='exhibitor'`
runs (was `ERROR: column trial_ends_at does not exist` before) and returns NULL
trial; `exhibitorPlan()` yields `plan=exhibitor`, `current_period_end=2026-11-29`
(not expired); `getMyTransactions()` shows the new
`exhibitor / monthly / 205000 / paystack / success` row.

**Follow-ups** —
- **Local dev cannot connect**: `.env`'s `DATABASE_URL` points at a stale
  Cockroach Cloud cluster (`nomarc-production-32243…cloud`) whose password is
  rejected (`password authentication failed for user nomarc`) — that alone makes
  `npm run dev` 500 every data-backed page. The real DB is a self-hosted
  Cockroach at `mydb.nomarcprojects.com:26257` (`sslmode=disable`), whose port is
  firewalled from outside the VPS, so local dev can't reach it without a tunnel.
  See `Memory.md` T-011.
- Migrations are applied by hand and there is no applied-migrations ledger, so
  drift like 0063 can recur (existing T-003-style operational risk).

---

## 2026-10-15 — Agent governance doc set added to repo root

**Changed** — Added `.cursorrules`, `PRD.md`, `Agent.md`, `Memory.md`,
`ARCHITECTURE.md`, `API.md`, `RULES.md`, `ENV.md`, `TESTING.md`,
`design_style.md`, `logupdate.md`. No code touched.

**Why** — Agents were working without a shared spec or constraint set, and the
README's architecture stats had drifted from the code. This set is now the
alignment reference: `Agent.md` for behaviour, `PRD.md` for what we're building,
`ARCHITECTURE.md`/`API.md`/`ENV.md` for structure, `RULES.md`/`design_style.md`
for quality, `Memory.md` for decisions and debt, this file for history.

**Verified** — README numbers re-counted from the tree and corrected in
`ARCHITECTURE.md` (90 tables, 76 service modules, 66 migrations, 299 component
files, **18** API handlers — README says 87/66/47/15). `npm run type-check` and
`npm run build` unchanged (docs only).

**Follow-ups** — README stats still stale (T-005). `.env.example` still
incomplete (T-010). Doc set landed on `VPS_Nomarc` (`2e29654`) and was
cherry-picked onto `main` (`0cdbe1e`) — docs only, no app code crossed (D-010).

**Corrections found while writing these** — `.cursorrules` claimed
`scripts/dev-reset` existed (it doesn't) and that `.env.vps.local` was
gitignored (it isn't); `Agent.md` claimed an `umami` container on the VPS
(verified live: no such container — Umami is a `main`-branch commit); service
count was 72, actually 76 files. All fixed in this commit.

---

## 2026-10-14 — Production upload outage fixed (R2_ENDPOINT unreachable)

**Changed** — `R2_ENDPOINT` in production went `http://host.docker.internal:9000`
→ `https://media.nomarcprojects.com`.

**Why** — The presigned PUT URL embeds the endpoint, so the **browser** must be
able to resolve it. `host.docker.internal` only resolves inside the app
container; every client upload failed with a network error while `tsc` and the
build stayed green. `media.nomarcprojects.com` is routed by Traefik to MinIO
`:9000` (S3 API); `:9001` is the console and is localhost-only, so it is not
the right target.

**Applied in two places** (they diverge):
1. Live Swarm service — `docker service update --env-add` (immediate).
2. Dokploy's encrypted `application.env` in Postgres (persisted) — decrypted
   and re-encrypted with AES-256-GCM, key derived via HMAC-SHA256 of
   `BETTER_AUTH_SECRET` with info string `dokploy:db-encryption:v1`.

**Verified** — End-to-end round trip from outside the host: presigned PUT →
**200**, public GET → **200**, returned bytes identical to uploaded bytes.
Test objects deleted from both buckets afterwards.

**Follow-ups** —
- T-006: `docker service update` env edits are reverted on the next deploy;
  always reconcile with the Dokploy DB.
- T-004: no `MINIO_API_CORS_ALLOW_ORIGIN`; MinIO reflects any origin. Pin it.
- T-003: `AUTH_URL` / `BETTER_AUTH_URL` / `NEXT_PUBLIC_SITE_URL` /
  `NEXT_PUBLIC_APP_URL` still `http://localhost:3000` in production.

---

## 2026-10-13 — Exhibitor plan enforcement & checkout decoupling

**Changed** — Category/listing caps (SME 1 / Exhibitor 5 / Key Player 10
categories; 10 listings per category on paid tiers), `upgradeHint()`,
`assertCategoryCapacity()`, `assertCanPublish`, enforcement inside
`createProduct` / `updateProduct` / `setProductStatus`, category-cap error in
`saveCompany`, `PlanLimitBanner`, upgrade toasts/banners. CSV sample category
corrected. `/api/upload/presign` rewritten to derive the endpoint from
`R2_ENDPOINT` + `forcePathStyle` instead of a hardcoded Cloudflare host.

**Why** — Exhibitors could publish past their paid tier, and the presign route
assumed Cloudflare R2 so it broke against self-hosted MinIO.

**Verified** — `npm run type-check` + `npm run build`.

**Follow-ups** — none open.

---

## 2026-10-12 — Exhibitor checkout decoupled from global payment-plans toggle

**Changed** — `startCheckout()` now goes direct to the gateway for exhibitor
tiers; new `/dashboard/plans/exhibitor`; `/dashboard/plans` redirects
exhibitors there; billing view shows exhibitor tiers; `EXHIBITOR_PRICING`
synchronised.

**Why** — Exhibitor purchases were gated behind an unrelated global
`payment-plans` feature flag, so some exhibitors could not buy at all.

**Verified** — `npm run type-check` + `npm run build`.

---

## 2026-10-11 — Dashboard IA: Products route → Exhibition Hub

**Changed** — `/dashboard/products` removed from the sidebar and now redirects
to `/exhibition-hub`. Sidebar, mobile nav and the product-tour overlay updated
to match.

**Why** — Two competing entry points for the same screen; the Hub is the
intended home.

**Verified** — `npm run type-check` + `npm run build`.

---

## 2026-10-10 — Marketing header on the dashboard + news ticker

**Changed** — `MarketingNavbar` rendered in the dashboard layout; the news
ticker visible under `/dashboard/*`. Nav: Home, Tools, Exhibition Hub, News
Feed, About, Contact.

**Why** — The dashboard was a dead end for signed-in users.

**Follow-ups** — none open.

---

## 2026-10-09 — Institutional directory expanded to 869 entries

**Changed** — `lib/data/nigeria-institutions.ts`: **869** total (434
Universities, 310 Polytechnics, 305 Colleges of Education).

**Why** — The previous list was far too short to be useful for verification
and excluded most institutions.

---

## 2026-10-08 — Homepage UI polish

**Changed** — Logo marquee switched from `next/image` to plain `<img>` (Next
was processing local brand SVGs for no benefit); Key Player logos enlarged; ad
board repositioned; "Nomarc Data Gig" renamed to "Nomarc Projects".

**Why** — Perf and consistency: local vector assets don't need image
optimisation.

---

## 2026-10-07 — Deployment baseline: Dockerfile, .dockerignore, CI

**Changed** — `Dockerfile` (node:22-bookworm-slim, non-root `nextjs`,
`UPLOAD_DIR=/app/uploads`, build args, `NODE_MAX_OLD_SPACE_SIZE`, Next
`output: "standalone"`), `.dockerignore`, `.github/workflows/ci.yml`
(type-check + build).

**Why** — The previous image ran as root, had no upload volume and no CI gate.

---

## Unresolved / carried debt

Cross-reference `Memory.md` (T-001…). The ones most likely to bite next:

- **T-003** production origins still `localhost:3000`.
- **T-006** ephemeral `docker service update` env edits.
- **T-010** `.env.example` incomplete (this repo's `ENV.md` is the full list).
- **T-005** README stats stale.
- **T-001** `npm run lint` broken — no ESLint config.

*(Resolved 2026-10-15: `main` was force-reset to equal `VPS_Nomarc` (`2dbf6fe`)
at the operator's request — see `Memory.md` D-010. Keep the two in lockstep.)*
