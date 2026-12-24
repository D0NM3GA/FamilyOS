import { expect, test, vi } from "vitest";

/** Outlook answers with the all-day event next to the range; the week leaves it out. */
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  graphFetchJson: async (url: string) => {
    if (!url.includes("calendarView")) return { value: [] };
    const day = (id: string, from: string, to: string) => ({ id, subject: id, isAllDay: true, start: { dateTime: `${from}T00:00:00.0000000`, timeZone: "UTC" }, end: { dateTime: `${to}T00:00:00.0000000`, timeZone: "UTC" } });
    return { value: [day("Saturday", "2026-12-26", "2026-12-27"), day("next Sunday", "2026-12-27", "2026-12-28")] };
  },
}));

test("a week read live from Outlook ends on Saturday", async () => {
  const { getCalendarEvents } = await import("./calendar");
  const r = await getCalendarEvents("mom", { start: new Date(2026, 11, 20), end: new Date(2026, 11, 27) });
  expect(r.ok && r.events.map((e) => e.subject)).toEqual(["Saturday"]);
});
