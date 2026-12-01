import { ensureDatabase, getD1 } from "@/lib/db";

type LogoRow = {
  png: Uint8Array;
  updated_at: string;
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
) {
  await ensureDatabase();
  const { token } = await context.params;
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token))
    return new Response("Not found", { status: 404 });

  const logo = await getD1()
    .prepare(
      `SELECT l.png,l.updated_at
       FROM content_folders f
       JOIN clients c ON c.id=f.client_id AND c.is_active=1
       JOIN client_logos l ON l.client_id=c.id
       WHERE f.share_token=? AND f.sharing_enabled=1`,
    )
    .bind(token)
    .first<LogoRow>();

  if (!logo) return new Response("Not found", { status: 404 });

  return new Response(Uint8Array.from(logo.png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Last-Modified": new Date(logo.updated_at).toUTCString(),
    },
  });
}
