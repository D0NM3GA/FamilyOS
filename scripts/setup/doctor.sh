#!/usr/bin/env bash
# Checks a server set up by scripts/setup/install.sh and prints one line per check: ✔ passed,
# ! a warning, ✖ a problem, with what to do. Exits 1 when anything is a problem. Changes nothing.
#
#   sudo familyos check            # or: sudo scripts/setup/doctor.sh
#
# Reads the installer's answers from /etc/familyos/setup.conf; FAMILYOS_DIR (default
# /opt/familyos) is the checkout.
set -Euo pipefail
here="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
# shellcheck source=scripts/setup/lib.sh
. "$here/lib.sh"
# shellcheck source=scripts/setup/backup-keys.sh
. "$here/backup-keys.sh"

APP_DIR="${FAMILYOS_DIR:-/opt/familyos}"
ETC=/etc/familyos
ENV_FILE="$ETC/familyos.env"
SECRETS="$ETC/secrets"
SAVED="$ETC/setup.conf"
BACKUP_DIR=/var/backups/familyos

from_installer=""
[ "${1:-}" != --from-installer ] || from_installer=1

ui_setup
trap - ERR
[ -n "$from_installer" ] || ui_header "Server check" ""

passed=0 warned=0 failed=0
pass() { say_ok "$1"; passed=$((passed + 1)); }
warn() { say_warn "$1"; [ -z "${2:-}" ] || say_dim "    $2"; warned=$((warned + 1)); }
fail() { say_fail "$1"; [ -z "${2:-}" ] || say_dim "    $2"; failed=$((failed + 1)); }
# check <text> <fix> <command...>: passes when the command does.
check() {
  local text="$1" fix="$2"
  shift 2
  if "$@" > /dev/null 2>&1; then pass "$text"; else fail "$text" "$fix"; fi
}

conf() { get_setting "$1" "$SAVED"; }
setting() { get_setting "$1" "$ENV_FILE"; }
OWNER="$(conf OWNER)"
[ -n "$OWNER" ] || OWNER="$(stat -c %U "$ENV_FILE" 2> /dev/null || true)"
NAS_TYPE="$(conf NAS_TYPE)"
NAS_DIR="$(conf NAS_DIR)"
RCLONE_REMOTE="$(conf RCLONE_REMOTE)"
BREAK_GLASS="$(conf BREAK_GLASS)"
[ -n "$BREAK_GLASS" ] || { [ -n "$(setting BREAK_GLASS_LAN_IP)" ] && BREAK_GLASS=yes; }
is_root=""
[ "$(id -u)" != 0 ] || is_root=1

# mode_is <path> <owner> <mode>
mode_is() { [ "$(stat -c '%U %a' "$1" 2> /dev/null)" = "$2 $3" ]; }
compose() { (cd "$APP_DIR" && docker compose -f docker-compose.prod.yml "$@"); }

# ---- This machine
say_title "This machine"
# shellcheck source=/dev/null
. /etc/os-release
if [ "${ID:-}" = debian ] && [ "${VERSION_ID:-}" = 13 ]; then pass "$PRETTY_NAME"; else warn "${PRETTY_NAME:-Unknown system}" "The installer and these checks are written for Debian 13."; fi
if [ "$(timedatectl show -p NTPSynchronized --value 2> /dev/null)" = yes ]; then
  pass "Clock in sync (NTP)"
else
  warn "Clock not confirmed in sync" "timedatectl status; sign-ins and certificates need the right time."
fi
use="$(df --output=pcent /var | tail -n1 | tr -dc 0-9)"
if ((use < 80)); then pass "Disk ${use}% used"; elif ((use < 90)); then warn "Disk ${use}% used" "Free some space: a full disk stops the database."; else fail "Disk ${use}% used" "Free space now: a full disk stops the database."; fi
if lsblk -no FSTYPE 2> /dev/null | has crypto_LUKS; then pass "Disk encryption on"; else say_info "Disk encryption off (optional)"; fi

# ---- Software
say_title "Software"
if v="$(docker version --format '{{.Server.Version}}' 2> /dev/null)"; then pass "Docker $v"; else fail "Docker isn't running" "systemctl status docker"; fi
check "Docker Compose plugin" "apt-get install docker-compose-plugin (Docker's packages)" docker compose version
check "Docker buildx plugin" "apt-get install docker-buildx-plugin (Docker's packages)" docker buildx version
ghv="$(gh --version 2> /dev/null | sed -n 's/^gh version \([0-9.]*\).*/\1/p')"
if [ -n "$ghv" ] && [ "$(printf '2.102.0\n%s\n' "$ghv" | sort -V | head -n1)" = 2.102.0 ]; then
  pass "GitHub CLI $ghv"
