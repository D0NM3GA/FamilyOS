"use server";

import { log } from "@/lib/observability/log";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getIP } from "better-auth/api";
import { auth } from "@/lib/auth";
import { getEntraRole, setActiveProfileCookie } from "@/lib/active-profile";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "@/lib/session";
import { syncServerZone } from "@/lib/household-zone";
import { createSetupToken, finishDetailsSchema, finishSetup, isSetUp, readFinishDetails, SetupError, setupDetailsSchema } from "@/lib/setup";
import { matchesSetupCode, readSetupCode, SETUP_CLAIM_COOKIE, SETUP_CLAIM_SECONDS, SETUP_CODE_NEEDED, setupClaimValue, setupGate } from "@/lib/security/setup-code";
import { allowSetupCodeTry } from "@/lib/setup-code-attempts";
import { canonicalizeTimeZone } from "@/lib/household-settings";
import { SETUP_PATH } from "@/lib/setup-checklist";

/**
 * Phase 40.1c: setting up a new install (lib/setup.ts has the two steps). These run before
 * anyone is signed in (the first) or right after setup's own sign-in (the second); both refuse
 * once a household exists, and both need the setup code's claim (lib/security/setup-code.ts).
 */

const readClaim = async () => (await cookies()).get(SETUP_CLAIM_COOKIE)?.value;

export type ClaimState = { error?: string };

/**
 * Step 0: checks the setup code and remembers it on this browser for an hour. The code itself is
 * never logged, sent back or put in an address.
 */
export async function claimSetup(_prev: ClaimState, formData: FormData): Promise<ClaimState> {
  if (await isSetUp()) redirect("/sign-in");
  // The address as Better Auth's own limits read it (lib/auth.ts), so both follow one setting.
  if (!(await allowSetupCodeTry(getIP(await headers(), auth.options)))) {
    log.warn("setup.code_limited");
    return { error: "Too many tries. Wait a minute, then try again." };
  }
  const state = await readSetupCode();
  // Closed since the page was opened: the page says what to do.
  if (!state) redirect("/setup");
  if (!matchesSetupCode(String(formData.get("code") ?? ""), state)) {
    log.warn("setup.code_refused");
    return { error: "That code isn't right. Check it against the server's screen; only the newest one works." };
  }
  (await cookies()).set(SETUP_CLAIM_COOKIE, setupClaimValue(state), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // Everywhere: the setup pages and Better Auth's routes (/api/auth) both check it.
    path: "/",
    maxAge: SETUP_CLAIM_SECONDS,
  });
  log.info("setup.code_accepted");
  redirect("/setup");
}

export type SetupState = { error?: string; token?: string };

/** Step 1: checks the form and hands back the single-use token for the first passkey. */
export async function startSetup(_prev: SetupState, formData: FormData): Promise<SetupState> {
  if (await isSetUp()) return { error: "This app is already set up. Sign in instead." };
  const parsed = setupDetailsSchema.safeParse({
    householdName: String(formData.get("householdName") ?? ""),
    firstName: String(formData.get("firstName") ?? ""),
    email: String(formData.get("email") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    return { token: await createSetupToken(parsed.data, await readClaim()) };
  } catch (err) {
    if (err instanceof SetupError) return { error: err.message };
    throw err;
  }
}

export type FinishState = { error?: string };

/**
 * Step 2: makes the household and the signed-in person its Admin. The details come from step 1
 * (kept for an hour) or, for a Microsoft setup or after that hour, from the form. A Microsoft
 * sign-in must have the Admin role in Entra, which stays the source of truth for its role.
 */
export async function completeSetup(_prev: FinishState, formData: FormData): Promise<FinishState> {
  const session = await getServerSession();
  if (!session) redirect("/setup");
  if (await isSetUp()) redirect("/profiles");
  const claim = await readClaim();
  if ((await setupGate(claim)) !== "claimed") return { error: SETUP_CODE_NEEDED };

  const microsoft = (await prisma.account.count({ where: { userId: session.user.id, providerId: "microsoft" } })) > 0;
  if (microsoft && (await getEntraRole(session.user.id)) !== "ADMIN") {
    return { error: "Your Microsoft account needs the Admin role for this app in Entra to set it up." };
  }

  const kept = await readFinishDetails(session.user.id);
  const parsed = kept
    ? { success: true as const, data: kept }
    : finishDetailsSchema.safeParse({ householdName: String(formData.get("householdName") ?? ""), firstName: String(formData.get("firstName") ?? "") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };

  let adminId: string;
  try {
    // Phase 45.2: the device's own zone, sent by the form; anything unrecognised is just left unset.
    const timezone = canonicalizeTimeZone(String(formData.get("timezone") ?? "").slice(0, 64));
    adminId = await finishSetup({ id: session.user.id, email: session.user.email ?? null }, parsed.data, timezone, claim);
    // Phase 49: from here on the server keeps the household's time.
    await syncServerZone();
  } catch (err) {
    if (err instanceof SetupError) return { error: err.message };
    throw err;
  }
  // Fixed text only: no household or person names in logs.
  log.info("setup.done");
  (await cookies()).delete(SETUP_CLAIM_COOKIE);
  // Phase 45.4: straight into the guided setup, as the new admin (they just signed in, so their
  // own tile needs no PIN): no stop at the profile picker.
  await setActiveProfileCookie(adminId);
  redirect(SETUP_PATH);
}
