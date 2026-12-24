import { afterEach, describe, expect, test } from "vitest";
import { goodUntilDefault } from "@/app/(app)/vehicles/card-item";
import { sameClock } from "@/components/away-time";
import { buildDesiredEvents } from "@/lib/calendar-sync/events";
import { applyProcessZone } from "@/lib/household-zone";
import { shapeCopiedEvents, type CopiedRow } from "@/lib/outlook-copy/view";
import { allDayRange, byDay } from "./event-days";

/** All-day events are stored at UTC midnight of their date; timed ones are instants. */
describe("events by the household's day", () => {
  afterEach(() => {
    applyProcessZone(null);
  });

  const week = () => ({ start: new Date(2026, 11, 20), end: new Date(2026, 11, 27) });

  test.each(["America/New_York", "Pacific/Pago_Pago", "UTC", "Asia/Tokyo", "Pacific/Kiritimati"])("a week's all-day events are its own seven dates (%s)", (zone) => {
    applyProcessZone(zone);
    expect(allDayRange(week())).toEqual({ start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-27T00:00:00Z") });
  });

  test("a range that ends during a day includes that day", () => {
    expect(allDayRange({ start: new Date(2026, 11, 20, 15), end: new Date(2026, 11, 21, 15) })).toEqual({ start: new Date("2026-12-20T00:00:00Z"), end: new Date("2026-12-22T00:00:00Z") });
  });

  const row = (title: string, startsAt: string, allDay: boolean): CopiedRow => ({
    calendarId: "c", kind: "FAMILY", personId: "mom", graphId: title, iCalUId: null, title, location: null, startsAt: new Date(startsAt), endsAt: new Date(Date.parse(startsAt) + 3_600_000), allDay, isPrivate: false,
  });

  test("Monday's all-day event comes after Sunday evening, and before Monday morning", () => {
    applyProcessZone("America/New_York");
    const rows = [row("Mon 9 AM", "2026-12-21T14:00:00Z", false), row("Mon all day", "2026-12-21T00:00:00Z", true), row("Sun 8 PM", "2026-12-21T01:00:00Z", false)];
    expect(rows.sort(byDay).map((r) => r.title)).toEqual(["Sun 8 PM", "Mon all day", "Mon 9 AM"]);
    expect(shapeCopiedEvents(rows.reverse(), { id: "mom", adult: true }, new Map()).map((e) => e.subject)).toEqual(["Sun 8 PM", "Mon all day", "Mon 9 AM"]);
  });

  test("a dose just before the clocks go back ends after it starts in Outlook", () => {
    const [e] = buildDesiredEvents(
      { dates: [], vehicles: [], school: [], tasks: [{ id: "t1", domain: "MED", title: "x", dueDate: new Date(2026, 10, 1, 1, 45), timed: true, assigneeName: null }] } as never,
      { includeDates: true, includeVehicles: true, includeChores: true, includeMeds: true, includeSchoolTasks: true, includeAssignments: true },
      { allDay: "America/New_York", timed: "America/New_York" },
    );
    expect(e.payload.end.dateTime > e.payload.start.dateTime).toBe(true);
  });

  test("paperwork good until the 31st stays on the 31st", () => {
    expect(goodUntilDefault(new Date(2025, 7, 31), 6, new Date(2026, 2, 15))).toBe("2026-08-31");
  });

  test("two zones are compared at the dose's time, not now", () => {
    // Phoenix has no daylight saving: Denver's clock in winter, an hour behind it in summer.
    expect(sameClock("America/Phoenix", "America/Denver", new Date("2027-01-15T15:00:00Z"))).toBe(true);
    expect(sameClock("America/Phoenix", "America/Denver", new Date("2027-07-15T15:00:00Z"))).toBe(false);
  });
});