else
  fail "GitHub CLI ${ghv:-missing} (needs 2.102 or newer)" "Run the installer again: it installs gh from cli.github.com."
fi
check "jq (reads GitHub's answers about versions and signed records)" "apt-get install jq" command -v jq
check "age (encrypts the backups)" "Run the installer again: it installs age $AGE_VERSION." command -v age
[ -z "$RCLONE_REMOTE" ] || check "rclone (the off-site copy)" "apt-get install rclone" command -v rclone

# ---- Who can do what
say_title "Access"
members="$(getent group docker | cut -d: -f4)"
others="$(tr ',' '\n' <<< "$members" | grep -vx "$OWNER" | grep -v '^$' | paste -sd, || true)"
if [ -n "$OWNER" ] && tr ',' '\n' <<< "$members" | has -x "$OWNER"; then pass "$OWNER is in the docker group"; else fail "${OWNER:-The owner} isn't in the docker group" "sudo usermod -aG docker ${OWNER:-<owner>}"; fi
if [ -n "$others" ]; then warn "Also in the docker group: $others" "Each is as good as root on this machine: sudo gpasswd -d <name> docker"; else pass "No one else in the docker group"; fi

# ---- Settings and secrets
say_title "Settings and secrets"
check "$ETC: $OWNER, 700" "sudo chown $OWNER $ETC && sudo chmod 700 $ETC" mode_is "$ETC" "$OWNER" 700
check "familyos.env: $OWNER, 600" "sudo chown $OWNER $ENV_FILE && sudo chmod 600 $ENV_FILE" mode_is "$ENV_FILE" "$OWNER" 600
check "secrets/db_password: $OWNER, 600" "sudo chown $OWNER $SECRETS/db_password && sudo chmod 600 $SECRETS/db_password" mode_is "$SECRETS/db_password" "$OWNER" 600
# How people reach the app. Settings scripts/stack-mode.sh can't read are reported below, and the
# rest is then checked as for Cloudflare.
entrance="$(cd "$APP_DIR" && scripts/stack-mode.sh mode 2> /dev/null || echo cloudflare)"
tunnel_owner="$(stat -c '%u %a' "$SECRETS/tunnel_token" 2> /dev/null || true)"
if [ "$entrance" != cloudflare ]; then
  :
elif [ "$tunnel_owner" = "65532 400" ] && [ -s "$SECRETS/tunnel_token" ]; then
  pass "secrets/tunnel_token: uid 65532, 400"
else
  fail "secrets/tunnel_token: ${tunnel_owner:-missing} (needs uid 65532, 400, not empty)" "sudo chown 65532:65532 $SECRETS/tunnel_token && sudo chmod 400 $SECRETS/tunnel_token"
