import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Phase 49: the server's clock follows the household's zone at run time (lib/household-zone.ts),
 * so nothing may fix a zone or a date when a module loads: an `Intl.DateTimeFormat` made once
 * keeps the zone it was made in, and a date worked out at load keeps the day the server started.
 * Read from the files themselves, like lib/forms-guard.test.ts. Functions (`= (…) =>`) are fine.
 */
const ROOT = path.resolve(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "generated" || e.name === "node_modules" ? [] : sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.includes(".test.") ? [p] : [];
  });
}

/** A top-level binding whose value (not a function) is made from the clock or a formatter. */
const FIXED_AT_LOAD = /^(?:export )?(?:const|let|var) \w+(?:: [^=]+)? = (?!\(|async |function|\w+ =>)[^\n]*(?:Intl\.DateTimeFormat\(|new Date\(|Date\.now\(\))/;

describe("nothing keeps a zone or a date from when the server started", () => {
  test("no module-level formatter or date", () => {
    const files = ["lib", "app", "components"].flatMap(sourceFiles).concat(["proxy.ts", "instrumentation.ts"]);
    const offenders = files.flatMap((f) =>
      fs
        .readFileSync(path.join(ROOT, f), "utf8")
        .split("\n")
        .flatMap((line, i) => (FIXED_AT_LOAD.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(offenders).toEqual([]);
  });

  test("the check catches what it's for", () => {
    expect(FIXED_AT_LOAD.test("const CURRENT_YEAR = new Date().getFullYear();")).toBe(true);
    expect(FIXED_AT_LOAD.test('export const DAY = new Intl.DateTimeFormat("en-US", { weekday: "long" });')).toBe(true);
    expect(FIXED_AT_LOAD.test("const toDay = (ms: number) => new Date(ms).toISOString();")).toBe(false);
  });
});

/**
 * The process zone must always match the zone the stored days were committed in, so it's only set
 * under the stored-days lock, by lib/household-zone.ts. Set anywhere else, a request holding an old
 * household row could put the old zone back, and new doses would be saved hours off.
 */
const SETS_ZONE = /process\.env\.TZ\s*=[^=]|delete process\.env\.TZ|\bapplyProcessZone\b/;

describe("only lib/household-zone.ts sets the process zone", () => {
  test("nothing else assigns TZ or applies a zone", () => {
    const files = ["lib", "app", "components"].flatMap(sourceFiles).concat(["proxy.ts", "instrumentation.ts"]);
    const offenders = files.filter((f) => f !== "lib/household-zone.ts" && SETS_ZONE.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
    expect(offenders).toEqual([]);
  });

  test("the check catches what it's for", () => {
    expect(SETS_ZONE.test('process.env.TZ = "UTC";')).toBe(true);
    expect(SETS_ZONE.test("applyProcessZone(zone);")).toBe(true);
    expect(SETS_ZONE.test('if (process.env.TZ === "UTC") return;')).toBe(false);
  });
});

/**
 * A day is 23 or 25 hours long twice a year, so a local day plus 24 hours can land on the wrong
 * date. Days are stepped by addDays and addMonths (lib/tasks/schedule.ts), which also handle zones
 * with no midnight on one day. Lengths of time (a session, "older than 30 days") still use hours,
 * and money days are UTC dates, where every day has 24.
 */
const STEPS_BY_HAND = /\.set(?:Date|Month|FullYear)\(|\b(?:today|tomorrow|midnight|weekStart|startOfWeek|dayStart|firstDay)\.getTime\(\) [-+] /;

describe("local days are stepped in one place", () => {
  test("no date stepped by hand", () => {
    const offenders = ["lib", "app", "components"].flatMap(sourceFiles).filter((f) => f !== "lib/tasks/schedule.ts").flatMap((f) =>
      fs
        .readFileSync(path.join(ROOT, f), "utf8")
        .split("\n")
        .flatMap((line, i) => (STEPS_BY_HAND.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(offenders).toEqual([]);
  });

  test("the check catches what it's for", () => {
    expect(STEPS_BY_HAND.test("d.setDate(d.getDate() + 7);")).toBe(true);
    expect(STEPS_BY_HAND.test("const until = new Date(today.getTime() + 7 * DAY_MS);")).toBe(true);
    expect(STEPS_BY_HAND.test("const days = (day.getTime() - today.getTime()) / DAY_MS;")).toBe(false);
    expect(STEPS_BY_HAND.test("const cutoff = new Date(now.getTime() - 30 * DAY_MS);")).toBe(false);
  });
});
