#!/usr/bin/env bash
# Runs scripts/setup/install.sh without Cloudflare, on the Debian 13 test machine (vm.sh):
#
#   scripts/setup/test/home.sh
#
#   1. a fresh install with https at home: the certificate comes from Pebble, Let's Encrypt's own test
#      server, through a stand-in for the DNS company; the app answers on the home address, and no
#      tunnel, Cloudflare value or break-glass job is there;
#   2. the doctor's problems are only the ones those stand-ins cause, and a certificate is called late
#      by its own lifetime (90 or 64 days);
#   2b. a good and a late certificate reach system_heartbeat, the server's clock is on the time zone
#      answered, familyos --help works without sudo, and a refused certificate's reason gets its advice;
#   3. a second run changes nothing;
#   4. answers it must refuse;
#   5. the same server moved to a reverse proxy, to Cloudflare and back home, with its keys kept, one
#      entrance running each time, and the settings in use without another command;
#   6. a backup key of the older kind changed for the new kind with this checkout's `familyos
#      backup-key`: each key opens its own backups, and an old answers file doesn't bring the old one back.
# Not covered: a certificate from Let's Encrypt itself. KEEP=1 leaves the containers running.
set -euo pipefail
cd "$(dirname "$0")/../../.."
name=familyos-setup-test-home
# shellcheck source=scripts/setup/test/vm.sh
. scripts/setup/test/vm.sh
test_cleanup() { docker rm -f "$name-acme" "$name-dns" > /dev/null 2>&1 || true; }
pebble=ghcr.io/letsencrypt/pebble@sha256:0c81f05db371f436c97fb894bd6d2ab8fc9c8e2ce40f8bef8a8e15941bcd75ef
caddy="$(sed -n 's/^ *image: \(caddy:.*\)$/\1/p' docker-compose.prod.yml | head -n1)"
test_cleanup
docker run -d --name "$name-acme" -e PEBBLE_VA_ALWAYS_VALID=1 -e PEBBLE_WFE_NONCEREJECT=0 "$pebble" > /dev/null
docker run -d --name "$name-dns" "$caddy" caddy respond --listen :3000 ok > /dev/null
boot_vm
# The older kind of key, as a server from before 2026-12-30 has.
make_backup_key -pq=false
lan_ip="$(address_of "$name")"
host=home.example.com
fail() { echo "FAIL: $*"; in_vm tail -n 40 /var/log/familyos-setup.log; exit 1; }

# answers <lines...>: the answers file, with these for reaching the app.
answers() {
  { cat << ANSWERS
OWNER="admin"
APP_URL="https://$host"
CONTACT_EMAIL="admin@example.com"
TIME_ZONE="America/New_York"
MICROSOFT="no"
BACKUP_RECIPIENT="$recipient"
NAS_TYPE="none"
RELEASE="${RELEASE:-}"
ANSWERS
    printf '%s\n' "$@"; } | in_vm sh -c 'umask 077; cat > /root/answers.env'
}
install() {
  in_vm env FAMILYOS_SETUP_ANSWERS=/root/answers.env FAMILYOS_ACME_SERVER="https://$(address_of "$name-acme"):14000/dir" \
    NO_COLOR=1 bash /src/scripts/setup/install.sh > "$out/$1" 2>&1
}
running() { in_vm docker ps --format '{{.Names}}' | sed -E 's/^familyos-(.*)-1$/\1/' | sort | tr '\n' ' '; }
setting() { in_vm sed -n "s/^$1=\"\(.*\)\"$/\1/p" /etc/familyos/familyos.env; }
problems() { grep -E '^ *XX ' "$out/$1" | grep -v ' passed' | sed -E 's/^ *XX //' || true; }
app_mode() { in_vm docker logs familyos-app-1 2>&1 | grep '"access.on"' | tail -n1 | sed 's/.*"mode":"\([a-z]*\)".*/\1/'; }
at_home() { in_vm curl -ks -o /dev/null --max-time 10 -w '%{http_code}' --resolve "$host:443:$lan_ip" "https://$host/setup" || true; }
home=("ACCESS=\"home\"" "LAN_IP=\"$lan_ip\"" "DNS_PROVIDER=\"httpreq\"")
dns_env="DNS_ENV=\"HTTPREQ_ENDPOINT=http://$(address_of "$name-dns"):3000 LEGO_TLS_SKIP_VERIFY=true LEGO_DNS_PROPAGATION_WAIT=1s\""

