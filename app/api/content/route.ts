import { randomBytes } from "node:crypto";
import { AuthError, authErrorResponse, requireUser } from "@/lib/auth";
import { displayContentCode, storedContentCode } from "@/lib/content-code";
import { ensureDatabase, getD1 } from "@/lib/db";

const TYPES = new Set(["reel", "story", "post"]);
const STATUSES = new Set(["draft", "shot", "production", "posted", "rejected"]);
const CONTENT_CREATORS = new Set(["admin", "account_manager", "task_manager", "content_manager"]);
const MANAGERS = new Set(["admin", "account_manager", "task_manager"]);

type EntryRow = {
  id: number; folder_id: number; content_type: string; content_code: string;
  sequence_number: number; display_order: number; is_extra: number; extra_slot: number | null;
  content_date: string | null; description: string; caption: string; reference_value: string; drive_url: string;
  title: string; client_notes: string;
  internal_note: string; status: string; created_at: string; updated_at: string;
};

function id(value: unknown, label: string) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 1) throw new AuthError(400, "INVALID_CONTENT_ID", `Choose a valid ${label}.`);
  return result;
}
function clean(value: unknown, maximum: number, label: string) {
  if (value == null) return "";
  if (typeof value !== "string") throw new AuthError(400, "INVALID_CONTENT_FIELD", `${label} is invalid.`);
  const result = value.trim();
  if (result.length > maximum) throw new AuthError(400, "CONTENT_FIELD_TOO_LONG", `${label} is too long.`);
  return result;
}

function period(yearValue: unknown, monthValue: unknown) {
  const year = Number(yearValue);
  const month = Number(monthValue);
  if (!Number.isSafeInteger(year) || year < 2020 || year > 2100 || !Number.isSafeInteger(month) || month < 1 || month > 12) {
    throw new AuthError(400, "INVALID_CONTENT_PERIOD", "Choose a valid month and year.");
  }
  return { year, month };
}

function token() {
  return randomBytes(24).toString("base64url");
}

function normalizedItems(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => clean(item, 120, "Item")).filter(Boolean).slice(0, 30);
}

function optionalUrl(value: unknown, label: string) {
  const result = clean(value, 2048, label);
  if (!result) return "";
  try {
    const url = new URL(result);
    if (url.protocol === "http:" || url.protocol === "https:") return url.toString();
  } catch {}
  throw new AuthError(400, "INVALID_CONTENT_URL", `${label} must be a valid web link.`);
}

async function loadFolder(folderId: number) {
  const db = getD1();
  const folder = await db.prepare(
    `SELECT f.id,f.client_id AS clientId,c.name AS clientName,c.content_shortcut AS clientShortcut,
            f.year,f.month,f.share_token AS shareToken,f.sharing_enabled AS sharingEnabled,
            f.created_at AS createdAt,f.updated_at AS updatedAt
     FROM content_folders f JOIN clients c ON c.id=f.client_id WHERE f.id=?`,
  ).bind(folderId).first<Record<string, unknown>>();
  if (!folder) throw new AuthError(404, "CONTENT_FOLDER_NOT_FOUND", "That content folder was not found.");
  const entries = await db.prepare(
    `SELECT id,folder_id,content_type,content_code,sequence_number,display_order,is_extra,extra_slot,
            content_date,title,client_notes,description,caption,reference_value,drive_url,internal_note,status,created_at,updated_at
     FROM content_entries WHERE folder_id=?
     ORDER BY content_type,is_extra,display_order,id`,
  ).bind(folderId).all<EntryRow>();
  const entryIds = entries.results.map((entry) => entry.id);
  const items = entryIds.length ? await db.prepare(
    `SELECT id,entry_id,item_text,display_order FROM content_entry_items
     WHERE entry_id IN (${entryIds.map(() => "?").join(",")}) ORDER BY entry_id,display_order,id`,
  ).bind(...entryIds).all<{ id: number; entry_id: number; item_text: string; display_order: number }>() : { results: [] as Array<{ id: number; entry_id: number; item_text: string; display_order: number }> };
  return {
    ...folder,
    id: String(folder.id),
    clientId: String(folder.clientId),
    sharingEnabled: Boolean(folder.sharingEnabled),
    shareUrl: `/content/${folder.shareToken}`,
    entries: entries.results.map((entry) => ({
      id: String(entry.id), folderId: String(entry.folder_id), contentType: entry.content_type,
      code: typeof folder.clientShortcut === "string" && folder.clientShortcut
        ? displayContentCode(folder.clientShortcut, Number(folder.month), entry.content_type, entry.sequence_number, Boolean(entry.is_extra))
        : entry.content_code,
      sequence: entry.sequence_number, displayOrder: entry.display_order,
      isExtra: Boolean(entry.is_extra), extraSlot: entry.extra_slot, date: entry.content_date,
      title: entry.title, clientNotes: entry.client_notes,
      description: entry.description, caption: entry.caption, reference: entry.reference_value,
      driveLink: entry.drive_url, note: entry.internal_note,
      status: entry.status, createdAt: entry.created_at, updatedAt: entry.updated_at,
      items: items.results.filter((item) => item.entry_id === entry.id).map((item) => item.item_text),
    })),
  };
}

