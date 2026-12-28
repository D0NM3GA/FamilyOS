import type { GenericEndpointContext } from "better-auth";
import { getSessionFromCtx } from "better-auth/api";
import { prisma } from "@/lib/prisma";
import { decodeIdTokenClaims, ENTRA, mapEntraRoleClaim } from "@/lib/entra-claims";
import { isFreshSession } from "@/lib/fresh-sign-in";
import { clearAddPasskeyTickets, passkeyPerson } from "@/lib/my-passkeys";
import { captureError } from "@/lib/observability";
import { recordSignInEvent } from "@/lib/sign-in-events";
import { deliverSignInNotices, writeSignInNotices } from "@/lib/sign-in-notices";

/**
 * A grown-up who signs in with a passkey moves their own sign-in to Microsoft (Settings → My
 * passkeys). Better Auth's link flow does the Microsoft part: a live session, our one tenant, a
 * matching email, and a Microsoft account nobody else here uses. These two run around the moment it
 * stores that account (lib/auth.ts's databaseHooks):
 *
 * - before: refuses an account Entra gives no Admin or Adult role. Once it's stored, Entra decides
 *   that person's access (lib/active-profile.ts), so storing it would lock them out.
 * - after: removes their passkeys, since people on Microsoft use that alone (the owner's call), so
 *   Conditional Access always applies to them.
 *
 * Someone's first Microsoft sign-in stores an account too, but has no person yet: left alone.
 */

/** Every refusal, as fixed words shown by code. The lower-case ones are Better Auth's own. */
export const SWITCH_ERRORS = {
  switchStale: "That took too long. Sign in again, then switch.",
  switchNotYours: "Only a grown-up who signs in with a passkey can switch, on their own profile.",
  switchNoRole: "Entra hasn't given that Microsoft account the Admin or Adult role for this app, so nothing changed. Assign it one, then try again.",
  switchLastAdmin: "Entra gives that account the Adult role, and you're the only admin who can sign in, so nothing changed. Give it the Admin role in Entra, then try again.",
  email_does_not_match: "That Microsoft account has a different email from your sign-in here, so nothing changed.",
  account_already_linked_to_different_user: "Someone else here already signs in with that Microsoft account, so nothing changed.",
  switchFailed: "Switching to Microsoft didn't work, so nothing changed. Try again.",
} as const;
export type SwitchErrorCode = keyof typeof SWITCH_ERRORS;

type NewAccount = { providerId: string; userId: string; idToken?: string | null };
type Ctx = GenericEndpointContext | null;

const roleIn = (account: NewAccount) => mapEntraRoleClaim(account.idToken ? decodeIdTokenClaims(account.idToken)?.roles : null);

async function isPersons(account: NewAccount): Promise<boolean> {
  return account.providerId === "microsoft" && (await prisma.person.count({ where: { authUserId: account.userId } })) > 0;
}

/** Why this account may not become this person's sign-in, or null when it may. */
async function refusal(account: NewAccount, ctx: Ctx): Promise<SwitchErrorCode | null> {
  const session = ctx ? await getSessionFromCtx(ctx) : null;
  if (!session || session.user.id !== account.userId) return "switchNotYours";
  if (!isFreshSession(session.session.createdAt)) return "switchStale";
  const person = await passkeyPerson(account.userId);
  if (!person) return "switchNotYours";
  const role = roleIn(account);
  if (!role) return "switchNoRole";
  if (person.role === "ADMIN" && role !== "ADMIN") {
    // Loaded here: lib/sign-ins.ts imports lib/auth.ts, which imports this file.
    const { workingAdmins } = await import("@/lib/sign-ins");
    if ((await workingAdmins(prisma, person.householdId)) < 2) return "switchLastAdmin";
  }
  return null;
}

/** Before Better Auth stores an account. Refusing sends the browser back to My passkeys. */
export async function beforeAccountStored(account: NewAccount, ctx: Ctx): Promise<false | void> {
  if (!(await isPersons(account))) return;
  const code = await refusal(account, ctx);
  if (!code) return;
  if (ctx) throw ctx.redirect(`/settings/passkeys?error=${code}`);
  return false;
}

/**
 * After it's stored: the passkeys go, with every other session and any half-finished "add a
 * passkey". If this fails, the person is on Microsoft all the same, and a leftover passkey is
 * refused at sign-in (lib/passkey-hooks.ts), so it's reported rather than shown.
 */
export async function afterAccountStored(account: NewAccount, ctx: Ctx): Promise<void> {
  const role = roleIn(account);
  if (!role || !(await isPersons(account))) return;
  const { userId } = account;
  try {
    const session = ctx ? await getSessionFromCtx(ctx) : null;
    const notices = await prisma.$transaction(async (tx) => {
      const person = await tx.person.findUniqueOrThrow({ where: { authUserId: userId }, select: { id: true, firstName: true, householdId: true, role: true } });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"signins:" + person.householdId}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"passkeys:" + userId}))`;
      await clearAddPasskeyTickets(tx, userId);
      await tx.passkey.deleteMany({ where: { userId } });
      await tx.session.deleteMany({ where: { userId, ...(session ? { id: { not: session.session.id } } : {}) } });
      const me = { id: person.id, firstName: person.firstName };
      const event = { householdId: person.householdId, kind: "SWITCHED_TO_MICROSOFT" as const, actor: me, subject: me };
      await recordSignInEvent(tx, event);
      if (role !== person.role) {
        await tx.person.update({ where: { id: person.id }, data: { role } });
        await recordSignInEvent(tx, { householdId: person.householdId, kind: "ROLE_CHANGED", actor: ENTRA, subject: me, detail: role === "ADMIN" ? "Admin" : "Adult" });
      }
      return writeSignInNotices(tx, event);
    });
    void deliverSignInNotices(notices);
  } catch (e) {
    captureError(e);
  }
}
