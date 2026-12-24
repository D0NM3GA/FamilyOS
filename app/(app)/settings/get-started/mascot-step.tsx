"use client";

import { useState } from "react";
import { BunsonMoment } from "@/components/bunson-moment";
import { useKeptActionState } from "@/components/keep-typed";
import { field, fieldLabel } from "@/components/styles";
import { DEFAULT_MASCOT_NAME, MASCOT_NAME_MAX } from "@/lib/family-look";
import { saveMascotAndContinue, type MascotState } from "./actions";

const CHOICES = [
  { on: true, label: "Keep him around" },
  { on: false, label: "Turn him off for everyone" },
];

/**
 * The mascot's introduction, last in the guided setup (the owner's call, 2026-12-24): he's out of
 * sight until here (components/bunson-lazy.tsx), says what he does, and the family decides.
 */
export function MascotStep({ on: startsOn, name: startName, footer }: { on: boolean; name: string; footer: React.ReactNode }) {
  const [state, action, , keptForm] = useKeptActionState<MascotState>(saveMascotAndContinue, {});
  const [on, setOn] = useState(startsOn);
  const [name, setName] = useState(startName);
  const shown = name.trim() || DEFAULT_MASCOT_NAME;

  return (
    <form ref={keptForm} action={action} className="space-y-5">
      <BunsonMoment kind="cheer" pose="stand" text={`Hi, I'm ${shown}! I live in the corner of the screen. Tap me for a joke, or a heads-up about something coming up.`} />
      <ul className="max-w-2xl list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>He says hello on Home, and cheers when the chores or meds are all done.</li>
        <li>His heads-ups are things like a birthday this week or a chore still waiting, each person&apos;s own.</li>
        <li>Everyone can quiet him for themselves from the menu under their name: Chatty, Just cheers or Off.</li>
      </ul>
      <fieldset>
        <legend className={fieldLabel}>Should he stay?</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {CHOICES.map((c) => (
            <label
              key={c.label}
              className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border-2 border-ink/15 bg-card px-4 text-sm font-bold has-[:checked]:border-ink has-[:checked]:bg-sun has-[:checked]:text-ink has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 dark:border-white/15 dark:has-[:checked]:border-sun"
            >
              <input type="radio" name="mascot" value={c.on ? "on" : "off"} checked={on === c.on} onChange={() => setOn(c.on)} className="sr-only" />
              {c.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block max-w-sm">
        <span className={`${fieldLabel} block`}>His name</span>
        <input name="mascotName" value={name} onChange={(e) => setName(e.target.value)} placeholder={DEFAULT_MASCOT_NAME} maxLength={MASCOT_NAME_MAX * 4} className={`${field} mt-1 w-full`} />
      </label>
      <p className="text-sm text-muted-foreground">Change your mind any time in Settings → Make it yours.</p>
      {state.error && (
        <p role="alert" className="text-sm font-bold text-destructive">
          {state.error}
        </p>
      )}
      {footer}
    </form>
  );
}
