import { cookies, headers } from "next/headers";
import { parseSetCookieHeader } from "better-auth/cookies";
import { auth } from "@/lib/auth";

/**
 * Starts Better Auth's link flow with Microsoft from a server action and returns the address to
 * send the browser to. `/link-social` stays closed to the browser, so this is the only way in.
 *
 * Better Auth ties the flow to this browser with a signed `state` cookie and refuses Microsoft's
 * answer without it. A server-side `auth.api` call only returns that cookie, so it's set here.
 */
export async function startMicrosoftLink(body: { callbackURL: string; errorCallbackURL: string; scopes?: string[]; loginHint?: string }): Promise<string> {
  const { headers: answer, response } = await auth.api.linkSocialAccount({
    body: { provider: "microsoft", ...body },
    headers: await headers(),
    returnHeaders: true,
  });
  const store = await cookies();
  for (const line of answer.getSetCookie()) {
    for (const [name, c] of parseSetCookieHeader(line)) {
      store.set(name, decodeURIComponent(c.value), {
        httpOnly: c.httponly,
        secure: c.secure,
        sameSite: c.samesite,
        path: c.path,
        domain: c.domain,
        maxAge: c["max-age"],
      });
    }
  }
  return response.url;
}
