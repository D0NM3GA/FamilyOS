import type { Prisma } from "@/app/generated/prisma/client";

/**
 * Private medicines (after Phase 70, the owner's call): an adult's medicine can be marked "only
 * me and the admins", and then it and everything about it (doses, history, stock, reminders,
 * its name on the grocery list) is seen only by its own person and the household's admins.
 * Every read of medicines goes through this file, so the rule lives in one place; the kid rule
 * (a kid sees only their own) stays where it was and still applies on top.
 *
 * Here in the tasks kernel, not lib/meds, because the boards, search, the calendar, groceries
 * and the sticker history read medicines too, and lint keeps them from importing Meds itself.
 */

export type MedViewer = { id: string; role: "ADULT" | "KID" | "ADMIN" | null };

/**
 * A `where` fragment for TaskDefinition: the ones this viewer may see. A chore has no medicine
 * row and always passes, so it can sit on a query that reads both. It's an AND, so spread it
 * next to an OR without the two overwriting each other (don't spread it beside another AND).
 */
export function visibleMeds(viewer: MedViewer): Prisma.TaskDefinitionWhereInput {
  if (viewer.role === "ADMIN") return {};
  return { AND: [{ OR: [...SHARED, { assignees: { some: { id: viewer.id } } }] }] };
}

const SHARED: Prisma.TaskDefinitionWhereInput[] = [{ medication: { is: null } }, { medication: { is: { private: false } } }];

/**
 * Only medicines everyone may see, for what leaves the app for a wider audience than one
 * person and the admins: the family's Outlook calendar copy.
 */
export const sharedMedsOnly: Prisma.TaskDefinitionWhereInput = { AND: [{ OR: SHARED }] };

/** The same rule for a row already loaded: its privacy flag and who it's for. */
export function canSeeMedicine(
  viewer: MedViewer,
  def: { medication: { private: boolean } | null; assignees: { id: string }[] },
): boolean {
  if (!def.medication?.private) return true;
  return viewer.role === "ADMIN" || def.assignees.some((a) => a.id === viewer.id);
}

/**
 * Who may be told about a medicine: everyone in `audience` for a shared one; for a private one,
 * only its person and the admins among them. Reminders use it so a private medicine's name
 * never reaches anyone else's bell, phone or summary.
 */
export function audienceFor<P extends { id: string; admin: boolean }>(audience: P[], privateTo: string | null): P[] {
  return privateTo === null ? audience : audience.filter((p) => p.admin || p.id === privateTo);
}

/** A private medicine's person (the one it's private to), or null for a shared one. */
export function privateTo(def: { medication: { private: boolean } | null; assignees: { id: string }[] }): string | null {
  return def.medication?.private ? (def.assignees[0]?.id ?? "") : null;
}

/** Only an adult's own medicine can be private: a kid's must stay in view of their parents. */
export function privacyRefusal(o: {
  wantsPrivate: boolean;
  editor: MedViewer;
  person: { id: string; role: MedViewer["role"] } | null;
}): string | null {
  if (!o.wantsPrivate) return null;
  if (!o.person || (o.person.role !== "ADULT" && o.person.role !== "ADMIN")) return "Only a grown-up's own medicine can be private.";
  // Not someone else's: an adult moving their private medicine to another adult would hand
  // that person a secret they didn't choose.
  if (o.editor.role !== "ADMIN" && o.editor.id !== o.person.id) return "Only its own person or an admin can make a medicine private.";
  return null;
}
