/**
 * A small in-memory limit per key: at most `max` calls in any `windowMs`. For calls that reach an
 * outside service on a person's behalf (the medicine name lookup), so one page left typing, or a
 * script, can't flood it. The app runs as one server process, so memory is enough; a restart
 * forgets, which only ever allows more, never less.
 */
export function makeThrottle(max: number, windowMs: number) {
  const seen = new Map<string, number[]>();
  return function allow(key: string, now: number = Date.now()): boolean {
    const recent = (seen.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      seen.set(key, recent);
      return false;
    }
    recent.push(now);
    seen.set(key, recent);
    // Keys whose calls have all aged out are dropped as they come back, plus a sweep now and then.
    if (seen.size > 1000) for (const [k, ts] of seen) if (ts.every((t) => now - t >= windowMs)) seen.delete(k);
    return true;
  };
}
