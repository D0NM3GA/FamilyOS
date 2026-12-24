import { describe, expect, it } from "vitest";
import { expandFeed } from "./parse";

/**
 * Feeds that name a time zone without defining it (no VTIMEZONE). The zone comes from the app's
 * own data (Intl), and every date in the event follows it: end, skipped days, moved days, last day.
 */
const event = (...lines: string[]) => ["BEGIN:VEVENT", "UID:a", "SUMMARY:Band", ...lines, "END:VEVENT", ""].join("\r\n");
const cal = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\n${body}END:VCALENDAR\r\n`;
const NOVEMBER = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-11-30T23:00:00Z"), fallbackZone: "America/New_York" };
const starts = (ics: string, opts = NOVEMBER) => expandFeed(ics, opts).events.map((e) => e.startsAt.toISOString().slice(0, 16));

describe("a zone the feed names but doesn't define", () => {
  it("reads a Windows zone name", () => {
    expect(starts(cal(event("DTSTART;TZID=Pacific Standard Time:20261110T090000", "DTEND;TZID=Pacific Standard Time:20261110T100000")))).toEqual(["2026-11-10T17:00"]);
  });

  it("reads the end in its own zone", () => {
    const [e] = expandFeed(cal(event("DTSTART;TZID=America/New_York:20261110T090000", "DTEND;TZID=America/Chicago:20261110T103000")), NOVEMBER).events;
    expect([e.startsAt, e.endsAt]).toEqual([new Date("2026-11-10T14:00:00Z"), new Date("2026-11-10T16:30:00Z")]);
  });

  const weekly = ["DTSTART;TZID=America/New_York:20261103T090000", "DTEND;TZID=America/New_York:20261103T100000", "RRULE:FREQ=WEEKLY"];

  it("leaves out a day skipped in UTC", () => {
    expect(starts(cal(event(...weekly, "EXDATE:20261117T140000Z")))).toEqual(["2026-11-03T14:00", "2026-11-10T14:00", "2026-11-24T14:00"]);
  });

  it("moves a day whose original time is in UTC", () => {
    const moved = event("RECURRENCE-ID:20261117T140000Z", "DTSTART;TZID=America/New_York:20261117T130000", "DTEND;TZID=America/New_York:20261117T140000");
    expect(starts(cal(event(...weekly) + moved))).toEqual(["2026-11-03T14:00", "2026-11-10T14:00", "2026-11-17T18:00", "2026-11-24T14:00"]);
  });

  it("ends a series at its UTC last time", () => {
    const daily = (zone: string, start: string, until: string) => cal(event(`DTSTART;TZID=${zone}:${start}`, "DURATION:PT30M", `RRULE:FREQ=DAILY;UNTIL=${until}`));
    // 8 AM in Sydney (UTC+11) is 21:00 UTC the day before.
    expect(starts(daily("Australia/Sydney", "20261110T080000", "20261111T210000Z"))).toEqual(["2026-11-09T21:00", "2026-11-10T21:00", "2026-11-11T21:00"]);
    // 2 AM in New York is 07:00 UTC: the 12th's comes after the last time.
    expect(starts(daily("America/New_York", "20261110T020000", "20261112T060000Z"))).toEqual(["2026-11-10T07:00", "2026-11-11T07:00"]);
  });

  it("still uses the household's zone for a name nobody knows", () => {
    expect(starts(cal(event("DTSTART;TZID=School Time:20261110T090000", "DTEND;TZID=School Time:20261110T100000")))).toEqual(["2026-11-10T14:00"]);
  });

  it("keeps the clock time through a clock change", () => {
    const opts = { ...NOVEMBER, from: new Date("2026-10-25T00:00:00Z"), to: new Date("2026-11-12T00:00:00Z") };
    expect(starts(cal(event("DTSTART;TZID=America/New_York:20261027T090000", "DURATION:PT1H", "RRULE:FREQ=WEEKLY")), opts)).toEqual(["2026-10-27T13:00", "2026-11-03T14:00", "2026-11-10T14:00"]);
  });

  it("finds an old day of a long series that was moved into the window", () => {
    const series = event("DTSTART;TZID=America/New_York:20210104T090000", "DURATION:PT1H", "RRULE:FREQ=WEEKLY;UNTIL=20220101T000000Z");
    const moved = event("RECURRENCE-ID;TZID=America/New_York:20210315T090000", "DTSTART;TZID=America/New_York:20261112T100000", "DURATION:PT1H");
    expect(starts(cal(series + moved))).toEqual(["2026-11-12T15:00"]);
  });

  it("makes a zone's formatter once, however many events use it", () => {
    const original = Intl.DateTimeFormat;
    let made = 0;
    class Counting extends original {
      constructor(...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
        super(...args);
        made++;
      }
    }
    Intl.DateTimeFormat = Counting as unknown as typeof Intl.DateTimeFormat;
    try {
      expandFeed(cal(event("DTSTART;TZID=America/Denver:20210104T090000", "DURATION:PT1H", "RRULE:FREQ=DAILY")), NOVEMBER);
    } finally {
      Intl.DateTimeFormat = original;
    }
    // Every conversion made its own before, thousands for a series this old.
    expect(made).toBeLessThan(5);
  });
});
