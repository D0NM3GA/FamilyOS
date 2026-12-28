import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { SoftAuthenticator } from "@/lib/test-support/soft-authenticator";
import { authCall, CookieJar, ORIGIN, RP_ID, scratchDatabase } from "@/lib/test-support/auth-harness";

/**
 * Switching from a passkey to Microsoft, against a real database (`npm run test:db`), through
 * Better Auth's own handler and the app's own startMicrosoftLink. Microsoft's token address is the
 * only stand-in. Starts from an empty scratch database so it can set up its own family.
 */
const RUN = import.meta.env.MODE === "db";

const MS = { MICROSOFT_CLIENT_ID: "11111111-1111-4111-8111-111111111111", MICROSOFT_CLIENT_SECRET: "test-secret", MICROSOFT_TENANT_ID: "22222222-2222-4222-8222-222222222222" };

// The browser whose cookies a server action would read and set.
const browser = vi.hoisted(() => ({ jar: null as null | { header(): string; take(res: Response): void }, set: [] as { name: string; options: Record<string, unknown> }[] }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: browser.jar!.header() }),
  cookies: async () => ({
    set(name: string, value: string, options: Record<string, unknown>) {
      browser.set.push({ name, options });
      browser.jar!.take(new Response(null, { headers: { "set-cookie": `${name}=${encodeURIComponent(value)}` } }));
    },
  }),
}));

type Modules = {
  auth: typeof import("@/lib/auth").auth;
  setup: typeof import("@/lib/setup");
  my: typeof import("@/lib/my-passkeys");
  link: typeof import("@/lib/microsoft-link");
  prisma: typeof import("@/lib/prisma").prisma;
};
type MsAccount = { oid: string; email: string; roles?: string[] };

