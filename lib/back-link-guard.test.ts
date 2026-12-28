import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, test } from "vitest";

/**
 * Every page below an app's main page has a way back at the top: components/back-link.tsx, one
 * level up. Without it, someone using the app from their phone's home screen has no back button.
 */
const ROOT = "app/(app)";

/** Pages that don't need one, each with the reason. */
const EXCEPT: Record<string, string> = {
  "apps-off/[app]": "the turned-off notice, which has its own link",
  "groceries/products/[[...rest]]": "only sends old addresses on",
  "settings/get-started": "the guided setup has its own steps, Back and Skip",
};

const pages = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith("page.tsx"))
  .map((f) => dirname(relative(ROOT, join(ROOT, f))).replaceAll("\\", "/"));
const isBelow = (page: string) => page.includes("/");
// A jar's tabs share a header, which has the link.
const hasWayBack = (source: string) => /<BackLink\b|<JarHeader\b/.test(source);

test("every page below an app's main page links back", () => {
  expect(pages.length).toBeGreaterThan(50);
  const missing = pages.filter((p) => isBelow(p) && !(p in EXCEPT) && !hasWayBack(readFileSync(join(ROOT, p, "page.tsx"), "utf8")));
  expect(missing, "add <BackLink href=…>the page above</BackLink> above the title").toEqual([]);
  expect(readFileSync(join(ROOT, "finances/[jarId]/jar-header.tsx"), "utf8")).toContain("<BackLink");
});

test("the exceptions are still pages", () => {
  for (const page of Object.keys(EXCEPT)) expect(pages, page).toContain(page);
});
