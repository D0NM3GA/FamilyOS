"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { isSessionOwner, requireActiveProfile } from "@/lib/active-profile";
import { isAdmin } from "@/lib/authz";
import { NEW_WAY_IN_SECONDS } from "@/lib/fresh-sign-in";
import { checkService, keepSecrets } from "@/lib/integrations/check";
import { sameProvider } from "@/lib/integrations/provider-guard";
import { canRestart, restartSoon } from "@/lib/integrations/restart";
import { AT_START, forgetService, isServiceId, loadServices, SERVICES, storeService, type ServiceId } from "@/lib/integrations/settings";
import { prisma } from "@/lib/prisma";
import { signedInWithin } from "@/lib/session";
import { recordSignInEvent } from "@/lib/sign-in-events";
import { deliverSignInNotices, writeSignInNotices } from "@/lib/sign-in-notices";

export type IntegrationState = { error?: string; ok?: string };

const ON_SERVER = "This one is set in the server's settings file, which wins. Remove it there first to set it here.";

/**
 * An admin on their own sign-in, from the last 5 minutes (like an invite: these say which outside
 * services the app trusts).
 */
async function recentAdmin() {
  const profile = await requireActiveProfile();
  if (!isAdmin(profile) || !(await isSessionOwner(profile))) return { error: "Only an admin on their own sign-in can change integrations." };
  if (!(await signedInWithin(NEW_WAY_IN_SECONDS))) return { error: "It's been more than 5 minutes since you signed in. Reload this page and sign in again first." };
  return { profile };
}

/** The same, and a service the server's file doesn't already set. */
async function managing(id: unknown) {
  if (!isServiceId(id)) return { error: "Something went wrong. Try again." };
  const who = await recentAdmin();
  if ("error" in who) return { error: who.error };
  const { profile } = who;
  const current = (await loadServices())[id];
  if (current.source === "server") return { error: ON_SERVER };
  return { id, profile, current };
}

const NEEDS_PASSKEY = "At least one admin needs a passkey first (Settings → My passkeys, or an invite), so a wrong setting here can't lock everyone out.";
const OTHER_PROVIDER =
  "People here already sign in with a different one, and their sign-ins wouldn't carry over. Use the same one, or change it in the server's settings file.";

/** An admin who gets in without any provider, whatever happens to these settings. */
async function passkeyAdmin(householdId: string): Promise<boolean> {
  const n = await prisma.person.count({
    where: { householdId, isHouseholdMember: true, role: "ADMIN", entraAccessEndedAt: null, authUser: { is: { passkeys: { some: {} } } } },
  });
  return n > 0;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** The change, its log entry and every admin's notice together, or none of them. */
async function change(profile: { id: string; firstName: string; householdId: string }, id: ServiceId, removed: boolean, write: (tx: Tx) => Promise<unknown>) {
  const me = { id: profile.id, firstName: profile.firstName };
  const detail = `${SERVICES[id].label}${removed ? ", removed" : ""}`;
  const event = { householdId: profile.householdId, kind: "INTEGRATION_CHANGED" as const, actor: me, subject: me, detail };
  const notices = await prisma.$transaction(async (tx) => {
    await write(tx);
    await recordSignInEvent(tx, event);
    return writeSignInNotices(tx, event);
  });
  after(() => deliverSignInNotices(notices));
  for (const path of ["/settings/integrations", "/settings", "/settings/alerts", "/settings/sign-in"]) revalidatePath(path);
}

export async function saveIntegration(service: string, _prev: IntegrationState, formData: FormData): Promise<IntegrationState> {
  const m = await managing(service);
  if ("error" in m) return { error: m.error };
  const atStart = AT_START.includes(m.id);
  if (atStart && !(await passkeyAdmin(m.profile.householdId))) return { error: NEEDS_PASSKEY };
  const keys: readonly string[] = SERVICES[m.id].keys;
  const input = keepSecrets(m.id, Object.fromEntries(keys.map((k) => [k, String(formData.get(k) ?? "").slice(0, 300)])), m.current.values);
  const checked = await checkService(m.id, input);
  if (!checked.ok) return { error: checked.error };
  if (atStart && !(await sameProvider(m.id, checked.values))) return { error: OTHER_PROVIDER };
  if (m.current.source === "app" && keys.every((k) => m.current.values[k] === checked.values[k])) return { ok: "No change." };
  await change(m.profile, m.id, false, (tx) => storeService(tx, m.id, checked.values));
  if (atStart) return { ok: "Checked and saved. It starts working once the app restarts." };
  return { ok: m.id === "receipts" ? "Azure answered. Saved." : "Saved." };
}

export async function removeIntegration(service: string): Promise<IntegrationState> {
  const m = await managing(service);
  if ("error" in m) return { error: m.error };
  if (m.current.source === "none") return { ok: "It was already removed." };
  const atStart = AT_START.includes(m.id);
  if (atStart && !(await passkeyAdmin(m.profile.householdId))) return { error: NEEDS_PASSKEY };
  await change(m.profile, m.id, true, (tx) => forgetService(tx, m.id));
  return { ok: atStart ? "Removed. It stops working once the app restarts." : "Removed." };
}

/** "Restart now", after a sign-in setting changed: the page comes back by itself. */
export async function restartApp(): Promise<IntegrationState> {
  const who = await recentAdmin();
  if ("error" in who) return { error: who.error };
  if (!canRestart()) return { error: "Nothing here starts the app again by itself. Restart it on the server." };
  restartSoon();
  return { ok: "Restarting…" };
}
