import { displayContentCode } from "@/lib/content-code";
import { ensureDatabase, getD1 } from "@/lib/db";

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  await ensureDatabase();
  const { token } = await context.params;
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return Response.json({ error: "Shared content not found." }, { status: 404 });
  const db = getD1();
  const folder = await db.prepare(
    `SELECT f.id,c.name AS clientName,c.content_shortcut AS clientShortcut,
            l.updated_at AS logoUpdatedAt,f.year,f.month
     FROM content_folders f JOIN clients c ON c.id=f.client_id
     LEFT JOIN client_logos l ON l.client_id=c.id
     WHERE f.share_token=? AND f.sharing_enabled=1`,
  ).bind(token).first<{ id: number; clientName: string; clientShortcut: string | null; logoUpdatedAt: string | null; year: number; month: number }>();
  if (!folder) return Response.json({ error: "This content link is unavailable." }, { status: 404 });
  const entries = await db.prepare(
    `SELECT id,content_type,content_code,sequence_number,display_order,is_extra,extra_slot,content_date,
            title,description,caption,reference_value,drive_url,status
     FROM content_entries WHERE folder_id=? ORDER BY content_type,is_extra,display_order,id`,
  ).bind(folder.id).all<{
    id: number; content_type: string; content_code: string; sequence_number: number; display_order: number; is_extra: number;
    extra_slot: number | null; content_date: string | null; title: string; description: string; caption: string;
    reference_value: string; drive_url: string; status: string;
  }>();
  const ids = entries.results.map((entry) => entry.id);
  const items = ids.length ? await db.prepare(
    `SELECT entry_id,item_text FROM content_entry_items WHERE entry_id IN (${ids.map(() => "?").join(",")}) ORDER BY entry_id,display_order,id`,
  ).bind(...ids).all<{ entry_id: number; item_text: string }>() : { results: [] as Array<{ entry_id: number; item_text: string }> };
  return Response.json({
    folder: {
      clientName: folder.clientName,
      logoUrl: folder.logoUpdatedAt
        ? `/api/content/share/${encodeURIComponent(token)}/logo?v=${encodeURIComponent(folder.logoUpdatedAt)}`
        : null,
      year: folder.year,
      month: folder.month,
      entries: entries.results.map((entry) => ({
        id: String(entry.id), contentType: entry.content_type,
        code: folder.clientShortcut
          ? displayContentCode(folder.clientShortcut, folder.month, entry.content_type, entry.sequence_number, Boolean(entry.is_extra))
          : entry.content_code,
        displayOrder: entry.display_order, isExtra: Boolean(entry.is_extra), extraSlot: entry.extra_slot,
        date: entry.content_date, title: entry.title, description: entry.description, caption: entry.caption,
        reference: entry.reference_value, driveLink: entry.drive_url,
        status: entry.status, items: items.results.filter((item) => item.entry_id === entry.id).map((item) => item.item_text),
      })),
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
