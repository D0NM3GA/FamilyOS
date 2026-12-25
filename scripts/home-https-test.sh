#!/usr/bin/env bash
# After Phase 70: rehearses running without Cloudflare, on this machine or in CI (after
# scripts/container-test.sh has built the image; FAMILYOS_IMAGE and FAMILYOS_VERSION name another).
#   1. deploy/Caddyfile.home in front of a stand-in for the app: a public address is cut off, a home
#      one gets in, and address headers a visitor makes up are replaced or dropped;
#   2. the real stack, moved from Cloudflare to home to proxy with scripts/stack-mode.sh apply: each
#      move closes the entrance before it, and the app is reachable only through the new one.
# Not covered: a real certificate (scripts/home-cert.sh asks a real ACME server), and signing in.
set -euo pipefail
cd "$(dirname "$0")/.."

work="$(mktemp -d)"
export COMPOSE_PROJECT=familyos-hometest FAMILYOS_VERSION="${FAMILYOS_VERSION:-local}"
# .env for this run only, never the checkout's.
export COMPOSE_ENV_FILES="$work/dotenv" FAMILYOS_DOTENV="$work/dotenv"
# Its own subnet, so it can run beside another stack.
export FAMILYOS_EDGE_SUBNET=172.30.143.0/24 FAMILYOS_APP_IP=172.30.143.20 FAMILYOS_TUNNEL_IP=172.30.143.10 FAMILYOS_HOME_IP=172.30.143.30
host=home.example.test
compose=(docker compose -p "$COMPOSE_PROJECT" -f docker-compose.prod.yml --profile tunnel --profile home)
as_root() { if [ "$(id -u)" = 0 ] || [ "$(uname)" = Darwin ]; then "$@"; else sudo -E "$@"; fi; }
cleanup() {
  docker rm -f "$COMPOSE_PROJECT-echo" "$COMPOSE_PROJECT-door" > /dev/null 2>&1 || true
  "${compose[@]}" down -v --remove-orphans > /dev/null 2>&1 || true
  docker network rm "$COMPOSE_PROJECT-inside" "$COMPOSE_PROJECT-public" > /dev/null 2>&1 || true
  as_root rm -rf "$work"
}
trap cleanup EXIT
fail() {
  echo "FAIL: $*" >&2
  "${compose[@]}" logs --tail 30 app home >&2 || true
  exit 1
}
status() { curl -s -o /dev/null --max-time 5 -w '%{http_code}' "$@" || true; }
key() { openssl rand -base64 32; }

mkdir -p "$work/secrets" "$work/break-glass" "$work/setup-code" "$work/certs"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$host" -addext "subjectAltName=DNS:$host" \
  -keyout "$work/certs/site.key" -out "$work/certs/site.crt" > /dev/null 2>&1
# As scripts/home-cert.sh leaves them: root's, 600, in a folder the owner can list.
chmod 600 "$work/certs/site.key" "$work/certs/site.crt" && chmod 755 "$work/certs"
[ "$(uname)" = Darwin ] || as_root chown -R 0:0 "$work/certs"

# ---- 1. The door alone
caddy="$(sed -n 's/^ *image: \(caddy:.*\)$/\1/p' docker-compose.prod.yml | head -n1)"
docker network create --subnet 172.30.144.0/24 "$COMPOSE_PROJECT-inside" > /dev/null
# A documentation range (RFC 5737): Caddy sees a client there as anyone on the internet.
docker network create --subnet 203.0.113.0/24 "$COMPOSE_PROJECT-public" > /dev/null
docker run -d --name "$COMPOSE_PROJECT-echo" --network "$COMPOSE_PROJECT-inside" --network-alias app "$caddy" \
  caddy respond --listen :3000 'for={http.request.header.X-Forwarded-For} cf={http.request.header.Cf-Connecting-Ip} jwt={http.request.header.Cf-Access-Jwt-Assertion} bg={http.request.header.X-Familyos-Break-Glass} host={http.request.host}' > /dev/null
docker run -d --name "$COMPOSE_PROJECT-door" --network "$COMPOSE_PROJECT-inside" --ip 172.30.144.30 -e FAMILYOS_HOSTNAME="$host" \
  --read-only --tmpfs /data --tmpfs /config --cap-drop ALL --cap-add NET_BIND_SERVICE --security-opt no-new-privileges:true \
  -v "$PWD/deploy/Caddyfile.home:/etc/caddy/Caddyfile:ro" -v "$work/certs:/certs:ro" "$caddy" > /dev/null
docker network connect --ip 203.0.113.30 "$COMPOSE_PROJECT-public" "$COMPOSE_PROJECT-door"
# visit <network> <client address> <door address>: what a visitor there gets, with made-up headers.
visit() {
  docker run --rm --network "$COMPOSE_PROJECT-$1" --ip "$2" --add-host "$host:$3" --entrypoint wget "$caddy" \
    -q -T 5 -O - --no-check-certificate --header 'X-Forwarded-For: 10.9.9.9' --header 'Cf-Connecting-Ip: 10.9.9.9' \
    --header 'Cf-Access-Jwt-Assertion: a.b.c' --header 'X-FamilyOS-Break-Glass: nope' "https://$host/" 2>&1
}
for _ in $(seq 1 20); do seen="$(visit inside 172.30.144.50 172.30.144.30 || true)"; [[ "$seen" == for=* ]] && break; sleep 1; done
[ "$seen" = "for=172.30.144.50 cf= jwt= bg= host=$host" ] || fail "from home the app should see the real address and no made-up header, not: $seen"
if seen="$(visit public 203.0.113.50 203.0.113.30)"; then fail "a public address should be cut off, not: $seen"; fi
[[ "$seen" != *for=* ]] || fail "a public address reached the app: $seen"
docker rm -f "$COMPOSE_PROJECT-echo" "$COMPOSE_PROJECT-door" > /dev/null
echo "the door: ok"

