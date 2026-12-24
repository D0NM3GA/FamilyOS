import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { hasSetupClaim, matchesSetupCode, normalizeSetupCode, parseSetupCode, SETUP_CLAIM_SECONDS, SETUP_CODE_COMMAND, setupClaimValue, setupGate, type SetupCodeState } from "./setup-code";

const CODE = "ABCDEFGH2345";
const NOW = Date.parse("2026-12-24T12:00:00Z");
const HOUR = 3_600_000;
const fileFor = (over: Record<string, unknown> = {}, code = CODE) => ({
  id: `sc-${"a".repeat(32)}`,
  hash: createHash("sha256").update(code).digest("hex"),
  createdAt: new Date(NOW).toISOString(),
  expiresAt: new Date(NOW + 24 * HOUR).toISOString(),
  ...over,
});
const parse = (over: Record<string, unknown> = {}, now = NOW) => parseSetupCode(JSON.stringify(fileFor(over)), now);

const dir = mkdtempSync(join(tmpdir(), "setup-code-"));
const file = join(dir, "state.json");
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SETUP_CODE_STATE", file);
  vi.stubEnv("BETTER_AUTH_SECRET", "a-test-secret");
  vi.stubEnv("BETTER_AUTH_SECRETS", "");
  writeFileSync(file, JSON.stringify(fileFor()));
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the state file", () => {
  test("a good one is read; its 24 hours end on time", () => {
    expect(parse()?.id).toBe(`sc-${"a".repeat(32)}`);
    expect(parse({}, NOW + 24 * HOUR - 1)).not.toBeNull();
    expect(parse({}, NOW + 24 * HOUR)).toBeNull();
  });

  test.each([
    ["longer than 24 hours", { expiresAt: new Date(NOW + 24 * HOUR + 1000).toISOString() }],
    ["starting in the future", { createdAt: new Date(NOW + 2 * HOUR).toISOString() }],
    ["no end", { expiresAt: undefined }],
    ["an end that isn't a date", { expiresAt: "soon" }],
    ["a number for a date", { createdAt: 0 }],
    ["no hash", { hash: undefined }],
    ["a short hash", { hash: "abc" }],
    ["an id of another shape", { id: "sc-1.2" }],
    ["no id", { id: "" }],
  ])("malformed: %s", (_, over) => expect(parse(over)).toBeNull());

  test("malformed: not JSON, empty, or not an object", () => {
    for (const text of ["", "{", "null", "[]", "7", '"x"']) expect(parseSetupCode(text, NOW), text).toBeNull();
  });
});

describe("the code", () => {
  const state = parse() as SetupCodeState;

  test("capitals, spaces and dashes don't matter", () => {
    for (const typed of [CODE, "ABCD-EFGH-2345", "abcd efgh 2345", " abcd-EFGH–2345\n", "abcd\u00a0efgh\u20112345"]) {
      expect(matchesSetupCode(typed, state), typed).toBe(true);
    }
  });

  test("anything else is refused", () => {
    for (const typed of ["", "ABCDEFGH2346", "ABCDEFGH234", "ABCDEFGH23455", "ABCDEFGH234O", state.hash, "A".repeat(5000)]) {
      expect(matchesSetupCode(typed, state), typed.slice(0, 20)).toBe(false);
    }
    // Neither lookalike is ever in a code.
    for (const symbol of "01IO") expect(normalizeSetupCode(symbol + CODE.slice(1))).toBeNull();
  });
});

describe("the claim", () => {
  const state = parse() as SetupCodeState;

  test("good for an hour, for this code only", async () => {
    const claim = setupClaimValue(state, NOW);
    expect(claim).not.toContain(CODE);
    expect(await setupGate(claim, NOW)).toBe("claimed");
    expect(await setupGate(claim, NOW + SETUP_CLAIM_SECONDS * 1000 - 1)).toBe("claimed");
    expect(await setupGate(claim, NOW + SETUP_CLAIM_SECONDS * 1000)).toBe("code");
  });

  test("a new code ends it at once, with nothing cached; so does no file, or a bad one", async () => {
    const claim = setupClaimValue(state, NOW);
    expect(await setupGate(claim, NOW)).toBe("claimed");
    writeFileSync(file, JSON.stringify(fileFor({ id: `sc-${"b".repeat(32)}` })));
    expect(await setupGate(claim, NOW)).toBe("code");
    writeFileSync(file, "{");
    expect(await setupGate(claim, NOW)).toBe("closed");
    rmSync(file);
    expect(await setupGate(claim, NOW)).toBe("closed");
  });

  test("tampered with, or signed with another secret: refused", async () => {
    const claim = setupClaimValue(state, NOW);
    const [id, ends, signature] = claim.split(".");
    const later = String(Number(ends) + HOUR);
    for (const bad of [
      undefined, null, "", id, `${id}.${ends}`, `${id}.${ends}.`, `${id}.${later}.${signature}`, `${id}.${ends}.${"A".repeat(43)}`,
      `sc-${"c".repeat(32)}.${ends}.${signature}`, `${claim}.x`, `${claim}x`, "x".repeat(10_000),
    ]) {
      expect(await setupGate(bad, NOW), String(bad).slice(0, 80)).toBe("code");
    }
    vi.stubEnv("BETTER_AUTH_SECRET", "another-secret");
    expect(await setupGate(claim, NOW)).toBe("code");
  });

  test("with no secret it can't be signed, rather than signed with an empty key", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(() => setupClaimValue(state, NOW)).toThrow(/BETTER_AUTH_SECRET/);
  });

  test("only a server that isn't production goes without", async () => {
    rmSync(file, { force: true });
    expect(await hasSetupClaim(undefined)).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    expect(await hasSetupClaim(undefined)).toBe(true);
  });
});

describe("scripts/setup-code.sh", () => {
  const root = resolve(__dirname, "../..");
  const script = readFileSync(join(root, "scripts/setup-code.sh"), "utf8");

  test("its alphabet is exactly what the app accepts: 32 symbols", () => {
    const alphabet = /^alphabet=(\S+)$/m.exec(script)?.[1] ?? "";
    expect(new Set(alphabet).size).toBe(32);
    const all = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const accepted = [...all].filter((c) => normalizeSetupCode(c.repeat(12)));
    expect([...alphabet].sort()).toEqual(accepted.sort());
  });

  test("refuses without a terminal, before it makes anything", () => {
    const run = () => execFileSync("bash", [join(root, "scripts/setup-code.sh")], { env: { ...process.env, SETUP_CODE_ALLOW_NONROOT: "1", FAMILYOS_SETUP_CODE_DIR: join(dir, "made") }, stdio: "pipe" });
    expect(run).toThrow(/at a terminal/);
  });

  test("the page names the command that runs it", () => {
    expect(SETUP_CODE_COMMAND).toBe("sudo familyos setup-code");
    expect(readFileSync(join(root, "scripts/familyos"), "utf8")).toMatch(/^ {2}setup-code\) cmd_setup_code ;;$/m);
  });
});
