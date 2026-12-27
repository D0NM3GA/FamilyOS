"use client";

import { useState, useTransition } from "react";
import { useFreshAnswer, useKeptActionState } from "@/components/keep-typed";
import { ConfirmAction, SubmitButton } from "@/components/submit";
import { btnPrimary, field, fieldLabel } from "@/components/styles";
import { removeIntegration, saveIntegration, type IntegrationState } from "./actions";

export type ServiceField = { name: string; label: string; value: string; type?: "text" | "email" | "url" | "password"; placeholder?: string; optional?: boolean };

/** One service's boxes and Save, and Remove once it's set up here. */
export function ServiceForm({ service, title, fields, saved, removeQuestion }: { service: string; title: string; fields: ServiceField[]; saved: boolean; removeQuestion: string }) {
  const [state, save, , keptForm] = useKeptActionState<IntegrationState>(saveIntegration.bind(null, service), {});
  const [removed, setRemoved] = useState<IntegrationState>({});
  const [removing, start] = useTransition();
  const { fresh, onInput } = useFreshAnswer(state);
  // The latest press's answer: Remove's until the form is touched again, else Save's.
  const answer = removed.error || removed.ok ? removed : fresh ? state : {};
  const touched = () => {
    onInput();
    setRemoved({});
  };
  return (
    <div className="space-y-3">
      {/* Keyed on what's saved, so the boxes show it after a save or a removal. */}
      <form key={fields.map((f) => f.value).join("\n")} ref={keptForm} action={save} onInput={touched} onSubmit={() => setRemoved({})} className="space-y-3">
        {fields.map((f) => (
          <label key={f.name} className="block space-y-1">
            <span className={fieldLabel}>{f.label}</span>
            <input
              name={f.name}
              type={f.type ?? "text"}
              defaultValue={f.value}
              placeholder={f.placeholder}
              required={!f.optional}
              maxLength={300}
              autoComplete={f.type === "password" ? "new-password" : "off"}
              autoCapitalize="none"
              spellCheck={false}
              className={`${field} w-full`}
            />
          </label>
        ))}
        <SubmitButton className={btnPrimary} pendingText="Checking…" aria-label={`Save ${title}`}>
          Save
        </SubmitButton>
      </form>
      {saved && (
        <ConfirmAction
          question={removeQuestion}
          yes="Yes, remove"
          pending={removing}
          aria-label={`Remove ${title}`}
          onConfirm={() =>
            start(async () => {
              const answer = await removeIntegration(service);
              start(() => setRemoved(answer));
            })
          }
        >
          Remove
        </ConfirmAction>
      )}
      {answer.error && (
        <p role="alert" className="text-sm text-destructive">
          {answer.error}
        </p>
      )}
      {answer.ok && (
        <p role="status" className="text-sm text-foreground">
          {answer.ok}
        </p>
      )}
    </div>
  );
}