fi
if [ -r "$ENV_FILE" ]; then
  url="$(setting BETTER_AUTH_URL)"
  if [[ "$url" =~ ^https://[a-z0-9.-]+$ ]] && [[ "$url" != *example.com ]]; then pass "Address $url"; else fail "BETTER_AUTH_URL is '$url'" "The app's https:// address, no path."; fi
  for key in BETTER_AUTH_SECRET INTEGRATION_ENCRYPTION_KEY; do
    bytes="$(setting "$key" | base64 -d 2> /dev/null | wc -c)"
    if ((bytes >= 32)); then pass "$key set"; else fail "$key missing or short" "openssl rand -base64 32, once; then keep it in the password manager."; fi
  done
  migrate_pass="$(setting MIGRATE_DATABASE_URL | sed -n 's#^postgresql://[^:]*:\([^@]*\)@.*#\1#p')"
  if [ -r "$SECRETS/db_password" ] && [ -n "$migrate_pass" ] && [ "$migrate_pass" = "$(cat "$SECRETS/db_password")" ]; then
    pass "MIGRATE_DATABASE_URL matches secrets/db_password"
  else
    fail "MIGRATE_DATABASE_URL's password isn't the one in secrets/db_password" "They must be the same: the database owner's password."
  fi
  if setting DATABASE_URL | has 'CHANGE_ME' || [ -z "$(setting DATABASE_URL)" ]; then fail "DATABASE_URL still has the example password" "Run the installer again: it makes one."; else pass "DATABASE_URL set"; fi
  # The same rules as lib/security/access-mode.ts.
  access_mode="$(setting ACCESS_MODE)"
  cf_set=0
  for key in CF_ACCESS_TEAM_DOMAIN CF_ACCESS_AUD; do [ -z "$(setting "$key")" ] || cf_set=$((cf_set + 1)); done
  if [ -z "$access_mode" ] && [ "$cf_set" = 0 ] && [ "$(setting CF_ACCESS_DISABLED)" = 1 ]; then
    access_mode=proxy
    warn "CF_ACCESS_DISABLED=1 is the old name of ACCESS_MODE=proxy" "In familyos.env, set ACCESS_MODE=proxy and remove CF_ACCESS_DISABLED."
  fi
  case "${access_mode:-cloudflare} $cf_set" in
    "cloudflare 2") pass "Cloudflare Access settings" ;;
    "cloudflare "*) fail "Cloudflare Access settings missing" "Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD: until then the app refuses every request." ;;
    "home 0" | "proxy 0")
      pass "Reached without Cloudflare (ACCESS_MODE=$access_mode)"
      [ -n "$(setting TRUSTED_PROXIES)" ] || warn "TRUSTED_PROXIES empty" "Set it to the reverse proxy's address, or visitors can end up sharing one sign-in limit."
      ;;
    "home "* | "proxy "*) fail "ACCESS_MODE=$access_mode, but Cloudflare Access settings are there too" "Empty CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD, or set ACCESS_MODE=cloudflare: until then the app refuses every request." ;;
    *) fail "ACCESS_MODE is '$access_mode'" "Set it to cloudflare, home or proxy: until then the app refuses every request." ;;
  esac
  if [ -n "$(setting CONTACT_EMAIL)" ]; then pass "CONTACT_EMAIL set"; else warn "CONTACT_EMAIL empty" "Let's Encrypt and the phone-alert services ask for one."; fi
  if grep -q '^DEV_AUTH=' "$ENV_FILE"; then fail "DEV_AUTH is in familyos.env" "Remove it: the app refuses to start with it."; fi
  ms=0
  for key in MICROSOFT_CLIENT_ID MICROSOFT_CLIENT_SECRET MICROSOFT_TENANT_ID; do [ -z "$(setting "$key")" ] || ms=$((ms + 1)); done
  case "$ms" in 0) say_info "Microsoft sign-in not set here (Settings → Integrations can set it)" ;; 3) pass "Microsoft sign-in settings" ;; *) fail "Microsoft sign-in: $ms of 3 settings" "Set all three MICROSOFT_* or none: a partial set stops the app." ;; esac
else
  fail "Can't read $ENV_FILE" "Run this with sudo, or as $OWNER."
fi
keys_file="$ETC/backup-recipients.txt"
keys_problem="$(backup_keys_problem "$keys_file")"
if [ ! -s "$keys_file" ]; then
  fail "No backup public key in $keys_file" "sudo familyos backup-key change; the nightly backup refuses to run without one."
elif [ -n "$keys_problem" ]; then
  fail "The backup keys in $keys_file can't be used" "$keys_problem"
elif ! echo test | age -R "$keys_file" > /dev/null 2>&1; then
  fail "age can't encrypt to the backup keys in $keys_file" "A key is wrong, or this age is too old for it: sudo familyos backup-key change"
else
  keys="$(backup_keys_count "$keys_file")"
  if [ "$(backup_keys_kind "$keys_file")" = pq ]; then
    pass "Backups encrypted to $keys key holder$([ "$keys" = 1 ] || echo s)"
  else
    warn "The backup key is the older kind" "It still works. The newer kind also resists a future quantum computer: sudo familyos backup-key change"
  fi
  [ "$keys" != 1 ] || say_info "One key opens the backups. Another grown-up can have their own: sudo familyos backup-key add"
fi

# ---- The app
say_title "The app"
if [ -s "$APP_DIR/.env" ] && grep -q '^FAMILYOS_APP_DIGEST=sha256:' "$APP_DIR/.env"; then
  pass "Version $(sed -n 's/^FAMILYOS_VERSION=sha-\(.\{12\}\).*/\1/p' "$APP_DIR/.env"), pinned by digest"
