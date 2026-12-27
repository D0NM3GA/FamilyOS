import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import type { ServiceId } from "./settings";

/**
 * People's sign-ins are kept as "this provider's person number N". Another provider can hand out the
 * same numbers, so an admin who pointed the app at a server of their own could sign in as somebody
 * else and open their money jars, which admins can't see. So while anyone signs in with a provider,
 * the app only takes settings for that same one: the last provider the app ran with is remembered
 * (sealed, in ServerSecret), and the check is against that. The server's file isn't held to it:
 * whoever can edit it can already read everything.
 */
type Env = Record<string, string | undefined>;
const rowName = (id: ServiceId) => `provider:${id}`;

/** Which provider these settings are for: Microsoft's tenant, or the discovery address. */
function identity(id: ServiceId, env: Env): string {
  if (id === "microsoft") return (env.MICROSOFT_TENANT_ID ?? "").trim().toLowerCase();
  const address = (env.OIDC_DISCOVERY_URL ?? "").trim();
  return URL.canParse(address) ? new URL(address).href : address;
}

async function remembered(id: ServiceId): Promise<string | null> {
  const row = await prisma.serverSecret.findUnique({ where: { name: rowName(id) } });
  if (!row) return null;
  try {
    return decryptSecret({ encryptedValue: Buffer.from(row.encryptedValue), iv: Buffer.from(row.iv), authTag: Buffer.from(row.authTag) }, row.name);
  } catch {
    return null;
  }
}

export async function rememberProvider(id: ServiceId, env: Env): Promise<void> {
  const now = identity(id, env);
  if ((await remembered(id)) === now) return;
  const name = rowName(id);
  const sealed = encryptSecret(now, name);
  const data = { encryptedValue: new Uint8Array(sealed.encryptedValue), iv: new Uint8Array(sealed.iv), authTag: new Uint8Array(sealed.authTag) };
  await prisma.serverSecret.upsert({ where: { name }, create: { name, ...data }, update: data });
}

/** How many sign-ins the provider holds. */
export function signInsWith(id: ServiceId): Promise<number> {
  return prisma.account.count({ where: { providerId: id } });
}

/** Whether these settings may be saved: nobody signs in with the provider, or it's the same one. */
export async function sameProvider(id: ServiceId, values: Env): Promise<boolean> {
  if ((await signInsWith(id)) === 0) return true;
  return (await remembered(id)) === identity(id, values);
}
