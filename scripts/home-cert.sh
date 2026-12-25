#!/usr/bin/env bash
# After Phase 70: gets the home https certificate and keeps it current, for ACCESS_MODE=home (README
# "At home, without Cloudflare"). Daily from root's cron:
#
#   30 4 * * *  /opt/familyos/scripts/home-cert.sh >> /var/log/familyos-cert.log 2>&1
#
# lego (pinned in docker-compose.prod.yml) proves the family owns the domain with a DNS record, so
# nothing at home has to be reachable from the internet. It asks Let's Encrypt only when there's no
# certificate or the one there is due. familyos.env names the DNS company (DNS_PROVIDER, one of
# lego's names) and secrets/dns.env holds its token, for this container only. When the certificate
# changed, it's checked, put where Caddy reads it, and Caddy is restarted (about a second).
#
# A certificate from somewhere else: put it in /etc/familyos/home-certs as site.crt (with its chain)
# and site.key, and leave this script out of cron.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

env_file="${FAMILYOS_ENV_FILE:-/etc/familyos/familyos.env}"
secrets="${FAMILYOS_SECRETS_DIR:-/etc/familyos/secrets}"
certs="${FAMILYOS_HOME_CERTS:-/etc/familyos/home-certs}"
lego_dir="${FAMILYOS_HOME_LEGO_DIR:-/var/lib/familyos/lego-home}"
export FAMILYOS_HOME_LEGO_DIR="$lego_dir"
compose=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} -f docker-compose.prod.yml)
# This container needs no app version, but compose refuses the file without one.
grep -qs '^FAMILYOS_VERSION=' .env || export FAMILYOS_VERSION="${FAMILYOS_VERSION:-none}"
stop() { echo "$(date -u +%FT%TZ) home certificate: $*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" "$env_file" | tail -n1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }

# HOME_CERT_ALLOW_NONROOT=1 only for a test on Docker Desktop, which ignores file owners.
[ "$(id -u)" = 0 ] || [ -n "${HOME_CERT_ALLOW_NONROOT:-}" ] || { echo "Run it with sudo: sudo $0" >&2; exit 1; }

# However this ends, the certificate's state goes to Data & backups > System, where admins are told
# about one that isn't being renewed.
trap 'scripts/heartbeat.sh home-certificate certificate "$certs/site.crt"' EXIT

host="$(setting BETTER_AUTH_URL | sed -E 's#^https?://##; s#[:/].*$##' | tr '[:upper:]' '[:lower:]')"
email="$(setting CONTACT_EMAIL)"
provider="$(setting DNS_PROVIDER)"
[ -n "$host" ] || stop "no BETTER_AUTH_URL in $env_file"
[ -n "$email" ] || stop "set CONTACT_EMAIL in $env_file (Let's Encrypt's contact)"
[[ "$provider" =~ ^[a-z0-9]+$ ]] || stop "set DNS_PROVIDER in $env_file to your DNS company's name in lego's list (https://go-acme.github.io/lego/dns/), such as cloudflare"
[ -s "$secrets/dns.env" ] || stop "no $secrets/dns.env: put your DNS company's token there, one NAME=value a line, without quotes"

mkdir -p "$lego_dir"
# FAMILYOS_ACME_SERVER points it at another ACME server, such as Let's Encrypt's staging server.
"${compose[@]}" --profile homecert run --rm homecert run --accept-tos --email "$email" --domains "$host" \
  --dns "$provider" --path /data ${FAMILYOS_ACME_SERVER:+--server "$FAMILYOS_ACME_SERVER"} \
  || stop "couldn't get or renew it (lego's reason is above). The one in $certs, if any, is unchanged."

crt="$(find "$lego_dir" -name "$host.crt" -print -quit)"
key="$(find "$lego_dir" -name "$host.key" -print -quit)"
if [ -z "$crt" ] || [ -z "$key" ]; then stop "lego made no certificate for $host in $lego_dir"; fi
[ "$(openssl x509 -in "$crt" -noout -pubkey)" = "$(openssl pkey -in "$key" -pubout)" ] || stop "the new certificate and its key don't belong together: nothing was changed"

# The folder can be listed by the owner, whose scripts check that the files are there; the files
# are root's alone (Caddy runs as root without capabilities, so they must be root's).
mkdir -p "$certs"
chmod 755 "$certs"
if cmp -s "$crt" "$certs/site.crt" && cmp -s "$key" "$certs/site.key"; then
  echo "$(date -u +%FT%TZ) home certificate for $host is current"
  exit 0
fi
install -m 600 "$key" "$certs/site.key.new"
install -m 600 "$crt" "$certs/site.crt.new"
mv "$certs/site.key.new" "$certs/site.key"
mv "$certs/site.crt.new" "$certs/site.crt"
if [ -n "$("${compose[@]}" --profile home ps --status running -q home 2> /dev/null)" ]; then
  "${compose[@]}" --profile home restart home
fi
echo "$(date -u +%FT%TZ) home certificate for $host is new"
