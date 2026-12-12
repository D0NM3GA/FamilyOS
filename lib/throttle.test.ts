import { describe, expect, test } from "vitest";
import { makeThrottle } from "./throttle";

describe("makeThrottle", () => {
  test("allows max calls per window, per key, then again once the window passes", () => {
    const allow = makeThrottle(3, 60_000);
    expect([allow("dad", 0), allow("dad", 1), allow("dad", 2), allow("dad", 3)]).toEqual([true, true, true, false]);
    expect(allow("mom", 3)).toBe(true);
    expect(allow("dad", 59_999)).toBe(false);
    expect(allow("dad", 60_000)).toBe(true);
  });
});
