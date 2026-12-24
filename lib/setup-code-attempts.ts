import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { log } from "@/lib/observability/log";

/**
 * How often one address may try a setup code: 10 times a minute, kept in the database beside
 * Better Auth's own limits (the rate_limit table) so a restart doesn't reset it. Per address only,
 * with no limit across all of them, which a stranger could use up to keep the owner out.
 *
 * For the same reason a request whose address can't be told isn't limited: those would all share
 * one count. The code itself is what stops guessing (12 of 32 symbols, 2^60 codes, for a day).
 */
export const SETUP_CODE_TRIES = 10;
const WINDOW_MS = 60_000;
const PREFIX = "setup-code|";

let warnedAt = 0;

/** Counts one try; false when this address has had its tries for the minute. */
export async function allowSetupCodeTry(address: string | null, now = Date.now()): Promise<boolean> {
  if (!address) {
    if (now - warnedAt > WINDOW_MS) {
      warnedAt = now;
      log.warn("setup.code_no_address", { note: "Setup code tries can't be limited: the client's address is unknown. Check TRUSTED_PROXIES." });
    }
    return true;
  }
  const windowStart = BigInt(now - WINDOW_MS);
  await prisma.rateLimit.deleteMany({ where: { key: { startsWith: PREFIX }, lastRequest: { lte: windowStart } } });
  // One statement, so tries sent at the same moment are each counted. lastRequest is when the
  // minute began, not the last try: trying again too soon doesn't make the wait longer.
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limit (id, key, count, "lastRequest") VALUES (${randomUUID()}, ${PREFIX + address}, 1, ${BigInt(now)})
    ON CONFLICT (key) DO UPDATE SET count = LEAST(rate_limit.count + 1, 1000000)
    RETURNING count`;
  return rows[0].count <= SETUP_CODE_TRIES;
}
