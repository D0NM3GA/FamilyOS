import type { ReactNode } from "react";
import { backupSignInState, requireActiveProfile } from "@/lib/active-profile";
import { SignInAgain } from "@/components/sign-in-again";

/**
 * A jar's spreadsheets need a sign-in from the last 15 minutes, like the money copy (2026-12
 * review): a phone left signed in shouldn't hand over years of history in a tap. Shows the
 * download buttons when the sign-in is fresh, else what to do; `stepup` is why a download just
 * came back (lib/export.ts).
 */
export async function FreshDownload({ stepup, callbackURL, children }: { stepup?: string; callbackURL: string; children: ReactNode }) {
  const signIn = await backupSignInState(await requireActiveProfile());
  return (
    <>
      {stepup === "blocked" && (
        <p role="alert" className="mt-2 text-sm font-bold text-tomato">
          Your browser didn&apos;t confirm this came from here, so nothing was downloaded. Update the browser or try another one.
        </p>
      )}
      {signIn.fresh ? (
        children
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role={stepup === "fresh" ? "alert" : undefined} className={`text-sm ${stepup === "fresh" ? "font-bold text-tomato" : "text-muted-foreground"}`}>
            First, sign in again (spreadsheets need a sign-in from the last 15 minutes).
          </p>
          <SignInAgain callbackURL={callbackURL} loginHint={signIn.email} dev={signIn.dev} microsoft={signIn.microsoft} passkey={signIn.passkey} oidc={signIn.oidc} />
        </div>
      )}
    </>
  );
}
