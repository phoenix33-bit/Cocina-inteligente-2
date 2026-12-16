# Kitchen Stock Control — v0.9 Test
Date: 2026-12-16. Development branch `version-0.9-test`; **do not merge to main or apply to production** until acceptance tests pass.

## Preview
https://cocina-inteligente-2-test-git-version-09-test-phoenix33.vercel.app/inventory-v09.html

## Implementation
- Existing v0.8 HTML and branch retained. This v0.9 uses the existing Supabase **Test** project.
- Confirmed existing test accounts were approved during the migration. Unconfirmed/new accounts remain pending. RLS and the count RPC require an approved profile and a verified email. Existing roles remain admin/editor; new invited employees receive editor.
- Private access requests and audit table: no direct client access. Server-side request intake validates input, deduplicates normalized email, limits request volume. Admin-only list/reject/suspend/reactivate; prior inventory records preserved.
- Edge Function `kitchen-v09-access` is deployed to Test. Anonymous request action; invitation action validates user JWT and admin role, sends email through Supabase Auth, binds the approved profile to the returned Auth user ID. No privileged key in browser.
- Frontend checks revisions on focus/visibility/online and every 30 seconds; actual changes still trigger the draft-protection banner. Draft and pending request UUID are stored in sessionStorage for reload recovery on the same tab (not guaranteed across tab closure). JSON export refreshes first.
- Count retry serialized by request UUID, previous exact payload returns existing snapshot even after archival. Product names unique for active products; unit/control type cannot change when history exists.

## Verified in Test
- 4 products, 16 independent snapshots and 35 values unchanged from the v0.8 baseline; 3 existing profiles (2 approved/1 pending).
- SQL assertions in rolled-back transactions: pending/unconfirmed cannot select products or save count; editor cannot view admin list or self-approve; approved admin/editor access; same request ID replay returns same snapshot, different payload rejected; suspend/reactivate; protection of historical unit; request dedup; existing account invitation completion checks matching actual email and still denies unconfirmed user. No email was sent in these tests.
- Vercel preview login/request screen loaded in real browser. Submitted one fictional request with name PRUEBA V09 - NO APROBAR and reserved .invalid email; it exists pending in Test, with no Auth account created. Reject it using the administrator UI. This is the only retained new test record.
- Security advisor: intentionally no direct RLS policies on private tables; leaked-password protection remains disabled (review plan/settings).
- JS syntax validated; authenticated UI, multi-device concurrency, mobile draft recovery and actual email delivery still need practical verification.

## Required before enabling real users
1. In Supabase **Test** Auth settings disable public sign-ups; keep email confirmation enabled. In Authentication > URL Configuration add the exact v0.9 preview as an allowed redirect without removing v0.8.
2. Configure a custom SMTP provider for Supabase Auth invitations/recovery. Default SMTP is for limited testing. Never add employees to the Supabase organization solely for email delivery.
3. For administrator notifications set `KITCHEN_NOTIFY_RESEND_KEY`, `KITCHEN_NOTIFY_TO`, and `KITCHEN_NOTIFY_FROM` in Test Edge Function Secrets (verified sending domain required). Never commit secrets. The function reports not_configured/failed/sent in Users; the in-app request exists even if email fails. Optional `KITCHEN_V09_REDIRECT_URL` overrides the exact Test preview destination.
4. Test one real, authorized invitation (no account until approval), email delivery, password creation, denied editor actions, suspension with an existing logged-in session and reactivation. Then test simultaneous saves and tab switching/mobile reload. Review stronger anti-abuse/CAPTCHA and password protection before public launch.
5. Keep production untouched until explicit separate authorization and a production migration/backup plan.

Reference: https://supabase.com/docs/guides/auth/auth-smtp and https://supabase.com/docs/guides/auth/redirect-urls
