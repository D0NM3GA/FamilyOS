import { checkEndpoint, probeEndpoint } from "@/lib/documents/client";
import { groceryStore } from "@/lib/finance/order-mail/parse";
import { isMailboxAddress } from "@/lib/alerts/email";
import { microsoftConfigFrom } from "@/lib/microsoft-config";
import { oidcConfigFrom, type OidcConfig } from "@/lib/oidc-config";
import { checkOidcDiscovery } from "@/lib/oidc-preflight";
import { probeMicrosoft } from "./microsoft-probe";
import { secretsOf, type ServiceId } from "./settings";

/**
 * What an admin typed, checked before it's saved: the shape always, and the service itself where
 * it can be asked. The error is fixed text, fit to show.
 */
export type Checked = { ok: true; values: Record<string, string> } | { ok: false; error: string };
export type CheckDeps = { probe?: typeof probeEndpoint; microsoft?: typeof probeMicrosoft; oidc?: (c: OidcConfig) => Promise<string | null> };

/** Where a service's secret gets sent. A saved secret is only kept while these stay the same. */
const DESTINATION: Partial<Record<ServiceId, readonly string[]>> = {
  microsoft: ["MICROSOFT_TENANT_ID", "MICROSOFT_CLIENT_ID"],
  oidc: ["OIDC_DISCOVERY_URL", "OIDC_CLIENT_ID"],
};

/**
 * Fills an empty secret box with the saved secret, unless the address or id it goes with changed:
 * otherwise a new address would be sent a secret the admin can't see.
 */
export function keepSecrets(id: ServiceId, input: Record<string, string>, saved: Record<string, string>): Record<string, string> {
  if ((DESTINATION[id] ?? []).some((k) => (input[k] ?? "").trim() !== saved[k])) return input;
  const kept = secretsOf(id).filter((k) => !input[k]?.trim() && saved[k]);
  return { ...input, ...Object.fromEntries(kept.map((k) => [k, saved[k]])) };
}

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const bad = (error: string): Checked => ({ ok: false, error });

export async function checkService(id: ServiceId, input: Record<string, string>, deps: CheckDeps = {}): Promise<Checked> {
  const value = (k: string) => (input[k] ?? "").trim();
  switch (id) {
    case "microsoft": {
      const values = { MICROSOFT_TENANT_ID: value("MICROSOFT_TENANT_ID"), MICROSOFT_CLIENT_ID: value("MICROSOFT_CLIENT_ID"), MICROSOFT_CLIENT_SECRET: value("MICROSOFT_CLIENT_SECRET") };
      if (!GUID.test(values.MICROSOFT_TENANT_ID)) return bad("The tenant ID is 32 letters and numbers with dashes, from the app registration's Overview.");
      if (!GUID.test(values.MICROSOFT_CLIENT_ID)) return bad("The client ID is 32 letters and numbers with dashes, from the app registration's Overview.");
      if (!values.MICROSOFT_CLIENT_SECRET) return bad("Paste the client secret too. A saved one is only kept while the IDs stay the same.");
      const problem = await (deps.microsoft ?? probeMicrosoft)(microsoftConfigFrom(values)!);
      return problem ? bad(problem) : { ok: true, values };
    }
    case "oidc": {
      const values = Object.fromEntries(["OIDC_NAME", "OIDC_DISCOVERY_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_SCOPES"].map((k) => [k, value(k)]));
      if (!values.OIDC_NAME || !values.OIDC_DISCOVERY_URL || !values.OIDC_CLIENT_ID) return bad("Fill in the name, the address and the client ID.");
      if (!values.OIDC_CLIENT_SECRET) return bad("Paste the client secret too. A saved one is only kept while the address and client ID stay the same.");
      let config: OidcConfig;
      try {
        config = oidcConfigFrom({ ...values, NODE_ENV: process.env.NODE_ENV })!;
      } catch (err) {
        // lib/oidc-config.ts's own words, which name the settings file's variables.
        return bad(oidcWords(err instanceof Error ? err.message : ""));
      }
      const problem = await (deps.oidc ?? checkOidcDiscovery)(config);
      return problem ? bad(`Couldn't use that address: ${problem}.`) : { ok: true, values: { ...values, OIDC_DISCOVERY_URL: config.discoveryUrl } };
    }
    case "receipts": {
      const url = checkEndpoint(value("DOCINTEL_ENDPOINT"));
      if (!url) return bad("That isn't a Document Intelligence address. It looks like https://your-name.cognitiveservices.azure.com/");
      const problem = await (deps.probe ?? probeEndpoint)(url);
      return problem ? bad(problem) : { ok: true, values: { DOCINTEL_ENDPOINT: url.href } };
    }
    case "groceryOrders": {
      const values = { GROCERY_ORDER_SENDER: value("GROCERY_ORDER_SENDER").toLowerCase(), GROCERY_ORDER_STORE: value("GROCERY_ORDER_STORE") };
      if (!values.GROCERY_ORDER_SENDER || !values.GROCERY_ORDER_STORE) return bad("Fill in both the store's name and the address its order emails come from.");
      if (groceryStore(values)) return { ok: true, values };
      return groceryStore({ ...values, GROCERY_ORDER_STORE: "Store" })
        ? bad("The store's name can be 2 to 40 letters and numbers, with spaces, dots, dashes, & or '.")
        : bad("That doesn't look like the email address a store sends from.");
    }
    case "contact": {
      const email = value("CONTACT_EMAIL");
      // Plain characters only: it goes out in a request header.
      if (!isMailboxAddress(email) || !/^[\x21-\x7e]+$/.test(email)) return bad("That doesn't look like an email address.");
      return { ok: true, values: { CONTACT_EMAIL: email } };
    }
  }
}

function oidcWords(message: string): string {
  if (message.startsWith("OIDC_NAME")) return "The name can be up to 30 letters, numbers and spaces: it goes on the sign-in button.";
  if (message.startsWith("OIDC_SCOPES")) return "The scopes must include openid and email.";
  return "The address should be the provider's https:// one, ending in /.well-known/openid-configuration.";
}
