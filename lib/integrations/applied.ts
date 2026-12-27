/**
 * The sign-in settings that came from the database when the app started (lib/integrations/at-start.ts),
 * by service. Better Auth is built once, so what's running can differ from what's stored until the
 * next restart. On globalThis because instrumentation and the app's routes are bundled separately
 * and don't share module state; it's one process (like lib/oidc-preflight.ts).
 */
const KEY = Symbol.for("familyos.appliedServices");
type Values = Record<string, string>;
type Store = { [KEY]?: Record<string, Values> };

export function recordApplied(id: string, values: Values): void {
  const store = globalThis as Store;
  store[KEY] = { ...store[KEY], [id]: values };
}

export function appliedAtStart(id: string): Values | null {
  return (globalThis as Store)[KEY]?.[id] ?? null;
}

/** Tests only. */
export function resetApplied(): void {
  delete (globalThis as Store)[KEY];
}
