import { atMidnight } from "@/lib/tasks/schedule";

/**
 * Calendar events by the household's day. All-day events are stored at UTC midnight of their date
 * and timed ones as instants, so comparing the two directly puts an all-day event hours, and often
 * a day, from where it is. Server only: a day here is the process zone's (lib/household-zone.ts).
 */
type Placed = { start: Date; isAllDay: boolean } | { startsAt: Date; allDay: boolean };

const utcDay = (d: Date, plus = 0) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + plus));

/** [start, end) as all-day events are stored: every date the range touches. */
export function allDayRange(range: { start: Date; end: Date }): { start: Date; end: Date } {
  const endsOnDay = range.end.getTime() === atMidnight(range.end).getTime();
  return { start: utcDay(range.start), end: utcDay(range.end, endsOnDay ? 0 : 1) };
}

const placed = (e: Placed) => ("start" in e ? { at: e.start, allDay: e.isAllDay } : { at: e.startsAt, allDay: e.allDay });
const localStart = ({ at, allDay }: ReturnType<typeof placed>) => (allDay ? new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) : at).getTime();

/** Sorts events as a day reads: its all-day ones first, then by time. */
export function byDay(a: Placed, b: Placed): number {
  const [x, y] = [placed(a), placed(b)];
  return localStart(x) - localStart(y) || Number(y.allDay) - Number(x.allDay);
}
