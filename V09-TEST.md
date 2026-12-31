# Kitchen Stock Control · v0.9.18 Test

31/12/2026 · Rama `version-0.9-test` · Supabase Test · Vercel Preview

[Abrir la aplicación de pruebas](https://cocina-inteligente-2-test-git-version-09-test-phoenix33.vercel.app/inventory-v09.html?v=0918)

La versión de pruebas conserva el acceso con aprobación del administrador y los tres controles para ver la contraseña de la v0.9.17. La página empieza con el inventario vacío hasta que se valida la sesión y se lee el catálogo autorizado. La compilación publica solo la página de esta versión. Las páginas anteriores permanecen en el repositorio y en el historial de Git.

## Permisos y solicitudes

- Los editores aprobados pueden consultar verificaciones y avisos. Solo los administradores aprobados pueden insertar o modificar filas directamente en esas tablas. El registro de conteos conserva su función, la comprobación de conflictos y el historial.
- El formulario pide una verificación de un solo uso. El servidor espera al menos dos segundos antes de aceptarla y la descarta a los 15 minutos. Un campo oculto filtra envíos automáticos simples. Si se vuelve al inicio durante la espera, se cancela el envío pendiente.
- Los límites son compartidos. Se admiten hasta 30 verificaciones nuevas por minuto y 120 por cada 15 minutos. Se procesan hasta cuatro envíos por minuto, incluidos los duplicados. Se conservan los topes de 10 solicitudes nuevas por hora y 40 por día. En una ráfaga también puede tener que esperar un usuario legítimo. Un bot capaz de completar el flujo puede solicitar una verificación.
- La tabla privada guarda solo un identificador aleatorio y las horas de emisión y uso. Se limpia al emitir otra verificación. Solo el servidor tiene acceso. El origen se toma de la dirección de invitaciones del servidor. Las pruebas del formulario deben usar el enlace estable de arriba.
- Los límites del formulario son independientes del inicio de sesión y de la recuperación. El control de contraseñas filtradas de Supabase sigue desactivado. La aprobación del administrador continúa siendo obligatoria.

## Comprobaciones en Test

Con Node 22.13 o posterior, en una copia limpia de la rama

```sh
node build-test.mjs
TZ=America/Curacao node --test --test-concurrency=1 tests/v09*-*.mjs
```

La migración de Test quedó registrada en `supabase/migrations/20261231053634_kitchen_v0918_access_test.sql`. El archivo `tests/v0918-test.sql` se ejecuta entero en Supabase Test, incluido el `rollback`. Requiere perfiles de prueba con distintos estados. Usa datos temporales y no envía correos.

La función `kitchen-v09-access` y el formulario deben actualizarse juntos. No se debe copiar esta configuración de Test a producción. Una futura adaptación a producción debe preservar el dominio de Netlify, las credenciales del servidor, las reglas de copias y el almacenamiento de borradores propios de ese entorno.

---

# Kitchen Stock Control — v0.9.16 Test

Updated 2026-12-24. Development branch `version-0.9-test`. Keep production and v0.8 unchanged.

## Preview
https://cocina-inteligente-2-test-git-version-09-test-phoenix33.vercel.app/inventory-v09.html?v=0916

## Changes in 0.9.16 · Purchase units and cancelled balances

- Bestelling distinguishes the amount to order from the latest stock count. The request defaults to the stock unit when supported. When purchase and stock units differ, check the highlighted message and confirm the quantity. A review also checks changes to an existing purchase unit. Declining keeps the form open. The app never infers the weight of a piece or converts the typed number.
- A review sets the total to buy. Use Registrar recepción for a delivery, in the original purchase unit. A partial cancellation shows the received quantity and the exact amount being cancelled separately. The history calculates the cancelled balance from the recorded quantities. This changes neither old records nor stock.
- Mobile checks on simulated data at widths of 320, 360, 390 and 412 CSS pixels covered requests, review, receipt, cancellation and history. Manual follow-up in TEST can use the completed fish order under Historial. Its five pieces include two received and three cancelled. The latest inventory count remains in kg.
- Run TZ=America/Curacao node --test tests/v09*-*.mjs. The new tests/v0916-test.sql checks the database rules with a temporary product, including duplicate requests, a retried receipt, a partial cancellation and a stale delivery. Run the whole transaction in TEST with its final rollback. Do not use production.
- The admin and editor test used normal and incognito sessions. Lucas and an independent second device remain pending. No supplier grouping or truck alerts were added.

### Supabase Test performance review · 2026-12-24

- Applied migration 20261224070659_kitchen_v0916_performance_test.sql on Kitchen Stock Control - Test only. This shared Test database keeps the original idx_values_product and its composite primary key. Two duplicate single-column indexes were removed. The two permissive product UPDATE policies are combined with the same OR conditions for both the old and new rows. Editors may update active products only. Admins retain archive and restore rights. No changes to grants or v0.8 functions.
- The project must already have the expected Test migration, exact policies, RLS and three matching indexes. A busy table aborts the change. Do not replay the migration on production. If a rollback is required in Test, use a separate atomic migration after checking the live definitions. Restore the two previous UPDATE policies with their original USING and WITH CHECK expressions before removing products_update_team, and recreate inventory_values_product_id_idx and kitchen_v09_inventory_values_product_idx on public.inventory_values(product_id).
- Passed all 111 client tests. The TEST suites for 0.9.2, 0.9.3, 0.9.8, 0.9.10 and 0.9.16 passed in separate transactions that rolled back. Previewing recovery against the current backup proposed zero additions. Counts stayed at 30 snapshots, 53 stock values, 5 orders and 16 events. The 5 kg chicken request remained open.
- Supabase reported no performance or health warnings after the migration. Leaked password protection remains disabled. No account plan or Auth setting changed.

## Changes in 0.9.15 · Recovery after a failed reload and Bestelling exports

- A reload before profile verification completes no longer clears the previous per-tab draft. This includes pending submissions, their original request IDs, and drafts from other dates. Explicit sign-out and suspension still clear recovery. Keep the same tab open. Closing the tab or clearing browser storage can still lose unsaved work.
- When preparing a Bestelling WhatsApp link or a PDF, the client checks purchasing permission and all selected orders against a fresh board. A changed order, archived product or new count stops the whole export. A network failure keeps the selection so the user can retry. Closing the dialog, locking the screen or changing sessions cancels the pending export. A slow check can require another tap on WhatsApp. Nothing sends automatically or marks an order as placed.
- No change to the database schema, Edge Function, authentication settings or v0.8. The previous preview is available in commit eef6e8ce4f527bafbba9ed216d7adc5d716b52a7.
- Run `TZ=America/Curacao node --test tests/v09*-*.mjs` in an isolated workspace. The four SQL suites for 0.9.2, 0.9.3, 0.9.8 and 0.9.10 completed in separate rolled-back transactions against Test on 2026-12-23. A preview of the current Test backup proposed no additions.
- Before launch, confirm the invitation with Lucas and run a real two-device Bestelling check. Open a reviewed list on one device and change a selected line on the other. The first device must block the old PDF or WhatsApp link. Reopen the list and verify the updated quantity. Review the Supabase leaked-password protection setting, duplicate inventory indexes and overlapping product update policies separately. The legacy count functions remain in Test for compatibility and should be reviewed before migration.

## Changes in 0.9.14 · Access request email

- In Más → Usuarios → Avisos por correo, Ver destino checks the configured provider and shows a masked address. It does not send mail. Enviar prueba requires confirmation, uses the server's configured address, and creates no accounts, requests or invitations. Only approved admins can run either operation. Configuration alone cannot confirm delivery. Verify the test message in the intended inbox.
- Optional Gmail test route uses a dedicated Gmail mailbox as both sender and recipient. Set both `KITCHEN_NOTIFY_GMAIL` and `KITCHEN_NOTIFY_GMAIL_APP_PASSWORD` together in **Test → Edge Functions → Secrets**. Use a new Google app password dedicated to this function. Do not paste credentials into the app, repository, chat or logs. Keep Auth SMTP, admin roles and invitations separate.
- With neither Gmail value set, the existing Resend route remains active. With either value set, a missing or invalid Gmail setting stops mail instead of sending to an unintended address. Remove both Gmail values to return to Resend and revoke the Google app password when retired. Supabase project administrators can manage secrets. Limit access to trusted personnel.
- New requests notify once after insertion. Duplicate requests keep the same public response without another email. The message includes no employee data or approval links. SMTP acceptance does not establish inbox delivery. Existing Resend messages retain their tracking IDs. Failed delivery leaves requests available in Usuarios.
- Run `TZ=America/Curacao node --test tests/v09*-*.mjs` for isolated tests. Manual acceptance requires a message received in the chosen mailbox, followed by a test access request with no approval. No database migration is required.

## Changes in 0.9.13 · Session checks and inventory performance

- On return to the app and on periodic checks, the client checks the approved role alongside the inventory revision. A change between approved roles clears old privileged views and reloads the inventory. Count drafts, conflict baselines and the pending submission ID follow the same user. Other open forms close. A failed user list refresh removes the old list. Database policies remain authoritative.
- Signing out locks the app locally before contacting Auth. If the network fails, reconnect and use Reintentar cierre de sesión before sharing the device. A browser marker blocks automatic session restoration until explicit login. It contains no credentials. If browser storage is disabled, protection across reloads or tabs can be limited. A local lock alone cannot confirm server sign-out.
- Stock looks up products and latest nonblank counts from in-memory indexes refreshed with inventory data. A saved zero counts. Backup contents, schema, access policies and write requests are unchanged.
- Run `TZ=America/Curacao node --test tests/v09*-*.mjs`. The new cases in `tests/v0913-client.mjs` use isolated adapters. The v0.9.2, v0.9.3, v0.9.8 and v0.9.10 database checks passed in rolled-back Test transactions. Bestelling still needs a two-device check with real users.

## Changes in 0.9.12 · Stock drafts by date

- Resumen lists unconfirmed counts from the current tab. Stock includes shortcuts to other draft days. Retomar clears search filters and returns to that exact date without saving. A pending submission must be resolved before switching drafts. Recovery still uses the same tab and account. Closing the tab can lose unsaved work.
- The action bar shows the selected date, independent of Resumen. Quantities accept a decimal comma or point, without thousands separators. Invalid input remains editable and blocks the whole count even when filtered out. Revisar cantidad clears filters and focuses the first invalid row. Enter advances through available rows without submitting.
- Run `node --test tests/v09*-*.mjs`. For a read-only mobile check, start with an empty Test draft, enter 1,5 and 0 on quantity rows, open Resumen and tap Retomar. Check the date and amounts, then clear only the test entries. No schema or RPC changes.

## Changes in 0.9.11 · Mobile navigation and stock overview

- The header shows the Test flag, sync state and date. Open the account icon for the signed-in address, role and sign-out. On screens up to 840 CSS pixels wide, the bottom bar keeps Resumen, Stock, Bestelling and Recetas visible. Más opens Productos, Historial and Análisis, plus Copias de seguridad and Usuarios for admins. Pending access requests are also counted on Más for admins.
- Resumen and Stock each use their own selected date. Progress counts active products with a saved quantity on that date, once per product. Zero counts, empty fields and unsaved drafts do not. The two alert totals use the last recorded quantity per product on the selected date. The latest stock on each entry card can come from a different date.
- Stock keeps save actions near the bottom during scrolling on tall screens. A confirmed count stays locked until Nuevo conteo. Productos filters names, aliases and categories without accents. Agregar reveals its form. No schema, permissions or cloud write format changes.
- Run `node --test tests/v09*-*.mjs` locally. On a phone, check that Más opens without sideways scrolling, that an admin can reach Copias de seguridad, and that the account menu closes on navigation. Check the numeric keyboard, date input, and visibility of the last stock row with a Test account.

## Changes in 0.9.10 · Additive recovery

- Migration `supabase/migrations/20261222211340_kitchen_v0910_restore_test.sql` is installed only on Kitchen Stock Control - Test. The admin can compare an inventory JSON file against Test, download a fresh safety copy and explicitly confirm before inserting missing records. The preview RPC only reads. The UI requires an online session without pending counts or stock drafts.
- The file selector accepts trusted v3 local files and v3 TEST exports up to 12 MiB. New exports have a SHA-256 checksum to detect accidental edits. It does not authenticate the source. Older copies lack a checksum. File validation happens locally, then a normalized document is sent to the Test RPC. Keep private and production data out of Test. Do not commit backups.
- Existing IDs retain their current values, even for archived entries, photos and newer orders. A snapshot collision with other quantities, ambiguous names, incompatible units, conflicting open orders and missing references block recovery. New historical counts can change the latest visible stock. Null and zero stay distinct. Legacy dates and save times produce stable IDs. Recovered products start a new edit revision. Photo versions and recipe edit stamps are generated on insert.
- Only order histories are restored. No accounts, login data, delegations, approval history, personal preferences or grant/revoke events are applied. Commands are validated as history and never executed. No messages are sent.
- A fresh preview is required after a change to the document, inventory or order history. Apply locks the affected Test tables for one transaction and fails quickly on contention. If the connection drops after confirmation, refresh and review the same file again. No automated retry.
- Run `node --test tests/v09*-*.mjs` and run `tests/v0910-test.sql` as one transaction on Test with its final rollback. It uses synthetic records and needs an approved admin, an approved editor and a pending account. On mobile, export a fresh Test file and select that same file with **1 · Revisar copia JSON**. The preview should show zero additions if nothing changed. A historical file with real data should only be checked offline in isolation.

## Changes in 0.9.9

- Daily and date comparison reports use the last saved count per product per day. Rolling date windows include today, and all history supports manual date selection. A single selected date shows the daily sheet.
- Active products with a count in the selected interval appear even if one endpoint is missing. Only compare known endpoints. Percentage differences are percentage points. The current minimum determines alerts.
- PDF uses the same filtered rows as the screen. Validate the day and comparison views with partial counts and long names. UI only, no database migration.

## Changes in 0.9.8 · Bestelling

- Apply the recorded migration `20261221171607_kitchen_v098_bestelling_test.sql` only on Kitchen Stock Control - Test. It is already applied on Test. The three private tables deny direct client access. The two authenticated entry points recheck approved membership on every call. The private functions enforce authorization, serialize writes, and log the actor and each state change.
- Approved editors and admins can request an active product and view the shared order history. Only admins and explicitly delegated buyers can review, prepare a list, mark ordered, receive or cancel. Only admins can delegate in Bestelling → Gestionar responsables. No initial assignments. Account suspension blocks all activity. Existing delegation resumes on reactivation unless separately removed.
- One open line per product. Choose the purchase quantity and unit independently of the inventory unit. Review can adjust them until ordered. If a newer count arrives after review, review again. A new request, review or order checks the last visible product revision and count. Retrying the same command uses its original UUID. A closed dialog loses the retry token, so check the board before submitting anything again. Stale versions cannot add a receipt twice.
- Suggestions use the most recent count per product at or below its minimum, including zero. Missing counts are unknown. Review old counts against each product’s frequency. Open lines and deliveries against that same count suppress suggestions. A receipt records only what arrived in this delivery. It never edits counts. Recount separately. Canceling a balance retains previous receipts.
- Prepare a list from reviewed rows matching the current search, then select lines for PDF or WhatsApp. The list contains names, quantities and units. Internal notes stay in the app. Sharing is manual and has no automatic effect on order state. Confirm ordered separately per line. No supplier or truck scheduling features in this version.
- The admin JSON copy includes a separate Bestelling snapshot with its own timestamp, events and delegations. Store it privately. Historial loads closed lines 25 at a time. Open cards show their own movements. Refresh on entry, on demand and during access checks while the board is visible and no dialog is open.
- Run `node --test tests/v09*-*.mjs`. Run `tests/v098-test.sql` on Test as one transaction including rollback. Requires an approved admin, approved editor, pending profile and a counted product without an open order. Verify that totals and permissions are unchanged. The phone test is still required. Request 4 kg of a test item, review it, inspect the PDF, mark ordered, receive 1.5 kg and then 2.5 kg, and verify the closed history and unchanged stock. Check concurrent clients separately.

## Changes in 0.9.7

- Link ingredients using Producto de inventario. Typing a unique name or alias selects a product. Selecting a product sets its name. Review the selection or choose Sin vincular before saving. Existing free text stays unlinked until edited.
- The comparison uses the last saved count and its date per product. Compatible repeated lines share one total. Missing counts, unlinked items, archived products and incompatible units never imply zero. The calculation writes no inventory records. PDF and message use the same shortage calculation.
- UI only. Run `node --test tests/v09*-*.mjs`. The automated salsa example uses simulated inventory. Test with a linked ingredient on mobile by changing batches across the available quantity, then compare the date and quantity with Stock diario.

## Changes in 0.9.6

- The recipe PDF includes the current batch count, scaled yield, wrapped ingredient names and notes, and a green preparation section. Stock appears when at least one ingredient links to an active product. Long recipes repeat headings and page numbers.
- The client requests the private recipe photo on export, decodes it locally and embeds a proportional JPEG. If fetching fails, the user may choose a text-only copy. An access denial or a changed session cancels the export. Downloaded copies include the photo and remain accessible outside the app.
- Frontend only. Run `node --test tests/v09*-*.mjs`. On mobile, export a photographed recipe at 2.5 batches and compare its ingredients and yield with the screen.

## Changes in 0.9.5

- Display recipe ingredient totals from 1000 g or ml in kg or L. Use the same formatting for comparable stock, shortages, recipe cards, PDF and WhatsApp text. The editable yield field retains its labeled unit. Saved quantities and inventory remain unchanged.
- Try 800 g and 800 ml per batch. Switch from one batch to two and back. Expect 1.6 kg and 1.6 L for two batches.

## Changes in 0.9.4

- Separate ingredient rows with green rules. Emphasize the batch input and place preparation on a new line.
- Typing batches or target yield updates the other field and stock comparison in place. Decimal commas and periods work. Empty or invalid input disables sharing and PDF until corrected. This preview never saves a recipe or stock count.
- UI only. No database migration. Run `node --test tests/v09*-*.mjs`. On a phone type 3 and then 30 without leaving the field. Check that the keyboard stays open and both totals change immediately.

## Changes in 0.9.3

- Apply `supabase/migrations/20261221063902_kitchen_v093_photos_recipes_test.sql` only to Kitchen Stock Control Test after 0.9.2. Refresh all test clients. The count write path stays on 0.9.2.
- Products and recipes each have one optional shared photo. The client converts JPG, PNG or WebP (up to 16 MiB and 54 MP) to JPEG, with a 1440 px / 240 KiB maximum and a separate 112 px / 8 KiB thumbnail. The private table uses RLS. The server checks byte limits and JPEG markers, not full image decoding. No public image URLs. Lists get thumbnails and fetch the larger image when opened.
- Approved editors and administrators can create or edit recipes and add or replace photos. Only administrators can remove photos or archive recipes. Recipe changes replace ingredient lines in the same transaction. A stale version fails with KC093. Refresh and review before editing again. Photo and recipe edits need connectivity and do not share the count draft recovery mechanism.
- A recipe can reference an output product and optional ingredient products. Scaling batches compares ingredients against the latest recorded stock where units are compatible. Saving a recipe does not change inventory. PDF and WhatsApp use text. The admin JSON export includes archived recipes and full compressed photos, so file sizes and download time grow with the collection.
- Run `node --test tests/v09*-*.mjs` and run `tests/v093-test.sql` only as a single rolled-back transaction on Test. On mobile, save a photo in Productos, reopen it in Stock diario and check another approved session after refresh. In Recetas prep create a recipe, add a photo after saving, change batches and check stock remains unchanged. Confirm that only the administrator can remove the photo.

## Changes in 0.9.2

- Test migration `supabase/migrations/20261219210619_kitchen_v092_count_conflicts_test.sql` adds two versioned RPCs. Apply to the existing 0.9.1 Test schema only. No historical records or roles are rewritten. Previously deployed clients use older RPCs, so reload **both** clients and confirm version 0.9.2 before testing conflicts.
- The draft captures the last snapshot ID for each product on its stock date on first input. Refreshing, changing filters or reloading the tab retains that baseline. An explicitly empty day has a null ID. A pre-upgrade draft with no baseline requires review.
- Under READ COMMITTED the save transaction takes the existing request lock, locks matching product rows in ID order, then checks the latest count per product/date. KC092 rejects the entire stale request, including any unaffected lines. A confirmed request replay still resolves to the original snapshot after later changes. The old catalog check KC091 remains in place.
- The client checks on Save even if the user ignores the refresh banner. A new count during review triggers another review. Keeping a recorded value excludes that row from the new count. Confirming or editing a draft updates only its local baseline, then the employee presses Save. Keeping all recorded values creates no count.
- The History selectors, recent counts and last-stock display show the time and author. Labels come from current profile display names and roles, with a fallback for unnamed, missing or legacy profiles. Emails are omitted. The author ID is historical, the display label can change with the profile.
- For a manual check, start an editor draft of 8 kg of chicken and 5 kg of fish. From an administrator session on the same date, save only 10 kg of chicken. Return and press Save without refreshing. Check that it blocks, shows the submitted quantity, the draft and the difference of −2 kg. Keep the 10 kg and save the fish alone. Repeat with confirmation and a corrected amount. Check individual records in History.

## Changes in 0.9.1

- Apply only to the existing v0.9 Test schema. The migration adds separate read, save, notification status and request review functions. It retains the v0.8 count RPC. Deploy the access function to Test, then the HTML on this branch.
- Each count draft records the original product revision, type and unit. The server checks those fields under row locks. Review just the affected rows. A changed unit, changed type or legacy draft requires a new quantity. An archived product can be removed from the draft. A previously committed retry returns its original result even if the product is now archived.
- The client loads one consistent database snapshot per refresh. It reuses values for known immutable count IDs in the current session. A reload always fetches all values. An admin export always reads all quantities, checks the total and rechecks the revision, retrying once. Editors retain normal inventory and history read access. The export restriction cannot prevent users from copying data they can read.
- The access curtain hides application data on tab switches until a fresh access check succeeds. Revocation is enforced by the database on each operation. In the foreground the client also checks every 30 seconds and on reconnect. An already visible offline screen cannot receive a suspension until reconnected. Explicit sign-out clears session drafts. An unsent draft can survive a reload of the same tab but closing the tab may discard it.
- Long sign-in requests time out. After a profile or inventory load error, retry loading with the current session. Used or incomplete invitation links direct approved users to password recovery.
- Notifications now distinguish provider acceptance from delivery. Use **Consultar entrega** in Usuarios for a new tracked request. This performs a server-side GET using the configured Resend key, which needs retrieval permission. Sending-only keys can still send. The system never resends during lookup. Existing notices without provider IDs have no retroactive tracking. Reopening a rejected request returns it to pending and records the actor. Approval and invitation are separate actions.
- The summary and its PDF and sharing actions require data for the selected date.

## Regression checks

Run `node --test tests/v09*-*.mjs` with Node 22.13+ (tested with Node 24). These tests use isolated browser and backend adapters, including the mail provider. They do not contact a deployed project. Run `tests/v091-test.sql` and `tests/v092-test.sql` only on Test, each as a single transaction with its final rollback. The checks require an approved admin, an approved editor, a pending profile and a category. Check that the inventory totals before and after the rollback match. At release 0.9.2, the Test baseline was 4 products, 18 counts, 38 values, 4 profiles and 3 requests.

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