log "1. a fresh install with https at home"
answers "${home[@]}" "$dns_env"
install first || { cat "$out/first"; fail "the installer stopped"; }
cat "$out/first"
grep -q 'The app is set up' "$out/first" || fail "it didn't finish"
[ "$(running)" = "app db home " ] || fail "app, db and home should run, not: $(running)"
[ "$(at_home)" = 200 ] || fail "https at home answers $(at_home)"
[ "$(app_mode)" = home ] || fail "the app says its mode is $(app_mode)"
[ "$(setting ACCESS_MODE)$(setting CF_ACCESS_AUD)$(setting CF_ACCESS_TEAM_DOMAIN)" = home ] || fail "the access settings are wrong"
[ "$(setting TRUSTED_PROXIES)" = 172.30.43.30 ] || fail "TRUSTED_PROXIES is $(setting TRUSTED_PROXIES)"
in_vm test ! -e /etc/familyos/secrets/tunnel_token || fail "there's a tunnel token"
[ "$(in_vm stat -c '%U %a' /etc/familyos/secrets/dns.env)" = "root 600" ] || fail "dns.env isn't root's alone"
in_vm grep -q 'root /opt/familyos/scripts/home-cert.sh' /etc/cron.d/familyos || fail "no renewal job"
if in_vm grep -q break-glass /etc/cron.d/familyos; then fail "a break-glass job without Cloudflare"; fi
if in_vm grep -Eq 'HTTPREQ_ENDPOINT|LEGO_' /etc/familyos/setup.conf /etc/familyos/familyos.env; then fail "the DNS keys are in a settings file"; fi

log "2. the doctor's problems are the stand-ins' only"
problems first
unexpected="$(problems first | grep -Ev "^BETTER_AUTH_URL is 'https://$host'$|^https://$host answers, but browsers won't trust its certificate$" || true)"
[ -z "$unexpected" ] || fail "unexpected problems: $unexpected"
grep -q "leads to .*as this server sees it" "$out/first" || fail "it should say the hostname doesn't lead here yet"

in_vm bash -s << 'CERTS' || fail "cert_left is wrong"
. /src/scripts/setup/lib.sh
cd "$(mktemp -d)"
# made <days it lasts> <days left>
made() {
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout k -out c -subj /CN=x \
    -not_before "$(date -u -d "$(($1 - $2)) days ago" +%Y%m%d%H%M%SZ)" -not_after "$(date -u -d "$2 days" +%Y%m%d%H%M%SZ)" 2> /dev/null
}
made 90 31 && cert_left c 3 && made 90 29 && ! cert_left c 3 || exit 1
made 64 15 && cert_left c 6 && made 64 10 && ! cert_left c 6 || exit 1
! cert_left missing 6
CERTS

log "2b. the certificate's state reaches Data & backups > System; the clock; the help"
heartbeat() { in_vm docker exec familyos-db-1 psql -U familyos -d familyos -Atc "select ${1} from system_heartbeat where name = 'home-certificate'"; }
# From this checkout: /opt/familyos has main's scripts until a change is merged.
in_vm env FAMILYOS_ACME_SERVER="https://$(address_of "$name-acme"):14000/dir" /src/scripts/home-cert.sh > "$out/renew" 2>&1 || { cat "$out/renew"; fail "the renewal job failed"; }
heartbeat '"lastErrorAt" is null, detail' | grep -q '^t|Good until 20' || fail "a good certificate isn't recorded: $(heartbeat '*')"
in_vm bash -s << 'LATE' || fail "couldn't record a late one"
cd "$(mktemp -d)"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout k -out c -subj /CN=x \
  -not_before "$(date -u -d "80 days ago" +%Y%m%d%H%M%SZ)" -not_after "$(date -u -d "10 days" +%Y%m%d%H%M%SZ)" 2> /dev/null
# No .env beside this checkout, and compose refuses every command without a version.
FAMILYOS_VERSION=none /src/scripts/heartbeat.sh home-certificate certificate "$PWD/c"
LATE
heartbeat '"lastErrorAt" > "lastOkAt", "lastError"' | grep -q '^t|Not renewed, runs out 20' || fail "a late certificate isn't recorded: $(heartbeat '*')"
[ "$(in_vm timedatectl show -p Timezone --value)" = America/New_York ] || fail "the clock isn't on the answers' time zone"
grep -q 'daily at 03:15 (America/New_York)' "$out/first" || fail "it doesn't say whose 03:15"
in_vm runuser -u admin -- /src/scripts/familyos --help | grep -q 'sudo familyos check' || fail "the help needs root"
in_vm bash -s << 'REASON' || fail "cert_problem or cert_advice is wrong"
. /src/scripts/setup/lib.sh
said() { printf '2026-01-01T00:00:00Z INFO  Registering\n2026-01-01T00:00:01Z ERROR Error error="%s"\nhome certificate: stopped\n' "$1" > /tmp/said; cert_advice "$(cert_problem /tmp/said)"; }
[ "$(cert_problem /dev/null)" = "" ] || exit 1
said "registration: acme: error: 400 :: urn:ietf:params:acme:error:invalidContact :: no" | grep -q "contact email" || exit 1
said "dns01: error presenting token (x): cloudflare: [status code 403] 9109: Invalid access token" | grep -q "refused the token" || exit 1
said "dns01: propagation: time limit exceeded" | grep -q "a few minutes" || exit 1
REASON

