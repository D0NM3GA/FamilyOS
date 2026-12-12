import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import type { SqlCommenterPlugin } from "@prisma/client/runtime/client";

/**
 * Who a database change was made by, for the change record (prisma/schema.prisma ChangeRecord).
 * Every statement the app sends carries a trailing SQL comment, /*actor='…',user='…',via='…'*\/,
 * which the database's trigger reads into the record. Prisma adds it (its SQL commenter,
 * lib/prisma.ts); this says what goes in it.
 *
 * A web request's "who" is learned partway through it (requireActiveProfile), long after
 * Next started it, so it's kept on an object per request: Next's own request store is the key,
 * read synchronously the same way next/headers does. A background job, or anything outside a
 * request (tests, scripts), names itself with `recordAs`.
 */
export type ChangeActor = { actorId?: string; userId?: string; via?: string };

const jobs = new AsyncLocalStorage<ChangeActor>();
const byRequest = new WeakMap<object, ChangeActor>();

/** Only id-like text: the trigger ignores anything else, so nothing odd ever reaches the SQL. */
const SAFE = /^[A-Za-z0-9._-]{1,64}$/;

function requestActor(): ChangeActor | undefined {
  const store = workUnitAsyncStorage.getStore();
  if (!store) return undefined;
  let actor = byRequest.get(store);
  if (!actor) {
    actor = { via: "web" };
    byRequest.set(store, actor);
  }
  return actor;
}

/** The active profile and the sign-in behind it, once a request knows them. */
export function noteActor(who: { actorId?: string | null; userId?: string | null }): void {
  const actor = jobs.getStore() ?? requestActor();
  if (!actor) return;
  if (who.actorId) actor.actorId = who.actorId;
  if (who.userId) actor.userId = who.userId;
}

/**
 * Runs `fn` with its changes credited to `actor` (a job: `{ via: "job.reminders" }`). Awaited
 * inside: a Prisma query only runs when it's awaited, so one handed back unawaited would
 * otherwise run outside, credited to nobody.
 */
export function recordAs<T>(actor: ChangeActor, fn: () => T | PromiseLike<T>): Promise<T> {
  return jobs.run({ ...actor }, async () => await fn());
}

/** The comment's tags for the statement being sent now. */
export function currentTags(): Record<string, string | undefined> {
  const actor = jobs.getStore() ?? requestActor();
  if (!actor) return {};
  const tag = (v: string | undefined) => (v && SAFE.test(v) ? v : undefined);
  return { actor: tag(actor.actorId), user: tag(actor.userId), via: tag(actor.via) };
}

export const changeTags: SqlCommenterPlugin = () => currentTags();