# ---- 2. The real stack
password="$(openssl rand -hex 18)"
printf '%s' "$password" > "$work/secrets/db_password"
# Well-formed, so cloudflared keeps running, but no tunnel has it.
printf '{"a":"%s","t":"%s","s":"%s"}' "$(openssl rand -hex 16)" "00000000-0000-4000-8000-000000000000" "$(key)" | base64 | tr -d '\n' > "$work/secrets/tunnel_token"
chmod 444 "$work/secrets/tunnel_token"
common="BETTER_AUTH_URL=https://$host:8443
MIGRATE_DATABASE_URL=postgresql://familyos:${password}@db:5432/familyos?schema=public
DATABASE_URL=postgresql://familyos_app:${password}app@db:5432/familyos?schema=public
BETTER_AUTH_SECRET=$(key)
INTEGRATION_ENCRYPTION_KEY=$(key)
BACKGROUND_JOBS=0"
export FAMILYOS_ENV_FILE="$work/familyos.env" FAMILYOS_SECRETS_DIR="$work/secrets" FAMILYOS_HOME_CERTS="$work/certs" \
  FAMILYOS_BREAK_GLASS_DIR="$work/break-glass" FAMILYOS_SETUP_CODE_DIR="$work/setup-code"
echo "FAMILYOS_VERSION=$FAMILYOS_VERSION" > "$work/dotenv"
# move_to <settings...>: familyos.env with these, then as `sudo familyos apply` does.
move_to() { { echo "$common"; printf '%s\n' "$@"; } > "$work/familyos.env"; scripts/stack-mode.sh apply > "$work/apply.log" 2>&1 || { cat "$work/apply.log" >&2; fail "apply with $1"; }; }
running() { "${compose[@]}" ps --status running --services | sort | tr '\n' ' '; }
# The app's ports that Docker publishes on this machine. Not `compose port`: on Linux it answers :0,
# and succeeds, for a port the image only declares.
published() { docker inspect -f '{{range $port, $on := .NetworkSettings.Ports}}{{if $on}}{{$port}} {{end}}{{end}}' "$("${compose[@]}" ps -q app)"; }
at_home=(-k --resolve "$host:8443:127.0.0.1")

move_to CF_ACCESS_TEAM_DOMAIN=rehearsal.cloudflareaccess.com CF_ACCESS_AUD=rehearsal-aud
[ "$(running)" = "app db tunnel " ] || fail "with Cloudflare: app, db and tunnel, not: $(running)"

move_to ACCESS_MODE=home HOME_LAN_IP=127.0.0.1 "TRUSTED_PROXIES=$FAMILYOS_HOME_IP"
[ "$(running)" = "app db home " ] || fail "the tunnel should stop when the server leaves Cloudflare: $(running)"
[ "$(status "${at_home[@]}" "https://$host:8443/setup")" = 200 ] || fail "home https should let a request in"
page="$(curl -s "${at_home[@]}" -H 'Host: elsewhere.example.test' "https://$host:8443/setup" || true)"
[[ "$page" != *"<html"* ]] || fail "another Host shouldn't reach a page"
[ "$(status -k --resolve "elsewhere.example.test:8443:127.0.0.1" https://elsewhere.example.test:8443/setup)" = 000 ] || fail "another hostname shouldn't get a connection"
[ "$(published)" = "9/tcp " ] || fail "the app's own port shouldn't be published at home: $(published)"
if BREAK_GLASS_ALLOW_NONROOT=1 scripts/break-glass.sh on 1 > "$work/bg.log" 2>&1; then fail "break-glass should refuse without Cloudflare"; fi
grep -q 'runs without it' "$work/bg.log" || fail "break-glass refused for another reason: $(cat "$work/bg.log")"

# A mistake in the settings changes nothing: what was running stays.
{ echo "$common"; echo ACCESS_MODE=home; echo HOME_LAN_IP=0.0.0.0; } > "$work/familyos.env"
if scripts/stack-mode.sh apply > /dev/null 2>&1; then fail "apply should refuse 0.0.0.0"; fi
[ "$(status "${at_home[@]}" "https://$host:8443/setup")" = 200 ] || fail "a refused apply should leave the app running"

move_to ACCESS_MODE=proxy PROXY_BIND=127.0.0.1:3101 TRUSTED_PROXIES=172.30.143.1
[ "$(running)" = "app db " ] || fail "with a proxy of one's own: app and db only, not: $(running)"
[ "$(published)" = "3000/tcp " ] || fail "with a proxy of one's own the app's port should be published: $(published)"
[ "$(status -H "Host: $host:8443" http://127.0.0.1:3101/setup)" = 200 ] || fail "the reverse proxy should reach the app"
[ "$(status http://127.0.0.1:3101/setup)" = 403 ] || fail "a request for another Host should be refused"
[ "$(status "${at_home[@]}" "https://$host:8443/setup")" = 000 ] || fail "home https should be closed"
echo "home https rehearsal: ok"
