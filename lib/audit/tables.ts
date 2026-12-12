/**
 * The change record's coverage (owner's call, 2026-12: every change anywhere has a record).
 * Every table gets the `record_change` trigger (prisma/migrations/20261212120000_change_record)
 * except these, which are the app's own housekeeping, not anyone's data. A new table either
 * calls `attach_change_record` in its migration or is added here with the reason;
 * lib/audit/change-record.db.test.ts fails until one of the two is true.
 */
export const UNRECORDED_TABLES: Record<string, string> = {
  _prisma_migrations: "Prisma's own list of applied migrations.",
  change_record: "The record itself.",
  session: "Sign-in sessions: refreshed on every visit. Sign-ins and sign-outs are in sign_in_event.",
  verification: "Better Auth's short-lived sign-in challenges.",
  rate_limit: "Counters for the sign-in rate limit.",
  system_heartbeat: "When each background job last ran.",
  reminder_sent: "Which reminders already went out, so none goes twice.",
  fin_alert_sent: "Which money alerts already went out.",
  jar_chat_alert_sent: "Which Teams alerts a jar's chat already got.",
  outlook_event: "A copy of events read from Outlook, replaced on every sync.",
  calendar_event_link: "Which Outlook event the app made for which item, for the next sync.",
  school_feed_event: "A copy of a school calendar feed, replaced on every sync.",
};

/** Columns that only ever show as "(hidden)" in the record: secrets, keys and photos. */
export const HIDDEN_COLUMNS: Record<string, string[]> = {
  person: ["pinHash", "photo"],
  account: ["accessToken", "refreshToken", "idToken", "password"],
  invite: ["tokenHash"],
  passkey: ["publicKey"],
  push_subscription: ["endpoint", "p256dh", "auth"],
  jar_connection: ["encryptedValue"],
  school_feed: ["encryptedValue"],
  server_secret: ["encryptedValue"],
  privacy_charge: ["token", "cardToken"],
};