export async function GET(request: Request) {
  try {
    await requireUser(request);
    await ensureDatabase();
    const params = new URL(request.url).searchParams;
    const folderId = Number(params.get("folderId"));
    if (Number.isSafeInteger(folderId) && folderId > 0) return Response.json({ folder: await loadFolder(folderId) });
    const rows = await getD1().prepare(
      `SELECT f.id,f.client_id AS clientId,c.name AS clientName,c.content_shortcut AS clientShortcut,
              f.year,f.month,f.sharing_enabled AS sharingEnabled,f.updated_at AS updatedAt,
              COUNT(e.id) AS entryCount
       FROM content_folders f JOIN clients c ON c.id=f.client_id
       LEFT JOIN content_entries e ON e.folder_id=f.id
       GROUP BY f.id,c.name,c.content_shortcut
       ORDER BY c.name COLLATE NOCASE,f.year DESC,f.month DESC`,
    ).all<Record<string, unknown>>();
    return Response.json({ folders: rows.results.map((row) => ({ ...row, id: String(row.id), clientId: String(row.clientId), sharingEnabled: Boolean(row.sharingEnabled), entryCount: Number(row.entryCount) })) });
  } catch (error) { return authErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) throw new AuthError(400, "INVALID_CONTENT_REQUEST", "Invalid content request.");
    const action = clean(body.action, 40, "Action");
    const db = getD1();
    if (action === "create_folder") {
      if (!CONTENT_CREATORS.has(user.role)) throw new AuthError(403, "CONTENT_MANAGER_REQUIRED", "Only administrators, account managers, task managers and content managers can create monthly folders.");
      const clientId = id(body.clientId, "client");
      const { year, month } = period(body.year, body.month);
      const client = await db.prepare("SELECT id,content_shortcut FROM clients WHERE id=? AND is_active=1").bind(clientId).first<{ id: number; content_shortcut: string | null }>();
      if (!client) throw new AuthError(404, "CLIENT_NOT_FOUND", "That client was not found.");
      if (!client.content_shortcut) throw new AuthError(409, "CLIENT_SHORTCUT_REQUIRED", "Add a content shortcut in Edit client before creating content.");
      const existing = await db.prepare("SELECT id FROM content_folders WHERE client_id=? AND year=? AND month=?").bind(clientId, year, month).first<{ id: number }>();
      if (existing) return Response.json({ existing: true, folder: await loadFolder(existing.id) });
      const result = await db.prepare("INSERT INTO content_folders (client_id,year,month,share_token,created_by_user_id) VALUES (?,?,?,?,?)").bind(clientId, year, month, token(), user.id).run();
      return Response.json({ existing: false, folder: await loadFolder(Number(result.meta.last_row_id)) }, { status: 201 });
    }
    if (action === "create_entry") {
      const folderId = id(body.folderId, "folder");
      const type = clean(body.contentType, 20, "Content type");
      if (!TYPES.has(type)) throw new AuthError(400, "INVALID_CONTENT_TYPE", "Choose Reels, Stories or Posts.");
      const isExtra = Boolean(body.isExtra);
      const folder = await db.prepare(
        `SELECT f.id,f.year,f.month,c.content_shortcut AS shortcut FROM content_folders f
         JOIN clients c ON c.id=f.client_id WHERE f.id=?`,
      ).bind(folderId).first<{ id: number; year: number; month: number; shortcut: string | null }>();
      if (!folder?.shortcut) throw new AuthError(409, "CLIENT_SHORTCUT_REQUIRED", "This client needs a content shortcut.");
      let sequence: number;
      let extraSlot: number | null = null;
      if (isExtra) {
        const used = await db.prepare("SELECT extra_slot FROM content_entries WHERE folder_id=? AND content_type=? AND is_extra=1").bind(folderId, type).all<{ extra_slot: number }>();
        extraSlot = [1, 2, 3, 4, 5].find((slot) => !used.results.some((row) => row.extra_slot === slot)) ?? null;
        if (!extraSlot) throw new AuthError(409, "EXTRAS_FULL", "All five Extra positions are already used.");
        sequence = extraSlot;
      } else {
        const next = await db.prepare("SELECT COALESCE(MAX(sequence_number),0)+1 AS value FROM content_entries WHERE folder_id=? AND content_type=? AND is_extra=0").bind(folderId, type).first<{ value: number }>();
        sequence = Number(next?.value ?? 1);
      }
      const order = await db.prepare("SELECT COALESCE(MAX(display_order),0)+1 AS value FROM content_entries WHERE folder_id=? AND content_type=? AND is_extra=?").bind(folderId, type, isExtra ? 1 : 0).first<{ value: number }>();
      const code = storedContentCode(folder.shortcut, folder.year, folder.month, type, sequence, isExtra);
      const result = await db.prepare(
        `INSERT INTO content_entries (folder_id,content_type,content_code,sequence_number,display_order,is_extra,extra_slot,created_by_user_id)
         VALUES (?,?,?,?,?,?,?,?)`,
      ).bind(folderId, type, code, sequence, Number(order?.value ?? 1), isExtra ? 1 : 0, extraSlot, user.id).run();
      return Response.json({ ok: true, entryId: String(result.meta.last_row_id), folder: await loadFolder(folderId) }, { status: 201 });
    }
    throw new AuthError(400, "INVALID_CONTENT_ACTION", "Choose a valid content action.");
  } catch (error) { return authErrorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) throw new AuthError(400, "INVALID_CONTENT_REQUEST", "Invalid content request.");
    const action = clean(body.action, 40, "Action");
    const db = getD1();
    if (action === "update_entry") {
      const entryId = id(body.entryId, "content row");
      const entry = await db.prepare("SELECT folder_id FROM content_entries WHERE id=?").bind(entryId).first<{ folder_id: number }>();
      if (!entry) throw new AuthError(404, "CONTENT_ENTRY_NOT_FOUND", "That content row was not found.");
      const status = clean(body.status, 20, "Status") || "draft";
      if (!STATUSES.has(status)) throw new AuthError(400, "INVALID_CONTENT_STATUS", "Choose a valid content status.");
      const date = clean(body.date, 10, "Date");
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AuthError(400, "INVALID_CONTENT_DATE", "Choose a valid date.");
      const items = normalizedItems(body.items);
      const statements: D1PreparedStatement[] = [
        db.prepare(`UPDATE content_entries SET title=COALESCE(?,title),client_notes=COALESCE(?,client_notes),
          content_date=?,description=?,caption=?,reference_value=?,drive_url=?,internal_note=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
          .bind(
            body.title === undefined ? null : clean(body.title, 160, "Title"),
            body.clientNotes === undefined ? null : clean(body.clientNotes, 4000, "Client Notes"),
            date || null, clean(body.description, 4000, "Description"), clean(body.caption, 4000, "Caption"),
            clean(body.reference, 2048, "Reference"), optionalUrl(body.driveLink, "Drive link"),
            clean(body.note, 2000, "Note"), status, entryId,
          ),
        db.prepare("DELETE FROM content_entry_items WHERE entry_id=?").bind(entryId),
        ...items.map((item, index) => db.prepare("INSERT INTO content_entry_items (entry_id,item_text,display_order) VALUES (?,?,?)").bind(entryId, item, index)),
      ];
      await db.batch(statements);
      return Response.json({ ok: true, folder: await loadFolder(entry.folder_id) });
    }
    if (action === "reorder") {
      const entryId = id(body.entryId, "content row");
      const direction = body.direction === "up" ? "up" : body.direction === "down" ? "down" : null;
      if (!direction) throw new AuthError(400, "INVALID_REORDER", "Choose up or down.");
      const entry = await db.prepare("SELECT id,folder_id,content_type,is_extra,display_order FROM content_entries WHERE id=?").bind(entryId).first<{ id: number; folder_id: number; content_type: string; is_extra: number; display_order: number }>();
      if (!entry) throw new AuthError(404, "CONTENT_ENTRY_NOT_FOUND", "That content row was not found.");
      const operator = direction === "up" ? "<" : ">";
      const order = direction === "up" ? "DESC" : "ASC";
      const adjacent = await db.prepare(`SELECT id,display_order FROM content_entries WHERE folder_id=? AND content_type=? AND is_extra=? AND display_order ${operator} ? ORDER BY display_order ${order},id ${order} LIMIT 1`).bind(entry.folder_id, entry.content_type, entry.is_extra, entry.display_order).first<{ id: number; display_order: number }>();
      if (adjacent) await db.batch([
        db.prepare("UPDATE content_entries SET display_order=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(adjacent.display_order, entry.id),
        db.prepare("UPDATE content_entries SET display_order=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(entry.display_order, adjacent.id),
      ]);
      return Response.json({ ok: true, folder: await loadFolder(entry.folder_id) });
    }
    if (action === "move_extra") {
      const entryId = id(body.entryId, "Extra");
      const entry = await db.prepare(
        `SELECT e.id,e.folder_id,e.content_type,e.is_extra,f.client_id,f.year,f.month,c.content_shortcut AS shortcut
         FROM content_entries e JOIN content_folders f ON f.id=e.folder_id JOIN clients c ON c.id=f.client_id WHERE e.id=?`,
      ).bind(entryId).first<{ id: number; folder_id: number; content_type: string; is_extra: number; client_id: number; year: number; month: number; shortcut: string }>();
      if (!entry || !entry.is_extra) throw new AuthError(400, "EXTRA_REQUIRED", "Choose an Extra row to move.");
      const nextDate = new Date(Date.UTC(entry.year, entry.month, 1));
      const year = nextDate.getUTCFullYear();
      const month = nextDate.getUTCMonth() + 1;
      let target = await db.prepare("SELECT id FROM content_folders WHERE client_id=? AND year=? AND month=?").bind(entry.client_id, year, month).first<{ id: number }>();
      if (!target) {
        const result = await db.prepare("INSERT INTO content_folders (client_id,year,month,share_token,created_by_user_id) VALUES (?,?,?,?,?)").bind(entry.client_id, year, month, token(), user.id).run();
        target = { id: Number(result.meta.last_row_id) };
      }
      const next = await db.prepare("SELECT COALESCE(MAX(sequence_number),0)+1 AS value FROM content_entries WHERE folder_id=? AND content_type=? AND is_extra=0").bind(target.id, entry.content_type).first<{ value: number }>();
      const order = await db.prepare("SELECT COALESCE(MAX(display_order),0)+1 AS value FROM content_entries WHERE folder_id=? AND content_type=? AND is_extra=0").bind(target.id, entry.content_type).first<{ value: number }>();
      const sequence = Number(next?.value ?? 1);
      await db.prepare("UPDATE content_entries SET folder_id=?,content_code=?,sequence_number=?,display_order=?,is_extra=0,extra_slot=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(target.id, storedContentCode(entry.shortcut, year, month, entry.content_type, sequence), sequence, Number(order?.value ?? 1), entry.id).run();
      return Response.json({ ok: true, sourceFolder: await loadFolder(entry.folder_id), targetFolder: await loadFolder(target.id) });
    }
    if (action === "share") {
      if (!MANAGERS.has(user.role)) throw new AuthError(403, "CONTENT_MANAGER_REQUIRED", "Only managers can control sharing links.");
      const folderId = id(body.folderId, "folder");
      if (body.regenerate) await db.prepare("UPDATE content_folders SET share_token=?,sharing_enabled=1,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(token(), folderId).run();
      else await db.prepare("UPDATE content_folders SET sharing_enabled=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(body.enabled ? 1 : 0, folderId).run();
      return Response.json({ ok: true, folder: await loadFolder(folderId) });
    }
    throw new AuthError(400, "INVALID_CONTENT_ACTION", "Choose a valid content action.");
  } catch (error) { return authErrorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const db = getD1();
    if (body?.folderId !== undefined) {
      if (user.role !== "admin") throw new AuthError(403, "ADMIN_REQUIRED", "Only administrators can delete content folders.");
      const folderId = id(body.folderId, "content folder");
      const folder = await db.prepare("SELECT id FROM content_folders WHERE id=?").bind(folderId).first<{ id: number }>();
      if (!folder) throw new AuthError(404, "CONTENT_FOLDER_NOT_FOUND", "That content folder was not found.");
      await db.prepare("DELETE FROM content_folders WHERE id=?").bind(folderId).run();
      return Response.json({ ok: true, deletedFolderId: String(folderId) });
    }
    const entryId = id(body?.entryId, "content row");
    const entry = await db.prepare("SELECT folder_id FROM content_entries WHERE id=?").bind(entryId).first<{ folder_id: number }>();
    if (!entry) throw new AuthError(404, "CONTENT_ENTRY_NOT_FOUND", "That content row was not found.");
    await db.prepare("DELETE FROM content_entries WHERE id=?").bind(entryId).run();
    return Response.json({ ok: true, folder: await loadFolder(entry.folder_id) });
  } catch (error) { return authErrorResponse(error); }
}

