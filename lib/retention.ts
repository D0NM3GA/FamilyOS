import { prisma } from "@/lib/prisma";

/**
 * Phase 61: tidying tables that otherwise only grow, on the background tick. Only what nobody
 * reads any more: sign-in sessions expired more than a day ago (a session past its expiry is
 * refused anyway; the day leaves Better Auth's own checks room), and notifications read more
 * than 90 days ago (the page shows the latest 100), and (Phase 67b) unread ones older than 180
 * days, which nobody is going to read now. Sign-in events go after 90 days (the owner's call):
 * each one is also a log line (lib/sign-in-events.ts), so a log server keeps the long record.
 * Left alone on purpose: rate-limit rows (Better Auth prunes them), sign-in challenges and
 * invites (lib/setup.ts, lib/invites.ts purge those), and change history.
 */

export const SESSION_GRACE_MS = 24 * 60 * 60_000;
export const READ_NOTIFICATION_DAYS = 90;
export const UNREAD_NOTIFICATION_DAYS = 180;
export const SIGN_IN_EVENT_DAYS = 90;
const BATCH = 1000;
/** At most this many batches per table per tick: a backlog clears over a few ticks, never in one long one. */
const MAX_BATCHES = 20;

export function cutoffs(now: Date = new Date()) {
  return {
    sessionsExpiredBefore: new Date(now.getTime() - SESSION_GRACE_MS),
    notificationsReadBefore: new Date(now.getTime() - READ_NOTIFICATION_DAYS * 24 * 60 * 60_000),
    notificationsUnreadBefore: new Date(now.getTime() - UNREAD_NOTIFICATION_DAYS * 24 * 60 * 60_000),
    signInEventsBefore: new Date(now.getTime() - SIGN_IN_EVENT_DAYS * 24 * 60 * 60_000),
  };
}

async function inBatches(find: () => Promise<{ id: string }[]>, remove: (ids: string[]) => Promise<{ count: number }>): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const ids = (await find()).map((r) => r.id);
    if (ids.length === 0) break;
    total += (await remove(ids)).count;
    if (ids.length < BATCH) break;
  }
  return total;
}

export async function runCleanup(now: Date = new Date()): Promise<{ sessions: number; notifications: number; signInEvents: number }> {
  const c = cutoffs(now);
  const sessions = await inBatches(
    () => prisma.session.findMany({ where: { expiresAt: { lt: c.sessionsExpiredBefore } }, select: { id: true }, take: BATCH }),
    (ids) => prisma.session.deleteMany({ where: { id: { in: ids }, expiresAt: { lt: c.sessionsExpiredBefore } } }),
  );
  const stale = { OR: [{ readAt: { lt: c.notificationsReadBefore } }, { readAt: null, createdAt: { lt: c.notificationsUnreadBefore } }] };
  const notifications = await inBatches(
    () => prisma.notification.findMany({ where: stale, select: { id: true }, take: BATCH }),
    (ids) => prisma.notification.deleteMany({ where: { id: { in: ids }, ...stale } }),
  );
  const old = { createdAt: { lt: c.signInEventsBefore } };
  const signInEvents = await inBatches(
    () => prisma.signInEvent.findMany({ where: old, select: { id: true }, take: BATCH }),
    (ids) => prisma.signInEvent.deleteMany({ where: { id: { in: ids }, ...old } }),
  );
  return { sessions, notifications, signInEvents };
}
