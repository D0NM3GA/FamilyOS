import { log } from "@/lib/observability/log";
import { appliedAtStart } from "./applied";
import { AT_START, type ServiceId, type ServiceState } from "./settings";

/** Sign-in settings saved or removed since the app started, so not in use yet. */
export function waitingForRestart(services: Record<ServiceId, ServiceState>): ServiceId[] {
  return AT_START.filter((id) => {
    const { source, values } = services[id];
    if (source === "server") return false;
    const running = appliedAtStart(id);
    const stored = source === "app" ? values : null;
    if (!running || !stored) return Boolean(running) !== Boolean(stored);
    return Object.keys(stored).some((k) => stored[k] !== running[k]);
  });
}

/** Whether something starts the app again when it stops: docker-compose.prod.yml says so. */
export const canRestart = (env: Record<string, string | undefined> = process.env) => env.APP_RESTARTS === "1";

/**
 * Stops the app as `docker stop` would, once the answer to this request is out; Docker's restart
 * policy starts it again. Next finishes open requests first, and a stuck one can't hold it past 10
 * seconds.
 */
export function restartSoon(): void {
  log.info("app.restart", { reason: "integrations" });
  setTimeout(() => {
    setTimeout(() => process.exit(0), 10_000).unref();
    process.kill(process.pid, "SIGTERM");
  }, 500);
}
