import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";

/**
 * Deleting a jar with another member's OK (owner's call, 2026-12), against a real database:
 * `npm run test:db`. Off, a member deletes as before; on, deleting asks the others and the jar
 * stays until one of them OKs it; turning it off asks too; the person who asked can't OK their
 * own; and the jar keeps two people while it's on.
 */
const RUN = import.meta.env.MODE === "db";

const who = { profile: null as null | Record<string, unknown> };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: () => {
    throw new Error("REDIRECT");
  },
}));
vi.mock("@/lib/active-profile", async (orig) => {
  const real = await orig<typeof import("@/lib/active-profile")>();
  return { ...real, requireActiveProfile: async () => who.profile, getAuthPerson: async () => who.profile, isOwnSignIn: async () => true };
});

describe.skipIf(!RUN)("asking before a jar is deleted (database)", { timeout: 60_000 }, () => {
  const ids = { h: "", dad: "", mom: "", grandma: "" };
  const users: string[] = [];
  const t = Date.now();

  beforeAll(async () => {
    const h = await prisma.household.create({ data: { name: `jar-approval-${t}` } });
    const person = async (firstName: string) => {
      const user = await prisma.user.create({ data: { id: `jar-ok-${firstName}-${t}`, name: firstName, email: `${firstName}-${t}@example.com` } });
      users.push(user.id);
      return prisma.person.create({ data: { householdId: h.id, firstName, role: "ADULT", isHouseholdMember: true, authUserId: user.id } });
    };
    const [dad, mom, grandma] = await Promise.all([person("Dad"), person("Mom"), person("Grandma")]);
    Object.assign(ids, { h: h.id, dad: dad.id, mom: mom.id, grandma: grandma.id });
  });

  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: ids.h } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  const as = async (personId: string) => {
    who.profile = await prisma.person.findUniqueOrThrow({ where: { id: personId }, omit: { photo: true } });
  };
  const jar = (name: string, people: string[], deleteNeedsApproval = false) =>
    prisma.moneyJar.create({ data: { householdId: ids.h, name, deleteNeedsApproval, members: { create: people.map((personId) => ({ personId })) } } });
  const typed = (name: string) => {
    const f = new FormData();
    f.set("confirm", name);
    return f;
  };
  const exists = async (id: string) => (await prisma.moneyJar.count({ where: { id } })) === 1;
  const bell = (personId: string) => prisma.notification.findMany({ where: { recipientId: personId, kind: "MONEY_APPROVAL_ASKED" }, select: { title: true, href: true } });

  test("off: a member deletes it as before", async () => {
    const { deleteJar } = await import("@/app/(app)/finances/actions");
    const j = await jar("Vacation", [ids.dad, ids.mom]);
    await as(ids.dad);
    await expect(deleteJar(j.id, {}, typed("Vacation"))).rejects.toThrow("REDIRECT");
    expect(await exists(j.id)).toBe(false);
  });

  test("on: deleting asks the others, the asker can't OK it, and another member's OK deletes it", async () => {
    const { deleteJar, answerJarRequest } = await import("@/app/(app)/finances/actions");
    const j = await jar("Family", [ids.dad, ids.mom, ids.grandma], true);
    await prisma.finAccount.create({ data: { jarId: j.id, source: "MANUAL", externalId: `a-${t}`, name: "Checking" } });

    await as(ids.dad);
    expect(await deleteJar(j.id, {}, typed("Wrong"))).toEqual({ error: 'Type "Family" to delete this jar.' });
    expect(await deleteJar(j.id, {}, typed("Family"))).toEqual({ ok: "Asked Grandma and Mom. The jar is deleted once one of them OKs it." });
    expect(await exists(j.id)).toBe(true);
    const request = await prisma.jarRequest.findFirstOrThrow({ where: { jarId: j.id } });
    expect(request).toMatchObject({ kind: "DELETE", requestedById: ids.dad });
    expect(await bell(ids.mom)).toEqual([{ title: "Dad asked to delete the Family jar. It needs your OK.", href: `/finances/${j.id}/settings#approval` }]);
    expect(await bell(ids.dad)).toEqual([]);
    // Asking twice doesn't ask twice.
    await deleteJar(j.id, {}, typed("Family"));
    expect(await prisma.jarRequest.count({ where: { jarId: j.id } })).toBe(1);
    expect(await bell(ids.mom)).toHaveLength(1);

    expect(await answerJarRequest(j.id, request.id, true)).toEqual({ error: "Someone else in the jar has to OK it." });
    expect(await exists(j.id)).toBe(true);

    await as(ids.mom);
    await expect(answerJarRequest(j.id, request.id, true)).rejects.toThrow("REDIRECT");
    expect(await exists(j.id)).toBe(false);
    expect(await prisma.finAccount.count({ where: { jarId: j.id } })).toBe(0);
    // The ask left everyone's bell; Dad hears it went.
    expect(await bell(ids.mom)).toEqual([]);
    expect(await bell(ids.dad)).toEqual([{ title: "Mom OK'd deleting the Family jar. It's gone.", href: "/finances" }]);
  });

  test("a no keeps the jar; the asker can take it back", async () => {
    const { deleteJar, answerJarRequest } = await import("@/app/(app)/finances/actions");
    const j = await jar("Savings", [ids.dad, ids.mom], true);
    await as(ids.dad);
    await deleteJar(j.id, {}, typed("Savings"));
    const first = await prisma.jarRequest.findFirstOrThrow({ where: { jarId: j.id } });
    await as(ids.mom);
    expect(await answerJarRequest(j.id, first.id, false)).toEqual({ ok: "Said no." });
    expect(await exists(j.id)).toBe(true);
    expect(await answerJarRequest(j.id, first.id, true)).toEqual({ error: "Someone already answered that." });
    expect(await exists(j.id)).toBe(true);

    await as(ids.dad);
    await deleteJar(j.id, {}, typed("Savings"));
    const second = await prisma.jarRequest.findFirstOrThrow({ where: { jarId: j.id } });
    expect(await answerJarRequest(j.id, second.id, false)).toEqual({ ok: "Taken back." });
    expect(await prisma.jarRequest.count({ where: { jarId: j.id } })).toBe(0);

    const lines = (await prisma.jarEvent.findMany({ where: { jarId: j.id }, orderBy: { createdAt: "asc" }, select: { kind: true, data: true } })).map((e) => [e.kind, e.data]);
    expect(lines).toEqual([
      ["APPROVAL_ASKED", { kind: "DELETE" }],
      ["APPROVAL_ANSWERED", { kind: "DELETE", yes: false, own: false }],
      ["APPROVAL_ASKED", { kind: "DELETE" }],
      ["APPROVAL_ANSWERED", { kind: "DELETE", yes: false, own: true }],
    ]);
  });

  test("turning it on needs someone else in the jar; turning it off asks", async () => {
    const { setDeleteApproval, answerJarRequest, deleteJar } = await import("@/app/(app)/finances/actions");
    const alone = await jar("Mine", [ids.dad]);
    await as(ids.dad);
    expect(await setDeleteApproval(alone.id, true)).toEqual({ error: "Add someone to the jar first: they're who gives the OK." });

    const j = await jar("House", [ids.dad, ids.mom]);
    expect(await setDeleteApproval(j.id, true)).toEqual({ ok: "On. Deleting the jar now needs someone else's OK." });
    expect(await setDeleteApproval(j.id, false)).toEqual({ ok: "Asked Mom." });
    expect((await prisma.moneyJar.findUniqueOrThrow({ where: { id: j.id } })).deleteNeedsApproval).toBe(true);
    // Deleting while that waits still asks.
    await deleteJar(j.id, {}, typed("House"));
    expect(await prisma.jarRequest.count({ where: { jarId: j.id } })).toBe(2);

    await as(ids.mom);
    const stop = await prisma.jarRequest.findFirstOrThrow({ where: { jarId: j.id, kind: "STOP_APPROVALS" } });
    expect(await answerJarRequest(j.id, stop.id, true)).toEqual({ ok: "Done: deleting no longer needs an OK." });
    expect((await prisma.moneyJar.findUniqueOrThrow({ where: { id: j.id } })).deleteNeedsApproval).toBe(false);
    // The waiting delete is dropped, not carried out: Dad deletes it himself if he still wants to.
    expect(await prisma.jarRequest.count({ where: { jarId: j.id } })).toBe(0);
    expect(await exists(j.id)).toBe(true);
  });

  test("while it's on, the jar keeps two people; leaving is fine, and then no one is left to ask", async () => {
    const { removeMember, deleteJar } = await import("@/app/(app)/finances/actions");
    const j = await jar("Car", [ids.dad, ids.mom], true);
    await as(ids.dad);
    expect(await removeMember(j.id, ids.mom)).toEqual({ error: "Deleting this jar needs someone else's OK, so it keeps two people. Turn that off first." });
    await deleteJar(j.id, {}, typed("Car"));
    expect(await prisma.jarRequest.count({ where: { jarId: j.id } })).toBe(1);

    // Dad leaves: his request goes with him, and Mom is alone, so deleting no longer asks.
    await expect(removeMember(j.id, ids.dad)).rejects.toThrow("REDIRECT");
    expect(await prisma.jarRequest.count({ where: { jarId: j.id } })).toBe(0);
    await as(ids.mom);
    await expect(deleteJar(j.id, {}, typed("Car"))).rejects.toThrow("REDIRECT");
    expect(await exists(j.id)).toBe(false);
  });

  test("someone outside the jar can't answer", async () => {
    const { deleteJar, answerJarRequest } = await import("@/app/(app)/finances/actions");
    const j = await jar("Private", [ids.dad, ids.mom], true);
    await as(ids.dad);
    await deleteJar(j.id, {}, typed("Private"));
    const request = await prisma.jarRequest.findFirstOrThrow({ where: { jarId: j.id } });
    await as(ids.grandma);
    await expect(answerJarRequest(j.id, request.id, true)).rejects.toThrow("NOT_FOUND");
    expect(await exists(j.id)).toBe(true);
  });
});
