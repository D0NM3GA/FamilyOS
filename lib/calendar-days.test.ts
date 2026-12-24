import { afterEach, describe, expect, test } from "vitest";
import { stillSnoozed } from "@/lib/groceries/queries";
import { mealWeekStart } from "@/lib/groceries/meals";
import { computePantrySuggestions } from "@/lib/groceries/pantry";
import { applyProcessZone } from "@/lib/household-zone";
import { dueLook } from "@/lib/work-items/types";
import { planInstances, type TaskDefinitionLike } from "@/lib/tasks/instances";
import { addDays, atMidnight, dayNumber } from "@/lib/tasks/schedule";

/**
 * Calendar days in zones whose clocks change at midnight (that day starts at 1 AM), or whose
 * offset is around zero. Every day must still be its own `new Date(y, m, d)`: days are compared,
 * looked up and kept unique by that instant.
 */
const daily = (startDate: Date, extra: Partial<TaskDefinitionLike> = {}): TaskDefinitionLike => ({
  frequencyType: "DAILY",
  startDate,
  interval: null,
  daysOfWeek: [],
  timesOfDay: [],
  assignmentStrategy: "FIXED",
  ...extra,
});

describe("calendar days across a clock change", () => {
  afterEach(() => {
    applyProcessZone(null);
  });

  test.each(["America/New_York", "Europe/London", "America/Santiago", "Africa/Cairo", "America/Havana", "Asia/Beirut", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Australia/Lord_Howe"])(
    "stepping a day at a time through two years lands on each day's own midnight (%s)",
    (zone) => {
      applyProcessZone(zone);
      const wrong: string[] = [];
      let day = new Date(2026, 0, 1);
      const first = dayNumber(day)!;
      for (let i = 1; i <= 800; i++) {
        day = addDays(day, 1);
        if (day.getTime() !== new Date(2026, 0, 1 + i).getTime() || dayNumber(day) !== first + i) wrong.push(day.toString());
      }
      expect(wrong).toEqual([]);
    },
  );

  test("a time of day still keeps its clock time when days are added", () => {
    applyProcessZone("America/New_York");
    expect(addDays(new Date(2027, 2, 13, 8, 30), 1)).toEqual(new Date(2027, 2, 14, 8, 30));
  });

  test("a course that starts on a day with no midnight has every dose, and a chore isn't planned twice", () => {
    applyProcessZone("America/Santiago");
    const start = new Date(2026, 8, 6);
    const doses = planInstances(daily(start, { timesOfDay: ["08:00"], endDate: new Date(2026, 8, 10) }), [], [], start, new Date(2026, 8, 20));
    expect(doses.map((d) => d.dueDate.getDate())).toEqual([6, 7, 8, 9, 10]);
    const monday = { dueDate: new Date(2026, 8, 7), assignedToId: null };
    const chore = daily(new Date(2026, 7, 31), { frequencyType: "DAYS_OF_WEEK", daysOfWeek: [1] });
    expect(planInstances(chore, [monday], [], start, new Date(2026, 8, 8))).toEqual([]);
  });

  test("tomorrow isn't today on a day with no midnight", () => {
    applyProcessZone("America/Santiago");
    expect(dueLook(new Date(2026, 8, 7), atMidnight(new Date(2026, 8, 6, 12)), false).label).toBe(
      dueLook(new Date(2026, 8, 9), atMidnight(new Date(2026, 8, 8, 12)), false).label,
    );
  });

  test("a week's dinners are looked up by each day's own midnight", () => {
    applyProcessZone("America/Santiago");
    const start = mealWeekStart(new Date(2026, 8, 9));
    expect([1, 6].map((n) => addDays(start, n))).toEqual([new Date(2026, 8, 7), new Date(2026, 8, 12)]);
  });

  test("weekly milk is due after a week in London, though the clocks changed", () => {
    applyProcessZone("Europe/London");
    const bought = [15, 22, 29].map((d) => ({ key: "milk", label: "Milk", productId: null, purchasedAt: new Date(2026, 2, d, 10) }));
    expect(computePantrySuggestions(bought, new Date(2026, 3, 5, 10)).map((s) => s.key)).toEqual(["milk"]);
  });

  test("Still have some lasts its whole gap across a clock change", () => {
    applyProcessZone("Europe/London");
    // Bought Mar 28, snoozed Mar 29 (the clocks change), checked Mar 31.
    const now = new Date(2026, 2, 31, 10);
    const daysSinceLast = dayNumber(now)! - dayNumber(new Date(2026, 2, 28, 10))!;
    expect(stillSnoozed(new Date(2026, 2, 29, 10), { lastsDays: 7, daysSinceLast }, now)).toBe(true);
  });
});
