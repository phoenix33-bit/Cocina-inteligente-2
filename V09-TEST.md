# Kitchen Stock Control — v0.9.1 Test

Updated 2026-12-19. Development branch `version-0.9-test`. Keep production and v0.8 unchanged.

## Preview
https://cocina-inteligente-2-test-git-version-09-test-phoenix33.vercel.app/inventory-v09.html

## Changes in 0.9.1

- Apply only to the existing v0.9 Test schema. The migration adds separate read, save, notification status and request review functions. It retains the v0.8 count RPC. Deploy the access function to Test, then the HTML on this branch.
- Each count draft records the original product revision, type and unit. The server checks those fields under row locks. Review just the affected rows. A changed unit, changed type or legacy draft requires a new quantity. An archived product can be removed from the draft. A previously committed retry returns its original result even if the product is now archived.
- The client loads one consistent database snapshot per refresh. It reuses values for known immutable count IDs in the current session. A reload always fetches all values. An admin export always reads all quantities, checks the total and rechecks the revision, retrying once. Editors retain normal inventory and history read access. The export restriction cannot prevent users from copying data they can read.
- The access curtain hides application data on tab switches until a fresh access check succeeds. Revocation is enforced by the database on each operation. In the foreground the client also checks every 30 seconds and on reconnect. An already visible offline screen cannot receive a suspension until reconnected. Explicit sign-out clears session drafts. An unsent draft can survive a reload of the same tab but closing the tab may discard it.
- Long sign-in requests time out. After a profile or inventory load error, retry loading with the current session. Used or incomplete invitation links direct approved users to password recovery.
- Notifications now distinguish provider acceptance from delivery. Use **Consultar entrega** in Usuarios for a new tracked request. This performs a server-side GET using the configured Resend key, which needs retrieval permission. Sending-only keys can still send. The system never resends during lookup. Existing notices without provider IDs have no retroactive tracking. Reopening a rejected request returns it to pending and records the actor. Approval and invitation are separate actions.
- The summary and its PDF and sharing actions require data for the selected date.

## Regression checks

Run `node --test tests/v091-*.mjs` with Node 22.13+ (tested with Node 24). These tests use isolated browser and backend adapters, including the mail provider. They do not contact a deployed project. Run `tests/v091-test.sql` only on Test as a single transaction with its final rollback. It requires an approved admin, an approved editor, a pending profile and a category. After rollback verify the expected baseline of 4 products, 16 counts, 35 values, 4 profiles and 3 requests.

Practical acceptance still requires the authenticated mobile preview on two devices and real email delivery. Verify the saved count receipt after disconnection, conflicts and archive handling, the admin-only backup, foreground/background suspension and recovery via a fresh link. Do not send an invitation or change real user access as part of automated testing.

## Original 0.9 implementation
- Existing v0.8 HTML and branch retained. This v0.9 uses the existing Supabase **Test** project.
- Confirmed existing test accounts were approved during the migration. Unconfirmed/new accounts remain pending. RLS and the count RPC require an approved profile and a verified email. Existing roles remain admin/editor; new invited employees receive editor.
- Private access requests and audit table: no direct client access. Server-side request intake validates input, deduplicates normalized email, limits request volume. Admin-only list/reject/suspend/reactivate; prior inventory records preserved.
- Edge Function `kitchen-v09-access` is deployed to Test. Anonymous request action; invitation action validates user JWT and admin role, sends email through Supabase Auth, binds the approved profile to the returned Auth user ID. No privileged key in browser.
- Frontend checks revisions on focus/visibility/online and every 30 seconds; actual changes still trigger the draft-protection banner. Draft and pending request UUID are stored in sessionStorage for reload recovery on the same tab (not guaranteed across tab closure). JSON export refreshes first.
- Count retry serialized by request UUID, previous exact payload returns existing snapshot even after archival. Product names unique for active products; unit/control type cannot change when history exists.

## Original 0.9 test results from 2026-12-16
- 4 products, 16 independent snapshots and 35 values unchanged from the v0.8 baseline; 3 existing profiles (2 approved/1 pending).
- SQL assertions in rolled-back transactions: pending/unconfirmed cannot select products or save count; editor cannot view admin list or self-approve; approved admin/editor access; same request ID replay returns same snapshot, different payload rejected; suspend/reactivate; protection of historical unit; request dedup; existing account invitation completion checks matching actual email and still denies unconfirmed user. No email was sent in these tests.
- Vercel preview login/request screen loaded in real browser. Submitted one fictional request with name PRUEBA V09 - NO APROBAR and reserved .invalid email; the administrator later rejected it.
- Security advisor: intentionally no direct RLS policies on private tables; leaked-password protection remains disabled (review plan/settings).
- JS syntax validated; authenticated UI, multi-device concurrency, mobile draft recovery and actual email delivery still need practical verification.

## Configuration checklist before real use
1. In Supabase **Test** Auth settings disable public sign-ups; keep email confirmation enabled. In Authentication > URL Configuration add the exact v0.9 preview as an allowed redirect without removing v0.8.
2. Configure a custom SMTP provider for Supabase Auth invitations/recovery. Default SMTP is for limited testing. Never add employees to the Supabase organization solely for email delivery.
3. For administrator notifications set `KITCHEN_NOTIFY_RESEND_KEY`, `KITCHEN_NOTIFY_TO`, and `KITCHEN_NOTIFY_FROM` in Test Edge Function Secrets (verified sending domain required). Never commit secrets. The function reports whether the notification was configured, accepted or failed, with optional delivery tracking in Users; the in-app request exists even if email fails. Optional `KITCHEN_V09_REDIRECT_URL` overrides the exact Test preview destination.
4. Test one real, authorized invitation (no account until approval), email delivery, password creation, denied editor actions, suspension with an existing logged-in session and reactivation. Then test simultaneous saves and tab switching/mobile reload. Review stronger anti-abuse/CAPTCHA and password protection before public launch.
5. Keep production untouched until explicit separate authorization and a production migration/backup plan.

Reference: https://supabase.com/docs/guides/auth/auth-smtp and https://supabase.com/docs/guides/auth/redirect-urls
