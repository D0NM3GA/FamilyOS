import { describe, expect, it } from "vitest";
import { passkeyNotMade } from "./passkey-error";

const SAFARI = "The request is not allowed by the user agent or the platform in the current context, possibly because the user denied permission.";

describe("passkeyNotMade", () => {
  it("says a closed or unanswered sheet was cancelled, not the browser's own words", () => {
    for (const code of ["ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", "ERROR_CEREMONY_ABORTED"]) {
      expect(passkeyNotMade({ code, message: SAFARI })).toBe("The passkey wasn't made: it was cancelled or took too long. Try again.");
    }
  });

  it("never shows the browser's words for its other failures", () => {
    for (const code of ["ERROR_INVALID_RP_ID", "UNKNOWN_ERROR"]) {
      expect(passkeyNotMade({ code, message: SAFARI })).toBe("The passkey wasn't made. Try again.");
    }
    expect(passkeyNotMade({ code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED", message: "previously registered" })).toBe("This device already has a passkey for you here.");
  });

  it("keeps the server's reason", () => {
    const message = "Sign in again first, then add the passkey.";
    expect(passkeyNotMade({ message })).toBe(message);
    expect(passkeyNotMade({ code: "SIGN_IN_AGAIN_FIRST_THEN_ADD_THE_PASSKEY", message })).toBe(message);
  });

  it("has an answer when there's no error to read", () => {
    expect(passkeyNotMade(null)).toBe("The passkey wasn't made. Try again.");
    expect(passkeyNotMade(undefined)).toBe("The passkey wasn't made. Try again.");
  });
});
