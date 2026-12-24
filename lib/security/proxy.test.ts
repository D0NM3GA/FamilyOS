import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/** proxy.ts itself, as a production server with each kind of access settings. */
const BOTH = { CF_ACCESS_TEAM_DOMAIN: "parkers.cloudflareaccess.com", CF_ACCESS_AUD: "aud-tag-123" };
const SECRET = "a-break-glass-secret-that-is-long-enough";
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "proxy-test-"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function statusFor(settings: Record<string, string>, headers: Record<string, string>, path = "/sign-in") {
  const env = { NODE_ENV: "production", BETTER_AUTH_URL: "https://family.example.com", ACCESS_MODE: "", CF_ACCESS_TEAM_DOMAIN: "", CF_ACCESS_AUD: "", CF_ACCESS_DISABLED: "", BREAK_GLASS_STATE: join(dir, "state.json"), ...settings };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.resetModules();
  const { proxy } = await import("@/proxy");
  return (await proxy(new NextRequest(`https://family.example.com${path}`, { headers }))).status;
}
const own = { host: "family.example.com" };
const rebound = { host: "evil.example" };

describe("proxy.ts", () => {
  test.each<Record<string, string>>([{ ACCESS_MODE: "home" }, { ACCESS_MODE: "proxy" }, { CF_ACCESS_DISABLED: "1" }])("without Cloudflare (%o), only the app's own Host gets in", async (settings) => {
    expect(await statusFor(settings, own)).toBe(200);
    expect(await statusFor(settings, rebound)).toBe(403);
    expect(await statusFor(settings, {})).toBe(403);
    expect(await statusFor(settings, { ...rebound, "x-forwarded-host": "family.example.com" })).toBe(403);
    expect(await statusFor(settings, rebound, "/api/auth/sign-in/social")).toBe(403);
    expect(await statusFor(settings, rebound, "/_next/static/x.js")).toBe(403);
  });

  test("the health check answers for any Host, and only that path", async () => {
    for (const settings of [{ ACCESS_MODE: "proxy" }, BOTH, {}] as Record<string, string>[]) {
      expect(await statusFor(settings, { host: "127.0.0.1:3000" }, "/api/auth/ok")).toBe(200);
      expect(await statusFor(settings, rebound, "/api/auth/ok/x")).not.toBe(200);
      expect(await statusFor(settings, rebound, "/api/auth/okay")).not.toBe(200);
    }
  });

  test.each<Record<string, string>>([{}, { ACCESS_MODE: "clodflare" }, { ACCESS_MODE: "cloudflare" }, { ACCESS_MODE: "home", ...BOTH }, { CF_ACCESS_AUD: "aud-tag-123" }])("missing or contradictory settings (%o) refuse everyone with a 503", async (settings) => {
    expect(await statusFor(settings, own)).toBe(503);
    expect(await statusFor(settings, own, "/api/auth/get-session")).toBe(503);
  });

  test.each<Record<string, string>>([BOTH, { ACCESS_MODE: "cloudflare", ...BOTH }])("Cloudflare (%o) needs its token, whatever the Host", async (settings) => {
    expect(await statusFor(settings, own)).toBe(403);
    expect(await statusFor(settings, { ...own, "cf-access-jwt-assertion": "a.b.c" })).toBe(403);
    expect(await statusFor(settings, { ...own, "cf-connecting-ip": "198.51.100.9" })).toBe(403);
  });

  test("break-glass skips Cloudflare's token, and neither the Host check nor wrong settings", async () => {
    const now = Date.now();
    writeFileSync(join(dir, "state.json"), JSON.stringify({ id: "x", secret: SECRET, startedAt: new Date(now - 1000), endsAt: new Date(now + 3_600_000) }));
    const entrance = { "x-familyos-break-glass": SECRET };
    expect(await statusFor(BOTH, { ...own, ...entrance })).toBe(200);
    expect(await statusFor(BOTH, { ...own, "x-familyos-break-glass": "nope" })).toBe(403);
    expect(await statusFor({ ACCESS_MODE: "proxy" }, { ...own, ...entrance })).toBe(200);
    expect(await statusFor({ ACCESS_MODE: "proxy" }, { ...rebound, ...entrance })).toBe(403);
    expect(await statusFor({}, { ...own, ...entrance })).toBe(503);
  });

  test("development has no check", async () => {
    expect(await statusFor({ NODE_ENV: "development" }, { host: "192.168.1.20:3000" })).toBe(200);
  });

  test("a refusal's log line never repeats the request's Host", async () => {
    await statusFor({ ACCESS_MODE: "proxy" }, rebound);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("BETTER_AUTH_URL"));
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining("evil.example"));
  });
});
