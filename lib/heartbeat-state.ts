/**
 * Phase 61: the background jobs and where a heartbeat stands, pure (no database), for Data's
 * System card and (Phase 67b) the admins' system reminder. lib/heartbeat.ts re-exports these.
 */

export type JobName = "zone" | "keys" | "money" | "purges" | "entra" | "outlook" | "cleanup" | "reminders";

/** The jobs in the order they run, with how the System card names them. */
export const JOBS: { name: JobName; label: string }[] = [
  { name: "zone", label: "Household clock" },
  { name: "keys", label: "Encryption key check" },
  { name: "money", label: "Money syncs and alerts" },
  { name: "purges", label: "Expired sign-in links and invites" },
  { name: "entra", label: "Microsoft access check" },
  { name: "outlook", label: "Outlook calendar copy" },
  { name: "cleanup", label: "Tidying old sessions and notifications" },
  { name: "reminders", label: "Reminders" },
];

/** The host's nightly backup writes this row itself (scripts/backup-prod.sh). */
export const BACKUP_HEARTBEAT = "backup";

/**
 * After Phase 70: the server's certificate jobs write these (scripts/heartbeat.sh), judged by the
 * certificate itself: failing once under a quarter of its lifetime is left without a renewal.
 */
export const HOME_CERT = { name: "home-certificate", label: "The https certificate" };
export const BREAK_GLASS_CERT = { name: "break-glass-certificate", label: "The emergency entrance's certificate" };

/**
 * The certificate this server depends on, or null: a row from before the family changed how it
 * reaches the app isn't late, it's history. With a reverse proxy, the certificate is the proxy's.
 */
export function watchedCertificate(env: Record<string, string | undefined> = process.env): { name: string; label: string } | null {
  if (env.ACCESS_MODE?.trim() === "home") return HOME_CERT;
  if (env.CF_ACCESS_AUD?.trim() && env.BREAK_GLASS_LAN_IP?.trim()) return BREAK_GLASS_CERT;
  return null;
}

export type HeartbeatRow = { name: string; lastOkAt: Date | null; lastErrorAt: Date | null; lastError: string | null; detail: string | null };
export type HeartbeatState = "ok" | "late" | "failing" | "never";

/** A job is late after three missed ticks (30 minutes each); the nightly backup after 36 hours. */
export const JOB_LATE_MS = 3 * 30 * 60_000 + 5 * 60_000;
export const BACKUP_LATE_MS = 36 * 60 * 60_000;
/** The break-glass certificate's job is weekly, the home one's daily: a missed week and a bit. */
export const CERT_LATE_MS = 9 * 24 * 60 * 60_000;

/** Where a heartbeat stands. Pure. */
export function heartbeatState(row: HeartbeatRow | undefined, lateAfterMs: number, now: Date = new Date()): HeartbeatState {
  if (!row || (!row.lastOkAt && !row.lastErrorAt)) return "never";
  if (row.lastErrorAt && (!row.lastOkAt || row.lastErrorAt > row.lastOkAt)) return "failing";
  if (!row.lastOkAt || now.getTime() - row.lastOkAt.getTime() > lateAfterMs) return "late";
  return "ok";
}
