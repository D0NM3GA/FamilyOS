import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { doseHistory } from "./history";

/** A medicine's history against a real database (`npm run test:db`), at a fixed time. */
const RUN = import.meta.env.MODE === "db";

describe.skipIf(!RUN)("dose history (database)", () => {
  let householdId = "";
  let adult: { id: string; householdId: string; role: "ADULT" };
  let medId = "";
  const now = new Date(2026, 6, 1, 18, 5);

  beforeAll(async () => {
    householdId = (await prisma.household.create({ data: { name: `e2e history ${Date.now()}` } })).id;
    const person = await prisma.person.create({ data: { householdId, firstName: "Dad", role: "ADULT", isHouseholdMember: true } });
    adult = { id: person.id, householdId, role: "ADULT" };
    const med = await prisma.taskDefinition.create({
      data: { householdId, title: "Vitamin D", domain: "MED", frequencyType: "DAILY", startDate: new Date(2026, 6, 1), timesOfDay: ["08:00", "20:00", "21:00"] },
    });
    medId = med.id;
    await prisma.taskInstance.createMany({
      data: [
        { definitionId: medId, dueDate: new Date(2026, 6, 1, 20), status: "DONE", completedAt: new Date(2026, 6, 1, 18), completedById: person.id },
        { definitionId: medId, dueDate: new Date(2026, 6, 1, 21), status: "PENDING" },
      ],
    });
    await prisma.doseUndo.create({ data: { definitionId: medId, dueDate: new Date(2026, 6, 1, 21), takenAt: new Date(2026, 6, 1, 18), undoneAt: new Date(2026, 6, 1, 18, 2) } });
  });
  afterAll(async () => {
    await prisma.household.delete({ where: { id: householdId } });
  });

  test("a dose taken before its time, and one taken back, show at once; a waiting one doesn't", async () => {
    const history = await doseHistory(medId, adult, now);
    expect(history?.days.flatMap((d) => d.doses.map((l) => `${l.time.replace(/\s/g, " ")} ${l.what}`))).toEqual(["9:00 PM Undone", "8:00 PM Taken"]);
    expect(history?.taken).toBe(1);
  });

  test("after the household changes zone, an undone dose still reads at the time it was due", async () => {
    // 9 PM in Los Angeles on Jun 30, which New York's clock shows as 12 AM on Jul 1.
    await prisma.doseUndo.create({
      data: { definitionId: medId, dueDate: new Date("2026-07-01T04:00:00Z"), dueZone: "America/Los_Angeles", takenAt: new Date("2026-07-01T04:05:00Z"), undoneAt: new Date("2026-07-01T04:10:00Z") },
    });
    const history = await doseHistory(medId, adult, now);
    const day = history?.days.find((d) => d.day.includes("Jun 30"));
    expect(day?.doses.map((l) => `${l.time.replace(/\s/g, " ")} ${l.what}`)).toEqual(["9:00 PM Undone"]);
  });
});
