import { checkEndpoint, probeEndpoint } from "@/lib/documents/client";
import { groceryStore } from "@/lib/finance/order-mail/parse";
import { isMailboxAddress } from "@/lib/alerts/email";
import type { ServiceId } from "./settings";

/**
 * What an admin typed, checked before it's saved: the shape always, and the service itself where
 * it can be asked (receipt reading). The error is fixed text, fit to show.
 */
export type Checked = { ok: true; values: Record<string, string> } | { ok: false; error: string };
export type CheckDeps = { probe?: typeof probeEndpoint };

const bad = (error: string): Checked => ({ ok: false, error });

export async function checkService(id: ServiceId, input: Record<string, string>, deps: CheckDeps = {}): Promise<Checked> {
  const value = (k: string) => (input[k] ?? "").trim();
  switch (id) {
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
