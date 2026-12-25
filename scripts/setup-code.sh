#!/usr/bin/env bash
# Makes the one-time code that has to be typed on /setup before anyone can claim a new install
# (docs/guides/admin.md section 8, lib/security/setup-code.ts).
#
#   sudo familyos setup-code            # or: sudo scripts/setup-code.sh
#   scripts/setup-code.sh needed        # exits 0 when the app has no household yet, else 1
#
# The code is shown on this terminal and kept nowhere. The state file the app reads holds an id,
# the code's SHA-256 and when it ends (24 hours), and only the app's user can read it. Running it
# again makes a new code; the one before, and any browser that typed it, stop working. It refuses
# once the app has a household.
#
# It also refuses without a terminal, so a code can't end up in a log or a file by accident. The
# code is never an argument of a command (other accounts can see those in `ps`): only bash's own
# printf handles it.
set -euo pipefail
{ set +x; } 2> /dev/null
cd "$(dirname "$0")/.."
umask 077

dir="${FAMILYOS_SETUP_CODE_DIR:-/etc/familyos/setup-code}"
state="$dir/state.json"
compose=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} -f docker-compose.prod.yml)

# households: how many the app has (0 or 1), or nothing when the database can't say.
households() {
  "${compose[@]}" exec -T db psql -U familyos -d familyos -At -c 'SELECT count(*) FROM household' < /dev/null 2> /dev/null || true
}

case "${1:-}" in
  "") ;;
  needed)
    [ "$(households)" = 0 ]
    exit
    ;;
  *)
    echo "Usage: $0 [needed]" >&2
    exit 1
    ;;
esac

# Root, so the file can belong to the app's user (uid 1000) and no one else.
# SETUP_CODE_ALLOW_NONROOT=1 only for a test on Docker Desktop, which ignores file owners.
if [ "$(id -u)" != 0 ] && [ -z "${SETUP_CODE_ALLOW_NONROOT:-}" ]; then
  echo "Run it with sudo: sudo $0" >&2
  exit 1
fi
if ! [ -t 1 ]; then
  echo "Run this at a terminal: the setup code is shown on the screen only, never in a file or a log." >&2
  exit 1
fi
case "$(households)" in
  0) ;;
  "")
    echo "Couldn't ask the database whether the app is set up. Is it running? sudo familyos check" >&2
    exit 1
    ;;
  *)
    rm -f "$state"
    echo "The app is already set up, so there's no code to make. Sign in instead; an admin invites everyone else." >&2
    exit 1
    ;;
esac

# 32 symbols, so the low 5 bits of a random byte pick one, each equally likely.
alphabet=ABCDEFGHJKLMNPQRSTUVWXYZ23456789
bytes="$(openssl rand -hex 12)"
[ "${#bytes}" = 24 ] || { echo "openssl gave no random bytes." >&2; exit 1; }
code=""
for ((i = 0; i < 24; i += 2)); do code+="${alphabet:$((16#${bytes:i:2} & 31)):1}"; done
hash="$(printf '%s' "$code" | openssl dgst -sha256 -r | cut -d' ' -f1)"
id="sc-$(openssl rand -hex 16)"
if [ "${#hash}" != 64 ] || [ "${#id}" != 35 ]; then
  echo "openssl couldn't make the code." >&2
  exit 1
fi
# Both from one reading of the clock: two could be 24 hours and a second apart, which the app refuses.
now="$(date +%s)"
at() { date -u -d "@$1" +%FT%TZ 2> /dev/null || date -u -r "$1" +%FT%TZ; }
created="$(at "$now")"
expires="$(at "$((now + 86400))")"

# The app's container looks in this folder as another user; the file itself stays private to it.
[ -d "$dir" ] || install -d -m 755 "$dir"
tmp="$(mktemp "$dir/.state.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
printf '{"id":"%s","hash":"%s","createdAt":"%s","expiresAt":"%s"}\n' "$id" "$hash" "$created" "$expires" > "$tmp"
if [ "$(id -u)" = 0 ]; then chown "${SETUP_CODE_APP_UID:-1000}:${SETUP_CODE_APP_UID:-1000}" "$tmp"; fi
chmod 400 "$tmp"
mv -f "$tmp" "$state"

url="$(sed -n 's/^BETTER_AUTH_URL=//p' "${FAMILYOS_ENV_FILE:-/etc/familyos/familyos.env}" 2> /dev/null | tail -n1 | sed 's/^"\(.*\)"$/\1/' || true)"
printf '\n  Setup code:  %s-%s-%s\n\n' "${code:0:4}" "${code:4:4}" "${code:8:4}"
printf '  Open %s/setup and type it there, and nowhere else.\n' "${url:-https://<your address>}"
printf '  Whoever types it becomes the admin. It works for 24 hours, until the app is set up.\n'
printf '  Lost it? Run this again: a new code replaces this one.\n\n'
