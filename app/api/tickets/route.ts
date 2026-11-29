import { AuthError, authErrorResponse, requireUser } from "@/lib/auth";
import { ensureDatabase, getD1 } from "@/lib/db";
import { enqueueNotification } from "@/lib/notifications";
import { damascusDate } from "@/lib/time";

type TicketStatus = "open" | "in_progress" | "completed" | "missed";
const STATUSES = new Set<TicketStatus>(["open", "in_progress", "completed", "missed"]);
type TicketPriority = "normal" | "high" | "very_high";
const PRIORITIES = new Set<TicketPriority>(["normal", "high", "very_high"]);

type TicketRow = {
  id: number;
  title: string;
  description: string;
  clientId: number | null;
  clientName: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  dueAt: string | null;
  scheduledAt: string | null;
  assignmentUrl: string | null;
  completionUrl: string | null;
  completionUrlAddedAt: string | null;
  createdByUserId: number;
  createdByName: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type AssigneeRow = { ticketId: number; userId: number; displayName: string; role: string };

type CheckpointRow = {
  id: number;
  ticketId: number;
  label: string;
  sortOrder: number;
  completedAt: string | null;
  completedByUserId: number | null;
};
type CommentRow = { id: number; ticketId: number; authorUserId: number; authorName: string; body: string; createdAt: string };

function text(value: unknown, maximum: number, field: string, required = false) {
  if (typeof value !== "string") {
    if (!required && value == null) return "";
    throw new AuthError(400, "INVALID_TICKET", `${field} is invalid.`);
  }
  const normalized = value.trim();
  if (required && !normalized) throw new AuthError(400, "INVALID_TICKET", `${field} is required.`);
  if (normalized.length > maximum) throw new AuthError(400, "INVALID_TICKET", `${field} is too long.`);
  return normalized;
}

function positiveId(value: unknown, field: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new AuthError(400, "INVALID_TICKET", `${field} is invalid.`);
  return id;
}

function optionalId(value: unknown, field: string) {
  if (value == null || value === "") return null;
  return positiveId(value, field);
}

function optionalDueAt(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new AuthError(400, "INVALID_TICKET", "Due date is invalid.");
  }
  return new Date(value).toISOString();
}

function priority(value: unknown) {
  const next = value == null || value === "" ? "normal" : value;
  if (typeof next !== "string" || !PRIORITIES.has(next as TicketPriority)) {
    throw new AuthError(400, "INVALID_PRIORITY", "Choose a valid ticket priority.");
  }
  return next as TicketPriority;
}

