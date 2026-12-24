import { afterEach, describe, expect, test } from "vitest";
import { applyProcessZone } from "./household-zone";
import { sameClockIn, wallClock, wallClockToInstant } from "./zone-clock";

/**
 * Stored days are written with `new Date(y, m, d, h, mi)` in the process zone and moved between
 * zones with wallClockToInstant, so the two must name the same instant for every clock time, or a
 * moved dose and a newly planned one differ and both appear.
 */
const at = (iso: string) => new Date(iso);

/** Each zone with days whose clocks change (2026 and 2027). Santiago, Cairo and Havana skip or repeat midnight. */
const CHANGES: [string, [number, number, number][]][] = [
  ["America/New_York", [[2027, 3, 14], [2026, 11, 1]]],
  ["Europe/London", [[2027, 3, 28], [2026, 10, 25]]],
  ["America/Santiago", [[2026, 9, 6], [2027, 4, 3], [2027, 4, 4]]],
  ["Africa/Cairo", [[2027, 4, 30], [2026, 10, 29], [2026, 10, 30]]],
  ["America/Havana", [[2027, 3, 14], [2026, 11, 1]]],
  ["Australia/Lord_Howe", [[2026, 10, 4], [2027, 4, 4]]],
  ["Pacific/Auckland", [[2026, 9, 27], [2027, 4, 4]]],
  ["Pacific/Kiritimati", [[2026, 12, 31]]],
  ["Pacific/Pago_Pago", [[2026, 12, 31]]],
  ["Asia/Kathmandu", [[2028, 2, 29]]],
];

describe("wallClockToInstant", () => {
  afterEach(() => {
    applyProcessZone(null);
  });

  test.each(CHANGES)("names the same instant as Date does in %s, through skipped and repeated hours", (zone, days) => {
    applyProcessZone(zone);
    const different: string[] = [];
    for (const [y, mo, d] of days) {
      for (let minute = 0; minute < 24 * 60; minute += 15) {
        const h = Math.floor(minute / 60);
        const ours = wallClockToInstant(y, mo, d, h, minute % 60, 0, zone).toISOString();
        const dates = new Date(y, mo - 1, d, h, minute % 60).toISOString();
        if (ours !== dates) different.push(`${y}-${mo}-${d} ${h}:${minute % 60}: ${ours}, Date says ${dates}`);
      }
    }
    expect(different).toEqual([]);
  });

  test("a day moved to a zone that skips that midnight keeps its date", () => {
    // Midnight in New York on Sep 6 2026, when Santiago's clocks go from midnight to 1 AM.
    const moved = sameClockIn(at("2026-09-06T04:00:00Z"), "America/New_York", "America/Santiago");
    expect(wallClock(moved, "America/Santiago")).toMatchObject({ y: 2026, mo: 9, d: 6, h: 1 });
  });
});
