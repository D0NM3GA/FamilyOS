import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { addDays, atMidnight } from "@/lib/tasks/schedule";

/**
 * Dose safety against a real database (`npm run test:db`), the owner's calls after the 2026-12
 * review: only a grown-up can take a dose back, and the dose stays on record; changing a
 * medicine's times after today's dose was taken asks before it comes due again.
 */
const RUN = import.meta.env.MODE === "db";
const who = { profile: null as null | Record<string, unknown> };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/active-profile", async (orig) => {
  const real = await orig<typeof import("@/lib/active-profile")>();
  return { ...real, requireActiveProfile: async () => who.profile, getAuthPerson: async () => who.profile };
});

describe.skipIf(!RUN)("dose safety (database)", { timeout: 60_000 }, () => {
  const t = Date.now();
  const ids = { h: "", dad: "", ivy: "" };
  const today = atMidnight(new Date());
  const at = (h: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), h);
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  beforeAll(async () => {
    const h = await prisma.household.create({ data: { name: `dose-safety-${t}` } });
    const [dad, ivy] = await Promise.all([
      prisma.person.create({ data: { householdId: h.id, firstName: "Dad", role: "ADMIN", isHouseholdMember: true } }),
      prisma.person.create({ data: { householdId: h.id, firstName: "Ivy", role: "KID", isHouseholdMember: true } }),
    ]);
    Object.assign(ids, { h: h.id, dad: dad.id, ivy: ivy.id });
  });

  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: ids.h } });
  });

  const as = async (id: string) => {
    who.profile = await prisma.person.findUniqueOrThrow({ where: { id }, omit: { photo: true } });
  };

  /** A daily 8:00 medicine for Ivy whose dose today was given by her at 8:05. */
  async function takenThisMorning(title: string) {
    const def = await prisma.taskDefinition.create({
      data: {
        householdId: ids.h,
        title,
        domain: "MED",
        frequencyType: "DAILY",
        startDate: addDays(today, -7),
        timesOfDay: ["08:00"],
        points: 1,
        assignmentStrategy: "FIXED",
        assignees: { connect: [{ id: ids.ivy }] },
        medication: { create: { quantityOnHand: 20, doseAmount: 1 } },
      },
    });
    const dose = await prisma.taskInstance.create({
      data: { definitionId: def.id, dueDate: at(8), assignedToId: ids.ivy, status: "DONE", completedAt: new Date(at(8).getTime() + 5 * 60_000), completedById: ids.ivy, quantityConsumed: 1 },
    });
    return { def, dose };
  }

  const edit = (times: string[], answer?: { todayDoses: string; todayDosesFor: string }) => {
    const f = new FormData();
    f.set("title", "Allergy tablet");
    f.set("frequencyType", "DAILY");
    f.set("startDate", ymd(addDays(today, -7)));
    f.set("points", "1");
    for (const time of times) f.append("timesOfDay", time);
    f.set("assigneeIds", ids.ivy);
    f.set("endMode", "never");
    if (answer) for (const [k, v] of Object.entries(answer)) f.set(k, v);
    return f;
  };

  const todays = (definitionId: string) =>
    prisma.taskInstance.findMany({ where: { definitionId, dueDate: { gte: today, lt: addDays(today, 1) } }, orderBy: { dueDate: "asc" } });

  test("a kid can't undo a dose; a grown-up can, and the dose stays on record", async () => {
    const { uncompleteInstance } = await import("@/app/(app)/meds/actions");
    const { def, dose } = await takenThisMorning("Vitamin");
    await as(ids.ivy);
    await expect(uncompleteInstance(dose.id)).rejects.toThrow("Only adults can do that");
    expect((await prisma.taskInstance.findUniqueOrThrow({ where: { id: dose.id } })).status).toBe("DONE");

    await as(ids.dad);
    await uncompleteInstance(dose.id);
    expect((await prisma.taskInstance.findUniqueOrThrow({ where: { id: dose.id } })).status).toBe("PENDING");
    expect(await prisma.doseUndo.findFirst({ where: { definitionId: def.id } })).toMatchObject({
      instanceId: dose.id,
      dueDate: at(8),
      takenAt: dose.completedAt,
      takenById: ids.ivy,
      undoneById: ids.dad,
      quantity: 1,
    });

    const { doseHistory } = await import("./history");
    const viewer = await prisma.person.findUniqueOrThrow({ where: { id: ids.dad }, select: { id: true, householdId: true, role: true } });
    // Read as of tonight, so this morning's dose is in the past whenever the test runs.
    const lines = (await doseHistory(def.id, viewer, at(23)))?.days.flatMap((d) => d.doses) ?? [];
    expect(lines.map((l) => l.what)).toEqual(["Not marked", "Undone"]);
    expect(lines[1]).toMatchObject({ who: "Ivy", note: expect.stringMatching(/^Given at 8:05 AM, taken back by Dad at /) });
  });

  test("new times after today's dose: asks first; 'already taken' moves the dose and nothing comes due again", async () => {
    const { updateTaskDefinition } = await import("@/app/(app)/meds/actions");
    const { ensureInstancesGenerated } = await import("@/lib/tasks/instances");
    const { def, dose } = await takenThisMorning("Allergy tablet");
    await as(ids.dad);

    const asked = await updateTaskDefinition(def.id, {}, edit(["09:00"]));
    expect(asked.confirmToday).toMatchObject({ taken: [{ due: "8:00 AM", by: "Ivy" }], comingDue: ["9:00 AM"] });
    // Nothing saved yet.
    expect((await prisma.taskDefinition.findUniqueOrThrow({ where: { id: def.id } })).timesOfDay).toEqual(["08:00"]);

    // An answer to a different question (other times typed since) asks again.
    expect((await updateTaskDefinition(def.id, {}, edit(["10:00"], { todayDoses: "done", todayDosesFor: asked.confirmToday!.key }))).confirmToday?.comingDue).toEqual(["10:00 AM"]);

    await expect(updateTaskDefinition(def.id, {}, edit(["09:00"], { todayDoses: "done", todayDosesFor: asked.confirmToday!.key }))).rejects.toThrow("NEXT_REDIRECT");
    await ensureInstancesGenerated(ids.h, addDays(today, 2), "MED");
    const after = await todays(def.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: dose.id, status: "DONE", dueDate: at(9), movedFrom: at(8), completedById: ids.ivy });
    // Tomorrow is at the new time.
    expect(await prisma.taskInstance.count({ where: { definitionId: def.id, dueDate: at(9 + 24) } })).toBe(1);
  });

  test("'needed again today' leaves the dose where it was and the new time comes due", async () => {
    const { updateTaskDefinition } = await import("@/app/(app)/meds/actions");
    const { ensureInstancesGenerated } = await import("@/lib/tasks/instances");
    const { def, dose } = await takenThisMorning("Antibiotic");
    await as(ids.dad);
    const asked = await updateTaskDefinition(def.id, {}, edit(["13:00"]));
    await expect(updateTaskDefinition(def.id, {}, edit(["13:00"], { todayDoses: "again", todayDosesFor: asked.confirmToday!.key }))).rejects.toThrow("NEXT_REDIRECT");
    await ensureInstancesGenerated(ids.h, addDays(today, 2), "MED");
    const after = await todays(def.id);
    expect(after.map((d) => [d.id === dose.id, d.status, d.dueDate])).toEqual([
      [true, "DONE", at(8)],
      [false, "PENDING", at(13)],
    ]);
  });

  test("a second time added beside the first: no question, it's simply a new dose", async () => {
    const { updateTaskDefinition } = await import("@/app/(app)/meds/actions");
    const { def } = await takenThisMorning("Eye drops");
    await as(ids.dad);
    await expect(updateTaskDefinition(def.id, {}, edit(["08:00", "20:00"]))).rejects.toThrow("NEXT_REDIRECT");
  });
});
