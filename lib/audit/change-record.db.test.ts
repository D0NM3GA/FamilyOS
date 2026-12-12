import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { recordAs } from "./context";
import { HIDDEN_COLUMNS, UNRECORDED_TABLES } from "./tables";

/**
 * The change record against a real database (`npm run test:db`): every table but the
 * housekeeping ones has the trigger, each change is recorded with who made it and what it was
 * before and after, and secrets never are.
 */
const RUN = import.meta.env.MODE === "db";

describe.skipIf(!RUN)("the change record (database)", { timeout: 60_000 }, () => {
  const t = Date.now();
  const ids = { h: "", dad: "", ivy: "", def: "" };

  const recordsFor = (tableName: string, rowId: string) =>
    prisma.changeRecord.findMany({ where: { tableName, rowId }, orderBy: { id: "asc" } });

  beforeAll(async () => {
    await recordAs({ via: "test" }, async () => {
      const h = await prisma.household.create({ data: { name: `change-record-${t}` } });
      const dad = await prisma.person.create({ data: { householdId: h.id, firstName: "Dad", role: "ADULT", isHouseholdMember: true } });
      const ivy = await prisma.person.create({ data: { householdId: h.id, firstName: "Ivy", role: "KID", isHouseholdMember: true } });
      Object.assign(ids, { h: h.id, dad: dad.id, ivy: ivy.id });
    });
  });

  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: ids.h } });
  });

  test("every table has the trigger, except the housekeeping ones, with its secrets hidden", async () => {
    const tables = await prisma.$queryRaw<{ table: string; args: string | null }[]>`
      SELECT c.relname AS "table", encode(tg.tgargs, 'escape') AS args
      FROM pg_tables p
      JOIN pg_class c ON c.relname = p.tablename
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = p.schemaname
      LEFT JOIN pg_trigger tg ON tg.tgrelid = c.oid AND tg.tgname = 'record_change'
      WHERE p.schemaname = current_schema() AND (tg.oid IS NOT NULL OR true)`;
    const missing: string[] = [];
    for (const { table, args } of tables) {
      if (table in UNRECORDED_TABLES) {
        expect(args, `${table} is housekeeping but has the trigger`).toBeNull();
        continue;
      }
      if (args === null) {
        missing.push(table);
        continue;
      }
      // tgargs is each argument followed by a NUL byte.
      const hidden = args.split("\\000").filter(Boolean);
      expect(hidden, table).toEqual(HIDDEN_COLUMNS[table] ?? []);
    }
    // A new table: `SELECT attach_change_record('"its_table"');` in its migration, or add it to
    // UNRECORDED_TABLES with the reason.
    expect(missing).toEqual([]);
  });

  test("an insert, an update and a delete, each with who made it and what changed", async () => {
    await recordAs({ actorId: ids.dad, userId: "user-1", via: "web" }, async () => {
      const def = await prisma.taskDefinition.create({
        data: { householdId: ids.h, domain: "MED", title: "Allergy tablet", frequencyType: "DAILY", startDate: new Date(), timesOfDay: ["08:00"] },
      });
      ids.def = def.id;
      await prisma.taskDefinition.update({ where: { id: def.id }, data: { timesOfDay: ["09:00"] } });
      // Saving the same values again is no change.
      await prisma.taskDefinition.update({ where: { id: def.id }, data: { timesOfDay: ["09:00"] } });
    });
    await recordAs({ actorId: ids.ivy, via: "web" }, () => prisma.taskDefinition.delete({ where: { id: ids.def } }));

    const records = await recordsFor("task_definition", ids.def);
    expect(records.map((r) => r.op)).toEqual(["insert", "update", "delete"]);
    const [made, changed, removed] = records;
    expect(made).toMatchObject({ householdId: ids.h, actorId: ids.dad, userId: "user-1", via: "web", before: null });
    expect(made.after).toMatchObject({ title: "Allergy tablet", timesOfDay: ["08:00"] });
    // Only what changed (not updatedAt), before and after.
    expect(changed.before).toEqual({ timesOfDay: ["08:00"] });
    expect(changed.after).toEqual({ timesOfDay: ["09:00"] });
    expect(removed).toMatchObject({ actorId: ids.ivy, after: null });
    expect(removed.before).toMatchObject({ title: "Allergy tablet", timesOfDay: ["09:00"] });
    // One save's rows share a transaction id; separate saves don't.
    expect(new Set(records.map((r) => r.txId)).size).toBe(3);
  });

  test("a secret shows only that it changed, never its value", async () => {
    await recordAs({ actorId: ids.dad, via: "web" }, () =>
      prisma.person.update({ where: { id: ids.ivy }, data: { pinHash: "$argon2id$secret-hash", lastName: "Parker" } }),
    );
    const [update] = (await recordsFor("person", ids.ivy)).filter((r) => r.op === "update");
    expect(update.before).toEqual({ lastName: null, pinHash: "(hidden)" });
    expect(update.after).toEqual({ lastName: "Parker", pinHash: "(hidden)" });
    const all = await recordsFor("person", ids.ivy);
    expect(JSON.stringify(all.map((r) => [r.before, r.after]))).not.toContain("secret-hash");
  });

  test("a job's changes say which job; a change outside any is still recorded, by nobody", async () => {
    let id = "";
    await recordAs({ via: "job.reminders" }, async () => {
      id = (await prisma.notification.create({ data: { householdId: ids.h, recipientId: ids.dad, kind: "BACKUP_MADE", title: "Backup made", href: "/data" } })).id;
    });
    await prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    const [made, read] = await recordsFor("notification", id);
    expect(made).toMatchObject({ via: "job.reminders", actorId: null });
    expect(read).toMatchObject({ op: "update", via: null, actorId: null });
  });

  test("only the comment at the very end of a statement counts as its tags", async () => {
    const rows = await prisma.$queryRaw<{ actor: string | null; odd: string | null }[]>`
      SELECT change_record_tag('UPDATE x SET a = ''/*actor=''''evil''''*/'' /*actor=''good-1'',via=''web''*/', 'actor') AS actor,
             change_record_tag('UPDATE x SET a = 1 /*actor=''bad value''*/', 'actor') AS odd`;
    expect(rows[0]).toEqual({ actor: "good-1", odd: null });
  });
});
