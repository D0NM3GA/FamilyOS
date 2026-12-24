import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { authCall, CookieJar, ORIGIN, RP_ID, scratchDatabase } from "@/lib/test-support/auth-harness";
import { FakeIdp } from "@/lib/test-support/fake-idp";
import { SoftAuthenticator } from "@/lib/test-support/soft-authenticator";

/**
 * The setup code against a real, EMPTY database (`npm run test:db`), as a production server asks
 * for it: the setup page's own actions and Better Auth's own handler, by every way in (passkey,
 * Microsoft, an OIDC provider), with and without the claim. In order: the last tests set the app up.
 */
const RUN = import.meta.env.MODE === "db";

// The setup actions run in "the browser" of the moment: its cookies and address.
const browser = vi.hoisted(() => ({ cookies: new Map<string, string>(), address: "203.0.113.1", options: {} as Record<string, unknown> }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": browser.address, cookie: [...browser.cookies].map(([k, v]) => `${k}=${v}`).join("; ") }),
  cookies: async () => ({
    get: (name: string) => (browser.cookies.has(name) ? { name, value: browser.cookies.get(name)! } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      browser.cookies.set(name, value);
      browser.options[name] = options;
    },
    delete: (name: string) => browser.cookies.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const PROVIDERS = {
  OIDC_CLIENT_ID: "", OIDC_CLIENT_SECRET: "", OIDC_DISCOVERY_URL: "", OIDC_NAME: "Example ID",
  MICROSOFT_CLIENT_ID: "00000000-0000-4000-8000-000000000001", MICROSOFT_CLIENT_SECRET: "made-up-secret", MICROSOFT_TENANT_ID: "00000000-0000-4000-8000-000000000002",
  TRUSTED_PROXIES: "", CF_ACCESS_TEAM_DOMAIN: "", CF_ACCESS_AUD: "", SETUP_CODE_STATE: "",
};

describe.skipIf(!RUN)("the setup code (scratch database)", { timeout: 180_000 }, () => {
  const db = scratchDatabase("fos_setup_code");
  const idp = new FakeIdp();
  const dir = mkdtempSync(join(tmpdir(), "setup-code-db-"));
  const file = join(dir, "state.json");
  const details = { householdName: "The Parkers", firstName: "Dad", email: "dad-code@example.com" };
  let m: {
    auth: typeof import("@/lib/auth").auth;
    setup: typeof import("@/lib/setup");
    actions: typeof import("@/app/setup/actions");
    prisma: typeof import("@/lib/prisma").prisma;
  };
  let output = "";

  beforeAll(async () => {
    await idp.start();
    for (const [key, value] of Object.entries(PROVIDERS)) vi.stubEnv(key, value);
    vi.stubEnv("OIDC_DISCOVERY_URL", idp.discoveryUrl);
    vi.stubEnv("OIDC_CLIENT_ID", idp.clientId);
    vi.stubEnv("OIDC_CLIENT_SECRET", idp.clientSecret);
    vi.stubEnv("SETUP_CODE_STATE", file);
    await db.create();
    m = {
      auth: (await import("@/lib/auth")).auth,
      setup: await import("@/lib/setup"),
      actions: await import("@/app/setup/actions"),
      prisma: (await import("@/lib/prisma")).prisma,
    };
    await m.auth.$context;
    // Only now: a production Better Auth would ask for https and limit these tests' own calls.
    vi.stubEnv("NODE_ENV", "production");
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream);
      vi.spyOn(stream, "write").mockImplementation(((chunk: string | Uint8Array, ...rest: never[]) => {
        output += String(chunk);
        return write(chunk, ...rest);
      }) as typeof stream.write);
    }
  }, 150_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
    await db.drop(m?.prisma);
    await idp.stop();
  }, 60_000);

  let nextAddress = 10;
  beforeEach(() => {
    browser.cookies.clear();
    browser.address = `198.51.100.${nextAddress++}`;
  });

  const typed: string[] = [];
  /** What scripts/setup-code.sh does: a new code, its file in place of the last. */
  function makeCode({ ageHours = 0 } = {}) {
    const code = Array.from(randomBytes(12), (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b & 31]).join("");
    const created = Date.now() - ageHours * 3_600_000;
    const state = { id: `sc-${randomBytes(16).toString("hex")}`, hash: createHash("sha256").update(code).digest("hex"), createdAt: new Date(created).toISOString(), expiresAt: new Date(created + 86_400_000).toISOString() };
    writeFileSync(file, JSON.stringify(state));
    typed.push(code);
    return code;
  }
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };
  /** Types a code as the current browser: "in", or what the page says. */
  const type = (code: string) =>
    m.actions.claimSetup({}, form({ code })).then(
      (s) => s.error ?? "nothing",
      (e: Error) => (e.message === "redirect:/setup" && browser.cookies.has("setup_claim") ? "in" : e.message),
    );
  const claimFor = async (code: string) => {
    browser.cookies.clear();
    expect(await type(code)).toBe("in");
    return browser.cookies.get("setup_claim")!;
  };
  const jarWith = (claim?: string) => {
    const jar = new CookieJar();
    if (claim) jar.take(new Response(null, { headers: { "set-cookie": `setup_claim=${claim}` } }));
    return jar;
  };
  const call = (jar: CookieJar, path: string, init: { method?: string; body?: unknown } = {}) => authCall(m.auth, jar, path, init);
  const social = (jar: CookieJar, body: object) => call(jar, "/sign-in/social", { method: "POST", body: { callbackURL: "/setup/finish", ...body } });
  const options = (jar: CookieJar, token: string) => call(jar, `/passkey/generate-register-options?context=${encodeURIComponent(token)}`);
  const verify = (jar: CookieJar, response: unknown) => call(jar, "/passkey/verify-registration", { method: "POST", body: { response, createSession: true } });
  const nobody = async () => {
    expect(await m.prisma.user.count()).toBe(0);
    expect(await m.prisma.session.count()).toBe(0);
    expect(await m.prisma.household.count()).toBe(0);
  };

  test("no file, an expired or a malformed one: closed, whatever is typed", async () => {
    rmSync(file, { force: true });
    expect(await type("ABCD-EFGH-2345")).toBe("redirect:/setup");
    expect(await type(makeCode({ ageHours: 25 }))).toBe("redirect:/setup");
    const code = makeCode();
    writeFileSync(file, "not json");
    expect(await type(code)).toBe("redirect:/setup");
    expect(browser.cookies.size).toBe(0);
  });

  test("a wrong code is refused; the right one sets the cookie, however it's typed", async () => {
    const code = makeCode();
    expect(await type("ABCD-EFGH-2345")).toMatch(/isn't right/);
    expect(await type("")).toMatch(/isn't right/);
    expect(browser.cookies.size).toBe(0);
    expect(await type(` ${code.slice(0, 4).toLowerCase()} ${code.slice(4, 8)}-${code.slice(8)}`)).toBe("in");
    expect(browser.options.setup_claim).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 3600 });
    // It can be typed again (another browser, a lost cookie) until there's a household.
    browser.cookies.clear();
    expect(await type(code)).toBe("in");
  });

  test("ten tries a minute for one address; another address isn't held up", async () => {
    const code = makeCode();
    const stranger = browser.address;
    // At once, so none slips past the count.
    const answers = await Promise.all(Array.from({ length: 14 }, () => type("ABCD-EFGH-2345")));
    expect(answers.filter((a) => /isn't right/.test(a))).toHaveLength(10);
    expect(answers.filter((a) => /Too many tries/.test(a))).toHaveLength(4);
    expect(await type(code)).toMatch(/Too many tries/);
    browser.address = "203.0.113.200";
    expect(await type(code)).toBe("in");
    // The minute over, that address may try again.
    await m.prisma.rateLimit.updateMany({ where: { key: { startsWith: "setup-code|" } }, data: { lastRequest: BigInt(Date.now() - 61_000) } });
    browser.address = stranger;
    expect(await type(code)).toBe("in");
  });

  test("an address that can't be told is never a shared limit that locks the owner out", async () => {
    // Straight to the counter: in a test run getIP calls an address it can't tell 127.0.0.1.
    const { allowSetupCodeTry } = await import("@/lib/setup-code-attempts");
    for (let i = 0; i < 12; i++) expect(await allowSetupCodeTry(null)).toBe(true);
    expect(output).toContain("setup.code_no_address");
  });

  test("without a claim: no setup token, no passkey, no Microsoft, no OIDC sign-in, and nobody made", async () => {
    const code = makeCode();
    const claim = await claimFor(code);
    const token = await m.setup.createSetupToken(details, claim);
    browser.cookies.clear();

    expect((await m.actions.startSetup({}, form(details))).error).toMatch(/setup code/);
    await expect(m.setup.createSetupToken(details)).rejects.toThrow(/setup code/);
    const forged = `${claim.split(".").slice(0, 2).join(".")}.${"A".repeat(43)}`;
    for (const jar of [jarWith(), jarWith(forged)]) {
      // Even with a token someone else was given.
      expect((await options(jar, token)).status).toBe(403);
      expect((await social(jar, { provider: "microsoft" })).status).toBe(403);
      expect((await social(jar, { provider: "oidc", requestSignUp: true })).status).toBe(403);
      expect((await social(jar, { provider: "oidc" })).status).toBe(403);
    }
    // With it, each of them starts.
    expect((await options(jarWith(claim), token)).status).toBe(200);
    expect((await social(jarWith(claim), { provider: "microsoft" })).status).toBe(200);
    expect((await social(jarWith(claim), { provider: "oidc", requestSignUp: true })).status).toBe(200);
    await nobody();
  });

  test("a new code ends what the old one started: the cookie, and a passkey half made", async () => {
    const old = makeCode();
    const claim = await claimFor(old);
    const token = await m.setup.createSetupToken(details, claim);
    const jar = jarWith(claim);
    const response = new SoftAuthenticator(RP_ID, ORIGIN).register(await (await options(jar, token)).json());
    makeCode();
    expect((await verify(jar, response)).status).toBe(403);
    expect((await options(jarWith(claim), token)).status).toBe(403);
    expect(await type(old)).toMatch(/isn't right/);
    await nobody();
    // The token wasn't used up by the refusal.
    expect(await m.setup.readSetupToken(token)).toEqual(details);
  });

  test("more setup forms than the cap push the oldest out and never block the next", async () => {
    const claim = await claimFor(makeCode());
    const first = await m.setup.createSetupToken(details, claim);
    let last = "";
    for (let i = 0; i < 25; i++) last = await m.setup.createSetupToken(details, claim);
    expect(await m.setup.readSetupToken(first)).toBeNull();
    expect(await m.setup.readSetupToken(last)).toEqual(details);
    expect(await m.prisma.verification.count({ where: { identifier: { startsWith: "setup:" } } })).toBe(20);
  });

  /** Two people signed in with no household, as provider sign-ins would leave them. */
  const users: { id: string; email: string | null }[] = [];

  test("signed in isn't enough: finishing without a claim, or with an ended one, makes no household", async () => {
    const claim = await claimFor(makeCode());
    const jar = jarWith(claim);
    const start = await social(jar, { provider: "oidc", requestSignUp: true });
    const { code, state } = idp.authorize(((await start.json()) as { url: string }).url, { sub: "dad-code", email: details.email, email_verified: true, name: "Dad" });
    await call(jar, `/callback/oidc?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
    expect(jar.has("session_token")).toBe(true);
    const dad = await m.prisma.user.findUniqueOrThrow({ where: { email: details.email } });
    users.push(dad, await m.prisma.user.create({ data: { name: "Stranger", email: "stranger-code@example.com" } }));

    // The page's own action, signed in, with the claim gone.
    for (const pair of jar.without("setup_claim").header().split("; ")) browser.cookies.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
    browser.cookies.delete("setup_claim");
    expect((await m.actions.completeSetup({}, form(details))).error).toMatch(/setup code/);

    await expect(m.setup.finishSetup(dad, details)).rejects.toThrow(/setup code/);
    makeCode();
    await expect(m.setup.finishSetup(dad, details, null, claim)).rejects.toThrow(/setup code/);
    expect(await m.prisma.household.count()).toBe(0);
  });

  test("two people with the code at once: one household; then the code opens nothing", async () => {
    const code = makeCode();
    const claims = [await claimFor(code), await claimFor(code)];
    const results = await Promise.allSettled(users.map((u, i) => m.setup.finishSetup(u, details, null, claims[i])));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await m.prisma.household.count()).toBe(1);
    expect(await m.prisma.person.count()).toBe(1);

    browser.cookies.clear();
    expect(await type(code)).toBe("redirect:/sign-in");
    expect(browser.cookies.size).toBe(0);
    await expect(m.setup.createSetupToken(details, claims[0])).rejects.toThrow(/already set up/);
    await expect(m.setup.finishSetup(users[1], details, null, claims[1])).rejects.toThrow(/already set up/);
    expect((await social(jarWith(claims[0]), { provider: "oidc", requestSignUp: true })).status).toBe(403);
    // An install that's set up never looks at the file.
    rmSync(file);
    expect((await social(jarWith(), { provider: "oidc" })).status).toBe(200);
  });

  test("no code, whole or as typed, ever reached the log", () => {
    expect(output).toContain("setup.code_accepted");
    expect(output).toContain("setup.code_refused");
    for (const code of [...typed, "ABCDEFGH2345"]) {
      for (const text of [code, `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`, code.toLowerCase()]) expect(output).not.toContain(text);
    }
  });
});
