import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("uses a production Next.js runtime instead of a local Worker preview", async () => {
  const [packageJson, nextConfig, databaseDriver] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../next.config.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/sqlite-d1.ts", import.meta.url), "utf8"),
  ]);
  const packageData = JSON.parse(packageJson);

  assert.equal(packageData.scripts.build, "next build");
  assert.match(packageData.scripts.start, /^next start/);
  assert.doesNotMatch(packageData.scripts.start, /wrangler dev/);
  assert.match(nextConfig, /output:\s*"standalone"/);
  assert.match(databaseDriver, /from "node:sqlite"/);
  assert.doesNotMatch(databaseDriver, /cloudflare:workers/);
});
test("ships a persistent Hostinger Docker deployment", async () => {
  const [dockerfile, compose, environment, health] = await Promise.all([
    readFile(new URL("../Dockerfile", import.meta.url), "utf8"),
    readFile(new URL("../docker-compose.prod.yml", import.meta.url), "utf8"),
    readFile(new URL("../.env.production.example", import.meta.url), "utf8"),
    readFile(new URL("../app/api/health/route.ts", import.meta.url), "utf8"),
  ]);

  assert.match(dockerfile, /node:22-bookworm-slim/);
  assert.match(dockerfile, /\.next\/standalone/);
  assert.match(compose, /ozmo-app-data:\/app\/data/);
  assert.match(compose, /traefik\.http\.routers\.ozmo-app/);
  assert.match(compose, /condition: service_healthy/);
  assert.match(environment, /OZMO_SCHEDULER_KEY=/);
  assert.match(health, /ensureDatabase\(\)/);
});

