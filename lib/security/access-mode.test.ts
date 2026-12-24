import { findInvalidTrustedProxies, getIP } from "@better-auth/core/utils/ip";
import { describe, expect, test } from "vitest";
import { logLine } from "@/lib/observability/log";
import { accessFrom, accessStartLines, clientAddressOptions, clientAddressProblem, isAppHost } from "./access-mode";

const TEAM = { CF_ACCESS_TEAM_DOMAIN: "parkers.cloudflareaccess.com" };
const AUD = { CF_ACCESS_AUD: "aud-tag-123" };
const BOTH = { ...TEAM, ...AUD };
const PRODUCTION = { NODE_ENV: "production", BETTER_AUTH_URL: "https://family.example.com" };
/** `cloudflare`, `home`, `proxy`, `development` or `closed`, for a production server with these settings. */
function result(env: Record<string, string | undefined>) {
  const access = accessFrom({ ...PRODUCTION, ...env });
  return access.kind === "direct" ? access.mode : access.kind;
}

describe("ACCESS_MODE in production", () => {
  test.each([
    ["cloudflare with both values", { ACCESS_MODE: "cloudflare", ...BOTH }, "cloudflare"],
    ["cloudflare with neither", { ACCESS_MODE: "cloudflare" }, "closed"],
    ["cloudflare with only the team", { ACCESS_MODE: "cloudflare", ...TEAM }, "closed"],
    ["cloudflare with only the audience", { ACCESS_MODE: "cloudflare", ...AUD }, "closed"],
    ["cloudflare with neither and the old switch", { ACCESS_MODE: "cloudflare", CF_ACCESS_DISABLED: "1" }, "closed"],
    ["home with none", { ACCESS_MODE: "home" }, "home"],
    ["proxy with none", { ACCESS_MODE: "proxy" }, "proxy"],
    ["home with both", { ACCESS_MODE: "home", ...BOTH }, "closed"],
    ["home with one", { ACCESS_MODE: "home", ...TEAM }, "closed"],
    ["proxy with both", { ACCESS_MODE: "proxy", ...BOTH }, "closed"],
    ["proxy with one", { ACCESS_MODE: "proxy", ...AUD }, "closed"],
    ["proxy with a team that's only a scheme", { ACCESS_MODE: "proxy", CF_ACCESS_TEAM_DOMAIN: "https://" }, "closed"],
    ["unset with both (installs older than the setting)", BOTH, "cloudflare"],
    ["unset with both and the old switch", { ...BOTH, CF_ACCESS_DISABLED: "1" }, "cloudflare"],
    ["unset with only the team", TEAM, "closed"],
    ["unset with only the audience", AUD, "closed"],
    ["unset with only one and the old switch", { ...TEAM, CF_ACCESS_DISABLED: "1" }, "closed"],
    ["unset with none and the old switch", { CF_ACCESS_DISABLED: "1" }, "proxy"],
    ["unset with none and another value in the old switch", { CF_ACCESS_DISABLED: "true" }, "closed"],
    ["unset with none", {}, "closed"],
    ["empty counts as unset", { ACCESS_MODE: "", CF_ACCESS_TEAM_DOMAIN: "", CF_ACCESS_AUD: " ", CF_ACCESS_DISABLED: "" }, "closed"],
    ["spaces around the value", { ACCESS_MODE: " proxy " }, "proxy"],
    ["a malformed team domain", { CF_ACCESS_TEAM_DOMAIN: "evil.example", ...AUD }, "closed"],
  ])("%s", (_name, env, expected) => {
    expect(result(env)).toBe(expected);
  });

  test.each(["cloudfare", "Cloudflare", "HOME", "none", "off", "0", "development", "home,proxy", "constructor"])("an unknown value (%s) is closed, whatever else is set", (ACCESS_MODE) => {
    expect(result({ ACCESS_MODE })).toBe("closed");
    expect(result({ ACCESS_MODE, ...BOTH })).toBe("closed");
    expect(result({ ACCESS_MODE, CF_ACCESS_DISABLED: "1" })).toBe("closed");
  });

  test("home and proxy need the app's own address", () => {
    expect(result({ ACCESS_MODE: "proxy", BETTER_AUTH_URL: undefined })).toBe("closed");
    expect(result({ ACCESS_MODE: "home", BETTER_AUTH_URL: "family.example.com" })).toBe("closed");
    expect(result({ ACCESS_MODE: "home", BETTER_AUTH_URL: "http://family.example.com" })).toBe("closed");
    expect(result({ ACCESS_MODE: "proxy", BETTER_AUTH_URL: "http://localhost:3100" })).toBe("proxy");
  });

  test("only development and tests skip it", () => {
    expect(accessFrom({ NODE_ENV: "development" }).kind).toBe("development");
    expect(accessFrom({ NODE_ENV: "development", ...TEAM }).kind).toBe("development");
    expect(accessFrom({ NODE_ENV: "development", ...BOTH }).kind).toBe("cloudflare");
    expect(accessFrom({ NODE_ENV: "development", CF_ACCESS_TEAM_DOMAIN: "evil.example", ...AUD }).kind).toBe("closed");
    expect(accessFrom({}).kind).toBe("closed");
    expect(accessFrom({ NODE_ENV: "staging" }).kind).toBe("closed");
    // A build marker left in a server's settings opens nothing.
    expect(result({ NEXT_PHASE: "phase-production-build" })).toBe("closed");
  });
});

