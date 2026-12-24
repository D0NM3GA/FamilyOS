// Runs the unit tests again in other time zones and at moments where date code goes wrong, so a
// test (or the code under it) that only works in New York, or only on most days, fails here
// first. Each case is a zone and the clock the tests see (vitest.config.ts, vitest.clock.ts).
import { spawnSync } from "node:child_process";

const CASES = [
  // The last half hour of the year, when UTC is already in the next one.
  { zone: "America/New_York", clock: "2027-01-01T04:30:00Z" },
  // The hour that happens twice, on the night the clocks go back.
  { zone: "America/New_York", clock: "2027-11-07T06:30:00Z" },
  // Fourteen hours ahead of UTC, on a leap day.
  { zone: "Pacific/Kiritimati", clock: "2028-02-28T22:00:00Z" },
  // Eleven hours behind UTC, on the 31st.
  { zone: "Pacific/Pago_Pago", clock: "2027-02-01T05:00:00Z" },
  // A zone whose clocks go forward at midnight, on that day: it has no 12:00 AM.
  { zone: "America/Santiago", clock: "2027-09-05T15:00:00Z" },
];

const failed = CASES.filter(({ zone, clock }) => {
  console.log(`\n${zone} at ${clock}`);
  const run = spawnSync("npx", ["vitest", "run", "--reporter=dot"], { stdio: "inherit", env: { ...process.env, TEST_ZONE: zone, TEST_CLOCK: clock } });
  return run.status !== 0;
});
if (failed.length) {
  console.error(`\nFailed: ${failed.map((c) => `${c.zone} at ${c.clock}`).join("; ")}`);
  process.exit(1);
}
console.log(`\nThe unit tests pass in all ${CASES.length} cases.`);
