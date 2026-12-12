import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

/**
 * After Phase 70: a private medicine is seen only by its person and the admins, and that rule
 * lives in lib/tasks/med-visibility.ts. Like kid-scope-guard.test.ts, this reads the source: any
 * file that reads medicines must use that helper (or pass a `seenBy` to a query that does), so a
 * new page or summary can't forget it. A file that only reshapes rows already filtered, or is
 * the admins' whole-household backup, is listed below with why.
 */
const ROOT = path.resolve(__dirname, "..", "..");

const EXEMPT: Record<string, string> = {
  "lib/calendar/agenda.ts": "shapes the rows lib/calendar/sources.ts loads with seenBy",
  "lib/calendar-sync/events.ts": "shapes the rows lib/calendar-sync/run.ts loads with seenBy \"shared\"",
  "lib/backup/build.ts": "the household backup is the admins', and carries the private flag itself",
};

const READS_MEDICINES = /"MED"|\.medication\.(find|count|groupBy)|medication: \{ (select|include)|medication: true/;
const USES_HELPER = /med-visibility|seenBy/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return rel === path.join("app", "generated") ? [] : sourceFiles(rel);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [rel] : [];
  });
}

const files = ["app", "lib", "components"].flatMap(sourceFiles).map((f) => f.split(path.sep).join("/"));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

describe("a private medicine stays with its person and the admins", () => {
  test("every file that reads medicines goes through the visibility helper", () => {
    const readers = files.filter((f) => READS_MEDICINES.test(read(f)));
    // The scan itself still finds them (a renamed field would otherwise pass everything).
    expect(readers.length).toBeGreaterThan(20);
    const missing = readers.filter((f) => !(f in EXEMPT) && !USES_HELPER.test(read(f)));
    expect(missing).toEqual([]);
  });

  test("every medicine board says who's looking", () => {
    for (const f of files) {
      // Up to the options' closing brace: a call's options can hold calls of their own.
      for (const call of read(f).match(/getBoardInstances\([^{]*\{[\s\S]*?\}\)/g) ?? []) {
        if (call.includes('"MED"')) expect(call, f).toContain("seenBy");
      }
    }
  });

  test("the Outlook copy, which others can see, has no private medicine", () => {
    expect(read("lib/calendar-sync/run.ts")).toContain(`seenBy: "shared"`);
  });

  test("the exempt list doesn't go stale", () => {
    for (const f of Object.keys(EXEMPT)) expect(files, f).toContain(f);
  });
});
