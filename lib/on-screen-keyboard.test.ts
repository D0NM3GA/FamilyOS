import { describe, expect, it } from "vitest";
import { keyboardCovers } from "./on-screen-keyboard";

describe("keyboardCovers", () => {
  it("is true when a keyboard takes part of the page", () => {
    expect(keyboardCovers(700, { height: 400, scale: 1 })).toBe(true);
  });
  it("is false for the whole page, or a browser bar coming back", () => {
    expect(keyboardCovers(700, { height: 700, scale: 1 })).toBe(false);
    expect(keyboardCovers(700, { height: 610, scale: 1 })).toBe(false);
  });
  it("isn't fooled by zooming in", () => {
    expect(keyboardCovers(700, { height: 350, scale: 2 })).toBe(false);
    expect(keyboardCovers(700, { height: 200, scale: 2 })).toBe(true);
  });
});
