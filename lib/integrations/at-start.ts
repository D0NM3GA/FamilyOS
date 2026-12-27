import { describeError, log } from "@/lib/observability/log";
import { microsoftConfigFrom } from "@/lib/microsoft-config";
import { oidcConfigFrom } from "@/lib/oidc-config";
import { recordApplied } from "./applied";
import { rememberProvider, sameProvider } from "./provider-guard";
import { AT_START, loadServices, type ServiceId } from "./settings";

/**
 * The sign-in settings saved in Settings → Integrations, put where the settings file's would be
 * (process.env) before anything reads them: called first thing in instrumentation.ts, so lib/auth.ts
 * and everything that uses Microsoft work the same whichever place they came from.
 *
 * Stored settings that can't be read or don't make sense leave that service off and say so in the
 * log; passkeys keep working. (A half-set settings file still stops the app, as before.)
 */
export async function applyStoredSignIn(env: Record<string, string | undefined> = process.env): Promise<void> {
  const services = await loadServices(env);
  for (const id of AT_START) {
    const { source, values } = services[id];
    if (source !== "app") continue;
    try {
      if (!configured(id, { ...values, NODE_ENV: env.NODE_ENV })) continue;
    } catch (err) {
      log.error("integrations.not_applied", { service: id, error: describeError(err) });
      continue;
    }
    // Checked when they were saved, and again here: someone may have signed in with the old
    // provider in between.
    if (!(await sameProvider(id, values))) {
      log.error("integrations.not_applied", { service: id, error: "people sign in with a different provider" });
      continue;
    }
    Object.assign(env, values);
    recordApplied(id, values);
  }
  // Whose accounts these are, for the next time someone changes the provider.
  for (const id of AT_START) if (configuredNow(id, env)) await rememberProvider(id, env);
}

/** A half-set file isn't this function's to report: instrumentation.ts stops on it right after. */
function configuredNow(id: ServiceId, env: Record<string, string | undefined>): boolean {
  try {
    return configured(id, env);
  } catch {
    return false;
  }
}

const configured = (id: ServiceId, env: Record<string, string | undefined>) => (id === "microsoft" ? microsoftConfigFrom(env) : oidcConfigFrom(env)) !== null;

/**
 * applyStoredSignIn, waiting for a database that's still starting (after a power cut every
 * container starts at once). In production it gives up by ending the process, which Docker starts
 * again: carrying on would leave Microsoft sign-in off until someone noticed.
 */
export async function applyStoredSignInWhenReady({ tries = 20, waitMs = 3_000, production = process.env.NODE_ENV === "production" } = {}): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyStoredSignIn();
    } catch (err) {
      const last = attempt >= tries;
      log[last ? "error" : "warn"]("integrations.start_failed", { attempt, error: describeError(err), next: !last ? "trying again" : production ? "restarting" : "starting without them" });
      if (last) {
        if (production) process.exit(1);
        return;
      }
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}