function optionalUrl(value: unknown, field: string) {
  if (value == null || value === "") return null;
  const normalized = text(value, 2048, field, true);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new AuthError(400, "INVALID_TICKET_URL", `${field} must be a complete link.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new AuthError(400, "INVALID_TICKET_URL", `${field} must use http or https.`);
  }
  return parsed.toString();
}

async function requireActiveUser(userId: number) {
  const row = await getD1().prepare("SELECT id FROM users WHERE id=? AND is_active=1").bind(userId).first();
  if (!row) throw new AuthError(400, "INVALID_ASSIGNEE", "Choose an active team member.");
}

function assignedUserIds(value: unknown) {
  if (!Array.isArray(value)) throw new AuthError(400, "INVALID_ASSIGNEE", "Choose at least one team member.");
  const ids = [...new Set(value.map((item) => positiveId(item, "Assigned member")))];
  if (ids.length < 1) throw new AuthError(400, "INVALID_ASSIGNEE", "Choose at least one team member.");
  return ids;
}

async function requireActiveUsers(userIds: number[]) {
  for (const userId of userIds) await requireActiveUser(userId);
}

async function requireActiveClient(clientId: number | null) {
  if (clientId == null) return;
  const row = await getD1().prepare("SELECT id FROM clients WHERE id=? AND is_active=1").bind(clientId).first();
  if (!row) throw new AuthError(400, "INVALID_CLIENT", "Choose an active client.");
}

async function loadTicket(ticketId: number) {
  const row = await getD1().prepare(
    `SELECT id,title,assigned_user_id AS assignedUserId,created_by_user_id AS createdByUserId,
            status,completion_url AS completionUrl
     FROM tickets WHERE id=? AND deleted_at IS NULL`,
  ).bind(ticketId).first<{ id: number; title: string; assignedUserId: number; createdByUserId: number; status: TicketStatus; completionUrl: string | null }>();
  if (!row) throw new AuthError(404, "TICKET_NOT_FOUND", "Ticket not found.");
  const assignees = await getD1().prepare(
    "SELECT user_id AS userId FROM ticket_assignees WHERE ticket_id=? ORDER BY assigned_at,user_id",
  ).bind(ticketId).all<{ userId: number }>();
  return { ...row, assigneeIds: assignees.results.map((item) => Number(item.userId)) };
}

async function addEvent(
  ticketId: number,
  actorId: number,
  eventType: string,
  detail = "",
  reportUserId: number | null = actorId,
) {
  await getD1().prepare(
    "INSERT INTO ticket_events (ticket_id,actor_user_id,report_user_id,event_type,detail,occurred_on) VALUES (?,?,?,?,?,?)",
  ).bind(ticketId, actorId, reportUserId, eventType, detail, damascusDate()).run();
}

async function addCompletionToAssigneeReports(ticketId: number, actorId: number, actorName: string) {
  const assignees = await getD1().prepare(
    `SELECT u.id
     FROM ticket_assignees ta
     JOIN users u ON u.id=ta.user_id
     WHERE ta.ticket_id=? AND u.role<>'admin'
     ORDER BY ta.assigned_at,ta.user_id`,
  ).bind(ticketId).all<{ id: number }>();
  for (const assignee of assignees.results) {
    await addEvent(ticketId, actorId, "ticket_completed_shared", actorName, Number(assignee.id));
  }
}

async function notifyAssignment(ticketId: number, title: string, assigneeIds: number[], suppressEmail = false) {
  await enqueueNotification({
    recipientUserIds: assigneeIds,
    kind: "ticket_assigned",
    titleEn: "New ticket assigned",
    titleAr: "تم تعيين تذكرة جديدة",
    messageEn: `You were assigned: ${title}`,
    messageAr: `تم تعيينك إلى: ${title}`,
    dedupeKey: `ticket:${ticketId}:assigned:${Date.now()}`,
    suppressEmail,
  });
}

async function notifyAdminsCompleted(ticketId: number, title: string, actorId: number, actorName: string) {
  const admins = await getD1().prepare(
    `SELECT id FROM users WHERE is_active=1 AND id<>?
     AND (role='admin' OR id=(SELECT created_by_user_id FROM tickets WHERE id=?)
          OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id=? AND ta.user_id=users.id))`,
  ).bind(actorId, ticketId, ticketId).all<{ id: number }>();
  const ids = admins.results.map((row) => Number(row.id));
  if (!ids.length) return;
  await enqueueNotification({
    recipientUserIds: ids,
    kind: "ticket_completed",
    titleEn: `${actorName} completed a ticket`,
    titleAr: "تم إكمال التذكرة",
    messageEn: `${actorName} marked ${title} as completed.`,
    messageAr: `قام ${actorName} بتحديد ${title} كمكتملة.`,
    dedupeKey: `ticket:${ticketId}:completed:${Date.now()}`,
  });
}

async function notifyTicketMissed(ticketId: number, title: string, actorId: number, actorName: string, reason: string) {
  const participants = await getD1().prepare(
    `SELECT id FROM users WHERE is_active=1 AND id<>?
     AND (id=(SELECT created_by_user_id FROM tickets WHERE id=?)
          OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id=? AND ta.user_id=users.id))`,
  ).bind(actorId, ticketId, ticketId).all<{ id: number }>();
  const ids = participants.results.map((row) => Number(row.id));
  if (!ids.length) return;
  await enqueueNotification({
    recipientUserIds: ids,
    kind: "ticket_missed",
    titleEn: `${actorName} marked a ticket missed`,
    titleAr: "تم تحديد التذكرة كفائتة",
    messageEn: `${title} was marked Missed by ${actorName}. Reason: ${reason}`,
    messageAr: `قام ${actorName} بتحديد ${title} كفائتة. السبب: ${reason}`,
    dedupeKey: `ticket:${ticketId}:missed:${Date.now()}`,
  });
}

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const db = getD1();
    const canCreate = user.role === "admin" || user.role === "account_manager" || user.role === "task_manager";
    const requestedScope = new URL(request.url).searchParams.get("scope") === "mine" ? "mine" : "all";
    const scope = requestedScope === "all" && canCreate ? "all" : "mine";
    const access = scope === "all"
      ? ""
      : "AND EXISTS (SELECT 1 FROM ticket_assignees mine WHERE mine.ticket_id=t.id AND mine.user_id=?)";
    const statement = db.prepare(
      `SELECT t.id,t.title,t.description,
              t.client_id AS clientId,c.name AS clientName,t.status,t.priority,
              t.due_at AS dueAt,t.scheduled_at AS scheduledAt,
              t.assignment_url AS assignmentUrl,t.completion_url AS completionUrl,
              t.completion_url_added_at AS completionUrlAddedAt,
              t.created_by_user_id AS createdByUserId,creator.display_name AS createdByName,
              t.completed_at AS completedAt,t.created_at AS createdAt,t.updated_at AS updatedAt
       FROM tickets t
       JOIN users creator ON creator.id=t.created_by_user_id
       LEFT JOIN clients c ON c.id=t.client_id
       WHERE t.deleted_at IS NULL ${access}
       ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'open' THEN 1 ELSE 2 END,
                CASE t.priority WHEN 'very_high' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
                CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END,t.due_at,t.updated_at DESC`,
    );
    const result = scope === "all"
      ? await statement.all<TicketRow>()
      : await statement.bind(user.id).all<TicketRow>();
    const ids = result.results.map((ticket) => Number(ticket.id));
    let checkpoints: CheckpointRow[] = [];
    let ticketAssignees: AssigneeRow[] = [];
    let comments: CommentRow[] = [];
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      const checkpointResult = await db.prepare(
        `SELECT id,ticket_id AS ticketId,label,sort_order AS sortOrder,
                completed_at AS completedAt,completed_by_user_id AS completedByUserId
         FROM ticket_checkpoints WHERE ticket_id IN (${placeholders}) ORDER BY sort_order,id`,
      ).bind(...ids).all<CheckpointRow>();
      checkpoints = checkpointResult.results;
      const assigneeResult = await db.prepare(
        `SELECT ta.ticket_id AS ticketId,ta.user_id AS userId,u.display_name AS displayName,u.role
         FROM ticket_assignees ta JOIN users u ON u.id=ta.user_id
         WHERE ta.ticket_id IN (${placeholders}) ORDER BY ta.assigned_at,ta.user_id`,
      ).bind(...ids).all<AssigneeRow>();
      ticketAssignees = assigneeResult.results;
      const commentResult = await db.prepare(
        `SELECT tc.id,tc.ticket_id AS ticketId,tc.author_user_id AS authorUserId,
                u.display_name AS authorName,tc.body,tc.created_at AS createdAt
         FROM ticket_comments tc JOIN users u ON u.id=tc.author_user_id
         WHERE tc.ticket_id IN (${placeholders}) ORDER BY tc.created_at,tc.id`,
      ).bind(...ids).all<CommentRow>();
      comments = commentResult.results;
    }
    const availableResult = canCreate
      ? await db.prepare("SELECT id,display_name AS displayName,role FROM users WHERE is_active=1 ORDER BY display_name").all<{ id: number; displayName: string; role: string }>()
      : { results: [] as Array<{ id: number; displayName: string; role: string }> };
    return Response.json({
      tickets: result.results.map((ticket) => ({
        ...ticket,
        id: String(ticket.id),
        assignees: ticketAssignees.filter((assignee) => Number(assignee.ticketId) === Number(ticket.id)).map((assignee) => ({
          userId: String(assignee.userId),
          displayName: assignee.displayName,
          role: assignee.role,
        })),
        clientId: ticket.clientId == null ? null : String(ticket.clientId),
        comments: (Number(ticket.createdByUserId) === user.id || ticketAssignees.some((assignee) => Number(assignee.ticketId) === Number(ticket.id) && Number(assignee.userId) === user.id))
          ? comments.filter((comment) => Number(comment.ticketId) === Number(ticket.id)).map((comment) => ({ ...comment, id: String(comment.id), ticketId: String(comment.ticketId), authorUserId: String(comment.authorUserId) }))
          : [],
        checkpoints: checkpoints.filter((checkpoint) => Number(checkpoint.ticketId) === Number(ticket.id)).map((checkpoint) => ({
          ...checkpoint,
          id: String(checkpoint.id),
          ticketId: String(checkpoint.ticketId),
          completed: Boolean(checkpoint.completedAt),
        })),
      })),
      availableAssignees: availableResult.results.map((member) => ({ ...member, id: String(member.id) })),
      scope,
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const creator = await requireUser(request);
    if (creator.role !== "admin" && creator.role !== "account_manager" && creator.role !== "task_manager") {
      throw new AuthError(403, "TICKET_CREATOR_REQUIRED", "Only administrators and account managers can send tickets.");
    }
    await ensureDatabase();
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) throw new AuthError(400, "INVALID_TICKET", "Invalid ticket request.");
    const title = text(body.title, 140, "Ticket name", true);
    const description = text(body.description, 4000, "Description");
    const assigneeIds = assignedUserIds(body.assignedUserIds);
    const clientId = optionalId(body.clientId, "Client");
    const ticketPriority = priority(body.priority);
    const dueAt = optionalDueAt(body.dueAt);
    const scheduledAt = optionalDueAt(body.scheduledAt);
    const assignmentUrl = optionalUrl(body.assignmentUrl, "Assignment link");
    const checkpointLabels = Array.isArray(body.checkpoints)
      ? body.checkpoints.map((value) => text(value, 240, "Checkpoint")).filter(Boolean).slice(0, 50)
      : [];
    await Promise.all([requireActiveUsers(assigneeIds), requireActiveClient(clientId)]);
    const result = await getD1().prepare(
      `INSERT INTO tickets (title,description,assigned_user_id,client_id,priority,due_at,scheduled_at,assignment_url,created_by_user_id)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(title, description, assigneeIds[0], clientId, ticketPriority, dueAt, scheduledAt, assignmentUrl, creator.id).run();
    const ticketId = Number(result.meta.last_row_id);
    for (const assigneeId of assigneeIds) {
      await getD1().prepare(
        "INSERT INTO ticket_assignees (ticket_id,user_id,assigned_by_user_id) VALUES (?,?,?)",
      ).bind(ticketId, assigneeId, creator.id).run();
    }
    for (const [index, label] of checkpointLabels.entries()) {
      await getD1().prepare(
        "INSERT INTO ticket_checkpoints (ticket_id,label,sort_order) VALUES (?,?,?)",
      ).bind(ticketId, label, index).run();
    }
    await addEvent(ticketId, creator.id, "created", assigneeIds.join(","));
    await notifyAssignment(ticketId, title, assigneeIds, Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now()));
    return Response.json({ ok: true, ticketId: String(ticketId) }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) throw new AuthError(400, "INVALID_TICKET", "Invalid ticket request.");
    const ticketId = positiveId(body.ticketId, "Ticket");
    const action = text(body.action, 40, "Action", true);
    const ticket = await loadTicket(ticketId);
    const isAdmin = user.role === "admin";
    const isAssignee = ticket.assigneeIds.includes(user.id);
    const canManage = isAdmin || (["account_manager", "task_manager"].includes(user.role) && Number(ticket.createdByUserId) === user.id);
    const canMarkMissed = isAdmin || user.role === "task_manager";
    const requestedMissedChange = action === "status" && (body.status === "missed" || ticket.status === "missed");
    if (!canManage && !isAssignee && !(canMarkMissed && requestedMissedChange)) throw new AuthError(403, "TICKET_ACCESS_DENIED", "You cannot update this ticket.");
    const db = getD1();

    if (action === "add_comment") {
      if (user.id !== Number(ticket.createdByUserId) && !isAssignee) {
        throw new AuthError(403, "TICKET_COMMENT_DENIED", "Only the ticket sender or assigned members can comment.");
      }
      const bodyText = text(body.body, 2000, "Comment", true);
      await db.prepare(
        "INSERT INTO ticket_comments (ticket_id,author_user_id,body) VALUES (?,?,?)",
      ).bind(ticketId, user.id, bodyText).run();
      await db.prepare("UPDATE tickets SET updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticketId).run();
      await addEvent(ticketId, user.id, "comment_added", bodyText.slice(0, 160));
      const participants = await db.prepare(
        `SELECT id FROM users WHERE is_active=1 AND id<>?
         AND (id=? OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id=? AND ta.user_id=users.id))`,
      ).bind(user.id, ticket.createdByUserId, ticketId).all<{ id: number }>();
      const recipientIds = participants.results.map((item) => Number(item.id));
      if (recipientIds.length) await enqueueNotification({
        recipientUserIds: recipientIds,
        kind: "ticket_updated",
        titleEn: "New ticket comment",
        titleAr: "تعليق جديد على التذكرة",
        messageEn: `A new comment was added to ${ticket.title}.`,
        messageAr: `تمت إضافة تعليق جديد إلى ${ticket.title}.`,
        dedupeKey: `ticket:${ticketId}:comment:${Date.now()}`,
      });
      return Response.json({ ok: true });
    }

    if (action === "status") {
      const status = body.status as TicketStatus;
      if (!STATUSES.has(status)) throw new AuthError(400, "INVALID_STATUS", "Choose a valid status.");
      if ((status === "missed" || ticket.status === "missed") && !canMarkMissed) {
        throw new AuthError(403, "MISSED_STATUS_MANAGER_REQUIRED", "Only administrators and task managers can mark or reopen missed tickets.");
      }
      const missedReason = status === "missed" ? text(body.missedReason, 500, "Missed reason", true) : "";
      await db.prepare(
        `UPDATE tickets SET status=?,completed_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE NULL END,
         updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      ).bind(status, status, ticketId).run();
      if (status !== "missed") {
        if (status === "completed" && ticket.status !== "completed") {
          // Keep one actor-owned audit event, then credit completion to every
          // assigned team member who has a daily report.
          await addEvent(ticketId, user.id, "ticket_completed", `${ticket.status}->${status}`);
          await addCompletionToAssigneeReports(ticketId, user.id, user.displayName);
        } else {
          await addEvent(ticketId, user.id, "status_changed", `${ticket.status}->${status}`);
        }
      }
      if (status === "completed" && ticket.status !== "completed") {
        await notifyAdminsCompleted(ticketId, ticket.title, user.id, user.displayName);
      }
      if (status === "missed" && ticket.status !== "missed") {
        await addEvent(ticketId, user.id, "ticket_missed", missedReason);
        await notifyTicketMissed(ticketId, ticket.title, user.id, user.displayName, missedReason);
      }
      if (ticket.status === "completed" && status !== "completed") {
        await enqueueNotification({
          recipientUserIds: ticket.assigneeIds.filter((id) => id !== user.id),
          kind: "ticket_updated",
          titleEn: "Ticket reopened",
          titleAr: "تمت إعادة فتح التذكرة",
          messageEn: `${ticket.title} was reopened and is active again.`,
          messageAr: `تمت إعادة فتح ${ticket.title} وأصبحت نشطة من جديد.`,
          dedupeKey: `ticket:${ticketId}:reopened:${Date.now()}`,
        });
      }
      return Response.json({ ok: true });
    }

    if (action === "toggle_checkpoint") {
      const checkpointId = positiveId(body.checkpointId, "Checkpoint");
      const checkpoint = await db.prepare(
        "SELECT id,completed_at FROM ticket_checkpoints WHERE id=? AND ticket_id=?",
      ).bind(checkpointId, ticketId).first<{ id: number; completed_at: string | null }>();
      if (!checkpoint) throw new AuthError(404, "CHECKPOINT_NOT_FOUND", "Checkpoint not found.");
      const completed = Boolean(body.completed);
      await db.prepare(
        `UPDATE ticket_checkpoints SET completed_at=?,completed_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      ).bind(completed ? new Date().toISOString() : null, completed ? user.id : null, checkpointId).run();
      await db.prepare("UPDATE tickets SET updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticketId).run();
      await addEvent(ticketId, user.id, completed ? "checkpoint_completed" : "checkpoint_reopened", String(checkpointId));
      if (completed) {
        const progress = await db.prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN completed_at IS NULL THEN 1 ELSE 0 END) AS remaining
           FROM ticket_checkpoints WHERE ticket_id=?`,
        ).bind(ticketId).first<{ total: number; remaining: number }>();
        if (Number(progress?.total ?? 0) > 0 && Number(progress?.remaining ?? 0) === 0) {
          const admins = await db.prepare(
            `SELECT id FROM users WHERE is_active=1 AND id<>?
             AND (role='admin' OR id=(SELECT created_by_user_id FROM tickets WHERE id=?)
                  OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id=? AND ta.user_id=users.id))`,
          ).bind(user.id, ticketId, ticketId).all<{ id: number }>();
          const adminIds = admins.results.map((row) => Number(row.id));
          if (adminIds.length) await enqueueNotification({
            recipientUserIds: adminIds,
            kind: "ticket_updated",
            titleEn: "All checkpoints completed",
            titleAr: "اكتملت جميع نقاط التحقق",
            messageEn: `All checkpoints in ${ticket.title} are now checked. The ticket status remains manual.`,
            messageAr: `اكتملت جميع نقاط التحقق في ${ticket.title}. تبقى حالة التذكرة يدوية.`,
            dedupeKey: `ticket:${ticketId}:checkpoints-complete:${Date.now()}`,
          });
        }
      }
      return Response.json({ ok: true });
    }

    if (action === "add_completion_link") {
      if (!isAssignee) {
        throw new AuthError(403, "ASSIGNEE_REQUIRED", "Only the assigned team member can add the completion link.");
      }
      if (ticket.status !== "completed") {
        throw new AuthError(409, "TICKET_NOT_COMPLETED", "Mark the ticket as completed before adding the completion link.");
      }
      const completionUrl = optionalUrl(body.completionUrl, "Completion link");
      if (!completionUrl) throw new AuthError(400, "COMPLETION_LINK_REQUIRED", "Enter a completion link.");
      await db.prepare(
        `UPDATE tickets SET completion_url=?,completion_url_added_at=COALESCE(completion_url_added_at,CURRENT_TIMESTAMP),
         completion_url_added_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      ).bind(completionUrl, user.id, ticketId).run();
      await addEvent(ticketId, user.id, ticket.completionUrl ? "completion_link_updated" : "completion_link_added", completionUrl);
      const admins = await db.prepare(
        `SELECT id FROM users WHERE is_active=1 AND id<>?
         AND (role='admin' OR id=(SELECT created_by_user_id FROM tickets WHERE id=?)
              OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id=? AND ta.user_id=users.id))`,
      ).bind(user.id, ticketId, ticketId).all<{ id: number }>();
      const adminIds = admins.results.map((row) => Number(row.id));
      if (adminIds.length) await enqueueNotification({
        recipientUserIds: adminIds,
        kind: "ticket_updated",
        titleEn: ticket.completionUrl ? "Completion link updated" : "Completion link submitted",
        titleAr: ticket.completionUrl ? "تم تحديث رابط الإنجاز" : "تم إرسال رابط الإنجاز",
        messageEn: `The completion link for ${ticket.title} was ${ticket.completionUrl ? "updated" : "submitted"}.`,
        messageAr: `تم ${ticket.completionUrl ? "تحديث" : "إرسال"} رابط الإنجاز لـ ${ticket.title}.`,
        dedupeKey: `ticket:${ticketId}:completion-link:${Date.now()}`,
      });
      return Response.json({ ok: true });
    }

    if (!canManage) throw new AuthError(403, "TICKET_MANAGER_REQUIRED", "Only the ticket sender or an administrator can manage this ticket.");

    if (action === "update") {
      const title = text(body.title, 140, "Ticket name", true);
      const description = text(body.description, 4000, "Description");
      const nextAssigneeIds = assignedUserIds(body.assignedUserIds);
      const clientId = optionalId(body.clientId, "Client");
      const ticketPriority = priority(body.priority);
      const dueAt = optionalDueAt(body.dueAt);
      const scheduledAt = optionalDueAt(body.scheduledAt);
      await Promise.all([requireActiveUsers(nextAssigneeIds), requireActiveClient(clientId)]);
      await db.batch([
        db.prepare(
          `UPDATE tickets SET title=?,description=?,assigned_user_id=?,client_id=?,priority=?,due_at=?,scheduled_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
        ).bind(title, description, nextAssigneeIds[0], clientId, ticketPriority, dueAt, scheduledAt, ticketId),
        db.prepare("DELETE FROM ticket_assignees WHERE ticket_id=?").bind(ticketId),
        ...nextAssigneeIds.map((assigneeId) => db.prepare(
          "INSERT INTO ticket_assignees (ticket_id,user_id,assigned_by_user_id) VALUES (?,?,?)",
        ).bind(ticketId, assigneeId, user.id)),
      ]);
      await addEvent(ticketId, user.id, "updated");
      const addedAssignees = nextAssigneeIds.filter((id) => !ticket.assigneeIds.includes(id));
      if (addedAssignees.length) await notifyAssignment(ticketId, title, addedAssignees, Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now()));
      return Response.json({ ok: true });
    }

    if (action === "add_checkpoint") {
      const label = text(body.label, 240, "Checkpoint", true);
      const order = await db.prepare(
        "SELECT COALESCE(MAX(sort_order),-1)+1 AS nextOrder FROM ticket_checkpoints WHERE ticket_id=?",
      ).bind(ticketId).first<{ nextOrder: number }>();
      await db.prepare(
        "INSERT INTO ticket_checkpoints (ticket_id,label,sort_order) VALUES (?,?,?)",
      ).bind(ticketId, label, Number(order?.nextOrder ?? 0)).run();
      await db.prepare("UPDATE tickets SET updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticketId).run();
      await addEvent(ticketId, user.id, "checkpoint_added", label);
      await enqueueNotification({
        recipientUserIds: ticket.assigneeIds,
        kind: "ticket_updated",
        titleEn: "Ticket updated",
        titleAr: "تم تحديث التذكرة",
        messageEn: `A checkpoint was added to ${ticket.title}.`,
        messageAr: `تمت إضافة نقطة تحقق إلى ${ticket.title}.`,
        dedupeKey: `ticket:${ticketId}:checkpoint:${Date.now()}`,
      });
      return Response.json({ ok: true });
    }

    if (action === "delete_checkpoint") {
      const checkpointId = positiveId(body.checkpointId, "Checkpoint");
      await db.prepare("DELETE FROM ticket_checkpoints WHERE id=? AND ticket_id=?").bind(checkpointId, ticketId).run();
      await db.prepare("UPDATE tickets SET updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(ticketId).run();
      await addEvent(ticketId, user.id, "checkpoint_deleted", String(checkpointId));
      return Response.json({ ok: true });
    }

    throw new AuthError(400, "INVALID_ACTION", "Unsupported ticket action.");
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireUser(request);
    await ensureDatabase();
    const body = await request.json().catch(() => null) as { ticketId?: unknown } | null;
    const ticketId = positiveId(body?.ticketId, "Ticket");
    const ticket = await loadTicket(ticketId);
    const canDelete = actor.role === "admin" || (["account_manager", "task_manager"].includes(actor.role) && Number(ticket.createdByUserId) === actor.id);
    if (!canDelete) throw new AuthError(403, "TICKET_MANAGER_REQUIRED", "Only the ticket sender or an administrator can delete this ticket.");
    await getD1().prepare(
      "UPDATE tickets SET deleted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?",
    ).bind(ticketId).run();
    await addEvent(ticketId, actor.id, "deleted");
    return Response.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error);
  }
}
