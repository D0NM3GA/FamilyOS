/**
 * What to say when making a passkey fails. Better Auth passes on the browser's own message for
 * what went wrong on the device ("The request is not allowed by the user agent or the platform in
 * the current context…"), which tells a family nothing. The server's messages are ours
 * (lib/passkey-hooks.ts), so those show as they are.
 */
export function passkeyNotMade(error?: { code?: string; message?: string } | null): string {
  const code = error?.code ?? "";
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return "This device already has a passkey for you here.";
  // The browser gives one answer for both: someone closed its sheet, or nobody answered it in time.
  if (code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" || code === "ERROR_CEREMONY_ABORTED") {
    return "The passkey wasn't made: it was cancelled or took too long. Try again.";
  }
  if (code.startsWith("ERROR_") || code === "UNKNOWN_ERROR" || !error?.message) return "The passkey wasn't made. Try again.";
  return error.message;
}
