import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyProcessZone } from "@/lib/household-zone";
import { syncAlert } from "./alerts";
import { billDaysOf } from "./calendar-bills";
import { findPaydays } from "./forecast";
import { parseGiftForm } from "./gifts";
import { parseAmazon } from "./order-mail/parse";
import { findRecurring, type RecurringRow } from "./recurring";

/** Days of the month past the 28th, and instants read as the household's day rather than UTC's. */
const charges = (...days: string[]): RecurringRow[] =>
  days.map((postedOn) => ({ key: "rent", label: "RENT", postedOn, amountCents: -90000, privacyCardToken: null, privacyCardMemo: null, category: null }));
const next = (...days: string[]) => findRecurring(charges(...days))[0].nextOn;

describe("a bill at the end of the month", () => {
  it("stays on its day after a short month", () => {
    expect(next("2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28")).toBe("2027-03-31");
    expect(next("2026-12-30", "2027-01-30", "2027-02-28")).toBe("2027-03-30");
    expect(next("2027-12-29", "2028-01-29", "2028-02-29")).toBe("2028-03-29");
  });

  it("is on its own day in every later month of the calendar", () => {
    const found = findRecurring(charges("2027-01-31", "2027-02-28", "2027-03-31"));
    expect(billDaysOf(found, [], new Set(), "2027-04-01", "2027-07-31").map((b) => b.day)).toEqual(["2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31"]);
  });

  it("isn't moved when the charges don't agree on a day, or it's the 28th", () => {
    expect(next("2026-12-28", "2027-01-28", "2027-02-28")).toBe("2027-03-28");
    // Weekends move these about: the last one's day is still the best guess.
    expect(next("2026-12-30", "2027-01-29", "2027-02-28")).toBe("2027-03-28");
  });
});

describe("monthly pay past the 28th", () => {
  const pay = (...days: string[]) =>
    findPaydays(
      days.map((postedOn) => ({ key: "acme", label: "ACME", postedOn, amountCents: 250000, category: { kind: "INCOME" as const } })),
      days[days.length - 1],
    )[0].nextOn;
  it("is expected on its own day", () => {
    expect(pay("2027-01-28", "2027-02-28", "2027-03-28")).toBe("2027-04-28");
    expect(pay("2027-01-29", "2027-02-28", "2027-03-29")).toBe("2027-04-29");
    expect(pay("2027-01-31", "2027-02-28", "2027-03-31")).toBe("2027-04-30");
  });
});

describe("the household's day in the evening", () => {
  beforeEach(() => {
    applyProcessZone("America/New_York");
  });
  afterEach(() => {
    applyProcessZone(null);
  });
  // 9 PM on Dec 10 in New York, already Dec 11 in UTC.
  const evening = new Date("2026-12-11T02:00:00Z");

  it("dates an order email by it", () => {
    expect(parseAmazon("Ordered 1 item: Lamps", ["Order # 111-1234567-7654321"], evening)?.orderedOn).toBe("2026-12-10");
  });

  it("says since when a bank feed hasn't synced", () => {
    const c = { id: "c1", provider: "SIMPLEFIN" as const, lastError: "x", lastSuccessAt: evening, createdAt: evening };
    expect(syncAlert({ id: "j1", name: "Family" }, c, new Date("2026-12-13T02:00:00Z"))?.title).toContain("since Dec 10.");
    applyProcessZone("Pacific/Kiritimati");
    expect(syncAlert({ id: "j1", name: "Family" }, c, new Date("2026-12-13T02:00:00Z"))?.title).toContain("since Dec 11.");
  });
});

describe("a surprise's day", () => {
  it("must exist", () => {
    const form = new FormData();
    form.append("hiddenFrom", "mom");
    form.append("revealOn", "2026-02-31");
    expect(parseGiftForm(form, ["mom"], "2026-02-01")).toEqual({ error: "Pick the day it can be seen." });
  });
});
