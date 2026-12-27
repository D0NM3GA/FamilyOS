"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { isSessionOwner, requireActiveProfile } from "@/lib/active-profile";
import { isAdmin } from "@/lib/authz";
import { NEW_WAY_IN_SECONDS } from "@/lib/fresh-sign-in";
import { checkService } from "@/lib/integrations/check";
import { forgetService, isServiceId, loadServices, SERVICES, storeService, type ServiceId } from "@/lib/integrations/settings";
import { prisma } from "@/lib/prisma";
import { signedInWithin } from "@/lib/session";
import { recordSignInEvent } from "@/lib/sign-in-events";
import { deliverSignInNotices, writeSignInNotices } from "@/lib/sign-in-notices";

export type IntegrationState = { error?: string; ok?: string };

const ON_SERVER = "This one is set in the server's settings file, which wins. Remove it there first to set it here.";

/**
 * An admin on their own sign-in, from the last 5 minutes (like an invite: these say which outside
 * services the app trusts), and a service the server's file doesn't already set.
 */
async function managing(id: unknown) {
  if (!isServiceId(id)) return { error: "Something went wrong. Try again." };
  const profile = await requireActiveProfile();
  if (!isAdmin(profile) || !(await isSessionOwner(profile))) return { error: "Only an admin on their own sign-in can change integrations." };
  if (!(await signedInWithin(NEW_WAY_IN_SECONDS))) return { error: "It's been more than 5 minutes since you signed in. Reload this page and sign in again first." };
  const current = (await loadServices())[id];
  if (current.source === "server") return { error: ON_SERVER };
  return { id, profile, current };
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
  const input = Object.fromEntries(SERVICES[m.id].keys.map((k) => [k, String(formData.get(k) ?? "").slice(0, 300)]));
  const checked = await checkService(m.id, input);
  if (!checked.ok) return { error: checked.error };
  if (m.current.source === "app" && SERVICES[m.id].keys.every((k) => m.current.values[k] === checked.values[k])) return { ok: "No change." };
  await change(m.profile, m.id, false, (tx) => storeService(tx, m.id, checked.values));
  return { ok: m.id === "receipts" ? "Azure answered. Saved." : "Saved." };
}

export async function removeIntegration(service: string): Promise<IntegrationState> {
  const m = await managing(service);
  if ("error" in m) return { error: m.error };
  if (m.current.source === "none") return { ok: "It was already removed." };
  await change(m.profile, m.id, true, (tx) => forgetService(tx, m.id));
  return { ok: "Removed." };
}
