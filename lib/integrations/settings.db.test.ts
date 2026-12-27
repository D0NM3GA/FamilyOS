import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { appliedAtStart, resetApplied } from "./applied";
import { applyStoredSignIn } from "./at-start";
import { loadServiceEnv, loadServices, SERVICES } from "./settings";

/**
 * Settings → Integrations against a real database: `npm run test:db`. What's stored is encrypted,
 * the server's file wins, and only an admin on a recent sign-in of their own can change it.
 */
const RUN = import.meta.env.MODE === "db";

const who = { profile: null as null | Record<string, unknown>, own: true, fresh: true };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/lib/session", async (orig) => ({ ...(await orig<typeof import("@/lib/session")>()), signedInWithin: async () => who.fresh }));
vi.mock("@/lib/active-profile", async (orig) => ({
  ...(await orig<typeof import("@/lib/active-profile")>()),
  requireActiveProfile: async () => who.profile,
  isSessionOwner: async () => who.own,
}));

// The services themselves aren't asked here (check.test.ts does the asking with made-up answers).
vi.mock("./microsoft-probe", () => ({ probeMicrosoft: async () => null }));
vi.mock("@/lib/oidc-preflight", async (orig) => ({ ...(await orig<typeof import("@/lib/oidc-preflight")>()), checkOidcDiscovery: async () => null }));

const NAMES = [...Object.keys(SERVICES).map((id) => `integration:${id}`), "provider:microsoft", "provider:oidc"];
const KEYS = Object.values(SERVICES).flatMap((s) => [...s.keys]);

