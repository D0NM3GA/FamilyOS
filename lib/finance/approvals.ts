import { prisma } from "@/lib/prisma";
import { eligibleMemberWhere } from "./access";
import { logJarEvent } from "./history";
import type { JarRequestKind } from "@/app/generated/prisma/enums";

/**
 * Owner's call, 2026-12: a jar can make deleting it need another member's OK. Off unless a member
 * turns it on, and turning it off needs an OK too, so one person can't switch it off and delete.
 * The OK comes from another member of the jar: a grown-up with their own sign-in (the only people
 * a jar can have), never someone outside it, since a jar is private to its members. With no one
 * else left in the jar there's no one to ask, and it stops applying (the page says so).
 *
 * Callers check the jar through requireJar first; these take the checked jar and viewer.
 */

type Jar = { id: string; name: string; householdId: string };
type Viewer = { id: string; firstName: string };

export const settingsHref = (jarId: string) => `/finances/${jarId}/settings#approval`;

/** The other members who can give an OK. */
export function approversFor(jar: Jar, exceptId: string) {
  return prisma.person.findMany({
    where: { ...eligibleMemberWhere(jar.householdId), id: { not: exceptId }, moneyJars: { some: { jarId: jar.id } } },
    select: { id: true, firstName: true },
    orderBy: { firstName: "asc" },
  });
}

/** Whether `kind` needs an OK from someone else right now, and who could give it. */
export async function whoMustApprove(jar: Jar, viewerId: string): Promise<{ id: string; firstName: string }[]> {
  const row = await prisma.moneyJar.findUniqueOrThrow({ where: { id: jar.id }, select: { deleteNeedsApproval: true } });
  if (!row.deleteNeedsApproval) return [];
  return approversFor(jar, viewerId);
}

/** Asks the other members; asking again while it waits changes nothing. */
export async function ask(jar: Jar, viewer: Viewer, kind: JarRequestKind, approvers: { id: string }[]): Promise<void> {
  const fresh = await prisma.$transaction(async (tx) => {
    const existing = await tx.jarRequest.findUnique({ where: { jarId_kind: { jarId: jar.id, kind } }, select: { id: true } });
    if (existing) return false;
    await tx.jarRequest.create({ data: { jarId: jar.id, kind, requestedById: viewer.id } });
    const what = kind === "DELETE" ? `delete the ${jar.name} jar` : `stop asking before the ${jar.name} jar is deleted`;
    await tx.notification.createMany({
      data: approvers.map((a) => ({
        householdId: jar.householdId,
        recipientId: a.id,
        kind: "MONEY_APPROVAL_ASKED" as const,
        title: `${viewer.firstName} asked to ${what}. It needs your OK.`,
        href: settingsHref(jar.id),
      })),
    });
    return true;
  });
  if (fresh) await logJarEvent(prisma, { jarId: jar.id, actorId: viewer.id, kind: "APPROVAL_ASKED", data: { kind } });
}

export type Answer = { error: string } | { deleted: true } | { ok: string };

/**
 * Says yes or no to a request. The person who asked can only take it back. Saying yes to a delete
 * deletes the jar; to stopping, turns the approval off. Serializable, so two answers at once
 * can't both act on it.
 */
export async function answer(jar: Jar, viewer: Viewer, requestId: string, yes: boolean): Promise<Answer> {
  const result = await prisma.$transaction(
    async (tx): Promise<Answer & { kind?: JarRequestKind; own?: boolean; askedBy?: string }> => {
      const request = await tx.jarRequest.findFirst({ where: { id: requestId, jarId: jar.id }, select: { id: true, kind: true, requestedById: true } });
      if (!request) return { error: "Someone already answered that." };
      const own = request.requestedById === viewer.id;
      if (own && yes) return { error: "Someone else in the jar has to OK it." };
      await tx.jarRequest.delete({ where: { id: request.id } });
      // The ask leaves everyone's bell once it's answered.
      await tx.notification.deleteMany({ where: { householdId: jar.householdId, kind: "MONEY_APPROVAL_ASKED", href: settingsHref(jar.id) } });
      if (yes && request.kind === "DELETE") {
        await deleteJarNow(tx, jar);
        await tx.notification.create({
          data: { householdId: jar.householdId, recipientId: request.requestedById, kind: "MONEY_APPROVAL_ASKED", title: `${viewer.firstName} OK'd deleting the ${jar.name} jar. It's gone.`, href: "/finances" },
        });
        return { deleted: true };
      }
      if (yes) {
        await tx.moneyJar.update({ where: { id: jar.id }, data: { deleteNeedsApproval: false } });
        // Nothing left to OK: a delete that was waiting goes ahead only when asked again.
        await tx.jarRequest.deleteMany({ where: { jarId: jar.id } });
      }
      if (!own) {
        const what = request.kind === "DELETE" ? `deleting the ${jar.name} jar` : `no longer asking before the ${jar.name} jar is deleted`;
        await tx.notification.create({
          data: { householdId: jar.householdId, recipientId: request.requestedById, kind: "MONEY_APPROVAL_ASKED", title: `${viewer.firstName} ${yes ? "OK'd" : "said no to"} ${what}.`, href: settingsHref(jar.id) },
        });
      }
      return { ok: own ? "Taken back." : yes ? "Done: deleting no longer needs an OK." : "Said no.", kind: request.kind, own };
    },
    { isolationLevel: "Serializable" },
  );
  if ("ok" in result && result.kind) {
    await logJarEvent(prisma, { jarId: jar.id, actorId: viewer.id, kind: "APPROVAL_ANSWERED", data: { kind: result.kind, yes, own: Boolean(result.own) } });
    if (yes && result.kind === "STOP_APPROVALS") await logJarEvent(prisma, { jarId: jar.id, actorId: viewer.id, kind: "APPROVAL_SET", data: { on: false } });
    return { ok: result.ok };
  }
  return "error" in result ? { error: result.error } : { deleted: true };
}

/** A jar's bell alerts, by where they link (lib/finance/alerts.ts): a notification has no jar column. */
export function jarAlertsWhere(jarId: string) {
  return { OR: [{ href: `/finances/${jarId}` }, { href: { startsWith: `/finances/${jarId}/` } }, { href: { startsWith: `/finances/${jarId}?` } }] };
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** The jar and everything in it, and its alerts from everyone's bell. */
export async function deleteJarNow(tx: Tx, jar: Jar) {
  await tx.notification.deleteMany({ where: { householdId: jar.householdId, ...jarAlertsWhere(jar.id) } });
  await tx.moneyJar.delete({ where: { id: jar.id } });
}

/** What deleting the jar takes with it, for the warning. */
export async function whatGoes(jarId: string) {
  const [accounts, transactions, connections, imports, bills, holdings, orders, categories, members] = await Promise.all([
    prisma.finAccount.count({ where: { jarId } }),
    prisma.finTransaction.count({ where: { jarId } }),
    prisma.jarConnection.count({ where: { jarId } }),
    prisma.finImport.count({ where: { jarId } }),
    prisma.manualBill.count({ where: { jarId } }),
    prisma.finHolding.count({ where: { jarId } }),
    prisma.mailOrder.count({ where: { jarId } }),
    prisma.finCategory.count({ where: { jarId } }),
    prisma.moneyJarMember.count({ where: { jarId } }),
  ]);
  return { accounts, transactions, connections, imports, bills, holdings, orders, categories, members };
}
