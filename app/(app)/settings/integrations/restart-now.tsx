"use client";

import { useState, useTransition } from "react";
import { ConfirmAction } from "@/components/submit";
import { btnPrimary } from "@/components/styles";
import { restartApp } from "./actions";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Restarts the app and waits for it: first for it to go away, then for its health check. */
export function RestartNow() {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ error?: string; ok?: string }>({});
  const say = (m: { error?: string; ok?: string }) => start(() => setMessage(m));
  return (
    <div className="space-y-2">
      <ConfirmAction
        question="Restart the app now? It's away for everyone for about 10 seconds. Nobody is signed out."
        yes="Restart"
        pending={pending}
        className={btnPrimary}
        onConfirm={() =>
          start(async () => {
            const answer = await restartApp();
            if (answer.error) return say(answer);
            say({ ok: "Restarting…" });
            await pause(3_000);
            for (let i = 0; i < 60; i++) {
              const up = await fetch("/api/auth/ok", { cache: "no-store" }).then((r) => r.ok, () => false);
              if (up) return window.location.reload();
              await pause(1_000);
            }
            say({ error: "The app hasn't come back yet. Reload this page in a minute." });
          })
        }
      >
        Restart now
      </ConfirmAction>
      {message.error && (
        <p role="alert" className="text-sm text-destructive">
          {message.error}
        </p>
      )}
      {message.ok && (
        <p role="status" className="text-sm text-foreground">
          {message.ok}
        </p>
      )}
    </div>
  );
}
