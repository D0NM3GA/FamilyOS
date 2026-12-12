import { describe, expect, test } from "vitest";
import { changeKey, rescheduleToday, type TodayDose } from "./reschedule";
import type { TaskDefinitionLike } from "@/lib/tasks/instances";

const at = (h: number, m = 0) => new Date(2026, 11, 12, h, m);
const daily = (times: string[]): TaskDefinitionLike => ({
  frequencyType: "DAILY",
  startDate: new Date(2026, 11, 1),
  interval: null,
  daysOfWeek: [],
  timesOfDay: times,
  assignmentStrategy: "FIXED",
});
const dose = (id: string, h: number, status: TodayDose["status"] = "DONE", movedFrom: Date | null = null): TodayDose => ({
  id,
  dueDate: at(h),
  movedFrom,
  status,
  assignedToId: "ivy",
});

describe("changing a medicine's times after today's dose", () => {
  const noon = at(12);

  test("8:00 taken, moved to 9:00: asks, and 'already taken' moves the dose to 9:00", () => {
    const change = rescheduleToday(daily(["09:00"]), [dose("a", 8)], noon);
    expect(change).toEqual({
      taken: [dose("a", 8)],
      comingDue: [at(9)],
      moves: [{ id: "a", from: at(8), to: at(9) }],
    });
  });

  test("moved later in the day too: 8:00 taken, now 8:00 PM", () => {
    expect(rescheduleToday(daily(["20:00"]), [dose("a", 8)], noon)?.comingDue).toEqual([at(20)]);
  });

  test("twice a day, both shifted an hour with the morning one taken: the morning dose moves, the evening one stays a dose", () => {
    const change = rescheduleToday(daily(["09:00", "21:00"]), [dose("a", 8), dose("b", 20, "PENDING")], noon);
    // Only the morning dose is in question; 9:00 PM is the evening dose, still to take.
    expect(change?.comingDue).toEqual([at(9)]);
    expect(change?.moves).toEqual([{ id: "a", from: at(8), to: at(9) }]);
  });

  test("a second dose added at a new time while the first stays: nothing to ask, the new one is new", () => {
    expect(rescheduleToday(daily(["08:00", "20:00"]), [dose("a", 8)], noon)).toBeNull();
  });

  test("nothing taken today, or only waiting or missed doses: nothing to ask", () => {
    expect(rescheduleToday(daily(["09:00"]), [], noon)).toBeNull();
    expect(rescheduleToday(daily(["09:00"]), [dose("a", 8, "PENDING")], noon)).toBeNull();
    expect(rescheduleToday(daily(["09:00"]), [dose("a", 8, "SKIPPED")], noon)).toBeNull();
  });

  test("a schedule with nothing today (every other day, or switched to as needed): nothing to ask", () => {
    const everyOther: TaskDefinitionLike = { ...daily(["09:00"]), frequencyType: "INTERVAL_DAYS", interval: 2, startDate: new Date(2026, 11, 11) };
    expect(rescheduleToday(everyOther, [dose("a", 8)], noon)).toBeNull();
    expect(rescheduleToday({ ...daily([]), frequencyType: "AS_NEEDED" }, [dose("a", 8)], noon)).toBeNull();
  });

  test("a dose already moved once keeps where it first was", () => {
    const change = rescheduleToday(daily(["10:00"]), [dose("a", 9, "DONE", at(8))], noon);
    expect(change?.moves).toEqual([{ id: "a", from: at(8), to: at(10) }]);
  });

  test("the key changes when the question does", () => {
    const one = rescheduleToday(daily(["09:00"]), [dose("a", 8)], noon)!;
    const two = rescheduleToday(daily(["10:00"]), [dose("a", 8)], noon)!;
    expect(changeKey(one)).not.toBe(changeKey(two));
    expect(changeKey(one)).toBe(changeKey(rescheduleToday(daily(["09:00"]), [dose("a", 8)], noon)!));
  });
});
