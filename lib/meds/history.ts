import { prisma } from "@/lib/prisma";
import { isAdult, type RoleBearing } from "@/lib/roles";
import { addDays, atMidnight } from "@/lib/tasks/schedule";
import { formatTimeOfDay } from "@/lib/format";
import { processZone } from "@/lib/household-zone";
import { sameClockIn } from "@/lib/zone-clock";
import { visibleMeds } from "@/lib/tasks/med-visibility";

/**
 * Phase 65a: one medicine's doses over the last 90 days, newest first, grouped by day, for its
 * history page and the printout for a doctor visit. Grown-ups, or the medicine's own person (the
 * Meds board is household-wide; a history isn't). Times are the household's (server time).
 */
export const HISTORY_DAYS = 90;

export type DoseLine = {
  id: string;
  time: string;
  what: "Taken" | "Skipped" | "Not marked" | "Undone";
  who: string | null;
  /** More about it: when an undone dose was given and who took it back, or where a moved dose was due. */
  note?: string | null;
};
export type DoseDay = { day: string; doses: DoseLine[] };

type Viewer = RoleBearing & { id: string; householdId: string };

export async function doseHistory(
  definitionId: string,
  viewer: Viewer,
  now: Date = new Date(),
) {
  if (typeof definitionId !== "string" || definitionId.length > 64) return null;
  const definition = await prisma.taskDefinition.findFirst({
    where: { id: definitionId, householdId: viewer.householdId, domain: "MED", ...visibleMeds(viewer) },
    select: {
      id: true,
      title: true,
      notes: true,
      frequencyType: true,
      assignees: { select: { id: true, firstName: true, lastName: true } },
    },
  });
  if (!definition) return null;
  if (!isAdult(viewer) && !definition.assignees.some((a) => a.id === viewer.id))
    return null;
  const since = addDays(atMidnight(now), -HISTORY_DAYS);
  const rows = await prisma.taskInstance.findMany({
    // An as-needed dose's time is when it was taken; a scheduled one's, when it was due. One taken
    // early is already history: leaving it out until its time would read as not given.
    where: definition.frequencyType === "AS_NEEDED" ? { definitionId: definition.id, status: "DONE", completedAt: { gte: since, lte: now } } : { definitionId: definition.id, dueDate: { gte: since }, OR: [{ dueDate: { lte: now } }, { status: "DONE" }] },
    orderBy: definition.frequencyType === "AS_NEEDED" ? [{ completedAt: "desc" }] : [{ dueDate: "desc" }],
    select: {
      id: true,
      dueDate: true,
      movedFrom: true,
      status: true,
      completedAt: true,
      completedBy: { select: { firstName: true } },
    },
  });
  // Owner's call, 2026-12: a dose taken back stays in the history, so a mistaken undo still
  // shows when it was really given.
  const undos = await prisma.doseUndo.findMany({
    where: { definitionId: definition.id, dueDate: { gte: since } },
    select: { id: true, dueDate: true, dueZone: true, takenAt: true, undoneAt: true, takenBy: { select: { firstName: true } }, undoneBy: { select: { firstName: true } } },
  });
  type Entry = { at: Date; order: number; line: DoseLine };
  const entries: Entry[] = [];
  for (const u of undos) {
    const gave = `Given at ${formatTimeOfDay(u.takenAt)}`;
    const back = `taken back${u.undoneBy ? ` by ${u.undoneBy.firstName}` : ""} at ${formatTimeOfDay(u.undoneAt)}`;
    // Its due clock time, in the zone the household had then.
    const due = u.dueZone ? sameClockIn(u.dueDate, u.dueZone, processZone()) : u.dueDate;
    entries.push({
      at: due,
      // Beside the dose it was, just below it.
      order: 1,
      line: { id: u.id, time: formatTimeOfDay(due), what: "Undone", who: u.takenBy?.firstName ?? null, note: `${gave}, ${back}` },
    });
  }
  for (const r of rows) {
    const at =
      r.status === "DONE" && definition.frequencyType === "AS_NEEDED"
        ? (r.completedAt ?? r.dueDate)
        : r.dueDate;
    const line: DoseLine = {
      id: r.id,
      time: formatTimeOfDay(at),
      what:
        r.status === "DONE"
          ? "Taken"
          : r.status === "SKIPPED"
            ? "Skipped"
            : "Not marked",
      who: r.status === "DONE" ? (r.completedBy?.firstName ?? null) : null,
      note: r.movedFrom ? `Moved from ${formatTimeOfDay(r.movedFrom)}` : null,
    };
    entries.push({ at, order: 0, line });
  }
  entries.sort((a, b) => b.at.getTime() - a.at.getTime() || a.order - b.order);
  const days: DoseDay[] = [];
  for (const { at, line } of entries) {
    const day = at.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const last = days[days.length - 1];
    if (last && last.day === day) last.doses.push(line);
    else days.push({ day, doses: [line] });
  }
  return {
    definition,
    days,
    taken: rows.filter((r) => r.status === "DONE").length,
  };
}