test("assigns a stable shared OZMO identifier to every client", async () => {
  const [database, clientRoute] = await Promise.all([
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/clients/route.ts", import.meta.url), "utf8"),
  ]);

  assert.match(database, /\["OZMO-0007", "BURGASM"\]/);
  assert.match(database, /clients_ozmo_client_id_unique/);
  assert.match(database, /nextOzmoClientId/);
  assert.match(clientRoute, /ozmoClientId: client\.ozmo_client_id/);
  assert.match(clientRoute, /INSERT INTO clients \(ozmo_client_id,name/);
});

test("stores authenticated client PNG branding and surfaces it in both apps", async () => {
  const [database, uploadRoute, logoRoute, summary, staffUi, portalUi] = await Promise.all([
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/admin/client-logo/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/client-logo/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/summary/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/OzmoApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/portal/ClientPortal.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(database, /CREATE TABLE IF NOT EXISTS client_logos/);
  assert.match(database, /png BLOB NOT NULL/);
  assert.match(uploadRoute, /requireAdmin\(request\)/);
  assert.match(uploadRoute, /MAX_LOGO_BYTES = 2 \* 1024 \* 1024/);
  assert.match(uploadRoute, /PNG_SIGNATURE/);
  assert.match(logoRoute, /portalUser\.clientId !== requestedClientId/);
  assert.match(logoRoute, /Content-Type": "image\/png/);
  assert.match(
    await readFile(new URL("../proxy.ts", import.meta.url), "utf8"),
    /pathname !== "\/api\/client-logo"/,
  );
  assert.match(summary, /logoUrl:/);
  assert.match(staffUi, /Portal logo/);
  assert.match(portalUi, /function ClientMark/);
});

test("isolates the client portal from staff data and trusts the session client", async () => {
  const [proxy, summary, accounting, invoice, portalAuth] = await Promise.all([
    readFile(new URL("../proxy.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/summary/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/accounting/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/portal/invoice/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/portal-auth.ts", import.meta.url), "utf8"),
  ]);

  assert.match(proxy, /OZMO_PORTAL_HOSTS/);
  assert.match(proxy, /pathname\.startsWith\("\/api\/"\)/);
  assert.match(proxy, /pathname\.startsWith\("\/api\/portal\/"\)/);
  assert.match(summary, /requirePortalUser\(request\)/);
  assert.doesNotMatch(summary, /searchParams\.get\("client/);
  assert.match(accounting, /"X-OZMO-Client-ID": user\.ozmoClientId/);
  assert.match(accounting, /Authorization: `Bearer \$\{token\}`/);
  assert.match(invoice, /requirePortalUser\(request\)/);
  assert.match(portalAuth, /ozmo_portal_session/);
  assert.match(portalAuth, /SameSite/);
  assert.match(portalAuth, /MAX_LOGIN_ATTEMPTS = 5/);
});

test("ships a safe legacy D1 import path", async () => {
  const [packageJson, importer] = await Promise.all([
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../scripts/import-d1-database.mjs", import.meta.url), "utf8"),
  ]);
  const packageData = JSON.parse(packageJson);

  assert.equal(packageData.scripts["db:import:d1"], "node scripts/import-d1-database.mjs");
  assert.match(importer, /PRAGMA integrity_check/);
  assert.match(importer, /refusing to overwrite/);
  assert.match(importer, /await backup\(sourceDatabase, destination\)/);
});

test("supports task managers, report-linked ticket activity and one shared calendar", async () => {
  const [database, migration, tickets, reports, calendar, staffUi, ticketsPage] = await Promise.all([
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/story-role-migration.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/tickets/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/reports/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/calendar/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/OzmoApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/TicketsPage.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(database, /'content_manager','task_manager'/);
  assert.match(database, /status IN \('open','in_progress','completed','missed'\)/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS calendar_meetings/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS calendar_meeting_attendees/);
  assert.match(migration, /tables = \["users", "tickets"/);
  assert.match(migration, /INSERT INTO "\$\{temporary\}" \(\$\{columns\}\) SELECT/);
  assert.match(tickets, /user\.role === "task_manager"/);
  assert.match(tickets, /ticket_missed/);
  assert.match(tickets, /missedReason/);
  assert.match(tickets, /ticket_completed_shared/);
  assert.match(tickets, /u\.role<>'admin'/);
  assert.match(database, /report_user_id INTEGER/);
  assert.match(reports, /te\.occurred_on=\?/);
  assert.match(reports, /COALESCE\(te\.report_user_id,te\.actor_user_id\)=\?/);
  assert.match(reports, /ticket_completed_shared/);
  assert.match(reports, /ticketActivity/);
  assert.match(calendar, /body\?\.action === "meeting_save"/);
  assert.match(calendar, /body\?\.action === "meeting_status"/);
  assert.match(staffUi, /title="Calendar"/);
  assert.match(staffUi, /ReportTicketsPanel/);
  assert.match(staffUi, /MEETING_STATUS_AR/);
  assert.match(ticketsPage, /All clients/);
  assert.match(ticketsPage, /clientFilter/);
});

test("queues important team emails with SMTP retries and per-user controls", async () => {
  const [database, emailService, notifications, usersRoute, environment, staffUi] = await Promise.all([
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/email.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/notifications.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/admin/users/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../.env.production.example", import.meta.url), "utf8"),
    readFile(new URL("../app/OzmoApp.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(database, /CREATE TABLE IF NOT EXISTS email_deliveries/);
  assert.match(database, /email_notifications_enabled INTEGER NOT NULL DEFAULT 1/);
  assert.match(emailService, /smtp\.hostinger\.com|SMTP_HOST/);
  assert.match(emailService, /attempt_count<3/);
  assert.match(emailService, /processQueuedEmails/);
  assert.match(notifications, /queueNotificationEmail/);
  assert.match(notifications, /emailsSent/);
  assert.match(usersRoute, /emailNotificationsEnabled/);
  assert.match(environment, /SMTP_USER=ozmomail@ozmo\.media/);
  assert.match(environment, /OZMO_EMAIL_FROM="OZMO <team@ozmo\.media>"/);
  assert.match(staffUi, /Test email/);
  assert.match(staffUi, /EmailDeliveryPanel/);
});

test("clears missed daily-report state when a report is submitted", async () => {
  const [reports, notifications, database, dashboard, staffUi] = await Promise.all([
    readFile(new URL("../app/api/reports/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/notifications.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/dashboard/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/OzmoApp.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(reports, /DELETE FROM missing_report_days WHERE user_id=\? AND report_date=\?/);
  assert.match(reports, /DELETE FROM report_penalties/);
  assert.match(notifications, /WHERE NOT EXISTS \(\s*SELECT 1 FROM reports/);
  assert.match(database, /DELETE FROM missing_report_days[\s\S]*status='submitted'/);
  assert.match(dashboard, /Cache-Control": "no-store"/);
  assert.match(staffUi, /cache: init\?\.cache \?\?/);
});

test("loads the complete report history for a selected team member", async () => {
  const [adminReports, staffUi] = await Promise.all([
    readFile(new URL("../app/api/admin/reports/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/OzmoApp.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(adminReports, /searchParams\.get\("userId"\)/);
  assert.match(adminReports, /r\.user_id=\?/);
  assert.match(adminReports, /ORDER BY report_date DESC/);
  assert.match(adminReports, /last_report_date/);
  assert.match(adminReports, /missing_report_days/);
  assert.match(adminReports, /LIMIT \? OFFSET \?/);
  assert.match(adminReports, /searchParams\.get\("month"\)/);
  assert.match(adminReports, /searchParams\.get\("status"\)/);
  assert.match(adminReports, /requestedUser === "all"/);
  assert.match(adminReports, /\?=-1 OR r\.user_id=\?/);
  assert.match(staffUi, /Reports by team member/);
  assert.match(staffUi, /Previous reports/);
  assert.match(staffUi, /report-history-list/);
  assert.match(staffUi, /All months/);
  assert.match(staffUi, /Edit report/);
  assert.match(staffUi, /report-month-group/);
  assert.match(staffUi, /All team members/);
});

test("ships monthly content folders with safe bilingual client sharing", async () => {
  const [database, contentCode, contentApi, sharedApi, sharedLogoApi, contentUi, sharedUi, staffUi, proxy] = await Promise.all([
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/content-code.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/content/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/content/share/[token]/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/content/share/[token]/logo/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/ContentPage.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/content/[token]/SharedContentView.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/OzmoApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../proxy.ts", import.meta.url), "utf8"),
  ]);

  assert.match(database, /CREATE TABLE IF NOT EXISTS content_folders/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS content_entries/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS content_entry_items/);
  assert.match(database, /ensureColumn\(database, "content_entries", "caption"/);
  assert.match(database, /ensureColumn\(database, "content_entries", "drive_url"/);
  assert.match(database, /UNIQUE \(client_id,year,month\)/);
  assert.match(contentApi, /create_folder/);
  assert.match(contentApi, /move_extra/);
  assert.match(contentApi, /randomBytes\(24\)/);
  assert.match(contentApi, /CLIENT_SHORTCUT_REQUIRED/);
  assert.match(contentApi, /CONTENT_CREATORS[\s\S]*content_manager/);
  assert.match(contentApi, /Only administrators can delete content folders/);
  assert.match(contentApi, /clean\(body\.caption, 4000, "Caption"\)/);
  assert.match(contentApi, /optionalUrl\(body\.driveLink, "Drive link"\)/);
  assert.match(contentUi, /canCreateFolder[\s\S]*content_manager/);
  assert.match(contentUi, /canManageSharing/);
  assert.match(contentCode, /reel: "V"/);
  assert.match(contentCode, /\$\{MONTHS\[month - 1\]\}-\$\{typeCode\(type\)\}/);
  assert.doesNotMatch(contentCode, /displayContentCode[\s\S]*String\(year\)/);
  assert.doesNotMatch(sharedApi, /internal_note/);
  assert.match(sharedApi, /title,description,caption,reference_value,drive_url,status/);
  assert.match(sharedApi, /title: entry\.title/);
  assert.match(sharedUi, /\{entry\.title\}[\s\S]*?\{entry\.code\}/);
  assert.match(sharedUi, /MarkdownContent text=\{detail\.entry\[detail\.field\]\}/);
  assert.match(sharedApi, /sharing_enabled=1/);
  assert.match(sharedApi, /logoUpdatedAt/);
  assert.match(sharedLogoApi, /sharing_enabled=1/);
  assert.match(sharedLogoApi, /Content-Type": "image\/png/);
  assert.match(contentUi, /Move to next month/);
  assert.match(contentUi, /Add Extra/);
  assert.match(contentUi, /content-sheet/);
  assert.match(contentUi, /content-editor-dialog/);
  assert.match(contentUi, /dirtyEntryIds/);
  assert.match(contentUi, /content-save-state/);
  assert.match(contentUi, /Open reference in a new tab/);
  assert.match(contentUi, /content-folder-delete-action/);
  assert.match(contentUi, /content-folder-toolbar/);
  assert.match(contentUi, /content-folder-link-actions/);
  assert.match(contentUi, /ContentToolbarIcon/);
  assert.match(contentUi, /Caption · optional/);
  assert.match(contentUi, /Google Drive link · optional/);
  assert.match(contentUi, /contentFolder/);
  assert.match(contentUi, /setContentFolderLocation/);
  assert.match(sharedUi, /ozmo-content-language/);
  assert.match(sharedUi, /تم التصوير/);
  assert.doesNotMatch(sharedUi, /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(sharedUi, /scp-mobile-filter-toggle/);
  assert.match(sharedUi, /MarkdownContent/);
  assert.match(sharedUi, /scp-client-logo/);
  assert.match(sharedUi, /<dialog[\s\S]*aria-labelledby="scp-reader-heading"/);
  assert.match(sharedUi, /showModal\(\)/);
  assert.match(sharedUi, /scp-extras-section/);
  assert.match(sharedUi, /\["description", "caption"\]/);
  assert.match(sharedUi, /openDetail\(entry, field\)/);
  assert.match(sharedUi, /scp-drive-link/);
  assert.match(staffUi, /\["content", "Content"/);
  assert.match(staffUi, /sidebar-collapse-toggle/);
  assert.match(staffUi, /ozmo-sidebar-collapsed/);
  assert.match(staffUi, /initialAppSection/);
  assert.match(staffUi, /ozmo-active-section/);
  assert.match(staffUi, /searchParams\.set\("section", section\)/);
  assert.match(proxy, /\/api\/content\/share\//);
});

test("supports rejected content rows with a preserving SQLite migration", async () => {
  const [database, migration, contentApi, contentUi, sharedUi] = await Promise.all([
    readFile(new URL("../lib/db.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/content-status-migration.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/content/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/ContentPage.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/content/[token]/SharedContentView.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(database, /'posted','rejected'/);
  assert.match(migration, /INSERT INTO "\$\{temporary\}"/);
  assert.match(migration, /PRAGMA foreign_key_check/);
  assert.match(contentApi, /"rejected"/);
  assert.match(contentUi, /value="rejected">Rejected/);
  assert.match(sharedUi, /rejected: "مرفوض"/);
});

