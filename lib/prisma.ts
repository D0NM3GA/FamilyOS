import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/app/generated/prisma/client";
import { changeTags } from "@/lib/audit/context";

declare global {
  // `ReturnType<typeof createPrismaClient>`, not `PrismaClient` — the generated client's
  // omit-tracking generic is invariant, so a plain `PrismaClient` here wouldn't accept the
  // client below (typed with its `omit` config baked in) without a cast.
  var __prisma: ReturnType<typeof createPrismaClient> | undefined;
}

function createPrismaClient() {
  // UTC whatever the database's default: dates are stored as UTC without a zone, and SQL's now()
  // (raw statements, column defaults) fills them in the connection's zone.
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, options: "-c TimeZone=UTC" });
  // Global default: never return `pinHash` or `photo` unless a query explicitly opts back
  // in with `omit: { <field>: false }` (pinHash: only app/profiles/actions.ts, to verify a
  // PIN) or `select: { <field>: true }` (photo: only the dedicated photo route — see
  // prisma/schema.prisma's Person.photo doc comment). Closes the PII/credential leak where
  // full Person rows — including the PIN's argon2 hash — were reaching "use client"
  // components verbatim (see docs/BUILD.md's security remediation phase for the audit that
  // found this).
  // Every statement carries who sent it, for the change record's trigger (lib/audit/context.ts).
  return new PrismaClient({ adapter, omit: { person: { pinHash: true, photo: true } }, comments: [changeTags] });
}

export const prisma = globalThis.__prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalThis.__prisma = prisma;
}

/** An interactive-transaction client, for helpers that run inside or outside one. */
export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
