import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { ensureDatabase, getD1 } from "@/lib/db";
import { isEmailConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    await ensureDatabase();
    const [rows, counts] = await Promise.all([
      getD1().prepare(
        `SELECT e.id,e.recipient_email,e.kind,e.subject,e.status,e.attempt_count,e.last_error,e.sent_at,e.created_at,u.display_name
         FROM email_deliveries e LEFT JOIN users u ON u.id=e.user_id
         ORDER BY e.created_at DESC,e.id DESC LIMIT 30`,
      ).all<{ id: number; recipient_email: string; kind: string; subject: string; status: string; attempt_count: number; last_error: string | null; sent_at: string | null; created_at: string; display_name: string | null }>(),
      getD1().prepare("SELECT status,COUNT(*) AS count FROM email_deliveries GROUP BY status").all<{ status: string; count: number }>(),
    ]);
    return Response.json({
      configured: isEmailConfigured(),
      counts: Object.fromEntries(counts.results.map((item) => [item.status, Number(item.count)])),
      deliveries: rows.results.map((row) => ({ id: String(row.id), recipientEmail: row.recipient_email, recipientName: row.display_name, kind: row.kind, subject: row.subject, status: row.status, attempts: Number(row.attempt_count), error: row.last_error, sentAt: row.sent_at, createdAt: row.created_at })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error);
  }
}