log "3. a second run changes nothing"
# Without the keys: the ones saved are used.
answers "${home[@]}"
before="$(in_vm docker inspect -f '{{.Id}} {{.State.StartedAt}}' familyos-app-1 familyos-home-1)"
install second || true
grep -E '\[[0-9]+/' "$out/second"
[ "$before" = "$(in_vm docker inspect -f '{{.Id}} {{.State.StartedAt}}' familyos-app-1 familyos-home-1)" ] || fail "it restarted something"
grep -q 'Certificate not due for renewal' "$out/second" || fail "it asked for another certificate"

log "4. answers it refuses, before changing anything"
sum="$(in_vm md5sum /etc/familyos/familyos.env)"
# refused <words it must say> <answers...>
refused() {
  local words="$1"
  shift
  answers "$@"
  if install refused; then fail "it accepted: $*"; fi
  grep -q "$words" "$out/refused" || { cat "$out/refused"; fail "it refused for another reason: $*"; }
  [ "$sum" = "$(in_vm md5sum /etc/familyos/familyos.env)" ] || fail "it changed the settings: $*"
}
refused "home, proxy or cloudflare" 'ACCESS="internet"'
refused "public address" "${home[@]}" 'LAN_IP="203.0.113.5"'
refused "isn't one of this server's addresses" "${home[@]}" 'LAN_IP="192.168.77.7"'
refused "NAME=value" "${home[@]}" 'DNS_ENV="just-a-token"'
refused "address and port" 'ACCESS="proxy"' 'PROXY_BIND="0.0.0.0"'
refused "public address" 'ACCESS="proxy"' 'PROXY_BIND="0.0.0.0:3000"'

log "5. the same server, moved"
key="$(setting INTEGRATION_ENCRYPTION_KEY)"
moved() { install "$1" || true; grep -q 'The app runs with the new settings' "$out/$1" || { cat "$out/$1"; fail "$1: the settings aren't in use"; }; [ "$key" = "$(setting INTEGRATION_ENCRYPTION_KEY)" ] || fail "$1: the key changed"; }
answers 'ACCESS="proxy"' 'PROXY_BIND="127.0.0.1:3000"'
moved proxy
[ "$(running)" = "app db " ] || fail "proxy: app and db only, not: $(running)"
[ "$(app_mode)" = proxy ] || fail "proxy: the app says $(app_mode)"
[ "$(in_vm curl -s -o /dev/null -w '%{http_code}' -H "Host: $host" http://127.0.0.1:3000/setup)" = 200 ] || fail "proxy: the app isn't on 127.0.0.1:3000"
[ "$(problems proxy)" = "BETTER_AUTH_URL is 'https://$host'" ] || fail "proxy: unexpected problems: $(problems proxy)"

answers 'ACCESS="cloudflare"' 'CF_TEAM_DOMAIN="setup-test.cloudflareaccess.com"' "CF_AUD=\"$(openssl rand -hex 32)\"" "TUNNEL_TOKEN=\"$(tunnel_token)\"" 'BREAK_GLASS="no"'
moved cloudflare
[ "$(running)" = "app db tunnel " ] || fail "cloudflare: app, db and tunnel, not: $(running)"
[ "$(app_mode)" = cloudflare ] || fail "cloudflare: the app says $(app_mode)"
if in_vm grep -q home-cert /etc/cron.d/familyos; then fail "cloudflare: the home certificate job stayed"; fi

answers "${home[@]}"
moved back
[ "$(running)" = "app db home " ] || fail "back home: the tunnel should be gone: $(running)"
[ "$(at_home)" = 200 ] || fail "back home: https answers $(at_home)"
log "6. the older kind of backup key, changed for the new one"
grep -q 'older kind' "$out/second" || fail "the doctor didn't mention the older kind of key"
old="$(newest_backup)"
opens /root/backup-key.txt "$old" || fail "the older key doesn't open the first backup"
in_vm bash -c 'cd /root && own-computer/age-keygen -o new-key.txt 2> /dev/null && own-computer/age-keygen -y -o new-key.pub new-key.txt'
if familyos_here backup-key add Mom /root/new-key.pub > "$out/mixed" 2>&1; then fail "it took a second kind of key"; fi
grep -q 'Change everyone to the new kind' "$out/mixed" || fail "it refused the second kind for another reason"
familyos_here backup-key change /root/new-key.pub > "$out/changed" 2>&1 || { cat "$out/changed"; fail "the key didn't change"; }
new="$(newest_backup)"
[ "$new" != "$old" ] || fail "changing the key made no backup"
opens /root/new-key.txt "$new" || fail "the new key doesn't open the new backup"
if opens /root/backup-key.txt "$new"; then fail "the old key still opens new backups"; fi
opens /root/backup-key.txt "$old" || fail "the old key no longer opens the old backup"
familyos_here backup-key > "$out/holders"
grep -q 'Keep until' "$out/holders" || fail "the old key isn't on record"
# An old answers file doesn't bring the old key back.
install kept || true
grep -q 'Kept the backup keys already here' "$out/kept" || fail "it didn't say it kept the keys"
in_vm grep -q '^age1pq1' /etc/familyos/backup-recipients.txt || fail "the old key came back"
log "home setup test passed"
