import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Phase 46: the published image must never carry anything about one family, and only the publish
 * job may write to the registry. Read from the files themselves, like lib/forms-guard.test.ts,
 * so a later change to the Dockerfile, the compose files or a workflow can't quietly undo it.
 */
const ROOT = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");
const WORKFLOWS = fs.readdirSync(path.join(ROOT, ".github", "workflows")).map((f) => `.github/workflows/${f}`);

/** The .ts and .tsx files under a folder, tests and generated code left out. */
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "generated" ? [] : sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.includes(".test.") ? [p] : [];
  });
}

/** One job's lines from a workflow: from `  <job>:` to the next job (two-space indent) or the end. */
function jobBlock(text: string, job: string): string {
  const start = text.indexOf(`\n  ${job}:\n`);
  if (start < 0) return "";
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("nothing is built into the image", () => {
  test("the Dockerfile takes no build argument", () => {
    const args = [...read("Dockerfile").matchAll(/^ARG\s+(\w+)/gm)].map((m) => m[1]);
    expect(args).toEqual([]);
  });

  test("no compose file passes build arguments", () => {
    for (const file of ["docker-compose.prod.yml", "docker-compose.build.yml", "docker-compose.ci.yml"]) {
      expect(read(file), file).not.toMatch(/^\s+args:/m);
    }
  });

  test("production compose only pulls: no build, so a failed pull can't become a local build", () => {
    expect(read("docker-compose.prod.yml")).not.toMatch(/^\s+build:/m);
  });

  test("production runs a pinned version, and an unset one is an error, never the latest", () => {
    const images = [...read("docker-compose.prod.yml").matchAll(/^\s+image:\s*(\S*FAMILYOS_IMAGE\S*)/gm)].map((m) => m[1]);
    expect(images).toHaveLength(2);
    for (const image of images) expect(image).toMatch(/:\$\{FAMILYOS_VERSION:\?/);
  });

  test("the build context never holds settings, secrets or logs", () => {
    const ignored = read(".dockerignore").split("\n").map((l) => l.trim());
    for (const entry of [".env*", "familyos.env", "*.pem", "*.log", "*.tsbuildinfo", ".git"]) expect(ignored, entry).toContain(entry);
  });

  test("no NEXT_PUBLIC_ setting is read anywhere (Next would build it in)", () => {
    const files = ["lib", "app", "components"].flatMap(sourceFiles);
    const roots = ["proxy.ts", "instrumentation.ts", "instrumentation-client.ts", "sentry.server.config.ts", "sentry.edge.config.ts", "next.config.ts"];
    const offenders = [...files, ...roots].filter((f) => /process\.env(\.|\[\s*["'`])NEXT_PUBLIC_/.test(read(f)));
    expect(offenders).toEqual([]);
  });
});

/** One Dockerfile stage: from its `FROM … AS <name>` line to the next FROM. */
function stage(name: string): string {
  const text = read("Dockerfile");
  const start = text.search(new RegExp(`^FROM \\S+ AS ${name}$`, "m"));
  if (start < 0) return "";
  const next = text.slice(start + 1).search(/^FROM /m);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}

describe("the shipped images start from the patched base", () => {
  test("os is the Node image with Debian's security fixes applied, and both shipped stages use it", () => {
    const os = stage("os");
    expect(os).toMatch(/^FROM node AS os$/m);
    expect(os).toMatch(/apt-get -y upgrade/);
    // Nothing shipped installs packages, so npm (and its bundled packages) aren't shipped.
    expect(os).toMatch(/rm -rf \/usr\/local\/lib\/node_modules\/npm /);
    expect(stage("run")).toMatch(/^FROM os AS run$/m);
  });

  test("the Node image is pinned by digest, and its major matches .node-version", () => {
    const image = read("Dockerfile").match(/^FROM node:(\d+)\.[\w.-]+@sha256:[0-9a-f]{64} AS node$/m);
    expect(image).not.toBeNull();
    expect(read(".node-version").trim().split(".")[0]).toBe(image?.[1]);
  });
});

describe("the migrate image is Prisma's CLI only (Phase 48)", () => {
  test("it starts from the base image and takes only the pruned tree from the build", () => {
    const migrate = stage("migrate");
    expect(migrate).toMatch(/^FROM os AS migrate$/m);
    expect(migrate).toMatch(/^WORKDIR \/app$/m);
    expect(migrate).not.toMatch(/^COPY \. /m);
    const fromStages = [...migrate.matchAll(/^COPY --from=(\S+)/gm)].map((m) => m[1]);
    expect(fromStages.length).toBeGreaterThan(0);
    expect(new Set(fromStages)).toEqual(new Set(["migrate-deps"]));
    expect(migrate).toMatch(/^USER node$/m);
  });

  test("the prune is a subset of the lockfile's install: offline, no scripts, prisma kept", () => {
    const deps = stage("migrate-deps");
    expect(deps).toMatch(/^FROM install AS migrate-deps$/m);
    expect(deps).toMatch(/npm prune --offline --ignore-scripts/);
    // prisma as a dependency, so an --omit=dev from the environment can't prune it.
    expect(deps).toMatch(/p\.dependencies = \{ prisma: p\.devDependencies\.prisma \}/);
    // Only the dependency lists change: overrides and allowScripts stay as they are.
    expect(deps).not.toMatch(/p\.overrides|p\.allowScripts/);
  });
});

describe("the workflows", () => {
  test("every action is GitHub's own, pinned to a full commit SHA", () => {
    // actions/*, plus GitHub's CodeQL (its init and analyze steps) in its own workflow only.
    const codeql = /^github\/codeql-action\/(init|analyze)@[0-9a-f]{40}$/;
    for (const file of WORKFLOWS) {
      for (const [, ref] of read(file).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)) {
        if (file === ".github/workflows/codeql.yml" && codeql.test(ref)) continue;
        expect(ref, `${file}: ${ref}`).toMatch(/^actions\/[\w.-]+@[0-9a-f]{40}$/);
      }
    }
  });

  test("the images are scanned before they're published, with a digest-pinned scanner", () => {
    const publish = jobBlock(read(".github/workflows/container.yml"), "publish");
    const scan = publish.indexOf("name: Scan the tested images before publishing");
    expect(scan).toBeGreaterThan(-1);
    expect(scan).toBeLessThan(publish.indexOf("docker push"));
    expect(publish).toMatch(/TRIVY: ghcr\.io\/aquasecurity\/trivy@sha256:[0-9a-f]{64}/);
    expect(publish).toMatch(/--exit-code 1/);
  });

  test("only the publish job can write to the registry, with exactly what it needs", () => {
    for (const file of WORKFLOWS) {
      const text = read(file);
      const writes = text.match(/^\s+packages:\s*write/gm) ?? [];
      if (file !== ".github/workflows/container.yml") expect(writes, file).toEqual([]);
    }
    for (const file of WORKFLOWS) {
      const text = read(file);
      for (const scope of ["id-token", "attestations"]) {
        const n = (text.match(new RegExp(`^\\s+${scope}:\\s*write`, "gm")) ?? []).length;
        expect(n, `${file}: ${scope}`).toBe(file === ".github/workflows/container.yml" ? 1 : 0);
      }
    }
    const container = read(".github/workflows/container.yml");
    // The workflow's default stays read-only.
    expect(container).toMatch(/^permissions:\n {2}contents: read\n/m);
    const publish = jobBlock(container, "publish");
    expect(publish).toMatch(/permissions:\n {6}contents: read\n {6}packages: write\n {6}id-token: write\n {6}attestations: write\n/);
    expect(container.match(/packages:\s*write/g)).toHaveLength(1);
    // It runs no project code: no checkout, no npm.
    expect(publish).not.toMatch(/actions\/checkout|npm |npx /);
    expect(publish).toMatch(/if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  });

  test("no run on main is ever cancelled or dropped: each push is a group of its own", () => {
    const text = read(".github/workflows/container.yml");
    expect(text).toMatch(/group: container-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}/);
    expect(text).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  });

  test("what's published is what both tests ran: saved first, and the rehearsal doesn't rebuild", () => {
    const text = read(".github/workflows/container.yml");
    expect(text.indexOf("name: Save the tested images")).toBeGreaterThan(-1);
    expect(text.indexOf("name: Save the tested images")).toBeLessThan(text.indexOf("name: Rehearse the break-glass entrance"));
    expect(read("scripts/break-glass-test.sh")).not.toMatch(/up\b[^\n]*--build/);
  });
});

describe("production containers (after Phase 70)", () => {
  test("every service has memory, CPU and process limits", () => {
    const compose = read("docker-compose.prod.yml");
    const services = compose.slice(compose.indexOf("\nservices:\n"), compose.indexOf("\nnetworks:\n"));
    const blocks = services.split(/\n(?= {2}[a-z][\w-]*:\n)/).slice(1);
    const names = blocks.map((b) => b.match(/^ {2}([a-z][\w-]*):/)?.[1]);
    expect(names).toEqual(expect.arrayContaining(["db", "migrate", "app", "tunnel"]));
    for (const block of blocks) {
      const name = block.match(/^ {2}([a-z][\w-]*):/)?.[1];
      expect(block, name).toMatch(/^ {4}mem_limit: \d+[mg]$/m);
      expect(block, name).toMatch(/^ {4}cpus: "?\d+(\.\d+)?"?$/m);
      expect(block, name).toMatch(/^ {4}pids_limit: \d+$/m);
    }
  });

  test("each entrance runs only in its own mode, and nothing but proxy publishes the app", () => {
    const compose = read("docker-compose.prod.yml");
    const block = (name: string) => compose.match(new RegExp(`\\n {2}${name}:\\n[\\s\\S]*?(?=\\n {2}[a-z][\\w-]*:\\n|\\n[a-z]+:\\n)`))?.[0] ?? "";
    for (const [service, profile] of [["tunnel", "tunnel"], ["home", "home"], ["homecert", "homecert"], ["breakglass", "breakglass"], ["cert", "cert"]]) {
      expect(block(service), service).toContain(`profiles: [${profile}]`);
    }
    // Port 9 has nothing listening; scripts/stack-mode.sh sets the variable with ACCESS_MODE=proxy.
    expect(block("app").match(/^ {6}- "[^"]*:\S*"$/gm)).toEqual(['      - "${FAMILYOS_PUBLISH:-127.0.0.1::9}"']);
    // The updater picks the entrance on every deploy, before it touches anything.
    const deploy = read("scripts/deploy.sh");
    expect(deploy.indexOf("scripts/stack-mode.sh check")).toBeGreaterThan(-1);
    expect(deploy.indexOf("scripts/stack-mode.sh check")).toBeLessThan(deploy.indexOf("scripts/backup-prod.sh ||"));
    expect(deploy.indexOf("scripts/stack-mode.sh write")).toBeLessThan(deploy.indexOf("up -d --wait"));
    expect(deploy.indexOf("scripts/stack-mode.sh close")).toBeLessThan(deploy.indexOf("up -d --wait"));
  });

  test("the images can be pinned by digest, and an unset digest still runs the tag", () => {
    const compose = read("docker-compose.prod.yml");
    expect(compose).toMatch(/\$\{FAMILYOS_VERSION:\?[^}]*\}\$\{FAMILYOS_APP_DIGEST:\+@\$\{FAMILYOS_APP_DIGEST\}\}/);
    expect(compose).toMatch(/\$\{FAMILYOS_VERSION:\?[^}]*\}\$\{FAMILYOS_MIGRATE_DIGEST:\+@\$\{FAMILYOS_MIGRATE_DIGEST\}\}/);
  });
});
