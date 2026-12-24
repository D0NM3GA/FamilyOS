import { beforeEach, vi } from "vitest";

/**
 * `npm run test:zones` (scripts/test-zones.mjs) runs the unit tests with the clock set to an
 * awkward moment. Only `Date` is set; timers stay real. A test that sets its own time still wins.
 */
const start = process.env.TEST_CLOCK;
if (start) {
  const set = () => vi.useFakeTimers({ toFake: ["Date"], now: new Date(start) });
  set();
  beforeEach(set);
}
