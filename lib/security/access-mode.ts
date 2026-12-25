import { isIP } from "node:net";
import { productionAppUrlProblem } from "./app-url";
import { accessConfigFrom, type AccessConfig } from "./cf-access";

/**
 * How people reach the app, and so what proxy.ts checks on every request. One setting,
 * ACCESS_MODE, says it on purpose:
 *
 * - `cloudflare`: through Cloudflare Access. Every request needs its signed token (cf-access.ts).
 * - `home` or `proxy`: without Cloudflare. A request must name the app's own address
 *   (BETTER_AUTH_URL) in its Host header, which stops DNS rebinding: a web page elsewhere that
 *   points its own hostname at this server, to have a browser at home read the app for it.
 *
 * Unset, both CF_ACCESS_* values mean `cloudflare` (installs older than the setting), and
 * CF_ACCESS_DISABLED=1 with neither means `proxy` (its old name). Everything else is closed: a
 * lost, misspelled or contradictory setting never opens the app.
 */
export type Access =
  | { kind: "cloudflare"; config: AccessConfig }
  | { kind: "direct"; mode: "home" | "proxy"; appUrl: URL; fromOldSetting: boolean }
  /** Development and tests without Cloudflare: no check. Never in production. */
  | { kind: "development" }
  | { kind: "closed"; problem: string };

type Env = Record<string, string | undefined>;

const closed = (problem: string): Access => ({ kind: "closed", problem });
const isSet = (value: string | undefined) => Boolean(value?.trim());

/** Never throws: anything wrong is `closed`, with the reason for the log. */
export function accessFrom(env: Env): Access {
  let config: AccessConfig | null;
  try {
    config = accessConfigFrom(env);
  } catch (err) {
    return closed(err instanceof Error ? err.message : "The Cloudflare Access settings are wrong.");
  }

  // Only a server that says it's for development or tests skips ACCESS_MODE; any other value of
  // NODE_ENV, or none, gets production's rules.
  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") return config ? { kind: "cloudflare", config } : { kind: "development" };

  const mode = env.ACCESS_MODE?.trim() ?? "";
  const anyCloudflare = isSet(env.CF_ACCESS_TEAM_DOMAIN) || isSet(env.CF_ACCESS_AUD);
  switch (mode) {
    case "cloudflare":
      return config ? { kind: "cloudflare", config } : closed("ACCESS_MODE is cloudflare, but CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD aren't both set.");
    case "home":
    case "proxy":
      if (anyCloudflare) return closed(`ACCESS_MODE is ${mode}, but CF_ACCESS_TEAM_DOMAIN or CF_ACCESS_AUD is set. Empty both, or set ACCESS_MODE=cloudflare.`);
      return direct(env, mode, false);
    case "":
      if (config) return { kind: "cloudflare", config };
      if (anyCloudflare) return closed("Only one of CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD is set. Set both.");
      if (env.CF_ACCESS_DISABLED === "1") return direct(env, "proxy", true);
      return closed("ACCESS_MODE isn't set, and neither are CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD. Set ACCESS_MODE=cloudflare with both, or ACCESS_MODE=home or proxy to run without Cloudflare Access.");
    default:
      return closed("ACCESS_MODE isn't a value the app knows. Set it to cloudflare, home or proxy.");
  }
}

function direct(env: Env, mode: "home" | "proxy", fromOldSetting: boolean): Access {
  // The Host check has nothing to compare with unless the app's address is a real one.
  const problem = productionAppUrlProblem({ BETTER_AUTH_URL: env.BETTER_AUTH_URL, NODE_ENV: "production" });
  if (problem) return closed(problem);
  return { kind: "direct", mode, appUrl: new URL(env.BETTER_AUTH_URL!.trim()), fromOldSetting };
}

/**
 * Whether a Host header is the app's own address. An exact match, letter case and the scheme's
 * default port aside. Never pass X-Forwarded-Host: whoever sends a request can write it.
 */
export function isAppHost(host: string | null | undefined, appUrl: URL): boolean {
  if (!host) return false;
  const defaultPort = appUrl.protocol === "https:" ? ":443" : ":80";
  const given = host.toLowerCase();
  return given === appUrl.host || (appUrl.port === "" && given === `${appUrl.host}${defaultPort}`);
}

const trustedProxiesFrom = (env: Env) => (env.TRUSTED_PROXIES ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * Where Better Auth reads a visitor's address, for its sign-in limits and the sign-in history.
 * CF-Connecting-IP only behind Cloudflare Access, where Cloudflare sets it: anywhere else the
 * visitor could write it, and a new address on each try would dodge the limits. Otherwise
 * X-Forwarded-For, read from the right past the proxies TRUSTED_PROXIES names.
 */
export function clientAddressOptions(access: Access, env: Env): { ipAddressHeaders: string[]; trustedProxies?: string[] } {
  if (access.kind === "cloudflare") return { ipAddressHeaders: ["cf-connecting-ip"] };
  return { ipAddressHeaders: ["x-forwarded-for"], trustedProxies: trustedProxiesFrom(env) };
}

/** An IP address or address/prefix. /0 is out: with every address a proxy, no visitor has one. */
function isProxyEntry(entry: string): boolean {
  const [address, prefix, ...rest] = entry.split("/");
  const version = address.includes("%") ? 0 : isIP(address);
  if (!version || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d+$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (version === 4 ? 32 : 128);
}

/**
 * What's wrong with TRUSTED_PROXIES when X-Forwarded-For is read, or null. Better Auth (1.7.30,
 * getIPFromHeader) drops entries it can't read; with none left it believes the header only when
 * it holds exactly one address. Every visitor it can't tell apart shares one limit, so one person
 * failing to sign in would block everyone else.
 */
export function clientAddressProblem(access: Access, env: Env): string | null {
  if (access.kind !== "direct") return null;
  const entries = trustedProxiesFrom(env);
  const shared = "Visitors whose address can't be read share one sign-in limit, so one of them can block the rest.";
  if (entries.length === 0) return `TRUSTED_PROXIES is empty: X-Forwarded-For is read only when it holds one address. Set it to the reverse proxy's address. ${shared}`;
  const bad = entries.filter((entry) => !isProxyEntry(entry)).length;
  if (bad > 0) return `TRUSTED_PROXIES has ${bad} of ${entries.length} entries that aren't an IP address or a range such as 10.0.0.0/24. ${shared}`;
  return null;
}

export type StartLine = { level: "info" | "warn" | "error"; event: string; fields: Record<string, string> };

/** What the log says about access when the server starts (instrumentation.ts). */
export function accessStartLines(access: Access, env: Env): StartLine[] {
  switch (access.kind) {
    case "development":
      return [];
    case "closed":
      return [{ level: "error", event: "access.misconfigured", fields: { problem: access.problem, effect: "Every request but the health check gets a 503 until it's fixed." } }];
    case "cloudflare":
      return [{ level: "info", event: "access.on", fields: { mode: "cloudflare", note: "Only requests through Cloudflare Access are let in." } }];
    case "direct": {
      const lines: StartLine[] = [
        { level: "info", event: "access.on", fields: { mode: access.mode, note: "No Cloudflare Access: requests for the app's own address reach its sign-in." } },
      ];
      if (access.fromOldSetting) lines.push({ level: "warn", event: "access.old_setting", fields: { note: "CF_ACCESS_DISABLED=1 is the old name of ACCESS_MODE=proxy. Set ACCESS_MODE=proxy and remove it." } });
      const problem = clientAddressProblem(access, env);
      if (problem) lines.push({ level: "warn", event: "access.client_address", fields: { problem } });
      return lines;
    }
  }
}