describe("the Host check", () => {
  const app = new URL("https://family.example.com");
  test("the app's own address, and nothing else", () => {
    for (const host of ["family.example.com", "FAMILY.example.com", "family.example.com:443"]) expect(isAppHost(host, app), host).toBe(true);
    for (const host of [null, undefined, "", "evil.example", "family.example.com.evil.example", "x@family.example.com", "family.example.com:80", "family.example.com:8443", "family.example.com.", "192.168.1.20", "localhost", "family.example.com, evil.example"]) {
      expect(isAppHost(host, app), String(host)).toBe(false);
    }
  });

  test("an address with a port needs that port", () => {
    const local = new URL("http://localhost:3100");
    expect(isAppHost("localhost:3100", local)).toBe(true);
    for (const host of ["localhost", "localhost:3000", "localhost:80", "127.0.0.1:3100"]) expect(isAppHost(host, local), host).toBe(false);
  });
});

describe("the visitor's address", () => {
  // Under NODE_ENV=test Better Auth answers 127.0.0.1 where production has no address.
  const addressIn = (settings: Record<string, string>, headers: Record<string, string>) => {
    const env = { ...PRODUCTION, ...settings };
    return getIP(new Headers(headers), { advanced: { ipAddress: clientAddressOptions(accessFrom(env), env) } });
  };
  const UNKNOWN = "127.0.0.1";
  const spoofed = { "cf-connecting-ip": "203.0.113.66" };

  test("behind Cloudflare: CF-Connecting-IP, whatever X-Forwarded-For says", () => {
    expect(addressIn(BOTH, { "cf-connecting-ip": "198.51.100.9", "x-forwarded-for": "203.0.113.66" })).toBe("198.51.100.9");
    expect(addressIn(BOTH, { "x-forwarded-for": "203.0.113.66" })).toBe(UNKNOWN);
  });

  test.each(["home", "proxy"])("%s: X-Forwarded-For past the trusted proxy, never CF-Connecting-IP", (ACCESS_MODE) => {
    const settings = { ACCESS_MODE, TRUSTED_PROXIES: "172.30.43.10" };
    expect(addressIn(settings, { ...spoofed, "x-forwarded-for": "198.51.100.9" })).toBe("198.51.100.9");
    expect(addressIn(settings, spoofed)).toBe(UNKNOWN);
    // What the visitor wrote is on the left; what the proxies added is on the right.
    expect(addressIn(settings, { "x-forwarded-for": "203.0.113.66, 198.51.100.9, 172.30.43.10" })).toBe("198.51.100.9");
  });

  test("the old switch reads it as proxy does", () => {
    expect(addressIn({ CF_ACCESS_DISABLED: "1" }, { ...spoofed, "x-forwarded-for": "198.51.100.9" })).toBe("198.51.100.9");
  });

  test("with TRUSTED_PROXIES empty or unreadable, two addresses mean an unknown visitor", () => {
    for (const TRUSTED_PROXIES of ["", "caddy"]) {
      const settings = { ACCESS_MODE: "proxy", TRUSTED_PROXIES };
      expect(addressIn(settings, { "x-forwarded-for": "198.51.100.9" })).toBe("198.51.100.9");
      expect(addressIn(settings, { "x-forwarded-for": "198.51.100.9, 172.30.43.10" })).toBe(UNKNOWN);
    }
  });

  test("that is a problem said at start, except behind Cloudflare", () => {
    const problem = (settings: Record<string, string>) => {
      const env = { ...PRODUCTION, ...settings };
      return clientAddressProblem(accessFrom(env), env);
    };
    expect(problem({ ACCESS_MODE: "proxy" })).toMatch(/TRUSTED_PROXIES is empty/);
    expect(problem({ ACCESS_MODE: "home", TRUSTED_PROXIES: " , " })).toMatch(/TRUSTED_PROXIES is empty/);
    expect(problem({ ACCESS_MODE: "proxy", TRUSTED_PROXIES: "172.30.43.10, caddy" })).toMatch(/1 of 2 entries/);
    expect(problem({ ACCESS_MODE: "proxy", TRUSTED_PROXIES: "0.0.0.0/0" })).toMatch(/1 of 1 entries/);
    expect(problem({ ACCESS_MODE: "proxy", TRUSTED_PROXIES: "172.30.43.10, fd00::/8" })).toBeNull();
    expect(problem(BOTH)).toBeNull();
  });

  test("entries are read as Better Auth reads them", () => {
    for (const entry of ["10.0.0.2", "10.0.0.0/24", "10.0.0.0/33", "10.0.0.0/", "10.0.0.0/8/8", "10.0.0", "::1", "fd00::/8", "fd00::/129", "fe80::1%eth0", "::ffff:10.0.0.2", "caddy", "10.0.0.0/-1", "10.0.0.0/2x"]) {
      const env = { ...PRODUCTION, ACCESS_MODE: "proxy", TRUSTED_PROXIES: entry };
      expect(clientAddressProblem(accessFrom(env), env) !== null, entry).toBe(findInvalidTrustedProxies([entry]).length > 0);
    }
  });
});

