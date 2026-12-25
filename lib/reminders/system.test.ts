import { describe, expect, it } from "vitest";
import { BREAK_GLASS_CERT, HOME_CERT, type HeartbeatRow } from "@/lib/heartbeat-state";
import { planSystem } from "./plan";
import { digestLines } from "./digest";
import { listedKinds } from "./prefs";

/** Phase 67b: admins hear when a background job or the nightly backup stops. */
const NOW = new Date(2026, 10, 8, 12);
const minutes = (n: number) => new Date(NOW.getTime() - n * 60_000);
const jobs = [
  { name: "money", label: "Money syncs and alerts" },
  { name: "entra", label: "Microsoft access check" },
  { name: "zone", label: "Household clock" },
];
const row = (name: string, lastOkAt: Date | null, lastErrorAt: Date | null = null) => ({ name, lastOkAt, lastErrorAt, lastError: null, detail: null });
const admins = [{ id: "dad" }];
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

describe("planSystem", () => {
  it("reminds about a failing or late job and a late backup, not a healthy or never-run one", () => {
    const plans = planSystem(
      [row("money", minutes(60), minutes(5)), row("entra", minutes(200)), row("zone", minutes(10)), row("backup", minutes(40 * 60))],
      jobs,
      admins,
      NOW,
    );
    expect(plans.map((p) => p.key)).toEqual([
      `system:money:failing:${localDay(minutes(60))}`,
      `system:entra:late:${minutes(200).toISOString()}`,
      `system:backup:late:${minutes(40 * 60).toISOString()}`,
    ]);
    expect(plans.every((p) => p.kind === "REMINDER_SYSTEM" && p.href === "/data#system" && !p.urgent && p.recipients.join() === "dad")).toBe(true);
    expect(plans[0].title).toMatch(/^⚠️ Money syncs and alerts stopped working; it last worked /);
    expect(plans[2].title).toMatch(/^⚠️ The nightly backup hasn't run since /);
  });

  it("leaves out the reminders job, which this runs inside", () => {
    expect(planSystem([row("reminders", minutes(500))], [...jobs, { name: "reminders", label: "Reminders" }], admins, NOW)).toEqual([]);
  });

  it("a job that keeps failing and recovering reminds once that day", () => {
    const morning = planSystem([row("money", minutes(90), minutes(60))], jobs, admins, NOW);
    const noon = planSystem([row("money", minutes(30), minutes(1))], jobs, admins, NOW);
    expect(morning[0].key).toBe(noon[0].key);
  });

  it("keeps the same key while a job keeps failing, so it reminds once", () => {
    const first = planSystem([row("money", minutes(60), minutes(30))], jobs, admins, NOW);
    const later = planSystem([row("money", minutes(60), minutes(1))], jobs, admins, NOW);
    expect(first[0].key).toBe(later[0].key);
  });

  it("a backup that never ran, and no admins, remind nobody", () => {
    expect(planSystem([row("money", minutes(10))], jobs, admins, NOW)).toEqual([]);
    expect(planSystem([row("money", minutes(60), minutes(5))], jobs, [], NOW)).toEqual([]);
  });
});

describe("planSystem: the certificate", () => {
  const days = (n: number) => minutes(n * 24 * 60);
  const plan = (r: HeartbeatRow, now = NOW) => planSystem([r], jobs, admins, now, HOME_CERT);
  const failing = { ...row(HOME_CERT.name, days(3), minutes(60)), lastError: "Not renewed, runs out 2026-11-20" };

  it("tells admins when it isn't being renewed, with the day it runs out", () => {
    const [r] = plan(failing);
    expect(r).toMatchObject({ kind: "REMINDER_SYSTEM", href: "/data#system", recipients: ["dad"] });
    expect(r.title).toBe("⚠️ The https certificate isn't being renewed (not renewed, runs out 2026-11-20)");
  });

  it("says so again every week until it's fixed, not every tick", () => {
    const later = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60_000);
    expect(plan(failing, later(1))[0].key).toBe(plan(failing)[0].key);
    expect(plan(failing, later(7))[0].key).not.toBe(plan(failing)[0].key);
  });

  it("is quiet for a good one, a weekly job between runs, and one that never reported", () => {
    expect(plan(row(HOME_CERT.name, days(8)))).toEqual([]);
    expect(planSystem([], jobs, admins, NOW, HOME_CERT)).toEqual([]);
    expect(plan(row(HOME_CERT.name, days(10)))[0].title).toMatch(/^⚠️ The https certificate hasn't been checked since /);
  });

  it("ignores one from before the family changed how it reaches the app", () => {
    expect(planSystem([failing], jobs, admins, NOW, null)).toEqual([]);
    expect(planSystem([failing], jobs, admins, NOW, BREAK_GLASS_CERT)).toEqual([]);
  });
});

describe("the system reminder elsewhere", () => {
  it("is listed for admins only", () => {
    const on = () => true;
    expect(listedKinds(on).map((k) => k.kind)).not.toContain("REMINDER_SYSTEM");
    expect(listedKinds(on, true).map((k) => k.kind)).toContain("REMINDER_SYSTEM");
  });

  it("adds one line to the morning summary", () => {
    const lines = digestLines({ choresMine: 0, choresAll: 0, dosesMine: 0, dosesAll: 0, school: [], cars: [], dates: [], system: ["The nightly backup hasn't run since Sat"] });
    expect(lines).toEqual(["Something stopped: The nightly backup hasn't run since Sat"]);
  });
});
