import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";

/**
 * `npm run test:db`: a pending charge the bank gives no time for is dated the day it was first
 * seen, and stays there on later syncs, so it doesn't move from one month's budget to the next.
 */
const RUN = import.meta.env.MODE === "db";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

describe.skipIf(!RUN)("a pending charge's day (database)", { timeout: 60_000 }, () => {
  const ids = { h: "", jar: "", conn: "" };
  let rows: object[] = [];
  const fetchFn = vi.fn(async () =>
    Response.json({ errors: [], accounts: [{ id: "A1", name: "Checking", currency: "USD", balance: "500.00", org: { name: "Bank" }, transactions: rows }] }),
  ) as unknown as typeof fetch;

  beforeAll(async () => {
    const h = await prisma.household.create({ data: { name: `e2e-pendingday-${Date.now()}` } });
    const dad = await prisma.person.create({ data: { householdId: h.id, firstName: "Dad", role: "ADMIN", isHouseholdMember: true } });
    const jar = await prisma.moneyJar.create({ data: { householdId: h.id, name: "Family", members: { create: [{ personId: dad.id }] } } });
    const { saveConnection } = await import("./sync");
    const conn = await saveConnection(jar.id, "SIMPLEFIN", "https://u:p@bridge.simplefin.org/simplefin", dad.id);
    Object.assign(ids, { h: h.id, jar: jar.id, conn: conn.id });
  });
  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: ids.h } });
  });

  const syncAt = async (iso: string) => {
    const { syncConnection } = await import("./sync");
    await syncConnection(ids.conn, { fetchFn, now: new Date(iso) });
    const row = await prisma.finTransaction.findFirstOrThrow({ where: { jarId: ids.jar, externalId: "P1" } });
    return `${row.postedOn.toISOString().slice(0, 10)}${row.pending ? " pending" : ""}`;
  };

  test("stays where it was first seen until the bank gives a day", async () => {
    rows = [{ id: "P1", posted: 0, pending: true, amount: "-40.00", description: "HARDWARE" }];
    expect(await syncAt("2025-11-30T17:00:00Z")).toBe("2025-11-30 pending");
    expect(await syncAt("2025-12-01T17:00:00Z")).toBe("2025-11-30 pending");
    // The bank adds when it happened, then posts it.
    rows = [{ id: "P1", posted: 0, transacted_at: Date.parse("2025-11-29T17:00:00Z") / 1000, pending: true, amount: "-40.00", description: "HARDWARE" }];
    expect(await syncAt("2025-12-02T17:00:00Z")).toBe("2025-11-29 pending");
    rows = [{ id: "P1", posted: Date.parse("2025-12-02T00:00:00Z") / 1000, amount: "-40.00", description: "HARDWARE" }];
    expect(await syncAt("2025-12-03T17:00:00Z")).toBe("2025-12-02");
  });
});
