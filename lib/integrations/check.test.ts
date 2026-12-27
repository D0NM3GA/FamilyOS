import { describe, expect, test, vi } from "vitest";
import { checkService } from "./check";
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

  test("any one of a service's settings in the server's file makes the whole service the server's", () => {
    expect(fromServer("groceryOrders", { GROCERY_ORDER_STORE: "Corner Market" })).toEqual({ GROCERY_ORDER_STORE: "Corner Market" });
    expect(fromServer("groceryOrders", { GROCERY_ORDER_STORE: "  " })).toBeNull();
    expect([isServiceId("receipts"), isServiceId("constructor"), isServiceId(null)]).toEqual([true, false, false]);
  });
});
