import { SETUP_CODE_COMMAND } from "@/lib/security/setup-code";
import { btn } from "@/components/styles";
import { SetupCodeForm } from "./setup-code-form";

/** Setup before the code has been typed: the form for it or, with no code in force, how to make one. */
export function SetupCodeStep({ gate }: { gate: "closed" | "code" }) {
  const command = <code className="block overflow-x-auto rounded-xl bg-muted px-3 py-2 font-mono text-sm text-foreground">{SETUP_CODE_COMMAND}</code>;
  if (gate === "code") {
    return (
      <div className="space-y-4">
        <SetupCodeForm />
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>The code was shown on the server&apos;s screen. To get a new one, run this on the server:</p>
          {command}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4 text-sm text-foreground">
      <p>
        <strong>Setup is closed until there&apos;s a setup code.</strong> Run this on the server. It shows a code that works
        for 24 hours:
      </p>
      {command}
      {/* A plain link: a full load, so the page looks for the code again. */}
      <a href="/setup" className={`${btn} w-full justify-center`}>
        I have a code
      </a>
    </div>
  );
}
