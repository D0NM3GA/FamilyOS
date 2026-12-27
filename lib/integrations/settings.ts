import { cache } from "react";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { log } from "@/lib/observability/log";

/**
 * Settings → Integrations: an outside service's settings, kept in the database so nobody has to
 * edit the server's settings file. Each service is one ServerSecret row, encrypted with
 * INTEGRATION_ENCRYPTION_KEY, holding the same names the settings file uses.
 *
 * The server's file wins, a whole service at a time (the owner's call, 2026-12-26): when it has any
 * of a service's settings, the stored ones are ignored, so a half-filled file never mixes with
 * them and a bad setting can always be overruled from the server.
 */

type Env = Record<string, string | undefined>;

export const SERVICES = {
  receipts: { label: "Receipt reading", keys: ["DOCINTEL_ENDPOINT"] },
  groceryOrders: { label: "Grocery order emails", keys: ["GROCERY_ORDER_SENDER", "GROCERY_ORDER_STORE"] },
  contact: { label: "Contact email", keys: ["CONTACT_EMAIL"] },
} as const;

export type ServiceId = keyof typeof SERVICES;
export type ServiceSource = "server" | "app" | "unreadable" | "none";
export type ServiceState = { source: ServiceSource; values: Record<string, string> };

export const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];
export const isServiceId = (id: unknown): id is ServiceId => typeof id === "string" && Object.hasOwn(SERVICES, id);

const rowName = (id: ServiceId) => `integration:${id}`;

/** The service's settings from the server's file, or null when it has none of them. Pure. */
export function fromServer(id: ServiceId, env: Env): Record<string, string> | null {
  const set = SERVICES[id].keys.flatMap((k) => (env[k]?.trim() ? [[k, env[k].trim()] as const] : []));
  return set.length ? Object.fromEntries(set) : null;
}

type Row = { name: string; encryptedValue: Uint8Array; iv: Uint8Array; authTag: Uint8Array };

/** A stored row's settings: only the service's own names. Null when no key opens it. */
function open(id: ServiceId, row: Row): Record<string, string> | null {
  try {
    const sealed = { encryptedValue: Buffer.from(row.encryptedValue), iv: Buffer.from(row.iv), authTag: Buffer.from(row.authTag) };
    const stored = JSON.parse(decryptSecret(sealed, row.name)) as Record<string, unknown>;
    const values: Record<string, string> = {};
    for (const k of SERVICES[id].keys) {
      if (typeof stored[k] !== "string") return null;
      values[k] = stored[k];
    }
    return values;
  } catch {
    return null;
  }
}

/** Every service's settings and where they come from. */
export async function loadServices(env: Env = process.env): Promise<Record<ServiceId, ServiceState>> {
  const wanted = SERVICE_IDS.filter((id) => !fromServer(id, env));
  const rows = wanted.length ? await prisma.serverSecret.findMany({ where: { name: { in: wanted.map(rowName) } } }) : [];
  const state = (id: ServiceId): ServiceState => {
    const server = fromServer(id, env);
    if (server) return { source: "server", values: server };
    const row = rows.find((r) => r.name === rowName(id));
    if (!row) return { source: "none", values: {} };
    const values = open(id, row);
    if (values) return { source: "app", values };
    // The service stays off until an admin saves it again; the page says so.
    log.warn("integrations.unreadable", { service: id });
    return { source: "unreadable", values: {} };
  };
  return Object.fromEntries(SERVICE_IDS.map((id) => [id, state(id)])) as Record<ServiceId, ServiceState>;
}

/** The server's settings with the ones stored in the app filled in. */
export async function loadServiceEnv(env: Env = process.env): Promise<Env> {
  const merged = { ...env };
  for (const s of Object.values(await loadServices(env))) if (s.source === "app") Object.assign(merged, s.values);
  return merged;
}

/** The same, read once per page: a list can ask for every line. */
export const serviceEnv = cache(() => loadServiceEnv());

export async function storeService(tx: Prisma.TransactionClient, id: ServiceId, values: Record<string, string>): Promise<void> {
  const name = rowName(id);
  const sealed = encryptSecret(JSON.stringify(Object.fromEntries(SERVICES[id].keys.map((k) => [k, values[k] ?? ""]))), name);
  const data = { encryptedValue: new Uint8Array(sealed.encryptedValue), iv: new Uint8Array(sealed.iv), authTag: new Uint8Array(sealed.authTag) };
  await tx.serverSecret.upsert({ where: { name }, create: { name, ...data }, update: data });
}

/** Whether there was anything to remove. */
export async function forgetService(tx: Prisma.TransactionClient, id: ServiceId): Promise<boolean> {
  const { count } = await tx.serverSecret.deleteMany({ where: { name: rowName(id) } });
  return count > 0;
}
