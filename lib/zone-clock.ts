/**
 * Clock times in a named zone, with the app's own zone data (ICU, through Intl): school feeds use
 * it for floating times (Phase 18.5), and Phase 49 to move stored days from one zone to another.
 * Never Postgres's: its zone list can lack names Intl calls canonical (Asia/Calcutta).
 */

/**
 * One formatter per zone: making one costs far more than using it, and a school feed converts
 * thousands of times. Each names its zone, so none depends on the process zone (Phase 49).
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The date and clock time `instant` shows in `timeZone`. */
export function wallClock(instant: Date, timeZone: string) {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour"), mi: get("minute"), s: get("second"), ms: instant.getUTCMilliseconds() };
}

/** Offset of `timeZone` from UTC at `instant`, in ms. */
function zoneOffset(timeZone: string, instant: number): number {
  const c = wallClock(new Date(instant - (instant % 1000)), timeZone);
  return Date.UTC(c.y, c.mo - 1, c.d, c.h, c.mi, c.s) - (instant - (instant % 1000));
}

const DAY_MS = 86_400_000;

/**
 * A wall-clock time in `timeZone` -> the instant it names, the same one `new Date(y, m, d, h, mi)`
 * gives with the process in that zone (lib/zone-clock.test.ts), since stored days are written that
 * way. A time a clock change skips lands that much later (1:30 on a night that jumps from 1 to 2 is
 * 2:30); a time it repeats is the first of the two.
 */
export function wallClockToInstant(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): Date {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const before = zoneOffset(timeZone, wall - DAY_MS);
  const after = zoneOffset(timeZone, wall + DAY_MS);
  if (before === after) return new Date(wall - before);
  // A change is near: the first instant that shows this time, or, if none does, the skipped time
  // read with the offset from before the change.
  const found = [wall - before, wall - after].sort((a, b) => a - b).find((at) => at + zoneOffset(timeZone, at) === wall);
  return new Date(found ?? wall - before);
}

/** The same date and clock time in `to` as `instant` shows in `from` (milliseconds kept). */
export function sameClockIn(instant: Date, from: string, to: string): Date {
  const c = wallClock(instant, from);
  return new Date(wallClockToInstant(c.y, c.mo, c.d, c.h, c.mi, c.s, to).getTime() + c.ms);
}
