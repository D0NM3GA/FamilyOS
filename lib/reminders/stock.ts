import { prisma } from "@/lib/prisma";
import { daysLeftLabel } from "./supply";
import { visibleMeds, type MedViewer } from "@/lib/tasks/med-visibility";

/** Phase 62c: "about N days left" for each of a household's medicines with a count, by task definition id. */
export async function medicationDaysLeft(householdId: string, seenBy: MedViewer): Promise<Map<string, string | null>> {
  const meds = await prisma.medication.findMany({
    where: { taskDefinition: { householdId, domain: "MED", ...visibleMeds(seenBy) } },
    select: { taskDefinitionId: true, quantityOnHand: true, doseAmount: true, taskDefinition: { select: { frequencyType: true, interval: true, daysOfWeek: true, timesOfDay: true } } },
  });
  return new Map(meds.map((m) => [m.taskDefinitionId, daysLeftLabel({ quantityOnHand: m.quantityOnHand, doseAmount: m.doseAmount, ...m.taskDefinition, interval: m.taskDefinition.interval ?? 1 })]));
}