else
  fail "No version pinned in $APP_DIR/.env" "familyos update"
fi
if [ -n "$(sed -n 's/^FAMILYOS_VERSION=//p' "$APP_DIR/.env" 2> /dev/null)" ]; then
  services=(db app)
  case "$entrance" in cloudflare) services+=(tunnel) ;; home) services+=(home) ;; esac
  for svc in "${services[@]}"; do
    id="$(compose --profile tunnel --profile home ps -q "$svc" 2> /dev/null)"
    state="$( [ -z "$id" ] || docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2> /dev/null)"
    case "$state" in
      "running healthy") pass "$svc running, healthy" ;;
      "running ") pass "$svc running" ;;
      *) fail "$svc: ${state:-not running}" "docker compose -f docker-compose.prod.yml logs $svc (in $APP_DIR)" ;;
    esac
  done
  tid="$(compose --profile tunnel ps -q tunnel 2> /dev/null)"
  if [ "$entrance" != cloudflare ]; then
    if [ -z "$tid" ]; then
      pass "Cloudflare tunnel off (ACCESS_MODE=$entrance)"
    else
      fail "The Cloudflare tunnel is running, but ACCESS_MODE is $entrance" "sudo familyos apply"
    fi
  elif [ -n "$tid" ] && docker logs --tail 300 "$tid" 2>&1 | has 'Registered tunnel connection'; then
    pass "Tunnel connected to Cloudflare"
  else
    fail "Tunnel not connected to Cloudflare" "Check the token in secrets/tunnel_token, and the tunnel in the Cloudflare dashboard."
  fi
fi

# ---- Backups
say_title "Backups"
if grep -q 'scripts/backup-prod.sh' /etc/cron.d/familyos 2> /dev/null; then pass "Nightly backup scheduled ($(awk '/backup-prod/ { printf "%02d:%02d", $2, $1 }' /etc/cron.d/familyos), $(timedatectl show -p Timezone --value 2> /dev/null || echo "this server's") time)"; else fail "No nightly backup in /etc/cron.d/familyos" "Run the installer again."; fi
if [ -n "$NAS_DIR" ] && [ "$NAS_TYPE" != none ]; then
  if mountpoint -q "$NAS_DIR"; then pass "NAS share mounted at $NAS_DIR"; else fail "NAS share not mounted at $NAS_DIR" "sudo mount $NAS_DIR (the log says why it failed: journalctl -b | grep -i mount)"; fi
fi
newest="$(find "$BACKUP_DIR" -maxdepth 1 -name '*.dump.age' -printf '%T@ %p\n' 2> /dev/null | sort -n | tail -n1)"
if [ -z "$newest" ]; then
  warn "No backup yet" "familyos backup"
else
  age_h=$((($(date +%s) - ${newest%%.*}) / 3600))
  if ((age_h <= 26)); then pass "Newest backup ${age_h}h old"; elif ((age_h <= 50)); then warn "Newest backup ${age_h}h old" "tail /var/log/familyos-backup.log"; else fail "Newest backup ${age_h}h old" "tail /var/log/familyos-backup.log"; fi
fi
drill="$(tail -n1 "$BACKUP_DIR/restore-drills.log" 2> /dev/null | sed -n 's/.*"time":"\([0-9-]*\)T.*/\1/p')"
if [ -z "$drill" ]; then
  warn "No restore drill yet" "familyos drill (every few months)"
else
  days=$((($(date +%s) - $(date -d "$drill" +%s)) / 86400))
  if ((days <= 120)); then pass "Last restore drill $days days ago"; else warn "Last restore drill $days days ago" "familyos drill"; fi
fi
check "Log rotation for the server's logs" "sudo cp $APP_DIR/deploy/logrotate/familyos /etc/logrotate.d/" test -f /etc/logrotate.d/familyos

# certificate <file> <script that makes it> <name>
certificate() {
  if [ -z "$is_root" ]; then
    say_info "Certificate: run with sudo to check it"
  elif [ ! -s "$1" ]; then
    fail "No $3 certificate" "sudo $APP_DIR/scripts/$2"
  elif ! openssl x509 -checkend 0 -noout -in "$1" > /dev/null; then
    fail "Certificate has expired" "sudo $APP_DIR/scripts/$2"
  # A sixth: later than a weekly renewal job gets to it, at any of Let's Encrypt's lifetimes.
  elif cert_left "$1" 6; then
    pass "Certificate good until $(cert_end "$1")"
  else
    warn "Certificate ends $(cert_end "$1") and hasn't been renewed" "tail /var/log/familyos-cert.log"
  fi
}