describe.skipIf(!RUN)("switching to Microsoft (scratch database)", { timeout: 180_000 }, () => {
  const db = scratchDatabase("fos_switch");
  let m: Modules;
  let householdId = "";
  let signedInAtMicrosoft: MsAccount;
  const before = Object.fromEntries(Object.keys(MS).map((k) => [k, process.env[k]]));
  const call = (jar: CookieJar, path: string, init: { method?: string; body?: unknown } = {}) => authCall(m.auth, jar, path, init);

  const person = (name: string) => ({ name, email: `${name.toLowerCase()}-switch@example.com`, jar: new CookieJar(), device: new SoftAuthenticator(RP_ID, ORIGIN), userId: "", personId: "" });
  const dad = person("Dad");
  const mom = person("Mom");
  const grandma = person("Grandma");
  type Who = typeof dad;

  beforeAll(async () => {
    Object.assign(process.env, MS);
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://login.microsoftonline.com/")) {
        const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
        const now = Math.floor(Date.now() / 1000);
        const idToken = `${part({ alg: "RS256" })}.${part({ ...signedInAtMicrosoft, name: "Test", iat: now, exp: now + 3600, tid: MS.MICROSOFT_TENANT_ID })}.sig`;
        return Response.json({ token_type: "Bearer", access_token: "a", refresh_token: "r", expires_in: 3600, id_token: idToken, scope: "openid" });
      }
      if (url.startsWith("https://graph.microsoft.com/")) return new Response(null, { status: 404 });
      return realFetch(input, init);
    });
    await db.create();
    m = {
      auth: (await import("@/lib/auth")).auth,
      setup: await import("@/lib/setup"),
      my: await import("@/lib/my-passkeys"),
      link: await import("@/lib/microsoft-link"),
      prisma: (await import("@/lib/prisma")).prisma,
    };
    for (const p of [dad, mom, grandma]) {
      const token = await m.setup.createSetupToken({ householdName: "The Parkers", firstName: p.name, email: p.email });
      const options = await (await call(p.jar, `/passkey/generate-register-options?context=${encodeURIComponent(token)}`)).json();
      const res = await call(p.jar, "/passkey/verify-registration", { method: "POST", body: { response: p.device.register(options), createSession: true } });
      expect(res.status).toBe(200);
      p.userId = (await m.prisma.user.findUniqueOrThrow({ where: { email: p.email } })).id;
    }
    await m.setup.finishSetup({ id: dad.userId, email: dad.email }, { householdName: "The Parkers", firstName: "Dad" });
    const dadPerson = await m.prisma.person.findUniqueOrThrow({ where: { authUserId: dad.userId } });
    dad.personId = dadPerson.id;
    householdId = dadPerson.householdId;
    for (const p of [mom, grandma]) {
      p.personId = (await m.prisma.person.create({ data: { householdId, firstName: p.name, role: "ADULT", isHouseholdMember: true, authUserId: p.userId } })).id;
    }
  }, 150_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await db.drop(m?.prisma);
  }, 60_000);

  /** The app's own start, then back from Microsoft signed in as `account`. */
  async function start(who: Who) {
    browser.jar = who.jar;
    browser.set = [];
    const url = await m.link.startMicrosoftLink({ callbackURL: "/settings/passkeys", errorCallbackURL: "/settings/passkeys?switch=failed" });
    return new URL(url).searchParams.get("state")!;
  }
  async function comeBack(jar: CookieJar, state: string, account: MsAccount) {
    signedInAtMicrosoft = account;
    const res = await call(jar, `/callback/microsoft?code=c&state=${encodeURIComponent(state)}`);
    return res.headers.get("location") ?? `status ${res.status}`;
  }
  const switchAs = async (who: Who, account: MsAccount) => comeBack(who.jar, await start(who), account);

  async function untouched(who: Who) {
    expect(await m.prisma.account.count({ where: { userId: who.userId } })).toBe(0);
    expect(await m.prisma.passkey.count({ where: { userId: who.userId } })).toBeGreaterThan(0);
  }
  async function passkeySignIn(who: Who) {
    const jar = new CookieJar();
    const options = await (await call(jar, "/passkey/generate-authenticate-options")).json();
    return { jar, res: await call(jar, "/passkey/verify-authentication", { method: "POST", body: { response: who.device.signIn(options) } }) };
  }

  test("the browser gets the state cookie, and Microsoft's answer is refused without it", async () => {
    const state = await start(dad);
    const cookie = browser.set.find((c) => c.name.endsWith("state"));
    expect(cookie?.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(await comeBack(dad.jar.without("state"), state, { oid: "dad-oid", email: dad.email, roles: ["Admin"] })).toMatch(/error=/);
    await untouched(dad);
  });

  test("no role in Entra, Kid only, another email, or a role that leaves no admin: refused, nothing changes", async () => {
    expect(await switchAs(dad, { oid: "dad-oid", email: dad.email })).toContain("error=switchNoRole");
    expect(await switchAs(dad, { oid: "dad-oid", email: dad.email, roles: ["Kid"] })).toContain("error=switchNoRole");
    expect(await switchAs(dad, { oid: "dad-oid", email: "other@example.com", roles: ["Admin"] })).toContain("error=email_does_not_match");
    expect(await switchAs(dad, { oid: "dad-oid", email: dad.email, roles: ["Adult"] })).toContain("error=switchLastAdmin");
    await untouched(dad);
  });

  test("a sign-in that isn't fresh any more is refused", async () => {
    const { createdAt } = await m.prisma.session.findFirstOrThrow({ where: { userId: grandma.userId } });
    const state = await start(grandma);
    await m.prisma.session.updateMany({ where: { userId: grandma.userId }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    expect(await comeBack(grandma.jar, state, { oid: "grandma-oid", email: grandma.email, roles: ["Adult"] })).toContain("error=switchStale");
    await untouched(grandma);
    await m.prisma.session.updateMany({ where: { userId: grandma.userId }, data: { createdAt } });
  });

  test("another person's browser can't finish it", async () => {
    const state = await start(dad);
    const cookies = new CookieJar();
    cookies.take(new Response(null, { headers: { "set-cookie": mom.jar.header().split("; ").find((c) => c.includes("session_token"))! } }));
    const stateCookie = dad.jar.header().split("; ").find((c) => c.split("=")[0].endsWith("state"))!;
    cookies.take(new Response(null, { headers: { "set-cookie": stateCookie } }));
    expect(await comeBack(cookies, state, { oid: "dad-oid", email: dad.email, roles: ["Admin"] })).toContain("error=switchNotYours");
    await untouched(dad);
  });

  test("the switch: same person, passkeys and other sessions gone, this one kept, everyone told", async () => {
    const elsewhere = await passkeySignIn(dad);
    expect(elsewhere.res.status).toBe(200);
    const facts = await (await call(dad.jar, "/get-session")).json();
    const ticket = await m.my.createAddPasskeyTicket({ id: facts.session.id, userId: dad.userId, createdAt: facts.session.createdAt });
    await m.prisma.person.update({ where: { id: mom.personId }, data: { role: "ADMIN" } });

    expect(await switchAs(dad, { oid: "dad-oid", email: dad.email, roles: ["Admin"] })).toMatch(/\/settings\/passkeys$/);

    const after = await m.prisma.person.findUniqueOrThrow({ where: { id: dad.personId } });
    expect(after).toMatchObject({ authUserId: dad.userId, role: "ADMIN" });
    expect(await m.prisma.account.findMany({ where: { userId: dad.userId }, select: { providerId: true, accountId: true } })).toEqual([{ providerId: "microsoft", accountId: "dad-oid" }]);
    expect(await m.prisma.passkey.count({ where: { userId: dad.userId } })).toBe(0);
    expect((await (await call(dad.jar, "/get-session")).json())?.user.id).toBe(dad.userId);
    expect(await (await call(elsewhere.jar, "/get-session")).json()).toBeNull();
    expect(await m.my.addPasskeyTicketIsLive(ticket, { id: facts.session.id, userId: dad.userId, createdAt: facts.session.createdAt })).toBe(false);
    expect(await m.prisma.signInEvent.count({ where: { subjectId: dad.personId, kind: "SWITCHED_TO_MICROSOFT" } })).toBe(1);
    const told = await m.prisma.notification.findMany({ where: { title: { contains: "with Microsoft now" } }, select: { recipientId: true } });
    expect(told.map((n) => n.recipientId).sort()).toEqual([dad.personId, mom.personId].sort());
  });

  test("afterwards Microsoft signs the same person in, and someone else can't take that account", async () => {
    const jar = new CookieJar();
    const begin = await call(jar, "/sign-in/social", { method: "POST", body: { provider: "microsoft", callbackURL: "/profiles" } });
    const state = new URL((await begin.json()).url).searchParams.get("state")!;
    expect(await comeBack(jar, state, { oid: "dad-oid", email: dad.email, roles: ["Admin"] })).toMatch(/\/profiles$/);
    expect((await (await call(jar, "/get-session")).json()).user.id).toBe(dad.userId);

    expect(await switchAs(mom, { oid: "dad-oid", email: mom.email, roles: ["Adult"] })).toContain("error=account_already_linked_to_different_user");
    await untouched(mom);
  });

  test("the role follows Entra when another admin is left", async () => {
    expect(await switchAs(mom, { oid: "mom-oid", email: mom.email, roles: ["Adult"] })).toMatch(/\/settings\/passkeys$/);
    expect((await m.prisma.person.findUniqueOrThrow({ where: { id: mom.personId } })).role).toBe("ADULT");
  });

  test("a passkey left behind by a failure doesn't sign a Microsoft person in", async () => {
    await m.prisma.account.create({ data: { userId: grandma.userId, providerId: "microsoft", accountId: "grandma-oid" } });
    expect((await passkeySignIn(grandma)).res.status).toBe(401);
  });
});
