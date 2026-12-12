import { planInstances, type TaskDefinitionLike } from "@/lib/tasks/instances";
import { addDays, atMidnight } from "@/lib/tasks/schedule";

/**
 * A medicine's times changed after today's dose was taken (owner's call, 2026-12). Saving
 * deletes today's waiting doses and the board plans the new times, which used to put a fresh,
 * already-overdue dose on today even though it had been taken: a double dose waiting to happen.
 * So the edit asks first. "Already taken" moves each taken dose to a new time (the way a chore is
 * moved: `movedFrom` keeps where it was), so nothing new comes due today; "needed again" leaves
 * them where they are and the new times come due as usual.
 */
export type TodayDose = {
  id: string;
  dueDate: Date;
  movedFrom: Date | null;
  status: "PENDING" | "DONE" | "SKIPPED";
  assignedToId: string | null;
};

export type TodayChange = {
  /** Today's taken doses at times the new schedule doesn't have. */
  taken: TodayDose[];
  /** The new times a taken dose would come due again at (other new times are simply new doses). */
  comingDue: Date[];
  /** "Already taken": each taken dose moves to a new time, in order. */
  moves: { id: string; from: Date; to: Date }[];
};

/**
 * What the new schedule would do to today, or null when there's nothing to ask: nothing taken
 * today, or nothing new coming due. `today` is every dose dated today; the waiting ones are about
 * to be deleted by the save, so they don't count.
 */
export function rescheduleToday(def: TaskDefinitionLike, today: TodayDose[], now: Date = new Date()): TodayChange | null {
  if (def.frequencyType === "AS_NEEDED") return null;
  const start = atMidnight(now);
  const end = new Date(addDays(start, 1).getTime() - 1);
  const isToday = (d: Date) => d >= start && d <= end;

  const kept = today.filter((d) => d.status !== "PENDING");
  const taken = kept.filter((d) => d.status === "DONE");
  if (taken.length === 0) return null;

  // Every time the new schedule has today, and the ones nothing already covers.
  const newTimes = planInstances(def, [], [], now, end).map((p) => p.dueDate).filter(isToday);
  const newTimeSet = new Set(newTimes.map((d) => d.getTime()));
  const covered = new Set(kept.flatMap((d) => (d.movedFrom ? [d.dueDate.getTime(), d.movedFrom.getTime()] : [d.dueDate.getTime()])));
  const comingDue = newTimes.filter((d) => !covered.has(d.getTime())).sort((a, b) => a.getTime() - b.getTime());
  const displaced = taken.filter((d) => !newTimeSet.has(d.dueDate.getTime())).sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  if (comingDue.length === 0 || displaced.length === 0) return null;

  const moves = displaced.slice(0, comingDue.length).map((d, i) => ({ id: d.id, from: d.movedFrom ?? d.dueDate, to: comingDue[i] }));
  return { taken: displaced.slice(0, moves.length), comingDue: moves.map((m) => m.to), moves };
}

/** The same answer as words, to check the one the person answered is still the question. */
export function changeKey(change: TodayChange): string {
  return [...change.moves.map((m) => `${m.id}>${m.to.getTime()}`), ...change.comingDue.map((d) => String(d.getTime()))].join(",");
}
