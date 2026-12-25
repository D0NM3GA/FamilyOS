import { describe, expect, it } from "vitest";
import { BACKUP_LATE_MS, BREAK_GLASS_CERT, HOME_CERT, JOB_LATE_MS, heartbeatState, watchedCertificate } from "./heartbeat";

const NOW = new Date("2026-11-07T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const row = (lastOkAt: Date | null, lastErrorAt: Date | null = null) => ({ name: "money", lastOkAt, lastErrorAt, lastError: null, detail: null });

describe("heartbeatState", () => {
  it("never, ok, late and failing", () => {
    expect(heartbeatState(undefined, JOB_LATE_MS, NOW)).toBe("never");
    expect(heartbeatState(row(ago(60_000)), JOB_LATE_MS, NOW)).toBe("ok");
    expect(heartbeatState(row(ago(JOB_LATE_MS + 1)), JOB_LATE_MS, NOW)).toBe("late");
    expect(heartbeatState(row(ago(120_000), ago(60_000)), JOB_LATE_MS, NOW)).toBe("failing");
    // A good run after the failure clears it.
    expect(heartbeatState(row(ago(60_000), ago(120_000)), JOB_LATE_MS, NOW)).toBe("ok");
    expect(heartbeatState(row(ago(30 * 60 * 60_000)), BACKUP_LATE_MS, NOW)).toBe("ok");
    expect(heartbeatState(row(ago(37 * 60 * 60_000)), BACKUP_LATE_MS, NOW)).toBe("late");
  });
});

describe("watchedCertificate", () => {
  it("is the one this way of reaching the app depends on", () => {
    expect(watchedCertificate({ ACCESS_MODE: "home" })).toBe(HOME_CERT);
    expect(watchedCertificate({ ACCESS_MODE: "cloudflare", CF_ACCESS_AUD: "x", BREAK_GLASS_LAN_IP: "10.0.0.20" })).toBe(BREAK_GLASS_CERT);
    // Settings from before ACCESS_MODE.
    expect(watchedCertificate({ CF_ACCESS_AUD: "x", BREAK_GLASS_LAN_IP: "10.0.0.20" })).toBe(BREAK_GLASS_CERT);
    expect(watchedCertificate({ ACCESS_MODE: "cloudflare", CF_ACCESS_AUD: "x" })).toBeNull();
    expect(watchedCertificate({ ACCESS_MODE: "proxy", BREAK_GLASS_LAN_IP: "10.0.0.20" })).toBeNull();
    expect(watchedCertificate({})).toBeNull();
  });
});
