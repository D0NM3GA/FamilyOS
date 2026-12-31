import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

/**
 * scripts/backup-prod.sh run for real, with stand-ins for docker, age and rclone, so each way it can
 * fail is tried (docs/design/backups.md, part 1). scripts/container-test.sh runs it against the real
 * ones.
 */
const ROOT = path.resolve(__dirname, "..");
let dir: string;
const at = (...parts: string[]) => path.join(dir, ...parts);
const names = (folder: string) => (fs.existsSync(at(folder)) ? fs.readdirSync(at(folder)).sort() : []);
const backups = (folder: string) => names(folder).filter((n) => n.endsWith(".dump.age"));

function stub(name: string, body: string) {
  fs.writeFileSync(at("bin", name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-script-"));
  for (const folder of ["bin", "nas", "remote"]) fs.mkdirSync(at(folder));
  fs.writeFileSync(at("recipients"), "age1example\n");
  // A dump is "whole" with its last line; the counts session answers and stays open, as psql does.
  stub(
    "docker",
    `case "$*" in
  *pg_dump*) echo "$*" >> "$T/dump-args"; [ -z "\${DUMP_FAILS:-}" ] || exit 1; echo data; [ -n "\${CUT:-}" ] || echo END ;;
  *"pg_restore -f /dev/null"*) grep -q END ;;
  *name=backup*) echo "$*" >> "$T/heartbeats"; cat > /dev/null ;;
  *psql*) [ -z "\${DB_DOWN:-}" ] || exit 1
    while IFS= read -r line; do case "$line" in
      *pg_export_snapshot*) echo "snapshot 00000003-1" ;;
      *"ORDER BY 1"*) echo "household 1"; echo "person 4" ;;
      "\\\\echo done") echo done ;;
    esac; done ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac`,
  );
  // With no -o it's the script trying the keys on a test word.
  stub(
    "age",
    `[ -z "\${KEYS_REFUSED:-}" ] || exit 1
case " $* " in *" -o "*) ;; *) cat; exit ;; esac
while [ $# -gt 1 ]; do [ "$1" != -o ] || out="$2"; shift; done
{ echo age-encryption.org/v1; cat "$1"; } > "$out"`,
  );
  stub(
    "rclone",
    `[ -z "\${REMOTE_DOWN:-}" ] || exit 1
case "$1" in copyto) mkdir -p "$(dirname "$3")"; cp "$2" "$3" ;; check | delete | lsf) ;; *) exit 1 ;; esac`,
  );
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(env: Record<string, string> = {}) {
  const result = spawnSync("bash", [path.join(ROOT, "scripts/backup-prod.sh")], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: `${at("bin")}:${process.env.PATH}`,
      T: dir,
      BACKUP_DIR: at("server"),
      BACKUP_AGE_RECIPIENTS: at("recipients"),
      BACKUP_TIERS: "weekly",
      BACKUP_NAS_NOT_A_MOUNT: "1",
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  const beats = fs.existsSync(at("heartbeats")) ? fs.readFileSync(at("heartbeats"), "utf8") : "";
  return { code: result.status, err: result.stderr, beats };
}
const everywhere = () => ({ BACKUP_NAS_DIR: at("nas"), BACKUP_RCLONE_REMOTE: at("remote") });

describe("a night when everything works", () => {
  test("the backup and its counts are in every place, with nothing left behind", () => {
    const { code, beats } = run(everywhere());
    expect(code).toBe(0);
    for (const place of ["server", "nas", "remote"]) {
      expect(names(place).filter((n) => n !== "weekly"), place).toEqual([expect.stringMatching(/\.dump\.age$/), expect.stringMatching(/\.dump\.age\.counts$/)]);
      expect(backups(`${place}/weekly`), place).toHaveLength(1);
    }
    expect(fs.readFileSync(at("server", names("server")[1]), "utf8")).toBe("household 1\nperson 4\n");
    expect(beats).toContain("ok=ok");
    expect(beats).toContain("kept on this server, the NAS, off site, weekly copy");
  });

  test("the dump uses the snapshot the counts were read in", () => {
    run();
    expect(fs.readFileSync(at("dump-args"), "utf8")).toContain("--snapshot=00000003-1");
  });
});

describe("one place failing doesn't stop another", () => {
  test("the NAS isn't mounted: the off-site copy is still made", () => {
    stub("mountpoint", "exit 1");
    const { code, beats } = run({ ...everywhere(), BACKUP_NAS_NOT_A_MOUNT: "" });
    expect(code).toBe(3);
    expect(backups("server")).toHaveLength(1);
    expect(backups("remote")).toHaveLength(1);
    expect(names("nas")).toEqual([]);
    expect(beats).toContain("ok=failed");
    expect(beats).toContain("NOT copied to: the NAS");
  });

  test("off site fails: the NAS copy is still made", () => {
    const { code, beats } = run({ ...everywhere(), REMOTE_DOWN: "1" });
    expect(code).toBe(3);
    expect(backups("nas")).toHaveLength(1);
    expect(beats).toContain("NOT copied to: off site");
  });

  test("both fail: both are named, and the server's copy stays", () => {
    const { code, beats } = run({ ...everywhere(), BACKUP_NAS_DIR: at("missing"), REMOTE_DOWN: "1" });
    expect(code).toBe(3);
    expect(backups("server")).toHaveLength(1);
    expect(beats).toContain("NOT copied to: the NAS, off site");
  });

  test("a NAS copy that doesn't match is removed, not kept under a backup's name", () => {
    // Only the copy to the NAS is cut short.
    stub("cp", `case "$2" in *nas/*) head -c 5 "$1" > "$2" ;; *) /bin/cp "$1" "$2" ;; esac`);
    expect(run(everywhere()).code).toBe(3);
    expect(names("nas")).toEqual([]);
    expect(backups("remote")).toHaveLength(1);
  });
});

describe("no backup is made, and nothing is copied, when", () => {
  test.each([
    ["the dump was cut short", { CUT: "1" }, "Failed while reading the dump back"],
    ["pg_dump fails", { DUMP_FAILS: "1" }, "Failed while dumping the database"],
    ["the database doesn't answer", { DB_DOWN: "1" }, "Failed while dumping the database"],
    ["age can't use the keys", { KEYS_REFUSED: "1" }, "Failed while checking the encryption key"],
    ["there's no public key", { BACKUP_AGE_RECIPIENTS: "/nonexistent" }, "Failed while checking the encryption key"],
  ])("%s", (_, env, says) => {
    const { code, beats } = run({ ...everywhere(), ...env });
    expect(code).not.toBe(0);
    // 3 tells scripts/deploy.sh there is a backup to go on with.
    expect(code).not.toBe(3);
    for (const place of ["server", "nas", "remote"]) expect(names(place), place).toEqual([]);
    expect(beats).toContain(says);
  });
});

test("scripts/deploy.sh goes on after exit code 3 and stops on any other", () => {
  const deploy = fs.readFileSync(path.join(ROOT, "scripts/deploy.sh"), "utf8");
  const start = deploy.indexOf("  backed_up=0");
  const block = deploy.slice(start, deploy.indexOf("esac", start) + 4).replace("scripts/backup-prod.sh", '(exit "$CODE")');
  expect(start).toBeGreaterThan(0);
  const after = (code: string) =>
    spawnSync("bash", ["-c", `set -euo pipefail\nlog() { :; }\nfail() { exit 1; }\n${block}\necho went on`], { env: { PATH: process.env.PATH, CODE: code } as unknown as NodeJS.ProcessEnv, encoding: "utf8" }).stdout.trim();
  expect(["0", "1", "3", "141"].map(after)).toEqual(["went on", "", "went on", ""]);
});
