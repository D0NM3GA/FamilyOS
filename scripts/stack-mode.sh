#!/usr/bin/env bash
# After Phase 70: which entrance the server runs, from ACCESS_MODE in familyos.env (README "How
# people reach the app"). Run as the owner, from the checkout.
#
#   scripts/stack-mode.sh mode    # prints cloudflare, home or proxy
#   scripts/stack-mode.sh check   # says what's wrong with the settings; changes nothing
#   scripts/stack-mode.sh write   # writes the entrance's lines to .env beside the compose file
#   scripts/stack-mode.sh close   # stops the entrances this mode doesn't use
#   scripts/stack-mode.sh apply   # all of it, then starts everything: after changing familyos.env
#
# cloudflare runs the tunnel, home runs Caddy with https on HOME_LAN_IP, and proxy publishes the
# app on PROXY_BIND for the admin's own reverse proxy. Compose reads COMPOSE_PROFILES from .env, so
# scripts/deploy.sh calls this on every update: a server from before the profiles keeps its tunnel.
# The rules for the mode are lib/security/access-mode.ts's; lib/stack-mode.test.ts compares the two.
set -euo pipefail
cd "$(dirname "$0")/.."

env_file="${FAMILYOS_ENV_FILE:-/etc/familyos/familyos.env}"
certs="${FAMILYOS_HOME_CERTS:-/etc/familyos/home-certs}"
dotenv="${FAMILYOS_DOTENV:-.env}"
compose=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} -f docker-compose.prod.yml)
stop() { echo "stack-mode: $*" >&2; exit 1; }

# setting <name>: its value in familyos.env, without quotes or spaces around it; the last line wins.
setting() {
  sed -n "s/^$1=//p" "$env_file" | tail -n1 | tr -d '\r' \
    | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/" -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'
}

read_mode() {
  [ -r "$env_file" ] || stop "can't read $env_file"
  local set_mode team aud
  set_mode="$(setting ACCESS_MODE)" team="$(setting CF_ACCESS_TEAM_DOMAIN)" aud="$(setting CF_ACCESS_AUD)"
  case "$set_mode" in
    cloudflare)
      if [ -z "$team" ] || [ -z "$aud" ]; then stop "ACCESS_MODE is cloudflare, but CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD aren't both set in $env_file."; fi
      mode=cloudflare
      ;;
    home | proxy)
      [ -z "$team$aud" ] || stop "ACCESS_MODE is $set_mode, but CF_ACCESS_TEAM_DOMAIN or CF_ACCESS_AUD is set in $env_file. Empty both, or set ACCESS_MODE=cloudflare."
      mode="$set_mode"
      ;;
    "")
      if [ -n "$team" ] && [ -n "$aud" ]; then mode=cloudflare
      elif [ -n "$team$aud" ]; then stop "only one of CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD is set in $env_file. Set both."
      elif [ "$(setting CF_ACCESS_DISABLED)" = 1 ]; then mode=proxy
      else stop "ACCESS_MODE isn't set in $env_file. Set it to cloudflare, home or proxy."
      fi
      ;;
    *) stop "ACCESS_MODE in $env_file isn't a value the app knows. Set it to cloudflare, home or proxy." ;;
  esac
}

# is_ipv4 <address>
is_ipv4() {
  local part parts
  [[ "$1" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  IFS=. read -ra parts <<< "$1"
  for part in "${parts[@]}"; do (( 10#$part <= 255 )) || return 1; done
}
is_port() { [[ "$1" =~ ^[0-9]{1,5}$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 )); }
# One address on a home network (or Tailscale's range), never a public one or 0.0.0.0.
is_home_address() { is_ipv4 "$1" && [[ "$1" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|127\.) ]]; }

# Sets mode, and host, port and lan_ip (home) or bind (proxy), or stops with what to fix.
read_settings() {
  read_mode
  host="" port="" lan_ip="" bind=""
  case "$mode" in
    home)
      local url
      url="$(setting BETTER_AUTH_URL)"
      [[ "$url" =~ ^https://([A-Za-z0-9.-]+)(:([0-9]+))?/?$ ]] || stop "BETTER_AUTH_URL in $env_file must be https:// and the app's hostname, for ACCESS_MODE=home."
      host="$(printf '%s' "${BASH_REMATCH[1]}" | tr '[:upper:]' '[:lower:]')" port="${BASH_REMATCH[3]:-443}"
      is_port "$port" || stop "BETTER_AUTH_URL in $env_file has the port $port, which isn't one."
      lan_ip="$(setting HOME_LAN_IP)"
      is_home_address "$lan_ip" || stop "HOME_LAN_IP in $env_file must be this server's home-network address, such as 192.168.1.20 (it's '$lan_ip')."
      if [ ! -s "$certs/site.crt" ] || [ ! -s "$certs/site.key" ]; then stop "no certificate in $certs yet: sudo scripts/home-cert.sh makes one."; fi
      ;;
    proxy)
      bind="$(setting PROXY_BIND)"
      bind="${bind:-127.0.0.1:3000}"
      if [[ "$bind" != *:* ]] || ! is_home_address "${bind%:*}" || ! is_port "${bind##*:}"; then
        stop "PROXY_BIND in $env_file must be one of this server's home-network addresses and a port, such as 127.0.0.1:3000 (it's '$bind')."
      fi
      ;;
  esac
}

write() {
  local profile="" publish=""
  case "$mode" in
    cloudflare) profile=tunnel ;;
    home) profile=home ;;
    proxy) publish="$bind:3000" ;;
  esac
  {
    grep -Ev '^(COMPOSE_PROFILES|FAMILYOS_HOSTNAME|FAMILYOS_HOME_BIND|FAMILYOS_PUBLISH)=' "$dotenv" 2> /dev/null || true
    echo "COMPOSE_PROFILES=$profile"
    if [ "$mode" = home ]; then
      echo "FAMILYOS_HOSTNAME=$host"
      echo "FAMILYOS_HOME_BIND=$lan_ip:$port"
    fi
    [ -z "$publish" ] || echo "FAMILYOS_PUBLISH=$publish"
  } > "$dotenv.new"
  mv "$dotenv.new" "$dotenv"
}

# Compose leaves a container running when its profile is turned off. After a move away from
# Cloudflare that would keep the tunnel, and so the way in from the internet, open.
close_others() {
  local others=()
  case "$mode" in
    cloudflare) others=(home) ;;
    home) others=(tunnel breakglass) ;;
    proxy) others=(tunnel breakglass home) ;;
  esac
  "${compose[@]}" --profile tunnel --profile home --profile breakglass rm -sf "${others[@]}" > /dev/null
}

case "${1:-}" in
  mode) read_mode; echo "$mode" ;;
  check) read_settings ;;
  write) read_settings; write ;;
  close) read_settings; close_others ;;
  apply)
    read_settings
    grep -q '^FAMILYOS_VERSION=' "$dotenv" 2> /dev/null || stop "nothing is installed yet: scripts/deploy.sh starts the app."
    write
    close_others
    "${compose[@]}" up -d --wait
    echo "Running with ACCESS_MODE $mode."
    ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 1 ;;
esac
