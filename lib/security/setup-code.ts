import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { currentAuthSecret } from "@/lib/auth-secret";

/**
 * The one-time setup code (docs/BUILD.md "the setup code"): what someone must type before they can
 * claim a new install, so being first to open the address isn't enough. The app never makes one.
 * `sudo familyos setup-code` (scripts/setup-code.sh) makes it on the server, shows it on the
 * terminal, and writes a state file, mounted read-only into the app, that holds only an id, the
 * code's SHA-256 and when it starts and ends.
 *
 * Typing the right code sets a signed cookie, the claim, bound to that id for an hour. Every way
 * into setup asks `hasSetupClaim`, and lib/setup.ts asks once more inside its lock. The file is
 * read each time, never cached: a new code ends every claim made with the one before at once.
 *
 * With no file, or one that's expired or malformed, setup is closed. Only a server that isn't a
 * production one (`npm run dev`, the unit tests) goes without; there is no setting for it.
 */

export const SETUP_CODE_COMMAND = "sudo familyos setup-code";
export const SETUP_CODE_MAX_MS = 24 * 60 * 60 * 1000;
export const SETUP_CLAIM_COOKIE = "setup_claim";
export const SETUP_CLAIM_SECONDS = 60 * 60;
export const SETUP_CODE_NEEDED = "Enter the setup code first: reload this page to type it.";

/** scripts/setup-code.sh uses the same 32 symbols: no 0 or O, no 1 or I. */
const CODE = /^[A-HJ-NP-Z2-9]{12}$/;
const ID = /^sc-[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export type SetupCodeState = { id: string; hash: string; createdAt: Date; expiresAt: Date };

/** Next writes NODE_ENV into a production build, so a built server can't be started without this. */
export function setupCodeRequired(): boolean {
  return process.env.NODE_ENV === "production";
}

export function parseSetupCode(text: string, now: number): SetupCodeState | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (typeof raw.id !== "string" || !ID.test(raw.id)) return null;
    if (typeof raw.hash !== "string" || !SHA256.test(raw.hash)) return null;
    if (typeof raw.createdAt !== "string" || typeof raw.expiresAt !== "string") return null;
    const createdAt = new Date(raw.createdAt);
    const expiresAt = new Date(raw.expiresAt);
    if (Number.isNaN(createdAt.getTime()) || Number.isNaN(expiresAt.getTime())) return null;
    // Never longer than 24 hours, whatever the file says, and only while it lasts.
    if (expiresAt.getTime() - createdAt.getTime() > SETUP_CODE_MAX_MS) return null;
    if (createdAt.getTime() > now + 60_000 || expiresAt.getTime() <= now) return null;
    return { id: raw.id, hash: raw.hash, createdAt, expiresAt };
  } catch {
    return null;
  }
}

/** The code in force right now, read from the file every time, or null (setup is closed). */
export async function readSetupCode(now = Date.now()): Promise<SetupCodeState | null> {
  // process.getBuiltinModule, not an import: see lib/security/break-glass.ts.
  const { readFile } = process.getBuiltinModule("node:fs/promises");
  const path = process.env.SETUP_CODE_STATE?.trim() || "/run/familyos/setup-code/state.json";
  return readFile(path, "utf8").then(
    (text) => parseSetupCode(text, now),
    () => null,
  );
}

/** What was typed, as it was made: capitals, without spaces or dashes. Null when it can't be a code. */
export function normalizeSetupCode(typed: string): string | null {
  if (typed.length > 100) return null;
  const code = typed.replace(/[\s\p{Pd}]/gu, "").toUpperCase();
  return CODE.test(code) ? code : null;
}

export function matchesSetupCode(typed: string, state: SetupCodeState): boolean {
  const code = normalizeSetupCode(typed);
  if (!code) return false;
  return timingSafeEqual(createHash("sha256").update(code).digest(), Buffer.from(state.hash, "hex"));
}

function sign(payload: string): string {
  const secret = currentAuthSecret();
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set; the setup cookie can't be signed.");
  const key = createHmac("sha256", secret).update("familyos-setup-claim-v1").digest();
  return createHmac("sha256", key).update(payload).digest("base64url");
}

/** The claim cookie's value: the code's id, when the claim ends, and a signature over both. */
export function setupClaimValue(state: SetupCodeState, now = Date.now()): string {
  const payload = `${state.id}.${now + SETUP_CLAIM_SECONDS * 1000}`;
  return `${payload}.${sign(payload)}`;
}

/** The id in a claim cookie, if we signed it and its hour isn't up. */
function claimedId(value: string | null | undefined, now: number): string | null {
  if (!value || value.length > 200) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [id, ends, signature] = parts;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(`${id}.${ends}`));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return Number(ends) > now ? id : null;
}

/**
 * Where a browser stands: `closed` (no code in force: one has to be made on the server), `code`
 * (there's one to type) or `claimed` (it typed the code in force, or this server doesn't ask).
 */
export async function setupGate(claim: string | null | undefined, now = Date.now()): Promise<"closed" | "code" | "claimed"> {
  if (!setupCodeRequired()) return "claimed";
  const state = await readSetupCode(now);
  if (!state) return "closed";
  return claimedId(claim, now) === state.id ? "claimed" : "code";
}

export async function hasSetupClaim(claim: string | null | undefined): Promise<boolean> {
  return (await setupGate(claim)) === "claimed";
}
