import { AuthError, authErrorResponse, requireAdmin } from "@/lib/auth";
import { ensureDatabase, getD1 } from "@/lib/db";
import { isEmailConfigured, sendTestEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    return Response.json({ configured: isEmailConfigured() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as { userId?: unknown } | null;
    const userId = Number(body?.userId);
    if (!Number.isSafeInteger(userId) || userId < 1) throw new AuthError(400, "INVALID_USER", "Choose a valid team member.");
    const user = await getD1().prepare("SELECT display_name,email FROM users WHERE id=? AND is_active=1").bind(userId).first<{ display_name: string; email: string | null }>();
    if (!user) throw new AuthError(404, "USER_NOT_FOUND", "Team member not found.");
    if (!user.email) throw new AuthError(400, "EMAIL_REQUIRED", "Add an email address to this profile first.");
    if (!isEmailConfigured()) throw new AuthError(503, "SMTP_NOT_CONFIGURED", "Add the SMTP settings to .env.production and restart the containers first.");
    let messageId: string;
    try {
      messageId = await sendTestEmail(user.email);
    } catch (smtpError) {
      console.error("OZMO SMTP test failed", smtpError);
      throw new AuthError(502, "SMTP_TEST_FAILED", "Hostinger rejected the test email. Check the mailbox password and sender alias, then try again.");
    }
    return Response.json({ ok: true, recipient: user.email, displayName: user.display_name, messageId });
  } catch (error) {
    return authErrorResponse(error);
  }
}
