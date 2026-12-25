"use client";

import { useKeptActionState } from "@/components/keep-typed";
import { SubmitButton } from "@/components/submit";
import { btnPrimary, field, fieldLabel } from "@/components/styles";
import { claimSetup, type ClaimState } from "./actions";

/** The one-time setup code (lib/security/setup-code.ts). Capitals, spaces and dashes don't matter. */
export function SetupCodeForm() {
  const [state, formAction, , keptForm] = useKeptActionState<ClaimState>(claimSetup, {});
  return (
    <form ref={keptForm} action={formAction} className="space-y-4">
      <label className="block">
        <span className={`${fieldLabel} block`}>Setup code</span>
        <input
          name="code"
          required
          maxLength={40}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX"
          aria-describedby={state.error ? "setup-code-error" : undefined}
          aria-invalid={state.error ? true : undefined}
          className={`${field} mt-1 w-full font-mono uppercase tracking-widest`}
        />
      </label>
      {state.error && (
        <p id="setup-code-error" role="alert" className="text-sm font-semibold text-destructive">
          {state.error}
        </p>
      )}
      <SubmitButton pendingText="Checking…" className={`${btnPrimary} w-full justify-center`}>
        Continue
      </SubmitButton>
    </form>
  );
}
