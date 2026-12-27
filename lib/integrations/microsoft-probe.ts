import type { MicrosoftConfig } from "@/lib/microsoft-config";

/**
 * Settings → Integrations' check before Microsoft's settings are saved: asks Microsoft for the app's
 * own token with them. That proves the tenant, the client ID and the secret belong together. It
 * can't prove the redirect address is registered; the page shows that one to copy. Null when it
 * worked, otherwise fixed text: Microsoft's own message can carry ids.
 */
const REASONS: Record<number, string> = {
  90002: "Microsoft doesn't know that tenant. Check the Directory (tenant) ID.",
  900023: "Microsoft doesn't know that tenant. Check the Directory (tenant) ID.",
  700016: "That tenant has no app with this client ID. Check the Application (client) ID.",
  7000215: "Microsoft refused the client secret. Paste the secret's Value, not its Secret ID.",
  7000222: "That client secret has expired. Make a new one in Entra and paste its Value.",
};

export async function probeMicrosoft(c: MicrosoftConfig, { fetchFn = fetch }: { fetchFn?: typeof fetch } = {}): Promise<string | null> {
  let res: Response;
  try {
    res = await fetchFn(`https://login.microsoftonline.com/${encodeURIComponent(c.tenantId)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret, scope: "https://graph.microsoft.com/.default" }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return "Couldn't reach Microsoft. Try again in a moment.";
  }
  if (res.ok) {
    void res.body?.cancel().catch(() => {});
    return null;
  }
  const body = (await res.json().catch(() => null)) as { error_codes?: unknown } | null;
  const codes = Array.isArray(body?.error_codes) ? body.error_codes : [];
  const known = codes.find((c): c is number => typeof c === "number" && Object.hasOwn(REASONS, c));
  return known !== undefined ? REASONS[known] : `Microsoft refused these settings (${res.status}). Check all three against the app registration.`;
}