describe.skipIf(!RUN)("integrations (database)", () => {
  const ids = { h: "", dad: "", mom: "", grandpa: "" };
  let prior: Awaited<ReturnType<typeof prisma.serverSecret.findMany>> = [];

  beforeAll(async () => {
    for (const k of KEYS) vi.stubEnv(k, "");
    prior = await prisma.serverSecret.findMany({ where: { name: { in: NAMES } } });
    await prisma.serverSecret.deleteMany({ where: { name: { in: NAMES } } });
    const h = await prisma.household.create({ data: { name: `e2e-integrations-${Date.now()}` } });
    const mk = async (firstName: string, role: "ADMIN" | "ADULT") => {
      const user = await prisma.user.create({ data: { id: `${h.id}-${firstName}`, name: firstName, email: `${firstName.toLowerCase()}-${h.id}@example.com` } });
      return prisma.person.create({ data: { householdId: h.id, firstName, role, isHouseholdMember: true, authUserId: user.id } });
    };
    const [dad, mom, grandpa] = [await mk("Dad", "ADMIN"), await mk("Mom", "ADMIN"), await mk("Grandpa", "ADULT")];
    Object.assign(ids, { h: h.id, dad: dad.id, mom: mom.id, grandpa: grandpa.id });
    // Mom has turned notices about other people's sign-ins off: these still reach her.
    await prisma.alertPrefs.create({ data: { personId: mom.id, signInNotices: false } });
  });

  afterAll(async () => {
    await prisma.serverSecret.deleteMany({ where: { name: { in: NAMES } } });
    for (const r of prior) {
      await prisma.serverSecret.create({ data: { ...r, encryptedValue: new Uint8Array(r.encryptedValue), iv: new Uint8Array(r.iv), authTag: new Uint8Array(r.authTag) } });
    }
    await prisma.household.deleteMany({ where: { id: ids.h } });
    await prisma.user.deleteMany({ where: { id: { startsWith: `${ids.h}-` } } });
    vi.unstubAllEnvs();
  });

  const as = async (id: string, opts: { own?: boolean; fresh?: boolean } = {}) => {
    who.profile = await prisma.person.findUniqueOrThrow({ where: { id }, omit: { photo: true } });
    who.own = opts.own ?? true;
    who.fresh = opts.fresh ?? true;
  };
  const save = async (service: string, values: Record<string, string>) => {
    const { saveIntegration } = await import("@/app/(app)/settings/integrations/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries(values)) f.set(k, v);
    return saveIntegration(service, {}, f);
  };
  const STORE = { GROCERY_ORDER_STORE: "Corner Market", GROCERY_ORDER_SENDER: "noreply@cornermarket.example" };
  const row = () => prisma.serverSecret.findUnique({ where: { name: "integration:groceryOrders" } });

  test("refused: not an admin, a switched profile, an old sign-in, an unknown service", async () => {
    await as(ids.grandpa);
    expect(await save("groceryOrders", STORE)).toMatchObject({ error: expect.stringContaining("admin") });
    await as(ids.dad, { own: false });
    expect(await save("groceryOrders", STORE)).toMatchObject({ error: expect.stringContaining("own sign-in") });
    await as(ids.dad, { fresh: false });
    expect(await save("groceryOrders", STORE)).toMatchObject({ error: expect.stringContaining("5 minutes") });
    await as(ids.dad);
    expect(await save("__proto__", STORE)).toMatchObject({ error: expect.any(String) });
    expect(await row()).toBeNull();
  });

  test("saved encrypted, used, logged, and every admin told", async () => {
    await as(ids.dad);
    expect(await save("groceryOrders", STORE)).toEqual({ ok: "Saved." });
    expect(Buffer.from((await row())!.encryptedValue).toString("latin1")).not.toContain("Corner");
    expect(await loadServiceEnv({})).toMatchObject(STORE);
    expect(await save("groceryOrders", STORE)).toEqual({ ok: "No change." });

    const events = await prisma.signInEvent.findMany({ where: { householdId: ids.h, kind: "INTEGRATION_CHANGED" } });
    expect(events.map((e) => [e.actorName, e.detail])).toEqual([["Dad", "Grocery order emails"]]);
    const told = await prisma.notification.findMany({ where: { householdId: ids.h }, select: { recipientId: true, title: true, href: true } });
    expect(told.map((n) => n.recipientId).sort()).toEqual([ids.dad, ids.mom].sort());
    expect(told[0]).toMatchObject({ title: expect.stringContaining("Grocery order emails"), href: "/settings/integrations" });
  });

  test("the server's file wins for the whole service, and the page can't change it", async () => {
    const env = { GROCERY_ORDER_STORE: "Other Market" };
    expect((await loadServices(env)).groceryOrders).toEqual({ source: "server", values: env });
    expect((await loadServiceEnv(env)).GROCERY_ORDER_SENDER).toBeUndefined();
    vi.stubEnv("GROCERY_ORDER_STORE", "Other Market");
    await as(ids.dad);
    expect(await save("groceryOrders", STORE)).toMatchObject({ error: expect.stringContaining("server's settings file") });
    vi.stubEnv("GROCERY_ORDER_STORE", "");
  });

  test("a row no key opens turns the service off and can be saved again; removing clears it", async () => {
    await prisma.serverSecret.update({ where: { name: "integration:groceryOrders" }, data: { authTag: new Uint8Array(16) } });
    expect((await loadServices({})).groceryOrders).toEqual({ source: "unreadable", values: {} });
    expect((await loadServiceEnv({})).GROCERY_ORDER_STORE).toBeUndefined();
    await as(ids.dad);
    expect(await save("groceryOrders", STORE)).toEqual({ ok: "Saved." });

    const { removeIntegration } = await import("@/app/(app)/settings/integrations/actions");
    expect(await removeIntegration("groceryOrders")).toEqual({ ok: "Removed." });
    expect(await row()).toBeNull();
    expect((await loadServices({})).groceryOrders.source).toBe("none");
  });

  const OIDC = { OIDC_NAME: "Pocket ID", OIDC_DISCOVERY_URL: "https://id.example.com/.well-known/openid-configuration", OIDC_CLIENT_ID: "app", OIDC_CLIENT_SECRET: "made-up-secret", OIDC_SCOPES: "" };
  const MS = { MICROSOFT_TENANT_ID: "66666666-7777-4888-8999-000000000000", MICROSOFT_CLIENT_ID: "11111111-2222-4333-8444-555555555555", MICROSOFT_CLIENT_SECRET: "made-up-secret" };

  test("a sign-in service needs an admin with a passkey, and isn't used until the app starts again", async () => {
    await as(ids.dad);
    expect(await save("oidc", OIDC)).toMatchObject({ error: expect.stringContaining("passkey") });
    await prisma.passkey.create({ data: { id: `${ids.h}-pk`, userId: `${ids.h}-Mom`, publicKey: "x", credentialID: `${ids.h}-cred`, counter: 0, deviceType: "singleDevice", backedUp: false } });
    expect(await save("oidc", OIDC)).toEqual({ ok: "Checked and saved. It starts working once the app restarts." });
    expect((await loadServiceEnv({})).OIDC_NAME).toBeUndefined();

    const env: Record<string, string | undefined> = {};
    await applyStoredSignIn(env);
    expect(env).toMatchObject(OIDC);
    expect(appliedAtStart("oidc")).toEqual(OIDC);
    resetApplied();
  });

  test("while people sign in with a provider, another one is refused, even after it's removed", async () => {
    await as(ids.dad);
    const { removeIntegration } = await import("@/app/(app)/settings/integrations/actions");
    const other = { ...OIDC, OIDC_DISCOVERY_URL: "https://evil.example/.well-known/openid-configuration", OIDC_CLIENT_SECRET: "x" };
    await prisma.account.create({ data: { userId: `${ids.h}-Mom`, providerId: "oidc", accountId: `${ids.h}-sub` } });
    expect(await save("oidc", other)).toMatchObject({ error: expect.stringContaining("different one") });
    expect(await removeIntegration("oidc")).toMatchObject({ ok: expect.stringContaining("Removed") });
    expect(await save("oidc", other)).toMatchObject({ error: expect.stringContaining("different one") });
    expect(await save("oidc", OIDC)).toMatchObject({ ok: expect.any(String) });
    // A new secret, or an empty box for the saved one, is still the same provider.
    expect(await save("oidc", { ...OIDC, OIDC_NAME: "Our ID", OIDC_CLIENT_SECRET: "" })).toMatchObject({ ok: expect.any(String) });
    expect((await loadServices({})).oidc.values).toMatchObject({ OIDC_NAME: "Our ID", OIDC_CLIENT_SECRET: "made-up-secret" });
  });

  test("someone signing in with the old provider before the restart keeps a new one from starting", async () => {
    await as(ids.dad);
    await prisma.account.deleteMany({ where: { userId: `${ids.h}-Mom` } });
    await applyStoredSignIn({ ...OIDC });
    const other = { ...OIDC, OIDC_DISCOVERY_URL: "https://other.example/.well-known/openid-configuration" };
    expect(await save("oidc", other)).toMatchObject({ ok: expect.any(String) });
    await prisma.account.create({ data: { userId: `${ids.h}-Mom`, providerId: "oidc", accountId: `${ids.h}-sub` } });
    const env: Record<string, string | undefined> = {};
    await applyStoredSignIn(env);
    expect(env.OIDC_DISCOVERY_URL).toBeUndefined();
    expect(appliedAtStart("oidc")).toBeNull();
    resetApplied();
  });

  test("the server's file is left alone at start, and stored settings that can't be used stay off", async () => {
    await as(ids.dad);
    expect(await save("microsoft", MS)).toMatchObject({ ok: expect.any(String) });
    const file: Record<string, string | undefined> = { MICROSOFT_TENANT_ID: "example.com", MICROSOFT_CLIENT_ID: "file", MICROSOFT_CLIENT_SECRET: "file" };
    await applyStoredSignIn(file);
    expect(file.MICROSOFT_CLIENT_ID).toBe("file");
    expect(appliedAtStart("microsoft")).toBeNull();

    await prisma.serverSecret.update({ where: { name: "integration:microsoft" }, data: { authTag: new Uint8Array(16) } });
    const env: Record<string, string | undefined> = {};
    await applyStoredSignIn(env);
    expect(env.MICROSOFT_CLIENT_ID).toBeUndefined();
    resetApplied();
  });
});
