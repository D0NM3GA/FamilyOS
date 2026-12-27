import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    const { describeError, log } = await import("./lib/observability/log");
    // Sign-in settings saved in Settings → Integrations, before anything below (or lib/auth.ts)
    // reads them. Not during `next build`, which has no database.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      const { applyStoredSignInWhenReady } = await import("./lib/integrations/at-start");
      await applyStoredSignInWhenReady();
    }
    // Phase 40.1b: a half-set Microsoft sign-in stops the server here, at start, with the
    // missing settings named, rather than on the first signed-in request.
    const { microsoftConfigFrom } = await import("./lib/microsoft-config");
    microsoftConfigFrom(process.env);
    // Phase 40.3: the same for a half-set OIDC provider. A whole one is checked here too, with a
    // time limit; if it can't be reached the app starts without it (the owner's call), and says so.
    const { oidcConfigFrom } = await import("./lib/oidc-config");
    const oidc = oidcConfigFrom(process.env);
    if (oidc) {
      const { checkOidcDiscovery, recordOidcPreflight } = await import("./lib/oidc-preflight");
      const problem = await checkOidcDiscovery(oidc);
      recordOidcPreflight(problem === null);
      if (problem) log.warn("signin.oidc_off", { provider: oidc.name, problem, until: "next restart" });
    }
    // How requests get in, and anything wrong with those settings, is said once at start (proxy.ts
    // then answers 503 rather than crashing every request). Not during `next build`, which has none.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      const { accessFrom, accessStartLines } = await import("./lib/security/access-mode");
      for (const { level, event, fields } of accessStartLines(accessFrom(process.env), process.env)) log[level](event, fields);
    }
    // Phase 49: the server keeps the household's time, from before the first request (a stored
    // day written in another zone is moved first). Not during `next build`, which has no database.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      const { syncServerZone } = await import("./lib/household-zone");
      try {
        await syncServerZone();
      } catch (err) {
        log.error("zone.start_failed", { error: describeError(err), retry: "the first page or background tick tries again" });
      }
    }
    // Phase 27: after Sentry, so a job error is reported. Node only (lib/background.ts).
    const { startBackgroundJobs } = await import("./lib/background");
    startBackgroundJobs();
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Server Components, Route Handlers, Server Actions and proxy errors
// (Next's onRequestError routeType: render | route | action | proxy).
export const onRequestError = Sentry.captureRequestError;
