import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadSchoolEvents } from "@/lib/calendar/sources";
import { getCopiedEvents } from "@/lib/outlook-copy/view";
import { prisma } from "@/lib/prisma";
import { getUpcomingSchoolEvents } from "@/lib/school/queries";

/** Which day an event is on, read back from a real database (`npm run test:db`). */
const RUN = import.meta.env.MODE === "db";

describe.skipIf(!RUN)("events by the household's day (database)", () => {
  const zone = "America/New_York";
  const ids = { h: "", calendar: "", feed: "" };
  let mom: { id: string; householdId: string; role: "ADULT"; isHouseholdMember: boolean };

  beforeAll(async () => {
    const h = await prisma.household.create({ data: { name: `e2e event days ${Date.now()}`, timezone: zone } });
    const p = await prisma.person.create({ data: { householdId: h.id, firstName: "Mom", role: "ADULT", isHouseholdMember: true } });
    mom = { id: p.id, householdId: h.id, role: "ADULT", isHouseholdMember: true };
    const calendar = await prisma.outlookCalendar.create({ data: { householdId: h.id, kind: "FAMILY", personId: p.id, mailbox: "mom@example.com" } });
    const none = new Uint8Array([0]);
    const feed = await prisma.schoolFeed.create({ data: { householdId: h.id, name: "Lincoln", forFamily: true, encryptedValue: none, iv: none, authTag: none, urlHash: `days-${h.id}`, host: "school.example" } });
    Object.assign(ids, { h: h.id, calendar: calendar.id, feed: feed.id });
  });

  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: ids.h } });
  });

  test("a week shows its own all-day events, not next Sunday's", async () => {
    const days = ["2026-12-19", "2026-12-20", "2026-12-26", "2026-12-27"];
    await prisma.outlookEvent.createMany({
      data: days.map((d) => ({ outlookCalendarId: ids.calendar, graphId: d, title: d, allDay: true, isPrivate: false, startsAt: new Date(`${d}T00:00:00Z`), endsAt: new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000) })),
    });
    const r = await getCopiedEvents(mom, { start: new Date(2026, 11, 20), end: new Date(2026, 11, 27) });
    expect(r.ok && r.events.map((e) => e.subject)).toEqual(["2026-12-20", "2026-12-26"]);
  });

  test("a month grid shows every school event, past the 200th", async () => {
    const from = Date.UTC(2027, 1, 28, 15);
    await prisma.schoolFeedEvent.createMany({
      data: Array.from({ length: 252 }, (_, i) => {
        const startsAt = new Date(from + Math.floor(i / 6) * 86_400_000 + (i % 6) * 3_600_000);
        return { feedId: ids.feed, occurrenceKey: `grid-${i}`, uid: `grid-${i}`, title: `Class ${i}`, allDay: false, startsAt, endsAt: new Date(startsAt.getTime() + 1_800_000) };
      }),
    });
    const rows = await loadSchoolEvents(mom, new Date(2027, 1, 28), new Date(2027, 3, 11), zone);
    expect(rows).toHaveLength(252);
  });

  test("upcoming school events: this evening comes before tomorrow's all-day one", async () => {
    await prisma.schoolFeedEvent.deleteMany({ where: { feedId: ids.feed } });
    const now = new Date();
    const late = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21);
    const tomorrow = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    await prisma.schoolFeedEvent.createMany({
      data: [
        { feedId: ids.feed, occurrenceKey: "off", uid: "off", title: "No school", allDay: true, startsAt: tomorrow, endsAt: new Date(tomorrow.getTime() + 86_400_000) },
        { feedId: ids.feed, occurrenceKey: "concert", uid: "concert", title: "Concert", allDay: false, startsAt: late, endsAt: new Date(late.getTime() + 3_600_000) },
      ],
    });
    expect((await getUpcomingSchoolEvents(mom, { days: 7, timeZone: zone })).map((e) => e.title)).toEqual(["Concert", "No school"]);
  });
});
