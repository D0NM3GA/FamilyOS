import { describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";

/**
 * Dates are stored as UTC in columns without a zone, and SQL's now() is written in the
 * connection's zone: so the app sets it to UTC, whatever the database server's default.
 */
const RUN = import.meta.env.MODE === "db";

describe.skipIf(!RUN)("the database connection's time zone (database)", () => {
  test("is UTC because the app asked for it, not by the server's default", async () => {
    const rows = await prisma.$queryRaw<{ setting: string; source: string }[]>`SELECT setting, source FROM pg_settings WHERE name = 'TimeZone'`;
    expect(rows).toEqual([{ setting: "UTC", source: "client" }]);
  });

  test("now() written without a zone reads back as the present", async () => {
    const [{ at }] = await prisma.$queryRaw<{ at: Date }[]>`SELECT now()::timestamp(3) AS at`;
    expect(Math.abs(at.getTime() - Date.now())).toBeLessThan(60_000);
  });
});
