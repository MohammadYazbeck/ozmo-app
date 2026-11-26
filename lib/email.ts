import nodemailer from "nodemailer";
import { ensureDatabase, getD1 } from "@/lib/db";

const EMAIL_NOTIFICATION_KINDS = new Set([
  "report_penalty",
  "ticket_assigned",
  "ticket_completed",
  "ticket_missed",
  "ticket_overdue",
  "ticket_scheduled",
  "calendar_meeting",
]);

type EmailContent = {
  notificationId: number;
  userId: number;
  kind: string;
  titleEn: string;
  titleAr: string;
  messageEn: string;
  messageAr: string;
  actionUrl?: string | null;
};

type DeliveryRow = {
  id: number;
  recipient_email: string;
  subject: string;
  title_ar: string;
  message_en: string;
  message_ar: string;
  action_url: string | null;
  attempt_count: number;
};

function smtpSettings() {
  const host = process.env.SMTP_HOST?.trim() ?? "";
  const user = process.env.SMTP_USER?.trim() ?? "";
  const pass = process.env.SMTP_PASSWORD ?? "";
  const port = Number(process.env.SMTP_PORT ?? 465);
  const secure = (process.env.SMTP_SECURE ?? "true").toLowerCase() !== "false";
  const from = process.env.OZMO_EMAIL_FROM?.trim() || user;
  const replyTo = process.env.OZMO_EMAIL_REPLY_TO?.trim() || undefined;
  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, secure, auth: { user, pass }, from, replyTo };
}

function transporter() {
  const settings = smtpSettings();
  if (!settings) return null;
  return {
    settings,
    transport: nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      auth: settings.auth,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    }),
  };
}

function appUrl(path = "/") {
  const base = process.env.OZMO_APP_URL?.trim() || "https://team.ozmo.media";
  try { return new URL(path, base).toString(); } catch { return "https://team.ozmo.media"; }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] ?? character);
}

function emailHtml(row: DeliveryRow) {
  const action = row.action_url || appUrl();
  return `<!doctype html><html><body style="margin:0;background:#f4f5f3;font-family:Arial,sans-serif;color:#172019"><div style="max-width:620px;margin:0 auto;padding:32px 16px"><div style="background:#172019;border-radius:20px 20px 0 0;padding:22px 26px;color:white"><strong style="font-size:21px;letter-spacing:.08em">OZMO</strong></div><div style="background:white;border:1px solid #e3e7e2;border-top:0;border-radius:0 0 20px 20px;padding:28px 26px"><h1 style="margin:0 0 12px;font-size:23px;line-height:1.3">${escapeHtml(row.subject.replace(/^\[OZMO\]\s*/, ""))}</h1><p style="margin:0 0 22px;color:#55625a;font-size:15px;line-height:1.7">${escapeHtml(row.message_en)}</p>${row.title_ar || row.message_ar ? `<div dir="rtl" style="margin:0 0 24px;padding:15px 17px;background:#f7f8f6;border-radius:12px;text-align:right"><strong style="display:block;margin-bottom:5px">${escapeHtml(row.title_ar)}</strong><span style="color:#55625a;line-height:1.8">${escapeHtml(row.message_ar)}</span></div>` : ""}<a href="${escapeHtml(action)}" style="display:inline-block;padding:12px 18px;background:#ff5a0a;color:white;text-decoration:none;border-radius:10px;font-weight:700">Open OZMO</a><p style="margin:24px 0 0;color:#8b958e;font-size:11px;line-height:1.6">This automated message was sent because important email notifications are enabled for your OZMO account.</p></div></div></body></html>`;
}

export function isEmailConfigured() { return Boolean(smtpSettings()); }

export async function queueNotificationEmail(content: EmailContent) {
  if (!EMAIL_NOTIFICATION_KINDS.has(content.kind)) return false;
  const db = getD1();
  const user = await db.prepare("SELECT email,email_notifications_enabled FROM users WHERE id=? AND is_active=1").bind(content.userId).first<{ email: string | null; email_notifications_enabled: number }>();
  if (!user?.email || !user.email_notifications_enabled) return false;
  const subject = `[OZMO] ${content.titleEn}`;
  const result = await db.prepare(
    `INSERT OR IGNORE INTO email_deliveries
       (notification_id,user_id,recipient_email,kind,subject,title_ar,message_en,message_ar,action_url)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).bind(content.notificationId, content.userId, user.email, content.kind, subject, content.titleAr, content.messageEn, content.messageAr, content.actionUrl || appUrl()).run();
  return Number(result.meta.changes ?? 0) > 0;
}

export async function processQueuedEmails(limit = 20) {
  await ensureDatabase();
  const mailer = transporter();
  if (!mailer) return { sent: 0, failed: 0, skipped: true };
  const db = getD1();
  const now = new Date();
  const rows = await db.prepare(
    `SELECT id,recipient_email,subject,title_ar,message_en,message_ar,action_url,attempt_count
     FROM email_deliveries
     WHERE status='pending' AND next_attempt_at<=? AND attempt_count<3
     ORDER BY created_at,id LIMIT ?`,
  ).bind(now.toISOString(), Math.max(1, Math.min(100, limit))).all<DeliveryRow>();
  let sent = 0;
  let failed = 0;
  for (const row of rows.results) {
    try {
      const result = await mailer.transport.sendMail({
        from: mailer.settings.from,
        replyTo: mailer.settings.replyTo,
        to: row.recipient_email,
        subject: row.subject,
        text: `${row.subject}\n\n${row.message_en}\n\n${row.title_ar}\n${row.message_ar}\n\n${row.action_url || appUrl()}`,
        html: emailHtml(row),
      });
      await db.prepare("UPDATE email_deliveries SET status='sent',attempt_count=attempt_count+1,provider_message_id=?,last_error=NULL,sent_at=?,updated_at=? WHERE id=?").bind(result.messageId || null, now.toISOString(), now.toISOString(), row.id).run();
      sent += 1;
    } catch (error) {
      const attempts = Number(row.attempt_count) + 1;
      const terminal = attempts >= 3;
      const retryMinutes = attempts === 1 ? 5 : 30;
      const nextAttempt = new Date(Date.now() + retryMinutes * 60_000).toISOString();
      const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown SMTP delivery error";
      await db.prepare("UPDATE email_deliveries SET status=?,attempt_count=?,next_attempt_at=?,last_error=?,updated_at=? WHERE id=?").bind(terminal ? "failed" : "pending", attempts, nextAttempt, message, new Date().toISOString(), row.id).run();
      failed += 1;
      console.error("OZMO email delivery failed", { deliveryId: row.id, attempts, error: message });
    }
  }
  return { sent, failed, skipped: false };
}

export async function sendTestEmail(recipient: string) {
  const mailer = transporter();
  if (!mailer) throw new Error("SMTP is not configured on this server.");
  const subject = "[OZMO] Email notifications are connected";
  const row: DeliveryRow = { id: 0, recipient_email: recipient, subject, title_ar: "تم ربط إشعارات البريد الإلكتروني", message_en: "This test confirms that OZMO can send important team notifications to this address.", message_ar: "يؤكد هذا الاختبار أن نظام OZMO يستطيع إرسال إشعارات الفريق المهمة إلى هذا البريد.", action_url: appUrl(), attempt_count: 0 };
  const result = await mailer.transport.sendMail({ from: mailer.settings.from, replyTo: mailer.settings.replyTo, to: recipient, subject, text: `${subject}\n\n${row.message_en}\n\n${row.message_ar}\n\n${row.action_url}`, html: emailHtml(row) });
  return result.messageId;
}
