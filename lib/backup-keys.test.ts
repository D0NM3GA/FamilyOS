import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

/**
 * scripts/setup/backup-keys.sh (docs/design/backups.md, part 2): which public keys are taken for the
 * backups, and what's kept when they change. The keys are made up: right in shape only. The real
 * `age` is used by scripts/container-test.sh and scripts/setup/test/run.sh.
 */
const ROOT = path.resolve(__dirname, "..");
const pq = (letter: string) => "age1pq1" + letter.repeat(1952);
const classic = (letter: string) => "age1" + letter.repeat(58);
const PRIVATE = "AGE-SECRET-KEY-PQ-1" + "Q".repeat(58);

let dir: string;
const at = (name: string) => path.join(dir, name);
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-keys-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function sh(script: string, ...args: string[]) {
  // The path goes in as an argument, so nothing in it is read as shell.
  const r = spawnSync("bash", ["-c", `set -Eeuo pipefail; . "$1"; shift; ${script}`, "test", path.join(ROOT, "scripts/setup/backup-keys.sh"), ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
  });
  return { code: r.status, out: r.stdout.trimEnd(), err: r.stderr };
}
const problem = (input: string) => sh('backup_keys_problem "$1"', input);
const file = (name: string, content: string | Buffer) => (fs.writeFileSync(at(name), content), at(name));

describe("keys that are taken", () => {
  test.each([
    ["the new kind", pq("q"), "pq"],
    ["the older kind", classic("q"), "classic"],
    ["two of one kind, with a space between", `${pq("q")} ${pq("z")}`, "pq"],
  ])("%s", (_, input, kind) => {
    expect(problem(input)).toEqual({ code: 0, out: "", err: "" });
    expect(sh('backup_keys_kind "$1"', input).out).toBe(kind);
  });

  test("a file, with the holder's name above each key", () => {
    const keys = file("keys", `# Who can open the backups\n\n# Mom\n${pq("q")}\n\n${pq("z")}\n`);
    expect(problem(keys).out).toBe("");
    expect(sh('backup_keys_list "$1"', keys).out).toBe(`${pq("q")} Mom\n${pq("z")}`);
    expect(sh('backup_keys_count "$1"', keys).out).toBe("2");
  });

  test("a file written on Windows: its line ends, and PowerShell's UTF-16", () => {
    for (const content of [`${pq("q")}\r\n`, `\uFEFF${pq("q")}\r\n`, Buffer.from(`\uFEFF${pq("q")}\r\n`, "utf16le")]) {
      const keys = file("windows", content);
      expect(problem(keys).out).toBe("");
      expect(sh('backup_keys_list "$1"', keys).out).toBe(pq("q"));
    }
  });
});

describe("what's refused, and why", () => {
  test.each([
    ["nothing", "", "Paste the public key"],
    ["a new key cut short", pq("q").slice(0, 1000), "is 1000 characters"],
    ["an old key with a letter keys never have", classic("b"), "doesn't belong"],
    ["something else", "hello", "A public key starts age1"],
    ["both kinds at once", `${pq("q")} ${classic("q")}`, "two kinds of key"],
    ["the same key twice", `${pq("q")} ${pq("q")}`, "there twice"],
    ["a path with no file", "/nonexistent/key.pub", "no file at that path"],
  ])("%s", (_, input, why) => {
    expect(problem(input).out).toContain(why);
  });

  test("a private key, pasted or in a file, is refused without being repeated", () => {
    const key = file("backup-key.txt", `# public key: ${pq("q")}\n${PRIVATE}\n`);
    for (const input of [PRIVATE, PRIVATE.toLowerCase(), key]) {
      const { out, err } = problem(input);
      expect(out).toContain("That's the private key");
      expect(out + err).not.toMatch(/QQQQ|qqqq/);
    }
  });

  test("an empty file", () => {
    expect(problem(file("empty", "# nothing here\n")).out).toContain("no public key in it");
  });
});

describe("writing the file", () => {
  const write = (script = "exit 0") => {
    fs.writeFileSync(at("age"), `#!/usr/bin/env bash\ncat > /dev/null; ${script}\n`, { mode: 0o755 });
    fs.writeFileSync(at("chown"), "#!/usr/bin/env bash\n", { mode: 0o755 });
    return sh('write_backup_keys "$1" me "$2" "$3"', at("recipients"), `${pq("q")} Mom\n${pq("z")} `, "#: until 2999-01-01: Dad");
  };

  test("reads back as the same keys, names and earlier keys", () => {
    expect(write().code).toBe(0);
    expect(problem(at("recipients")).out).toBe("");
    expect(sh('backup_keys_list "$1"', at("recipients")).out).toBe(`${pq("q")} Mom\n${pq("z")}`);
    expect(sh('backup_keys_earlier "$1"', at("recipients")).out).toBe("#: until 2999-01-01: Dad");
  });

  test("keys age refuses leave the old file as it was", () => {
    file("recipients", "the old one");
    expect(write("exit 1").code).not.toBe(0);
    expect(fs.readFileSync(at("recipients"), "utf8")).toBe("the old one");
    expect(fs.readdirSync(dir).filter((n) => n.startsWith("recipients"))).toEqual(["recipients"]);
  });

  test("an earlier key is forgotten once its last backup has expired", () => {
    file("recipients", `${pq("q")}\n\n#: until 2020-01-01: Dad\n#: until 2999-01-01: Mom\n`);
    expect(sh('backup_keys_earlier "$1"', at("recipients")).out).toBe("#: until 2999-01-01: Mom");
  });
});

test("a download that doesn't match its checksum is not installed", () => {
  fs.writeFileSync(at("dpkg"), "#!/usr/bin/env bash\necho amd64\n", { mode: 0o755 });
  fs.writeFileSync(at("sha256sum"), "#!/usr/bin/env bash\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(at("curl"), '#!/usr/bin/env bash\nwhile [ "$1" != -o ]; do shift; done; echo changed > "$2"\n', { mode: 0o755 });
  const { code, err } = sh('install_age "$1"', at("installed"));
  expect(code).not.toBe(0);
  expect(err).toContain("didn't match its checksum");
  expect(fs.existsSync(at("installed"))).toBe(false);
});
