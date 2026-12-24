import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, isPageRequest, makeNonce } from "@/lib/security/csp";
import { accessFrom, isAppHost } from "@/lib/security/access-mode";
import { checkAccessToken } from "@/lib/security/cf-access";
import { BREAK_GLASS_HEADER, breakGlassAllows } from "@/lib/security/break-glass";
import { serverSentryDsn } from "@/lib/observability/options";

/**
 * Phase 42: every request passes here first (Next 16's proxy, the Node runtime).
 *
 * 1. Whether it may come in, by ACCESS_MODE (lib/security/access-mode.ts). Through Cloudflare
 *    Access, anything without a valid Access token (lib/security/cf-access.ts) gets a plain 403,
 *    unless the break-glass entrance is on and the request came through it
 *    (lib/security/break-glass.ts). Without Cloudflare, anything whose Host isn't the app's own
 *    address gets one. With settings that are missing or contradictory, everything gets a 503.
 *    `/api/auth/ok`, the container's health check, is the one exemption: the proxy can't see where
 *    a request comes from, so it goes by path, and that route returns a constant.
 * 2. Pages get the script policy with a fresh nonce (lib/security/csp.ts), set on the request
 *    too, which is where Next reads it for its own scripts and the root layout for its own.
 */
const access = accessFrom(process.env);

// One log line per reason a minute, so a typo in a setting (every request refused) is visible.
// Reasons are fixed words, never the request's own text, which would grow the map without end.
const lastLogged = new Map<string, number>();
function logRefusal(reason: string) {
  const now = Date.now();
  if (now - (lastLogged.get(reason) ?? 0) < 60_000) return;
  lastLogged.set(reason, now);
  console.warn(`[access] Refused a request ${reason}`);
}
const HEALTH_PATH = "/api/auth/ok";
const dev = process.env.NODE_ENV === "development";
const https = (process.env.BETTER_AUTH_URL ?? "").startsWith("https://");

const plain = (text: string, status: number) => new NextResponse(text, { status, headers: { "content-type": "text/plain" } });

/** The answer to a request that may not come in, or null for one that may. */
async function refusal(request: NextRequest): Promise<NextResponse | null> {
  switch (access.kind) {
    case "development":
      return null;
    case "cloudflare": {
      const checked = await checkAccessToken(request.headers.get("cf-access-jwt-assertion"), access.config);
      if (checked.ok || (await breakGlassAllows(request.headers.get(BREAK_GLASS_HEADER)))) return null;
      logRefusal(`without a valid Cloudflare Access token (${checked.reason}).`);
      return plain("Forbidden", 403);
    }
    case "direct":
      if (isAppHost(request.headers.get("host"), access.appUrl)) return null;
      logRefusal(`whose Host header isn't ${access.appUrl.host} (BETTER_AUTH_URL). A reverse proxy must pass on the Host the browser sent.`);
      return plain("Forbidden", 403);
    case "closed":
      logRefusal(`because of the access settings: ${access.problem}`);
      return plain("This server's access settings are wrong; see its log.", 503);
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname !== HEALTH_PATH) {
    const refused = await refusal(request);
    if (refused) return refused;
  }

  if (!isPageRequest(pathname, request.headers)) return NextResponse.next();

  const nonce = makeNonce();
  const policy = contentSecurityPolicy({ nonce, dev, https, sentryDsn: serverSentryDsn() });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", policy);
  return response;
}
