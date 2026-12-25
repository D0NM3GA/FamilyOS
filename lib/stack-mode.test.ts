import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { accessFrom } from "./security/access-mode";

/**
 * scripts/stack-mode.sh decides which entrance the server runs, and lib/security/access-mode.ts
 * what the app then lets in. If they read the settings differently, the tunnel could run for an
 * app that expects none, so the script is run here on real files and compared.
 */
const ROOT = path.resolve(__dirname, "..");
let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "stack-mode-"));
  fs.mkdirSync(path.join(dir, "certs"));
  for (const file of ["site.crt", "site.key"]) fs.writeFileSync(path.join(dir, "certs", file), "x");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(command: string, settings: string, opts: { dotenv?: string; certs?: string } = {}) {
  fs.writeFileSync(path.join(dir, "familyos.env"), settings);
  const dotenv = path.join(dir, "dotenv");
  fs.writeFileSync(dotenv, opts.dotenv ?? "FAMILYOS_VERSION=sha-abc\n");
  const env = { PATH: process.env.PATH ?? "", FAMILYOS_ENV_FILE: path.join(dir, "familyos.env"), FAMILYOS_HOME_CERTS: opts.certs ?? path.join(dir, "certs"), FAMILYOS_DOTENV: dotenv };
  const result = spawnSync("bash", [path.join(ROOT, "scripts/stack-mode.sh"), command], { env: env as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { ok: result.status === 0, out: result.stdout.trim(), err: result.stderr, dotenv: fs.readFileSync(dotenv, "utf8").trim().split("\n") };
}
const lines = (settings: Record<string, string>) => Object.entries(settings).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
const HOME = { BETTER_AUTH_URL: '"https://Home.example.com"', ACCESS_MODE: '"home"', HOME_LAN_IP: '"192.168.1.20"' };

describe("the script and the app read ACCESS_MODE the same way", () => {
  const cases: [string, string, string, string][] = [];
  for (const mode of ["", "cloudflare", "home", "proxy", " proxy ", "Home", "cloudflare2"])
    for (const [team, aud] of [["", ""], ["family.cloudflareaccess.com", ""], ["", "aud"], ["family.cloudflareaccess.com", "aud"]])
      for (const disabled of ["", "1"]) cases.push([mode, team, aud, disabled]);

  test.each(cases)("mode '%s', team '%s', aud '%s', disabled '%s'", (mode, team, aud, disabled) => {
    const values = { BETTER_AUTH_URL: "https://home.example.com", ACCESS_MODE: mode, CF_ACCESS_TEAM_DOMAIN: team, CF_ACCESS_AUD: aud, CF_ACCESS_DISABLED: disabled };
    const app = accessFrom({ ...values, NODE_ENV: "production" });
    const expected = app.kind === "direct" ? app.mode : app.kind;
    const script = run("mode", lines(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, `"${v}"`]))));
    expect(script.ok ? script.out : "closed").toBe(expected);
  });
});

describe("what it writes to .env", () => {
  test("a server from before the profiles keeps its tunnel, and its version pins", () => {
    const old = "FAMILYOS_VERSION=sha-abc\nFAMILYOS_APP_DIGEST=sha256:1\nEXTRA=kept\n";
    const { ok, dotenv } = run("write", lines({ CF_ACCESS_TEAM_DOMAIN: "family.cloudflareaccess.com", CF_ACCESS_AUD: "aud" }), { dotenv: old });
    expect(ok).toBe(true);
    expect(dotenv).toEqual(["FAMILYOS_VERSION=sha-abc", "FAMILYOS_APP_DIGEST=sha256:1", "EXTRA=kept", "COMPOSE_PROFILES=tunnel"]);
  });

  test("home: the https server's name, address and port, and nothing of the mode before", () => {
    const { dotenv } = run("write", lines(HOME), { dotenv: "FAMILYOS_VERSION=sha-abc\nCOMPOSE_PROFILES=tunnel\nFAMILYOS_PUBLISH=127.0.0.1:3000:3000\n" });
    expect(dotenv).toEqual(["FAMILYOS_VERSION=sha-abc", "COMPOSE_PROFILES=home", "FAMILYOS_HOSTNAME=home.example.com", "FAMILYOS_HOME_BIND=192.168.1.20:443"]);
  });

  test("home: a port in the app's address is the one published", () => {
    expect(run("write", lines({ ...HOME, BETTER_AUTH_URL: "https://home.example.com:8443" })).dotenv).toContain("FAMILYOS_HOME_BIND=192.168.1.20:8443");
  });

  test("proxy: this server only, unless PROXY_BIND names a home address", () => {
    expect(run("write", lines({ ACCESS_MODE: "proxy" })).dotenv).toEqual(["FAMILYOS_VERSION=sha-abc", "COMPOSE_PROFILES=", "FAMILYOS_PUBLISH=127.0.0.1:3000:3000"]);
    expect(run("write", lines({ ACCESS_MODE: "proxy", PROXY_BIND: "10.0.0.5:8080" })).dotenv).toContain("FAMILYOS_PUBLISH=10.0.0.5:8080:3000");
  });
});

describe("what it refuses, leaving .env as it was", () => {
  test.each([
    ["home without an address", { ...HOME, HOME_LAN_IP: "" }, "HOME_LAN_IP"],
    ["home on every address", { ...HOME, HOME_LAN_IP: "0.0.0.0" }, "HOME_LAN_IP"],
    ["home on a public address", { ...HOME, HOME_LAN_IP: "203.0.113.5" }, "HOME_LAN_IP"],
    ["home on an address that isn't one", { ...HOME, HOME_LAN_IP: "192.168.1.999" }, "HOME_LAN_IP"],
    ["home without https", { ...HOME, BETTER_AUTH_URL: "http://home.example.com" }, "BETTER_AUTH_URL"],
    ["proxy on every address", { ACCESS_MODE: "proxy", PROXY_BIND: "0.0.0.0:3000" }, "PROXY_BIND"],
    ["proxy without a port", { ACCESS_MODE: "proxy", PROXY_BIND: "192.168.1.20" }, "PROXY_BIND"],
    ["proxy with a bad port", { ACCESS_MODE: "proxy", PROXY_BIND: "192.168.1.20:70000" }, "PROXY_BIND"],
    ["no mode at all", {}, "ACCESS_MODE"],
  ] as [string, Record<string, string>, string][])("%s", (_name, settings, names) => {
    const result = run("write", lines(settings));
    expect(result.ok).toBe(false);
    expect(result.err).toContain(names);
    expect(result.dotenv).toEqual(["FAMILYOS_VERSION=sha-abc"]);
  });

  test("home without a certificate, which would leave https down", () => {
    const result = run("check", lines(HOME), { certs: path.join(dir, "none") });
    expect(result.ok).toBe(false);
    expect(result.err).toContain("home-cert.sh");
  });
});
