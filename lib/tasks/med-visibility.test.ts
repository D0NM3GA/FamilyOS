import { describe, expect, test } from "vitest";
import { audienceFor, canSeeMedicine, privacyRefusal, visibleMeds } from "./med-visibility";

const grandma = { id: "grandma", role: "ADULT" as const };
const mom = { id: "mom", role: "ADULT" as const };
const dad = { id: "dad", role: "ADMIN" as const };
const ivy = { id: "ivy", role: "KID" as const };
const hers = { medication: { private: true }, assignees: [{ id: "grandma" }] };

describe("private medicines", () => {
  test("its person and the admins see it; other grown-ups don't; shared ones and chores are everyone's", () => {
    expect([grandma, dad, mom].map((v) => canSeeMedicine(v, hers))).toEqual([true, true, false]);
    expect(canSeeMedicine(mom, { medication: { private: false }, assignees: [{ id: "grandma" }] })).toBe(true);
    expect(canSeeMedicine(mom, { medication: null, assignees: [] })).toBe(true);
  });

  test("an admin's query isn't narrowed; anyone else's is", () => {
    expect(visibleMeds(dad)).toEqual({});
    expect(JSON.stringify(visibleMeds(mom))).toContain('"mom"');
  });

  test("reminders about it go to its person and the admins", () => {
    const people = [{ id: "grandma", admin: false }, { id: "mom", admin: false }, { id: "dad", admin: true }];
    expect(audienceFor(people, null).map((p) => p.id)).toEqual(["grandma", "mom", "dad"]);
    expect(audienceFor(people, "grandma").map((p) => p.id)).toEqual(["grandma", "dad"]);
  });

  test("only a grown-up's own, set by them or an admin", () => {
    expect(privacyRefusal({ wantsPrivate: false, editor: mom, person: ivy })).toBeNull();
    expect(privacyRefusal({ wantsPrivate: true, editor: dad, person: ivy })).toMatch(/grown-up's own/);
    expect(privacyRefusal({ wantsPrivate: true, editor: mom, person: grandma })).toMatch(/own person or an admin/);
    expect(privacyRefusal({ wantsPrivate: true, editor: grandma, person: grandma })).toBeNull();
    expect(privacyRefusal({ wantsPrivate: true, editor: dad, person: grandma })).toBeNull();
  });
});
