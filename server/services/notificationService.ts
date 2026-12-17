import { db, newId } from '../db/sqlite.ts';
import type { NotificationDTO, UserRole } from '../../src/types/hotel.ts';

export function createNotification(args: {
  recipientUserId?: string | null;
  recipientRole: UserRole;
  title: string;
  message: string;
  category: string;
  linkTab?: string | null;
  relatedId?: string | null;
}): string {
  const id = newId('ntf');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (
       id, recipient_user_id, recipient_role, title, message, category, link_tab, related_id, is_read, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    args.recipientUserId ?? null,
    args.recipientRole,
    args.title,
    args.message,
    args.category,
    args.linkTab ?? null,
    args.relatedId ?? null,
    now
  );
  return id;
}

export function listNotificationsForUser(user: { id: string; role: UserRole }, limit = 40): NotificationDTO[] {
  const rows = db
    .prepare(
      `SELECT id, recipient_user_id, recipient_role, title, message, category, link_tab, related_id, is_read, created_at
       FROM notifications
       WHERE recipient_role = ? AND (recipient_user_id IS NULL OR recipient_user_id = ?)
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(user.role, user.id, limit) as Array<{
      id: string;
      recipient_user_id: string | null;
      recipient_role: UserRole;
      title: string;
      message: string;
      category: string;
      link_tab: string | null;
      related_id: string | null;
      is_read: number;
      created_at: string;
    }>;

  return rows.map((r) => ({
    id: r.id,
    recipientUserId: r.recipient_user_id,
    recipientRole: r.recipient_role,
    title: r.title,
    message: r.message,
    category: r.category,
    linkTab: r.link_tab,
    relatedId: r.related_id,
    isRead: r.is_read === 1,
    createdAt: r.created_at,
  }));
}

export function markNotificationRead(id: string, user: { id: string; role: UserRole }): boolean {
  const res = db
    .prepare(
      `UPDATE notifications
       SET is_read = 1
       WHERE id = ? AND recipient_role = ? AND (recipient_user_id IS NULL OR recipient_user_id = ?)`
    )
    .run(id, user.role, user.id);
  return res.changes > 0;
}

export function markAllNotificationsRead(user: { id: string; role: UserRole }): void {
  db.prepare(
    `UPDATE notifications
     SET is_read = 1
     WHERE recipient_role = ? AND (recipient_user_id IS NULL OR recipient_user_id = ?) AND is_read = 0`
  ).run(user.role, user.id);
}
