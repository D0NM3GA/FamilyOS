import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { addDays, atMidnight } from "@/lib/tasks/schedule";
import type { MedViewer } from "@/lib/tasks/med-visibility";

/**
 * Private medicines against a real database (`npm run test:db`), the owner's call after Phase 70:
 * Grandma's "only me and the admins" medicine is hers and Dad's (the admin) everywhere, and Mom,
 * another grown-up, finds it nowhere. A kid's medicine can't be private.
 */
const RUN = import.meta.env.MODE === "db";
const who = { profile: null as null | Record<string, unknown> };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/lib/active-profile", async (orig) => {
  const real = await orig<typeof import("@/lib/active-profile")>();
  return { ...real, requireActiveProfile: async () => who.profile, getAuthPerson: async () => who.profile };
});

describe.skipIf(!RUN)("private medicines (database)", { timeout: 60_000 }, () => {
  const t = Date.now();
  const SECRET = `Secret tablet ${t}`;
  const SHARED = `Shared syrup ${t}`;
  const ids = { h: "", dad: "", mom: "", grandma: "", ivy: "", doc: "", def: "", med: "", dose: "", shared: "" };
  const now = new Date();
  const today = atMidnight(now);
  const viewer = (id: string): MedViewer & { householdId: string; firstName: string } => {
    const role = id === ids.dad ? "ADMIN" : id === ids.ivy ? "KID" : "ADULT";
    return { id, role, householdId: ids.h, firstName: "Someone" };
  };
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const as = async (id: string) => {
    who.profile = await prisma.person.findUniqueOrThrow({ where: { id }, omit: { photo: true } });
  };

  beforeAll(async () => {
    const h = await prisma.household.create({ data: { name: `private-meds-${t}` } });
    const person = (firstName: string, role: "ADMIN" | "ADULT" | "KID") => prisma.person.create({ data: { householdId: h.id, firstName, lastName: "Parker", role, isHouseholdMember: true } });
    const [dad, mom, grandma, ivy] = await Promise.all([person("Dad", "ADMIN"), person("Mom", "ADULT"), person("Grandma", "ADULT"), person("Ivy", "KID")]);
    const doc = await prisma.person.create({ data: { householdId: h.id, firstName: "Dr", lastName: "Example", isHouseholdMember: false } });
    // Starts tomorrow, so the reminders job's own top-up makes nothing in the missed window.
    const def = await prisma.taskDefinition.create({
      data: {
        householdId: h.id,
        title: SECRET,
        domain: "MED",
        frequencyType: "DAILY",
        interval: 1,
        timesOfDay: ["08:00"],
        points: 1,
        startDate: addDays(today, 1),
        assignmentStrategy: "FIXED",
        assignees: { connect: [{ id: grandma.id }] },
        medication: { create: { quantityOnHand: 3, doseAmount: 1, refillThresholdQuantity: 5, prescriberId: doc.id, private: true } },
      },
      include: { medication: true },
    });
    // Missed two hours ago: overdue on the board, and a missed-dose reminder.
    const dose = await prisma.taskInstance.create({ data: { definitionId: def.id, dueDate: new Date(now.getTime() - 2 * 3_600_000), assignedToId: grandma.id } });
    const shared = await prisma.taskDefinition.create({
      data: {
        householdId: h.id,
        title: SHARED,
        domain: "MED",
        frequencyType: "DAILY",
        interval: 1,
        timesOfDay: ["08:00"],
        startDate: addDays(today, 1),
        assignmentStrategy: "FIXED",
        assignees: { connect: [{ id: ivy.id }] },
        medication: { create: { quantityOnHand: 30, doseAmount: 1 } },
      },
    });
    await prisma.taskInstance.create({ data: { definitionId: shared.id, dueDate: new Date(now.getTime() - 2 * 3_600_000), assignedToId: ivy.id } });
    Object.assign(ids, { h: h.id, dad: dad.id, mom: mom.id, grandma: grandma.id, ivy: ivy.id, doc: doc.id, def: def.id, med: def.medication!.id, dose: dose.id, shared: shared.id });
  });

  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: ids.h } });
  });

  test("the boards: Mom sees the shared one only; Grandma and Dad see hers", async () => {
    const { getBoardInstances } = await import("@/lib/tasks/queries");
    const titles = async (id: string) => {
      const b = await getBoardInstances(ids.h, { domain: "MED", seenBy: viewer(id) });
      return [...b.overdue, ...b.dueToday, ...b.upcoming].map((i) => i.definition.title);
    };
    expect(await titles(ids.mom)).toEqual([SHARED]);
    expect((await titles(ids.grandma)).sort()).toEqual([SECRET, SHARED].sort());
    expect((await titles(ids.dad)).sort()).toEqual([SECRET, SHARED].sort());
    // Forgetting who's looking fails loudly instead of showing everyone's.
    await expect(getBoardInstances(ids.h, { domain: "MED" })).rejects.toThrow("needs its viewer");
  });

  test("Manage, history, search, a doctor's page and the stock counts leave it out for Mom", async () => {
    const { visibleMeds } = await import("@/lib/tasks/med-visibility");
    const manage = async (id: string) =>
      (await prisma.taskDefinition.findMany({ where: { householdId: ids.h, domain: "MED", ...visibleMeds(viewer(id)) }, select: { title: true } })).map((d) => d.title);
    expect(await manage(ids.mom)).toEqual([SHARED]);
    expect(await manage(ids.grandma)).toContain(SECRET);

    const { doseHistory } = await import("./history");
    expect(await doseHistory(ids.def, viewer(ids.mom))).toBeNull();
    expect((await doseHistory(ids.def, viewer(ids.grandma)))?.definition.title).toBe(SECRET);
    expect((await doseHistory(ids.def, viewer(ids.dad)))?.definition.title).toBe(SECRET);

    const { searchHousehold } = await import("@/lib/search");
    const found = async (id: string) =>
      (await searchHousehold(ids.h, "tablet", { viewerIsAdult: true, viewerId: id, viewerRole: viewer(id).role, disabledApps: [] })).flatMap((g) => g.items.map((i) => i.label));
    expect(await found(ids.mom)).not.toContain(SECRET);
    expect(await found(ids.grandma)).toContain(SECRET);
    expect(await found(ids.dad)).toContain(SECRET);

    const { personConnections } = await import("@/lib/people");
    expect((await personConnections(ids.doc, ids.h, { meds: true, school: false }, viewer(ids.mom))).meds).toEqual([]);
    expect((await personConnections(ids.doc, ids.h, { meds: true, school: false }, viewer(ids.dad))).meds.map((m) => m.title)).toEqual([SECRET]);

    const { medicationDaysLeft } = await import("@/lib/reminders/stock");
    expect((await medicationDaysLeft(ids.h, viewer(ids.mom))).has(ids.def)).toBe(false);
    expect((await medicationDaysLeft(ids.h, viewer(ids.grandma))).has(ids.def)).toBe(true);
  });

  test("the calendar shows it to Grandma and Dad, and the Outlook copy to no one", async () => {
    const { getAgendaWeek } = await import("@/lib/calendar/queries");
    const titles = async (id: string) => (await getAgendaWeek(viewer(id), { start: addDays(today, -1), timeZone: "UTC" })).items.map((i) => i.title).join("|");
    expect(await titles(ids.mom)).not.toContain(SECRET);
    expect(await titles(ids.mom)).toContain(SHARED);
    expect(await titles(ids.grandma)).toContain(SECRET);
    expect(await titles(ids.dad)).toContain(SECRET);

    const { gatherSources } = await import("@/lib/calendar-sync/run");
    const options = { includeDates: false, includeVehicles: false, includeChores: false, includeMeds: true, includeSchoolTasks: false, includeAssignments: false };
    const outlook = (await gatherSources(ids.h, options, now)).tasks.map((x) => x.title);
    expect(outlook).not.toContain(SECRET);
  });

  test("the spreadsheets: Mom's leave it out, Grandma's have it", async () => {
    const { MED_EXPORTS } = await import("./export");
    for (const file of ["medications", "dose-history"]) {
      expect(await MED_EXPORTS[file].build(ids.h, viewer(ids.mom))).not.toContain(SECRET);
      expect(await MED_EXPORTS[file].build(ids.h, viewer(ids.grandma))).toContain(SECRET);
    }
  });

  test("reminders about it go to Grandma and Dad only", async () => {
    const { remindHousehold } = await import("@/lib/reminders/run");
    await remindHousehold(ids.h, now);
    const told = async (id: string) =>
      (await prisma.notification.findMany({ where: { recipientId: id, title: { contains: SECRET } }, select: { kind: true } })).map((n) => n.kind).sort();
    expect(await told(ids.mom)).toEqual([]);
    expect(await told(ids.ivy)).toEqual([]);
    expect(await told(ids.grandma)).toEqual(["REMINDER_DOSE", "REMINDER_MED_LOW"]);
    expect(await told(ids.dad)).toEqual(["REMINDER_DOSE", "REMINDER_MED_LOW"]);
    // The shared one still reaches every grown-up.
    expect(await prisma.notification.count({ where: { recipientId: ids.mom, title: { contains: SHARED } } })).toBe(1);
  });

  test("the grocery list names it for Grandma and Dad, and Mom isn't asked to restock it", async () => {
    const { requestItemByName, PHARMACY_PICKUP } = await import("@/lib/shopping-list");
    await requestItemByName({ householdId: ids.h, name: PHARMACY_PICKUP, addedById: ids.grandma, requestedById: ids.grandma, source: { medicationId: ids.med } });
    const item = await prisma.shoppingListItem.findFirstOrThrow({ where: { medicationId: ids.med } });
    const { getListItems } = await import("@/lib/groceries/queries");
    const label = async (id: string) => (await getListItems(item.listId, { medicineFor: viewer(id) })).find((i) => i.id === item.id)?.medicine;
    expect(await label(ids.mom)).toBeNull();
    expect(await label(ids.grandma)).toBe(SECRET);
    expect(await label(ids.dad)).toBe(SECRET);

    await prisma.shoppingListItem.update({ where: { id: item.id }, data: { done: true } });
    const { restockQuestions } = await import("@/lib/groceries/restock");
    expect(await restockQuestions(item.listId, ids.h, viewer(ids.mom))).toEqual([]);
    expect((await restockQuestions(item.listId, ids.h, viewer(ids.grandma))).map((q) => q.itemId)).toEqual([item.id]);
  });

  test("Mom can't edit, stop, restock or give it; Grandma can, and her stickers say what for only to her", async () => {
    const actions = await import("@/app/(app)/meds/actions");
    await as(ids.mom);
    const form = new FormData();
    form.set("title", "Renamed");
    form.set("frequencyType", "DAILY");
    form.set("startDate", ymd(addDays(today, 1)));
    form.set("points", "1");
    form.append("timesOfDay", "08:00");
    form.set("assigneeIds", ids.grandma);
    form.set("endMode", "never");
    expect(await actions.updateTaskDefinition(ids.def, {}, form)).toEqual({ error: "Medication not found." });
    await actions.setDefinitionActive(ids.def, false);
    const stock = new FormData();
    stock.set("amount", "10");
    await actions.addStock(ids.def, stock);
    await actions.skipInstance(ids.dose);
    await expect(actions.completeInstance(ids.dose)).rejects.toThrow("not found");
    const after = await prisma.taskDefinition.findUniqueOrThrow({ where: { id: ids.def }, include: { medication: true } });
    expect([after.title, after.active, after.medication?.quantityOnHand]).toEqual([SECRET, true, 3]);
    expect((await prisma.taskInstance.findUniqueOrThrow({ where: { id: ids.dose } })).status).toBe("PENDING");

    await as(ids.grandma);
    await actions.completeInstance(ids.dose);
    expect((await prisma.taskInstance.findUniqueOrThrow({ where: { id: ids.dose } })).status).toBe("DONE");

    const { getStickerHistory } = await import("@/lib/store/ledger");
    expect((await getStickerHistory(ids.grandma, viewer(ids.mom))).map((r) => r.label)).toEqual(["Medicine"]);
    expect((await getStickerHistory(ids.grandma, viewer(ids.grandma))).map((r) => r.label)).toEqual([SECRET]);

    const { getHouseholdActivity } = await import("@/lib/activity");
    const feed = async (id: string) => (await getHouseholdActivity(ids.h, 20, { viewerId: id, viewerIsAdult: true, viewerRole: viewer(id).role })).map((e) => e.text).join("|");
    expect(await feed(ids.mom)).not.toContain(SECRET);
    expect(await feed(ids.dad)).toContain(SECRET);
  });

  const newMed = (personId: string, title: string) => {
    const f = new FormData();
    f.set("title", title);
    f.set("frequencyType", "DAILY");
    f.set("startDate", ymd(today));
    f.set("points", "0");
    f.append("timesOfDay", "08:00");
    f.set("assigneeIds", personId);
    f.set("endMode", "never");
    f.set("private", "on");
    return f;
  };

  test("a kid's medicine can't be private, nor can another grown-up make it so", async () => {
    const { createTaskDefinition } = await import("@/app/(app)/meds/actions");
    await as(ids.dad);
    expect(await createTaskDefinition({}, newMed(ids.ivy, `Kid drops ${t}`))).toEqual({ error: "Only a grown-up's own medicine can be private." });
    await as(ids.mom);
    expect(await createTaskDefinition({}, newMed(ids.grandma, `Not hers to hide ${t}`))).toEqual({ error: "Only its own person or an admin can make a medicine private." });
    expect(await prisma.taskDefinition.count({ where: { householdId: ids.h, title: { in: [`Kid drops ${t}`, `Not hers to hide ${t}`] } } })).toBe(0);

    // Her own, or an admin for her: saved private.
    await expect(createTaskDefinition({}, newMed(ids.mom, `Mom's own ${t}`))).rejects.toThrow("NEXT_REDIRECT");
    await as(ids.dad);
    await expect(createTaskDefinition({}, newMed(ids.grandma, `For Grandma ${t}`))).rejects.toThrow("NEXT_REDIRECT");
    const saved = await prisma.medication.findMany({ where: { taskDefinition: { householdId: ids.h, title: { in: [`Mom's own ${t}`, `For Grandma ${t}`] } } }, select: { private: true } });
    expect(saved.map((m) => m.private)).toEqual([true, true]);
  });
});