describe("what the log says at start", () => {
  const lines = (settings: Record<string, string>) => {
    const env = { ...PRODUCTION, ...settings };
    return accessStartLines(accessFrom(env), env);
  };
  const events = (settings: Record<string, string>) => lines(settings).map((l) => `${l.level} ${l.event}`);

  test("each mode, the old name, and what's wrong", () => {
    expect(events(BOTH)).toEqual(["info access.on"]);
    expect(events({ ACCESS_MODE: "proxy", TRUSTED_PROXIES: "10.0.0.2" })).toEqual(["info access.on"]);
    expect(events({ ACCESS_MODE: "proxy" })).toEqual(["info access.on", "warn access.client_address"]);
    expect(events({ CF_ACCESS_DISABLED: "1", TRUSTED_PROXIES: "10.0.0.2" })).toEqual(["info access.on", "warn access.old_setting"]);
    expect(events({})).toEqual(["error access.misconfigured"]);
    expect(accessStartLines(accessFrom({ NODE_ENV: "development" }), {})).toEqual([]);
  });

  test("no line is cut short by the log's length limit", () => {
    for (const settings of [{}, { ACCESS_MODE: "x" }, { ACCESS_MODE: "cloudflare" }, { ACCESS_MODE: "proxy", ...BOTH }, { ACCESS_MODE: "proxy" }, { CF_ACCESS_DISABLED: "1", TRUSTED_PROXIES: "caddy" }]) {
      for (const { level, event, fields } of lines(settings as Record<string, string>)) expect(logLine(level, event, fields)).not.toContain("…");
    }
  });
});