# ---- Https at home
answers() { curl -fsS -o /dev/null --max-time 10 "$@" 2> /dev/null; }
app_host="$(setting BETTER_AUTH_URL)"
app_host="${app_host#https://}"
if [ "$entrance" = home ]; then
  say_title "Https at home"
  lan="$(setting HOME_LAN_IP)"
  if [ -n "$lan" ] && ip -4 -o addr show | has -F " $lan/"; then pass "HOME_LAN_IP $lan is this machine's"; else fail "HOME_LAN_IP '$lan' isn't one of this machine's addresses" "Fix the address on the router, or set it in familyos.env, then: sudo familyos apply"; fi
  certificate "$ETC/home-certs/site.crt" home-cert.sh "home https"
  if grep -qs home-cert.sh /etc/cron.d/familyos /etc/cron.d/familyos-home; then
    pass "Certificate renewal scheduled"
    [ -z "$is_root" ] || check "secrets/dns.env: root, 600" "sudo chown root:root $SECRETS/dns.env && sudo chmod 600 $SECRETS/dns.env" mode_is "$SECRETS/dns.env" root 600
  else
    warn "No certificate renewal scheduled" "Fine with a certificate of your own. Otherwise run the installer again."
  fi
  at="${app_host%%:*}:443:$lan"
  [[ "$app_host" != *:* ]] || at="$app_host:$lan"
  if answers --resolve "$at" "https://$app_host/api/auth/ok"; then
    pass "https://$app_host answers on $lan"
  elif answers -k --resolve "$at" "https://$app_host/api/auth/ok"; then
    fail "https://$app_host answers, but browsers won't trust its certificate" "sudo $APP_DIR/scripts/home-cert.sh, or put the whole chain in site.crt"
  else
    fail "https://$app_host doesn't answer on $lan" "docker compose -f docker-compose.prod.yml logs home (in $APP_DIR)"
  fi
  found="$(getent ahostsv4 "${app_host%%:*}" 2> /dev/null | awk 'NR == 1 { print $1 }')"
  if [ "$found" = "$lan" ]; then pass "${app_host%%:*} leads to $lan"; else warn "${app_host%%:*} leads to ${found:-nothing}, as this server sees it" "Point it at $lan on your router or Pi-hole (a local DNS record)."; fi
  say_info "Open https://$app_host on a phone too: this check can't see a firewall between your networks"
elif [ "$entrance" = proxy ]; then
  say_title "Your reverse proxy"
  bind="$(setting PROXY_BIND)"
  bind="${bind:-127.0.0.1:3000}"
  if answers -H "Host: $app_host" "http://$bind/api/auth/ok"; then pass "The app answers on http://$bind, for the proxy"; else fail "The app doesn't answer on http://$bind" "sudo familyos apply"; fi
fi

# ---- Break-glass
if [ "$BREAK_GLASS" = yes ] && [ "$entrance" = cloudflare ]; then
  say_title "Break-glass"
  lan="$(setting BREAK_GLASS_LAN_IP)"
  if [ -n "$lan" ] && ip -4 -o addr show | has " $lan/"; then pass "BREAK_GLASS_LAN_IP $lan is this machine's"; else fail "BREAK_GLASS_LAN_IP '${lan}' isn't one of this machine's addresses" "Set it in familyos.env, and fix the address on the router."; fi
  certificate "$ETC/break-glass-certs/site.crt" break-glass-cert.sh break-glass
  if grep -q 'break-glass.sh check' /etc/cron.d/familyos 2> /dev/null; then pass "Expiry check scheduled"; else fail "No break-glass expiry check in /etc/cron.d/familyos" "Run the installer again."; fi
fi

echo >&7
summary="$passed passed"
plural() { if (($1 == 1)); then echo "1 $2"; else echo "$1 $2s"; fi; }
((warned == 0)) || summary+=", $(plural "$warned" warning)"
((failed == 0)) || summary+=", $(plural "$failed" problem)"
if ((failed == 0)); then say "${C_OK}${I_OK}${C_0} $summary"; else say "${C_ERR}${I_ERR}${C_0} $summary"; fi
((failed == 0))
