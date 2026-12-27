import { cache } from "react";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { log } from "@/lib/observability/log";
import { appliedAtStart } from "./applied";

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

type Service = {
  label: string;
  keys: readonly string[];
  /** Never sent back to the page, not even to the admin who typed them. */
  secrets?: readonly string[];
  /** Read once, when the app starts (lib/integrations/at-start.ts), so a change waits for a restart. */
  atStart?: true;
};

export const SERVICES = {
  microsoft: {
    label: "Microsoft 365",
    keys: ["MICROSOFT_TENANT_ID", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
    secrets: ["MICROSOFT_CLIENT_SECRET"],
    atStart: true,
  },
  oidc: {
    label: "Another sign-in provider",
    keys: ["OIDC_NAME", "OIDC_DISCOVERY_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_SCOPES"],
    secrets: ["OIDC_CLIENT_SECRET"],
    atStart: true,
  },
  receipts: { label: "Receipt reading", keys: ["DOCINTEL_ENDPOINT"] },
  groceryOrders: { label: "Grocery order emails", keys: ["GROCERY_ORDER_SENDER", "GROCERY_ORDER_STORE"] },
  contact: { label: "Contact email", keys: ["CONTACT_EMAIL"] },
} as const satisfies Record<string, Service>;

export type ServiceId = keyof typeof SERVICES;
export type ServiceSource = "server" | "app" | "unreadable" | "none";
export type ServiceState = { source: ServiceSource; values: Record<string, string> };

export const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];
export const AT_START = SERVICE_IDS.filter((id) => "atStart" in SERVICES[id]);
export const secretsOf = (id: ServiceId): readonly string[] => (SERVICES[id] as Service).secrets ?? [];
export const isServiceId = (id: unknown): id is ServiceId => typeof id === "string" && Object.hasOwn(SERVICES, id);

const rowName = (id: ServiceId) => `integration:${id}`;

/**
 * The service's settings from the server's file, or null when it has none of them. Ones the app
 * itself put in process.env when it started aren't the file's.
 */
export function fromServer(id: ServiceId, env: Env): Record<string, string> | null {
  if (env === process.env && appliedAtStart(id)) return null;
  const set = (SERVICES[id].keys as readonly string[]).flatMap((k) => (env[k]?.trim() ? [[k, env[k].trim()] as const] : []));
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

/**
 * The server's settings with the ones stored in the app filled in. The sign-in ones aren't: those
 * are whatever the app started with, already in process.env.
 */
export async function loadServiceEnv(env: Env = process.env): Promise<Env> {
  const merged = { ...env };
  const services = await loadServices(env);
  for (const id of SERVICE_IDS) if (services[id].source === "app" && !AT_START.includes(id)) Object.assign(merged, services[id].values);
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
