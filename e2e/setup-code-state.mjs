// The setup code for test servers, in the format scripts/setup-code.sh writes (lib/security/setup-code.ts).
//
//   node e2e/setup-code-state.mjs <state file>    # makes a code, writes its state file, prints the code
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeSetupCode() {
  return Array.from(randomBytes(12), (b) => ALPHABET[b & 31]).join("");
}

/** @param {string} file @param {string} code */
export function writeSetupCodeState(file, code) {
  const now = Date.now();
  const state = {
    id: `sc-${randomBytes(16).toString("hex")}`,
    hash: createHash("sha256").update(code).digest("hex"),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
  };
  writeFileSync(file, `${JSON.stringify(state)}\n`, { mode: 0o400 });
}

// Not import.meta: Playwright loads this file as CommonJS.
if (process.argv[1]?.endsWith("/setup-code-state.mjs")) {
  const code = makeSetupCode();
  writeSetupCodeState(process.argv[2], code);
  console.log(code);
}
