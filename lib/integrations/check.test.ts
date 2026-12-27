import { describe, expect, test, vi } from "vitest";
import { checkService, keepSecrets } from "./check";
import { recordApplied, resetApplied } from "./applied";
import { probeMicrosoft } from "./microsoft-probe";
import { canRestart, waitingForRestart } from "./restart";
import { fromServer, isServiceId } from "./settings";

describe("checking a service before it's saved", () => {
  test("receipt reading: only a custom-subdomain address, and only once Azure answers", async () => {
    const probe = vi.fn(async () => null as string | null);
    expect(await checkService("receipts", { DOCINTEL_ENDPOINT: "https://evil.example/" }, { probe })).toMatchObject({ ok: false });
    expect(probe).not.toHaveBeenCalled();
    expect(await checkService("receipts", { DOCINTEL_ENDPOINT: " https://familyos-docs.cognitiveservices.azure.com " }, { probe })).toEqual({
      ok: true,
      values: { DOCINTEL_ENDPOINT: "https://familyos-docs.cognitiveservices.azure.com/" },
    });
    probe.mockResolvedValueOnce("Azure refused the app.");
    expect(await checkService("receipts", { DOCINTEL_ENDPOINT: "https://familyos-docs.cognitiveservices.azure.com/" }, { probe })).toEqual({ ok: false, error: "Azure refused the app." });
  });

  test("grocery orders: both boxes, each error about its own box", async () => {
    const check = (store: string, sender: string) => checkService("groceryOrders", { GROCERY_ORDER_STORE: store, GROCERY_ORDER_SENDER: sender });
    expect(await check("Corner Market", " NoReply@CornerMarket.example ")).toEqual({ ok: true, values: { GROCERY_ORDER_STORE: "Corner Market", GROCERY_ORDER_SENDER: "noreply@cornermarket.example" } });
    expect(await check("", "noreply@cornermarket.example")).toMatchObject({ error: expect.stringContaining("both") });
    expect(await check("(.*)", "noreply@cornermarket.example")).toMatchObject({ error: expect.stringContaining("name") });
    expect(await check("Corner Market", "x' or 1 eq 1 or 'a@b.example")).toMatchObject({ error: expect.stringContaining("email address") });
  });

  test("the contact goes out in a request header, so plain characters only", async () => {
    expect(await checkService("contact", { CONTACT_EMAIL: " admin@example.com " })).toEqual({ ok: true, values: { CONTACT_EMAIL: "admin@example.com" } });
    for (const bad of ["", "admin", "admin@example.com\r\nX-Evil: 1", "ädmin@example.com"]) expect(await checkService("contact", { CONTACT_EMAIL: bad }), bad).toMatchObject({ ok: false });
  });

  const MS = { MICROSOFT_TENANT_ID: "66666666-7777-4888-8999-000000000000", MICROSOFT_CLIENT_ID: "11111111-2222-4333-8444-555555555555", MICROSOFT_CLIENT_SECRET: "made-up" };
  const OIDC = { OIDC_NAME: "Pocket ID", OIDC_DISCOVERY_URL: "https://id.example.com/.well-known/openid-configuration", OIDC_CLIENT_ID: "app", OIDC_CLIENT_SECRET: "made-up", OIDC_SCOPES: "" };

  test("Microsoft: whole ids only, then Microsoft is asked", async () => {
    const microsoft = vi.fn(async () => null as string | null);
    for (const tenant of ["common", "https://login.microsoftonline.com/x", "", "example.com"]) {
      expect(await checkService("microsoft", { ...MS, MICROSOFT_TENANT_ID: tenant }, { microsoft }), tenant).toMatchObject({ error: expect.stringContaining("tenant ID") });
    }
    expect(await checkService("microsoft", { ...MS, MICROSOFT_CLIENT_SECRET: " " }, { microsoft })).toMatchObject({ ok: false });
    expect(microsoft).not.toHaveBeenCalled();
    expect(await checkService("microsoft", MS, { microsoft })).toEqual({ ok: true, values: MS });
    microsoft.mockResolvedValueOnce("No.");
    expect(await checkService("microsoft", MS, { microsoft })).toEqual({ ok: false, error: "No." });
  });

  test("another provider: https, a name for the button, the needed scopes, then its own settings are read", async () => {
    const oidc = vi.fn(async () => null as string | null);
    const check = (over: Record<string, string>) => checkService("oidc", { ...OIDC, ...over }, { oidc });
    expect(await check({ OIDC_DISCOVERY_URL: "http://id.example.com/" })).toMatchObject({ error: expect.stringContaining("https://") });
    expect(await check({ OIDC_NAME: "<b>x</b>" })).toMatchObject({ error: expect.stringContaining("name") });
    expect(await check({ OIDC_SCOPES: "openid" })).toMatchObject({ error: expect.stringContaining("email") });
    expect(oidc).not.toHaveBeenCalled();
    expect(await check({})).toEqual({ ok: true, values: OIDC });
    oidc.mockResolvedValueOnce("the provider answered 404");
    expect(await check({})).toEqual({ ok: false, error: "Couldn't use that address: the provider answered 404." });
  });

  test("a saved secret is kept only for the same address and ids, so it can't be sent somewhere new", () => {
    const blank = { ...OIDC, OIDC_CLIENT_SECRET: "" };
    expect(keepSecrets("oidc", { ...blank, OIDC_NAME: "New name" }, OIDC)).toMatchObject({ OIDC_NAME: "New name", OIDC_CLIENT_SECRET: "made-up" });
    expect(keepSecrets("oidc", { ...blank, OIDC_DISCOVERY_URL: "https://evil.example/.well-known/openid-configuration" }, OIDC).OIDC_CLIENT_SECRET).toBe("");
    expect(keepSecrets("oidc", { ...blank, OIDC_CLIENT_ID: "other" }, OIDC).OIDC_CLIENT_SECRET).toBe("");
    expect(keepSecrets("oidc", { ...blank, OIDC_CLIENT_SECRET: "new" }, OIDC).OIDC_CLIENT_SECRET).toBe("new");
    expect(keepSecrets("microsoft", { ...MS, MICROSOFT_CLIENT_SECRET: "" }, {}).MICROSOFT_CLIENT_SECRET).toBe("");
  });

  test("Microsoft's own error codes become fixed words, never its message", async () => {
    const ask = (body: unknown, status = 401) =>
      probeMicrosoft({ tenantId: MS.MICROSOFT_TENANT_ID, clientId: MS.MICROSOFT_CLIENT_ID, clientSecret: "x" }, { fetchFn: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch });
    expect(await ask({ access_token: "t" }, 200)).toBeNull();
    expect(await ask({ error_codes: [7000215], error_description: "MARKER" })).toMatch(/Value, not its Secret ID/);
    expect(await ask({ error_codes: [700016] })).toMatch(/client ID/);
    expect(await ask({ error_codes: ["constructor", 1], error_description: "MARKER" })).toMatch(/refused these settings \(401\)/);
  });

  test("a change to a sign-in service waits for a restart; anything else doesn't", () => {
    const none = { source: "none" as const, values: {} };
    const states = (over: object) => ({ microsoft: none, oidc: none, receipts: none, groceryOrders: none, contact: none, ...over });
    const app = (values: Record<string, string>) => ({ source: "app" as const, values });
    resetApplied();
    expect(waitingForRestart(states({ contact: app({ CONTACT_EMAIL: "admin@example.com" }) }))).toEqual([]);
    expect(waitingForRestart(states({ microsoft: app(MS) }))).toEqual(["microsoft"]);
    recordApplied("microsoft", MS);
    expect(waitingForRestart(states({ microsoft: app(MS) }))).toEqual([]);
    expect(waitingForRestart(states({ microsoft: app({ ...MS, MICROSOFT_CLIENT_SECRET: "new" }) }))).toEqual(["microsoft"]);
    expect(waitingForRestart(states({}))).toEqual(["microsoft"]);
    expect(canRestart({})).toBe(false);
    resetApplied();
  });

  test("any one of a service's settings in the server's file makes the whole service the server's", () => {
    expect(fromServer("groceryOrders", { GROCERY_ORDER_STORE: "Corner Market" })).toEqual({ GROCERY_ORDER_STORE: "Corner Market" });
    expect(fromServer("groceryOrders", { GROCERY_ORDER_STORE: "  " })).toBeNull();
    expect([isServiceId("receipts"), isServiceId("constructor"), isServiceId(null)]).toEqual([true, false, false]);
  });
});
