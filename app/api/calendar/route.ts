import { AuthError, authErrorResponse, requireUser } from "@/lib/auth";
import { ensureCalendarItems } from "@/lib/content-calendar";
import { ensureDatabase, getD1 } from "@/lib/db";
import { sendPushToPortalClient } from "@/lib/push";
import { enqueueNotification } from "@/lib/notifications";

export const dynamic = "force-dynamic";

function validMonth(value: string) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(value); }

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const url = new URL(request.url);
    const month = url.searchParams.get("month") ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Damascus", year: "numeric", month: "2-digit" }).format(new Date());
    if (!validMonth(month)) throw new AuthError(400, "INVALID_MONTH", "Choose a valid month.");
    const db = getD1();
    const clients = await db.prepare("SELECT id,name,calendar_enabled FROM clients WHERE is_active=1 ORDER BY name").all<{ id: number; name: string; calendar_enabled: number }>();
    for (const client of clients.results) if (client.calendar_enabled) await ensureCalendarItems(client.id, month);
    const rules = await db.prepare("SELECT client_id,weekday,content_type FROM client_calendar_rules ORDER BY client_id,weekday").all<{ client_id: number; weekday: number; content_type: string }>();
    const items = await db.prepare(
      `SELECT i.id,i.client_id,c.name AS client_name,i.scheduled_date,i.content_type,i.status,i.review_url,i.viewed_at,i.published_at
       FROM client_calendar_items i JOIN clients c ON c.id=i.client_id
       WHERE i.scheduled_date>=? AND i.scheduled_date<? AND c.is_active=1 ORDER BY i.scheduled_date,i.id`,
    ).bind(`${month}-01`, nextMonth(month)).all<{ id: number; client_id: number; client_name: string; scheduled_date: string; content_type: string; status: string; review_url: string | null; viewed_at: string | null; published_at: string | null }>();
    const canManageMeetings = user.role === "admin" || user.role === "task_manager";
    const meetingAccess = canManageMeetings ? "" : "AND EXISTS (SELECT 1 FROM calendar_meeting_attendees own WHERE own.meeting_id=m.id AND own.user_id=?)";
    const meetingStatement = db.prepare(
      `SELECT m.id,m.title,m.client_id,c.name AS client_name,m.starts_at,m.ends_at,m.meeting_url,
              m.notes,m.status,m.created_by_user_id,creator.display_name AS created_by_name
       FROM calendar_meetings m
       JOIN users creator ON creator.id=m.created_by_user_id
       LEFT JOIN clients c ON c.id=m.client_id
       WHERE m.starts_at>=? AND m.starts_at<? ${meetingAccess}
       ORDER BY m.starts_at,m.id`,
    );
    const meetingRange = damascusMonthRange(month);
    const meetings = canManageMeetings
      ? await meetingStatement.bind(meetingRange.start, meetingRange.end).all<{ id: number; title: string; client_id: number | null; client_name: string | null; starts_at: string; ends_at: string | null; meeting_url: string | null; notes: string; status: string; created_by_user_id: number; created_by_name: string }>()
      : await meetingStatement.bind(meetingRange.start, meetingRange.end, user.id).all<{ id: number; title: string; client_id: number | null; client_name: string | null; starts_at: string; ends_at: string | null; meeting_url: string | null; notes: string; status: string; created_by_user_id: number; created_by_name: string }>();
    const meetingIds = meetings.results.map((meeting) => Number(meeting.id));
    let attendees: Array<{ meeting_id: number; user_id: number; display_name: string }> = [];
    if (meetingIds.length) {
      const placeholders = meetingIds.map(() => "?").join(",");
      attendees = (await db.prepare(`SELECT a.meeting_id,a.user_id,u.display_name FROM calendar_meeting_attendees a JOIN users u ON u.id=a.user_id WHERE a.meeting_id IN (${placeholders}) ORDER BY u.display_name`).bind(...meetingIds).all<{ meeting_id: number; user_id: number; display_name: string }>()).results;
    }
    const team = canManageMeetings ? (await db.prepare("SELECT id,display_name,role FROM users WHERE is_active=1 ORDER BY display_name COLLATE NOCASE").all<{ id: number; display_name: string; role: string }>()).results : [];
    return Response.json({ month, canManageMeetings, team: team.map((member) => ({ id: String(member.id), displayName: member.display_name, role: member.role })), meetings: meetings.results.map((meeting) => ({ id: String(meeting.id), title: meeting.title, clientId: meeting.client_id == null ? null : String(meeting.client_id), clientName: meeting.client_name, startsAt: meeting.starts_at, endsAt: meeting.ends_at, meetingUrl: meeting.meeting_url, notes: meeting.notes, status: meeting.status, createdByUserId: String(meeting.created_by_user_id), createdByName: meeting.created_by_name, attendees: attendees.filter((item) => Number(item.meeting_id) === Number(meeting.id)).map((item) => ({ userId: String(item.user_id), displayName: item.display_name })) })), clients: clients.results.map((client) => ({ id: String(client.id), name: client.name, enabled: Boolean(client.calendar_enabled) })), rules: rules.results.map((rule) => ({ clientId: String(rule.client_id), weekday: rule.weekday, contentType: rule.content_type })), items: items.results.map((item) => ({ id: String(item.id), clientId: String(item.client_id), clientName: item.client_name, date: item.scheduled_date, contentType: item.content_type, status: item.status, reviewUrl: item.review_url, viewedAt: item.viewed_at, publishedAt: item.published_at })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return authErrorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as { action?: unknown; clientId?: unknown; enabled?: unknown; rules?: unknown; itemId?: unknown; reviewUrl?: unknown; meetingId?: unknown; title?: unknown; startsAt?: unknown; endsAt?: unknown; meetingUrl?: unknown; notes?: unknown; attendeeIds?: unknown; status?: unknown } | null;
    const db = getD1();
    if (body?.action === "configure") {
      if (user.role !== "admin") throw new AuthError(403, "ADMIN_REQUIRED", "Only administrators can configure client calendars.");
      const clientId = Number(body.clientId);
      if (!Number.isSafeInteger(clientId) || clientId < 1 || !Array.isArray(body.rules)) throw new AuthError(400, "INVALID_CALENDAR", "Choose a client and valid publishing days.");
      const rules = body.rules.slice(0, 14).map((raw) => raw as { weekday?: unknown; contentType?: unknown });
      const normalized = rules.map((rule) => ({ weekday: Number(rule.weekday), contentType: String(rule.contentType) })).filter((rule) => Number.isInteger(rule.weekday) && rule.weekday >= 0 && rule.weekday <= 6 && ["reel", "post"].includes(rule.contentType));
      const statements: D1PreparedStatement[] = [db.prepare("UPDATE clients SET calendar_enabled=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND is_active=1").bind(body.enabled ? 1 : 0, clientId), db.prepare("DELETE FROM client_calendar_rules WHERE client_id=?").bind(clientId)];
      for (const rule of normalized) statements.push(db.prepare("INSERT OR IGNORE INTO client_calendar_rules (client_id,weekday,content_type) VALUES (?,?,?)").bind(clientId, rule.weekday, rule.contentType));
      await db.batch(statements);
      return Response.json({ ok: true });
    }
    if (body?.action === "link") {
      if (!['admin','account_manager','task_manager'].includes(user.role)) throw new AuthError(403, "MANAGER_REQUIRED", "Only administrators, account managers and task managers can add review links.");
      const itemId = Number(body.itemId);
      let reviewUrl: string;
      try { reviewUrl = new URL(String(body.reviewUrl)).toString(); } catch { throw new AuthError(400, "INVALID_URL", "Enter a valid review link."); }
      if (!/^https:\/\//i.test(reviewUrl)) throw new AuthError(400, "INVALID_URL", "The review link must use HTTPS.");
      const item = await db.prepare("SELECT id,client_id,content_type FROM client_calendar_items WHERE id=? AND status IN ('ready','link_added','viewed')").bind(itemId).first<{ id: number; client_id: number; content_type: string }>();
      if (!item) throw new AuthError(404, "ITEM_NOT_FOUND", "Choose ready content from the calendar.");
      await db.batch([
        db.prepare("UPDATE client_calendar_items SET review_url=?,review_added_at=CURRENT_TIMESTAMP,status='link_added',viewed_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(reviewUrl, itemId),
        db.prepare("INSERT INTO portal_notifications (client_id,calendar_item_id,title_ar,message_ar) VALUES (?,?,?,?)").bind(item.client_id, itemId, "محتوى جديد بانتظار المراجعة", `راجعوا ${item.content_type === 'reel' ? 'الريل' : 'المنشور'} الأخير في التقويم`),
      ]);
      await sendPushToPortalClient(item.client_id, { titleEn: "New content is ready", titleAr: "محتوى جديد بانتظار المراجعة", messageEn: "Review the latest content in your calendar", messageAr: `راجعوا ${item.content_type === 'reel' ? 'الريل' : 'المنشور'} الأخير في التقويم`, url: "/portal" }).catch((error) => console.error("Portal push failed", error));
      return Response.json({ ok: true });
    }
    if (body?.action === "meeting_save") {
      if (!['admin','task_manager'].includes(user.role)) throw new AuthError(403, "MEETING_MANAGER_REQUIRED", "Only administrators and task managers can manage meetings.");
      const title = String(body.title ?? "").trim();
      if (!title || title.length > 140) throw new AuthError(400, "INVALID_MEETING", "Enter a meeting title of 140 characters or fewer.");
      const startsAt = parseIso(body.startsAt, "start time");
      const endsAt = body.endsAt ? parseIso(body.endsAt, "end time") : null;
      if (endsAt && endsAt <= startsAt) throw new AuthError(400, "INVALID_MEETING", "The meeting end must be after its start.");
      const clientId = body.clientId == null || body.clientId === "" ? null : Number(body.clientId);
      if (clientId != null && (!Number.isSafeInteger(clientId) || clientId < 1)) throw new AuthError(400, "INVALID_CLIENT", "Choose a valid client.");
      const notes = String(body.notes ?? "").trim();
      if (notes.length > 2000) throw new AuthError(400, "INVALID_MEETING", "Meeting notes must be 2000 characters or fewer.");
      const meetingUrl = optionalHttpsUrl(body.meetingUrl);
      if (!Array.isArray(body.attendeeIds)) throw new AuthError(400, "INVALID_ATTENDEES", "Choose meeting attendees.");
      const attendeeIds = [...new Set(body.attendeeIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
      if (!attendeeIds.length) throw new AuthError(400, "INVALID_ATTENDEES", "Choose at least one meeting attendee.");
      const active = await db.prepare(`SELECT id FROM users WHERE is_active=1 AND id IN (${attendeeIds.map(() => "?").join(",")})`).bind(...attendeeIds).all<{ id: number }>();
      if (active.results.length !== attendeeIds.length) throw new AuthError(400, "INVALID_ATTENDEES", "One or more attendees are unavailable.");
      const meetingId = Number(body.meetingId);
      let savedId: number;
      if (Number.isSafeInteger(meetingId) && meetingId > 0) {
        const existing = await db.prepare("SELECT id FROM calendar_meetings WHERE id=?").bind(meetingId).first();
        if (!existing) throw new AuthError(404, "MEETING_NOT_FOUND", "Meeting not found.");
        await db.batch([db.prepare("UPDATE calendar_meetings SET title=?,client_id=?,starts_at=?,ends_at=?,meeting_url=?,notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(title, clientId, startsAt, endsAt, meetingUrl, notes, meetingId), db.prepare("DELETE FROM calendar_meeting_attendees WHERE meeting_id=?").bind(meetingId), ...attendeeIds.map((id) => db.prepare("INSERT INTO calendar_meeting_attendees (meeting_id,user_id) VALUES (?,?)").bind(meetingId, id))]);
        savedId = meetingId;
      } else {
        const inserted = await db.prepare("INSERT INTO calendar_meetings (title,client_id,starts_at,ends_at,meeting_url,notes,created_by_user_id) VALUES (?,?,?,?,?,?,?)").bind(title, clientId, startsAt, endsAt, meetingUrl, notes, user.id).run();
        savedId = Number(inserted.meta.last_row_id);
        await db.batch(attendeeIds.map((id) => db.prepare("INSERT INTO calendar_meeting_attendees (meeting_id,user_id) VALUES (?,?)").bind(savedId, id)));
      }
      await enqueueNotification({ recipientUserIds: attendeeIds.filter((id) => id !== user.id), kind: "calendar_meeting", titleEn: Number.isSafeInteger(meetingId) ? "Meeting updated" : "New meeting scheduled", titleAr: Number.isSafeInteger(meetingId) ? "تم تحديث الاجتماع" : "تم تحديد اجتماع جديد", messageEn: `${title} · ${new Date(startsAt).toLocaleString("en-GB", { timeZone: "Asia/Damascus" })}`, messageAr: `${title} · ${new Date(startsAt).toLocaleString("ar-SY", { timeZone: "Asia/Damascus" })}`, dedupeKey: `meeting:${savedId}:${Date.now()}` });
      return Response.json({ ok: true, meetingId: String(savedId) });
    }
    if (body?.action === "meeting_status") {
      if (!['admin','task_manager'].includes(user.role)) throw new AuthError(403, "MEETING_MANAGER_REQUIRED", "Only administrators and task managers can manage meetings.");
      const meetingId = Number(body.meetingId); const status = String(body.status);
      if (!Number.isSafeInteger(meetingId) || meetingId < 1 || !['scheduled','completed','cancelled'].includes(status)) throw new AuthError(400, "INVALID_MEETING", "Choose a valid meeting and status.");
      const meeting = await db.prepare("SELECT title FROM calendar_meetings WHERE id=?").bind(meetingId).first<{ title: string }>();
      if (!meeting) throw new AuthError(404, "MEETING_NOT_FOUND", "Meeting not found.");
      await db.prepare("UPDATE calendar_meetings SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status, meetingId).run();
      const recipients = (await db.prepare("SELECT user_id FROM calendar_meeting_attendees WHERE meeting_id=? AND user_id<>?").bind(meetingId, user.id).all<{ user_id: number }>()).results.map((item) => Number(item.user_id));
      if (recipients.length) await enqueueNotification({ recipientUserIds: recipients, kind: "calendar_meeting", titleEn: `Meeting ${status}`, titleAr: status === 'cancelled' ? 'تم إلغاء الاجتماع' : status === 'completed' ? 'اكتمل الاجتماع' : 'تمت إعادة جدولة الاجتماع', messageEn: meeting.title, messageAr: meeting.title, dedupeKey: `meeting:${meetingId}:status:${status}:${Date.now()}` });
      return Response.json({ ok: true });
    }
    throw new AuthError(400, "INVALID_ACTION", "Choose a valid calendar action.");
  } catch (error) { return authErrorResponse(error); }
}

function nextMonth(month: string) { const [year, value] = month.split("-").map(Number); const date = new Date(Date.UTC(year, value, 1)); return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`; }
function damascusMonthRange(month: string) { return { start: new Date(`${month}-01T00:00:00+03:00`).toISOString(), end: new Date(`${nextMonth(month)}T00:00:00+03:00`).toISOString() }; }
function parseIso(value: unknown, field: string) { const date = new Date(String(value ?? "")); if (Number.isNaN(date.getTime())) throw new AuthError(400, "INVALID_MEETING", `Choose a valid meeting ${field}.`); return date.toISOString(); }
function optionalHttpsUrl(value: unknown) { if (value == null || value === "") return null; let url: URL; try { url = new URL(String(value)); } catch { throw new AuthError(400, "INVALID_URL", "Enter a valid meeting link."); } if (url.protocol !== "https:") throw new AuthError(400, "INVALID_URL", "The meeting link must use HTTPS."); return url.toString(); }
