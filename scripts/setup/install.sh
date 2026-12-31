#!/usr/bin/env bash
# The server installer (admin guide "The server"). Sets up a fresh Debian 13 machine to run the
# app: packages, folders, settings and keys, the NAS share, the signed images, the way people reach
# the app (https at home, the family's own reverse proxy, or Cloudflare) with its certificate, and the
# nightly backup, then runs scripts/setup/doctor.sh. Started by install.sh at
# the top of the repository, or from a checkout:
#
#   sudo scripts/setup/install.sh                 # asks, then sets up
#   sudo scripts/setup/install.sh --reconfigure   # asks every question again, saved answers filled in
#   sudo FAMILYOS_SETUP_ANSWERS=answers.env scripts/setup/install.sh   # no questions (CI, a rebuild)
#
# Every step looks at what's already there first and leaves it as it is, so running it again
# after a failure carries on where it stopped. It never replaces a key or password that exists:
# a new one would make the database and every backup unreadable.
#
# Answers (not secrets) are kept in /etc/familyos/setup.conf for the next run. An answers file
# uses the same names (scripts/setup/answers.example.env) and may hold the secrets too; delete it
# afterwards.
set -Eeuo pipefail

# Runs from a copy: a later step checks out another commit of the folder this came from.
if [ -z "${FAMILYOS_SETUP_COPY:-}" ]; then
  from="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  copy="$(mktemp -d /tmp/familyos-setup.XXXXXX)"
  cp "$from"/*.sh "$copy/"
  FAMILYOS_SETUP_COPY="$copy" exec bash "$copy/install.sh" "$@"
fi
here="$FAMILYOS_SETUP_COPY"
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
KEYS_FILE="$ETC/backup-recipients.txt"
VERSION_LABEL="setup 1.0"

reconfigure=""
for arg in "$@"; do
  case "$arg" in
    --reconfigure) reconfigure=1 ;;
    -h | --help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option $arg (--help)" >&2; exit 1 ;;
  esac
done

ui_setup
trap 'ui_on_exit; rm -rf "$FAMILYOS_SETUP_COPY"' EXIT

[ "$(id -u)" = 0 ] || die "Run it as root: sudo $0"
ui_log_open "install.sh $*"
ui_header "Server setup ($VERSION_LABEL)" "$SETUP_LOG"

# ---- Checks before anything changes ----------------------------------------------------------

say_title "This machine"
# shellcheck source=/dev/null
. /etc/os-release
if [ "${ID:-}" != debian ] || [ "${VERSION_ID:-}" != 13 ]; then
  die "This is ${PRETTY_NAME:-an unknown system}; the installer needs Debian 13 (trixie)."
fi
arch="$(dpkg --print-architecture)"
case "$arch" in amd64 | arm64) ;; *) die "This is $arch; the app's images are built for amd64 and arm64." ;; esac
say_ok "$PRETTY_NAME, $arch"

cpus="$(nproc)"
mem_mb="$(awk '/MemTotal/ { print int($2 / 1024) }' /proc/meminfo)"
free_gb="$(df -BG --output=avail /var | tail -n1 | tr -dc 0-9)"
((mem_mb >= 1800)) || die "$mem_mb MB of memory; the app needs at least 2 GB (4 GB recommended)."
((free_gb >= 10)) || die "$free_gb GB free under /var; the app needs at least 10 GB (32 GB disk recommended)."
if ((cpus >= 2 && mem_mb >= 3500)); then
  say_ok "$cpus CPUs, $((mem_mb / 1024)).$(((mem_mb % 1024) * 10 / 1024)) GB memory, $free_gb GB free"
else
  say_warn "$cpus CPUs, $mem_mb MB memory, $free_gb GB free (recommended: 2 CPUs, 4 GB)"
fi

if [ "$(timedatectl show -p NTPSynchronized --value 2> /dev/null)" = yes ]; then
  say_ok "Clock in sync (NTP)"
else
  say_warn "Clock not confirmed in sync (timedatectl): sign-ins and certificates need the right time"
fi

# A connection on port 443 is enough; bash does it itself, so curl needn't be installed yet.
reaches() { timeout 10 bash -c "exec 3<> /dev/tcp/$1/443" 2>> "$SETUP_LOG"; }
for host in deb.debian.org github.com ghcr.io; do
  reaches "$host" || die "Can't reach https://$host." "The installer needs internet access to Debian, GitHub and GitHub's registry."
done
say_ok "Reaches Debian, GitHub and ghcr.io"

if lsblk -no FSTYPE 2> /dev/null | has crypto_LUKS; then
  say_ok "Disk encryption is on"
else
  say_info "Disk encryption is off (optional: admin guide, \"Disk encryption\")"
fi

# ---- Answers ---------------------------------------------------------------------------------
# The names below are the answers file's and setup.conf's.

ANSWER_NAMES=(OWNER ACCESS APP_URL CONTACT_EMAIL TIME_ZONE DNS_PROVIDER PROXY_BIND PROXY_ADDRESS CF_TEAM_DOMAIN CF_AUD MICROSOFT MS_CLIENT_ID MS_TENANT_ID
  NAS_TYPE NAS_SOURCE NAS_USER NAS_DIR BACKUP_TIME RCLONE_REMOTE BREAK_GLASS LAN_IP)
# Read from an answers file, never kept: secrets live in familyos.env and secrets/, and RELEASE is
# for the first start only (familyos update after that). BACKUP_RECIPIENT isn't secret, but once the
# keys are in KEYS_FILE that file says who can open the backups (sudo familyos backup-key).
SECRET_NAMES=(BACKUP_RECIPIENT TUNNEL_TOKEN MS_CLIENT_SECRET NAS_PASSWORD DNS_TOKEN DNS_ENV RELEASE)

load_answers() {
  local file="$1" name value
  [ -r "$file" ] || return 0
  for name in "${ANSWER_NAMES[@]}" "${SECRET_NAMES[@]}"; do
    value="$(get_setting "$name" "$file")"
    [ -z "$value" ] || printf -v "$name" '%s' "$value"
  done
}

save_answers() {
  local name
  [ -e "$SAVED" ] || install -m 600 -o "$OWNER" -g "$OWNER" /dev/null "$SAVED"
  for name in "${ANSWER_NAMES[@]}"; do set_setting "$name" "${!name:-}" "$SAVED"; done
}

for name in "${ANSWER_NAMES[@]}" "${SECRET_NAMES[@]}"; do printf -v "$name" '%s' ""; done
load_answers "$SAVED"
# familyos.env says how the server runs now, whatever was answered before: it may have been edited
# by hand since (README "At home, without Cloudflare").
running_mode=""
if [ -s "$ENV_FILE" ]; then
  running_mode="$(get_setting ACCESS_MODE "$ENV_FILE")"
  if [ -z "$running_mode" ] && [ "$(get_setting CF_ACCESS_DISABLED "$ENV_FILE")" = 1 ] && [ -z "$(get_setting CF_ACCESS_AUD "$ENV_FILE")" ]; then running_mode=proxy; fi
  if [ -z "$running_mode" ] && [ -n "$(get_setting CF_ACCESS_AUD "$ENV_FILE")" ]; then running_mode=cloudflare; fi
  [ -z "$running_mode" ] || ACCESS="$running_mode"
  # keep_setting <answer> <setting>: the setting wins over the saved answer when it has a value.
  keep_setting() { local v; v="$(get_setting "$2" "$ENV_FILE")"; [ -z "$v" ] || printf -v "$1" '%s' "$v"; }
  case "$running_mode" in
    home) keep_setting LAN_IP HOME_LAN_IP; keep_setting DNS_PROVIDER DNS_PROVIDER ;;
    proxy) keep_setting PROXY_BIND PROXY_BIND; keep_setting PROXY_ADDRESS TRUSTED_PROXIES ;;
  esac
fi
[ -z "${FAMILYOS_SETUP_ANSWERS:-}" ] || {
  [ -r "$FAMILYOS_SETUP_ANSWERS" ] || die "Can't read the answers file $FAMILYOS_SETUP_ANSWERS."
  load_answers "$FAMILYOS_SETUP_ANSWERS"
}
# Answers from before the question about reaching the app: every install went through Cloudflare.
if [ -z "$ACCESS" ] && [ -n "$CF_TEAM_DOMAIN$CF_AUD" ]; then ACCESS=cloudflare; fi

# Keys already there are never replaced here: an old answers file would undo a change of key.
KEEP_KEYS=""
if [ -s "$KEYS_FILE" ] && [ -z "$(backup_keys_problem "$KEYS_FILE")" ]; then KEEP_KEYS=1; fi

# Validators: print why a value is refused, or nothing.
v_url() { [[ "$1" =~ ^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || echo "Use https:// and a hostname in lower case, with no path, for example https://home.example.com"; }
# Let's Encrypt gives certificates only for names on the public internet.
v_home_url() {
  local reason
  reason="$(v_url "$1")"
  if [ -n "$reason" ]; then echo "$reason"
  elif [[ "$1" =~ \.(local|localdomain|lan|home|internal|intranet|corp|private|arpa|test|localhost)$ ]]; then
    echo "A certificate needs a domain you own (or a free one such as yourfamily.duckdns.org): .${1##*.} names only exist at home."
  fi
}
v_access() { [[ "$1" =~ ^(home|proxy|cloudflare)$ ]] || echo "Use home, proxy or cloudflare."; }
v_provider() { [[ "$1" =~ ^[a-z0-9]+$ ]] || echo "The company's code in lego's list, in lower case, for example porkbun (https://go-acme.github.io/lego/dns/)."; }
v_dns_token() { { [ -z "$1" ] && secret_file_set dns.env; } || [[ "$1" =~ ^[A-Za-z0-9._-]{16,}$ ]] || echo "Paste the token your DNS company showed when it was made."; }
v_dns_env() {
  [ -n "$1" ] || { secret_file_set dns.env || echo "Enter at least one NAME=value."; return 0; }
  local pair
  for pair in $1; do [[ "$pair" =~ ^[A-Z][A-Z0-9_]*=.+$ ]] || { echo "Each one is NAME=value, as on the company's page in lego's list, with a space between them."; return 0; }; done
}
# An address on a home network or Tailscale, as scripts/stack-mode.sh allows.
v_private_ip() {
  local reason
  reason="$(v_ip "$1")"
  if [ -n "$reason" ]; then echo "$reason"
  elif ! [[ "$1" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.) ]]; then echo "That's a public address. Use the one on the home network, for example 192.168.1.20"
  fi
}
v_this_ip() {
  local reason
  reason="$(v_private_ip "$1")"
  if [ -n "$reason" ]; then echo "$reason"
  elif ! ip -4 -o addr show | has -F " $1/"; then echo "$1 isn't one of this server's addresses. It has: $(ip -4 -o addr show scope global | awk '{ sub("/.*", "", $4); print $4 }' | paste -sd' ')"
  fi
}
v_bind() {
  local port="${1##*:}"
  if [[ "$1" != *:* ]] || ! [[ "$port" =~ ^[0-9]{1,5}$ ]] || ((10#$port < 1 || 10#$port > 65535)); then echo "An address and port, for example 127.0.0.1:3000"
  elif [ "${1%:*}" != 127.0.0.1 ]; then v_this_ip "${1%:*}"
  fi
}
# TRUSTED_PROXIES: addresses or ranges with commas between them; usually one.
v_proxies() {
  local one list
  IFS=, read -ra list <<< "$1"
  [ "${#list[@]}" -gt 0 ] || { echo "The reverse proxy's address, for example 192.168.1.30"; return 0; }
  for one in "${list[@]}"; do
    one="${one// /}"
    [ -z "$(v_ip "${one%%/*}")" ] || { echo "The reverse proxy's address, for example 192.168.1.30"; return 0; }
  done
}
v_email() { [[ "$1" =~ ^[^@[:space:]\"]+@[^@[:space:]\"]+\.[^@[:space:]\"]+$ ]] || echo "Enter an email address, for example admin@example.com"; }
v_tz() { [ -n "$1" ] && [ -e "/usr/share/zoneinfo/$1" ] || echo "Not a time zone this system knows. Use a name like America/New_York (timedatectl list-timezones)."; }
v_team() { [[ "$1" =~ ^[a-z0-9-]+\.cloudflareaccess\.com$ ]] || echo "The team domain looks like yourteam.cloudflareaccess.com"; }
v_aud() { [[ "$1" =~ ^[0-9a-f]{64}$ ]] || echo "The Application Audience (AUD) tag is 64 characters of 0-9 and a-f."; }
# A tunnel token is JSON in base64, so it starts eyJ; the AUD tag is as long but doesn't.
v_token() { { [ -z "$1" ] && secret_file_set tunnel_token; } || [[ "$1" =~ ^eyJ[A-Za-z0-9+/=_-]{47,}$ ]] || echo "Paste the whole token (Cloudflare shows it after --token in the install command)."; }
v_guid() { [[ "$1" =~ ^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$ ]] || echo "Enter the ID as Entra shows it: 8-4-4-4-12 characters."; }
v_secret() { [ ${#1} -ge 8 ] && [[ "$1" != *'"'* ]] && [[ "$1" != *\\* ]] || echo "Paste the client secret's Value (not its ID)."; }
v_nfs() { [[ "$1" =~ ^[A-Za-z0-9.-]+:/[^[:space:]]*$ ]] || echo "An NFS export looks like nas.example.lan:/share/familyos (no spaces)."; }
v_smb() { [[ "$1" =~ ^//[A-Za-z0-9.-]+/[^[:space:]]+$ ]] || echo "An SMB share looks like //nas.example.lan/familyos (no spaces)."; }
v_dir() { [[ "$1" =~ ^/[A-Za-z0-9._/-]+$ ]] && [ "$1" != / ] || echo "A folder like /mnt/nas/familyos (letters, digits, . _ - and /)."; }
v_time() { [[ "$1" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || echo "A time as HH:MM, for example 03:15"; }
v_ip() { [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || echo "An IPv4 address, for example 192.168.1.20"; }
v_rclone() { [ -z "$1" ] || [[ "$1" =~ ^[A-Za-z0-9_-]+:[^[:space:]]*$ ]] || echo "A remote and folder, for example onedrive:Backups/app, or empty for none."; }
v_release() { [ -z "$1" ] || [[ "$1" =~ ^(sha-)?[0-9a-f]{7,40}$ ]] || echo "A commit on main, or empty for the newest published one."; }
v_user() { local uid; uid="$(id -u "$1" 2> /dev/null)" && ((uid >= 1000)) && [ "$1" != nobody ] || echo "Not an account on this machine (uid 1000 or above). Make one with: adduser <name>"; }
v_dns() { [ -z "$1" ] || [[ "$1" =~ ^[A-Za-z0-9_-]{30,}$ ]] || echo "Paste the API token Cloudflare showed once when it was made."; }

secret_file_set() { [ -s "$SECRETS/$1" ]; }
deployed() { [ -s "$APP_DIR/.env" ] && grep -q '^FAMILYOS_VERSION=' "$APP_DIR/.env"; }

this_ip() { ip -4 route get 1.1.1.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p'; }

# The questions for each way of reaching the app. `advanced` is ask_all's.
ask_home() {
  BREAK_GLASS=no
  if [ -n "$advanced" ] || [ -n "$(v_this_ip "$LAN_IP")" ]; then
    ask_text LAN_IP "Home-network address" "This server's address on the home network, where the app answers. Give it a fixed address (a DHCP reservation) on the router." "${LAN_IP:-$(this_ip)}" v_this_ip
  fi
  local keep="" known=cloudflare choice
  secret_file_set dns.env && keep=" Leave it empty to keep the one saved."
  if [ -z "$INTERACTIVE" ] || [ -n "${ASK_ONLY_MISSING:-}" ]; then
    ask_text DNS_PROVIDER "DNS company" "The company your domain's DNS is with: its code in lego's list." "$DNS_PROVIDER" v_provider
  else
    case "$DNS_PROVIDER" in "" | cloudflare) ;; duckdns | digitalocean) known="$DNS_PROVIDER" ;; *) known=other ;; esac
    choice=""
    ask_menu choice "DNS company" "Where is your domain's DNS? The https certificate comes from Let's Encrypt, which checks that the domain is yours by a DNS record. Nothing at home is opened to the internet." "$known" \
      cloudflare "Cloudflare (its DNS only: no tunnel)" duckdns "Duck DNS (free names)" digitalocean "DigitalOcean" other "Another company"
    if [ "$choice" = other ]; then
      ask_text DNS_PROVIDER "DNS company" "Its code in lego's list, from https://go-acme.github.io/lego/dns/ (for example porkbun, namecheap or route53)." "$([ "$known" = other ] && echo "$DNS_PROVIDER")" v_provider
    else
      DNS_PROVIDER="$choice"
    fi
  fi
  if [ -z "$reconfigure" ] && [ "$DNS_PROVIDER" = "$(get_setting DNS_PROVIDER "$ENV_FILE")" ] && secret_file_set dns.env && [ -z "$DNS_TOKEN$DNS_ENV" ]; then return 0; fi
  # The one saved is for the company before.
  if [ "$DNS_PROVIDER" != "$(get_setting DNS_PROVIDER "$ENV_FILE")" ]; then keep=""; fi
  # DNS_ENV in an answers file is enough for any company.
  [ -z "$DNS_ENV" ] || { [ -z "$(v_dns_env "$DNS_ENV")" ] || die "DNS_ENV: $(v_dns_env "$DNS_ENV")"; return 0; }
  case "$DNS_PROVIDER" in
    cloudflare) ask_secret DNS_TOKEN "Cloudflare DNS token" "An API token made with the \"Edit zone DNS\" template, for your domain only (My Profile > API Tokens). What you type isn't shown.$keep" v_dns_token ;;
    duckdns) ask_secret DNS_TOKEN "Duck DNS token" "The token at the top of your duckdns.org page. What you type isn't shown.$keep" v_dns_token ;;
    digitalocean) ask_secret DNS_TOKEN "DigitalOcean token" "An API token that can only change domains. What you type isn't shown.$keep" v_dns_token ;;
    *) ask_secret DNS_ENV "DNS company's keys" "What the company's page in lego's list asks for, each as NAME=value with a space between them. What you type isn't shown.$keep" v_dns_env ;;
  esac
  if [ -z "$keep" ] && [ -z "$DNS_TOKEN$DNS_ENV" ]; then die "No token for $DNS_PROVIDER: run this again and paste it."; fi
}

ask_proxy() {
  BREAK_GLASS=no
  local where=here
  if [ -n "$INTERACTIVE" ] && [ -z "${ASK_ONLY_MISSING:-}" ]; then
    case "$PROXY_BIND" in "" | 127.*) ;; *) where=elsewhere ;; esac
    ask_menu where "Your reverse proxy" "Where does your reverse proxy run?" "$where" \
      here "On this server, not in Docker" elsewhere "On another machine, or in Docker"
    if [ "$where" = here ]; then
      PROXY_BIND=127.0.0.1:3000 PROXY_ADDRESS=172.30.43.1
    else
      [[ "$PROXY_BIND" != 127.* ]] || PROXY_BIND=""
      [ "$PROXY_ADDRESS" != 172.30.43.1 ] || PROXY_ADDRESS=""
    fi
  fi
  if [ "$where" = elsewhere ] || [ -z "$INTERACTIVE" ] || [ -n "${ASK_ONLY_MISSING:-}" ]; then
    local at=127.0.0.1
    [ "$where" = here ] || at="$(this_ip)"
    ask_text PROXY_BIND "Where the proxy finds the app" "This server's home-network address and a port. The app answers there in plain http, so use a network you trust." "${PROXY_BIND:-$at:3000}" v_bind
    ask_text PROXY_ADDRESS "The proxy's address" "The reverse proxy's own address, so the app can tell visitors apart by the X-Forwarded-For header it adds." "${PROXY_ADDRESS:-$([[ "$PROXY_BIND" != 127.* ]] || echo 172.30.43.1)}" v_proxies
  fi
}

ask_cloudflare() {
  msgbox "Cloudflare" "The next three answers come from the Cloudflare dashboard (admin guide, \"Cloudflare\"):\n\n1. Zero Trust > Networks > Tunnels: create a tunnel and copy its token. Its public hostname is your address, service http://app:3000.\n2. Zero Trust > Access > Applications: a self-hosted application for the address, allowing only the family.\n3. On that application: the Application Audience (AUD) tag, and your team domain.\n\nDo those now in a browser, then continue."
  ask_text CF_TEAM_DOMAIN "Cloudflare team domain" "Your Zero Trust team domain." "${CF_TEAM_DOMAIN:-yourteam.cloudflareaccess.com}" v_team
  ask_text CF_AUD "Cloudflare Access AUD tag" "The Access application's Application Audience (AUD) tag." "$CF_AUD" v_aud
  if [ -n "$reconfigure" ] || ! secret_file_set tunnel_token; then
    ask_secret TUNNEL_TOKEN "Cloudflare Tunnel token" "Paste the tunnel's token. What you type isn't shown.$(secret_file_set tunnel_token && echo " Leave it empty to keep the one saved.")" v_token
  fi

  ask_yesno BREAK_GLASS "Break-glass entrance" "An emergency way in on the home network when Cloudflare is down (admin guide \"Break-glass\"). It needs a Cloudflare API token that can only edit DNS for your zone, and this server's home-network address.\n\nSet it up now?" "${BREAK_GLASS:-yes}"
  if [ "$BREAK_GLASS" = yes ]; then
    if [ -n "$advanced" ] || [ -z "$LAN_IP" ]; then
      ask_text LAN_IP "Home-network address" "This server's address on the home network. Give it a fixed address (a DHCP reservation) on the router." "${LAN_IP:-$(this_ip)}" v_ip
    fi
    if [ -n "$reconfigure" ] || ! secret_file_set cf_dns_token; then
      ask_secret DNS_TOKEN "Cloudflare DNS token" "An API token with Zone > DNS > Edit for your zone only. What you type isn't shown." v_dns
    fi
  fi
}

ask_backup_key() {
  msgbox "The backup key" "Backups are encrypted to a key the server never holds. On your own computer (not this server), with age $AGE_VERSION or newer (https://github.com/FiloSottile/age/releases):\n\n    age-keygen -o backup-key.txt\n    age-keygen -y -o backup-key.pub backup-key.txt\n\nPut the AGE-SECRET-KEY-... line of backup-key.txt in the password manager, then delete that file. The next question asks for the public key, in backup-key.pub.\n\nOther grown-ups can have a key of their own, so each can open the backups alone. Add them after setup: sudo familyos backup-key add" 21
  local old_kind
  while :; do
    ask_text BACKUP_RECIPIENT "Backup public key" "Paste the public key, starting age1pq1. It's one line of 1959 characters. Or copy backup-key.pub to this server and enter its path, for example /home/$OWNER/backup-key.pub" "$BACKUP_RECIPIENT" backup_keys_problem
    if [ -z "$INTERACTIVE" ] || [ "$(backup_keys_kind "$BACKUP_RECIPIENT")" != classic ]; then break; fi
    # Rebuilding a server whose backups use one is a reason to say yes.
    old_kind=""
    ask_yesno old_kind "The older kind of key" "This key is from an older version of age. Backups made with it are encrypted, but not against a future quantum computer, which could open copies somebody took today.\n\nMake a new key with age $AGE_VERSION or newer unless you're rebuilding a server that already used this one.\n\nUse this key anyway?" no
    [ "$old_kind" != yes ] || break
    BACKUP_RECIPIENT=""
    # Asked again even in a run that asks only what's missing: it's empty now.
  done
}

ask_all() {
  local mode="${SETUP_MODE:-default}" advanced=""
  [ "$mode" = advanced ] && advanced=1

  # The owner: runs the app and the nightly backup, and is the only one in the docker group.
  if [ -z "$OWNER" ]; then
    OWNER="${SUDO_USER:-}"
    [ "$OWNER" != root ] || OWNER=""
    [ -n "$OWNER" ] || OWNER="$(getent passwd | awk -F: '$3 >= 1000 && $3 < 60000 { print $1; exit }')"
  fi
  if [ -n "$advanced" ] || [ -n "$(v_user "$OWNER")" ]; then
    ask_text OWNER "The owner" "The account that runs the app and the nightly backup. It goes in the docker group, which is as good as root on this machine: give it to no one else." "$OWNER" v_user
  fi

  # After "Change", keys typed for another company or another way in aren't this one's.
  [ -z "$INTERACTIVE" ] || DNS_TOKEN="" DNS_ENV=""
  # How the family reaches the app decides which questions follow.
  if [ -n "$ACCESS" ] && [ -n "$(v_access "$ACCESS")" ]; then die "ACCESS: $(v_access "$ACCESS")"; fi
  ask_menu ACCESS "Reaching the app" "How will the family reach the app? You can change this later." "${ACCESS:-home}" \
    home "At home only, on a domain you own (or by VPN)" \
    proxy "Through a reverse proxy you already run" \
    cloudflare "From anywhere, through Cloudflare"

  local current_url url_text url_check=v_url
  case "$ACCESS" in
    home)
      url_text="It must be on a domain you own, or a free one such as yourfamily.duckdns.org, for its https certificate. It can stay unreachable from the internet, but the name appears in public certificate records."
      url_check=v_home_url
      ;;
    proxy) url_text="It must be the hostname your reverse proxy serves with https." ;;
    cloudflare) url_text="It must be a hostname on your Cloudflare domain." ;;
  esac
  current_url="$(get_setting BETTER_AUTH_URL "$ENV_FILE")"
  if deployed && [ -n "$current_url" ]; then
    APP_URL="$current_url"
    # The address can't be asked again: passkeys are bound to it.
    [ -z "$("$url_check" "$APP_URL")" ] || die "The app's address is $APP_URL. $("$url_check" "$APP_URL")"
  else
    ask_text APP_URL "The app's address" "The address the family will use. Passkeys are bound to it: changing it later means every grown-up is invited again.\n\n$url_text" "${APP_URL:-https://home.example.com}" "$url_check"
  fi
  ask_text CONTACT_EMAIL "Contact email" "Who runs this server. Let's Encrypt, the phone-alert services and the weather service ask for one. It isn't shown to the family." "$CONTACT_EMAIL" v_email
  local tz_now
  tz_now="$(timedatectl show -p Timezone --value 2> /dev/null || echo UTC)"
  if [ -n "$advanced" ] || [ -z "$TIME_ZONE" ]; then
    ask_text TIME_ZONE "Time zone" "The nightly backup runs by it. The app uses it until the household sets its own during the guided setup." "${TIME_ZONE:-$tz_now}" v_tz
  fi

  "ask_$ACCESS"

  ask_yesno MICROSOFT "Microsoft 365" "Do grown-ups sign in with Microsoft 365 (an Entra app registration, admin guide \"Microsoft 365\")?\n\nChoose No for passkeys only. You can set it up later in the app, in Settings → Integrations." "${MICROSOFT:-no}"
  if [ "$MICROSOFT" = yes ]; then
    ask_text MS_TENANT_ID "Microsoft: tenant ID" "Directory (tenant) ID, from the app registration's Overview." "$MS_TENANT_ID" v_guid
    ask_text MS_CLIENT_ID "Microsoft: client ID" "Application (client) ID, from the same page." "$MS_CLIENT_ID" v_guid
    if [ -n "$reconfigure" ] || [ -z "$(get_setting MICROSOFT_CLIENT_SECRET "$ENV_FILE")" ]; then
      ask_secret MS_CLIENT_SECRET "Microsoft: client secret" "The client secret's Value. What you type isn't shown." v_secret
    fi
  fi

  [ -n "$KEEP_KEYS" ] || ask_backup_key

  ask_menu NAS_TYPE "Backup copies on a NAS" "Where the nightly backup copies go, besides this server. The share is mounted at boot; the backup checks it's mounted before copying." "${NAS_TYPE:-nfs}" \
    nfs "An NFS export" smb "An SMB (Windows) share" none "No NAS for now"
  case "$NAS_TYPE" in
    nfs) ask_text NAS_SOURCE "NFS export" "The NAS and export, as server:/path." "$NAS_SOURCE" v_nfs ;;
    smb)
      ask_text NAS_SOURCE "SMB share" "The share, as //server/share." "$NAS_SOURCE" v_smb
      ask_text NAS_USER "SMB user" "The NAS account the server signs in as. Give it this share only." "$NAS_USER"
      if [ -n "$reconfigure" ] || [ ! -s "$ETC/nas-credentials" ]; then
        ask_secret NAS_PASSWORD "SMB password" "That account's password. What you type isn't shown."
      fi
      ;;
  esac
  if [ "$NAS_TYPE" != none ] && { [ -n "$advanced" ] || [ -z "$NAS_DIR" ]; }; then
    ask_text NAS_DIR "Mount point" "Where the share is mounted on this server." "${NAS_DIR:-/mnt/nas/familyos}" v_dir
  fi

  if [ -n "$advanced" ]; then
    ask_text BACKUP_TIME "Backup time" "When the nightly backup runs (HH:MM, $(clock_zone) time)." "${BACKUP_TIME:-03:15}" v_time
    ask_text RCLONE_REMOTE "Off-site copy (rclone)" "An rclone remote and folder for the off-site copy, for example onedrive:Backups/app. The installer opens rclone config for it if the remote doesn't exist yet. Leave empty for none." "$RCLONE_REMOTE" v_rclone
  fi

  if [ -n "$advanced" ]; then
    ask_text RELEASE "Version" "A commit on main to run, or empty for the newest one with published images." "$RELEASE" v_release
  fi
  : "${BACKUP_TIME:=03:15}" "${NAS_DIR:=/mnt/nas/familyos}"
}

confirm_all() {
  [ -n "$INTERACTIVE" ] || return 0
  local nas="none" ms="no (passkeys)" how keys
  keys="$(backup_keys_count "$([ -n "$KEEP_KEYS" ] && echo "$KEYS_FILE" || echo "$BACKUP_RECIPIENT")")"
  [ "$NAS_TYPE" = none ] || nas="$NAS_SOURCE at $NAS_DIR"
  case "$ACCESS" in
    home) how="at home, https on $LAN_IP
Certificate    Let's Encrypt, DNS at $DNS_PROVIDER" ;;
    proxy) how="your reverse proxy ($PROXY_ADDRESS), to $PROXY_BIND" ;;
    cloudflare) how="Cloudflare, $CF_TEAM_DOMAIN
Break-glass    $([ "$BREAK_GLASS" = yes ] && echo "on, at $LAN_IP" || echo off)" ;;
  esac
  [ "$MICROSOFT" != yes ] || ms="yes, tenant $MS_TENANT_ID"
  whiptail --backtitle "$WT_TITLE" --title "Ready to set up" --yes-button "Set up" --no-button "Change" --yesno \
    "Owner          $OWNER
Address        $APP_URL
Contact        $CONTACT_EMAIL
Time zone      $TIME_ZONE
Reached        $how
Microsoft      $ms
Backups        daily at $BACKUP_TIME ($(clock_zone)), encrypted to $keys key$([ "$keys" = 1 ] || echo s)
NAS copy       $nas
Off-site copy  ${RCLONE_REMOTE:-none}
Version        ${RELEASE:-newest on main}

Nothing has changed on this machine yet." 22 78
}

if [ -n "$INTERACTIVE" ]; then
  if ! command -v whiptail > /dev/null; then
    say_info "Installing whiptail, for the questions"
    { apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q whiptail; } >> "$SETUP_LOG" 2>&1
  fi
  SETUP_MODE=default
  if [ -s "$SAVED" ] && [ -z "$reconfigure" ]; then
    # A run after the first asks only what's still missing.
    ASK_ONLY_MISSING=1
  else
    ask_menu SETUP_MODE "FamilyOS setup" "Default asks only what has no sensible default. Advanced also asks the owner account, time zone, mount point, backup time, an off-site copy and the version." default \
      default "Default settings" advanced "Advanced settings"
  fi
  while :; do
    ask_all
    if [ "$ASKED" = 0 ] || confirm_all; then break; fi
    SETUP_MODE=advanced
    ASK_ONLY_MISSING=""
  done
else
  ask_all
fi
case "$ACCESS" in
  home) reaches acme-v02.api.letsencrypt.org || die "Can't reach Let's Encrypt (acme-v02.api.letsencrypt.org), which gives the https certificate." ;;
  cloudflare) reaches api.cloudflare.com || die "Can't reach Cloudflare (api.cloudflare.com)." ;;
esac
# A version from before scripts/stack-mode.sh can only be reached through Cloudflare.
if deployed && [ "$ACCESS" != cloudflare ] && [ ! -e "$APP_DIR/scripts/stack-mode.sh" ]; then
  die "The version running can only be reached through Cloudflare." "Update first (sudo familyos update), then: sudo familyos setup --reconfigure"
fi
OWNER_HOME="$(getent passwd "$OWNER" | cut -d: -f6)"
# Read from the file: git refuses, as root, to work in a checkout another account owns.
REPO_SLUG="$(sed -n 's#^[[:space:]]*url = ##p' "$APP_DIR/.git/config" 2> /dev/null | head -n1 | sed -E 's#^(https://github\.com/|git@github\.com:)##; s#\.git$##' || true)"
[ -n "$REPO_SLUG" ] || REPO_SLUG="D0NM3GA/FamilyOS"

as_owner() { runuser -u "$OWNER" -- env HOME="$OWNER_HOME" USER="$OWNER" LOGNAME="$OWNER" "$@"; }

echo >&7
say_title "Setting up"

# ---- Steps -----------------------------------------------------------------------------------

STEPS=(packages docker gh owner folders settings nas offsite release pull)
# https at home can't start without its certificate; break-glass's can come later.
[ "$ACCESS" != home ] || STEPS+=(homecert)
STEPS+=(deploy jobs)
[ "$ACCESS" != cloudflare ] || STEPS+=(cert)
STEPS+=(backup)
STEP_TOTAL=${#STEPS[@]}

installed() { dpkg-query -W -f='${Status}' "$1" 2> /dev/null | has 'install ok installed'; }
apt_install() { DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends "$@"; }

step_packages() {
  step_start "System packages"
  local want=(ca-certificates curl git gnupg openssl jq whiptail cron logrotate)
  [ "$NAS_TYPE" = nfs ] && want+=(nfs-common)
  [ "$NAS_TYPE" = smb ] && want+=(cifs-utils)
  [ -n "$RCLONE_REMOTE" ] && want+=(rclone)
  local missing=() p
  for p in "${want[@]}"; do installed "$p" || missing+=("$p"); done
  if ((${#missing[@]} == 0)) && age_ready; then step_skip "System packages"; return; fi
  if ((${#missing[@]})); then
    apt-get update -q >> "$SETUP_LOG" 2>&1
    apt_install "${missing[@]}" >> "$SETUP_LOG" 2>&1
  fi
  # Encrypts the backups. Not Debian's, which can't use today's keys.
  install_age /usr/local/bin 2>> "$SETUP_LOG" || die "Couldn't install age $AGE_VERSION from github.com, which encrypts the backups." "The end of $SETUP_LOG says why. Then run this again."
  step_done "System packages (${#missing[@]} added)"
}

step_docker() {
  step_start "Docker from Docker's packages"
  local p fresh=""
  for p in docker.io docker-compose podman-docker; do
    if installed "$p"; then
      die "Debian's $p package is installed; Docker's own packages replace it." \
        "Remove it first (apt-get remove $p), then run this again."
    fi
  done
  if ! installed docker-ce || ! installed docker-compose-plugin || ! installed docker-buildx-plugin; then
    # docs.docker.com, "Install Docker Engine on Debian", the apt repository method.
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    cat > /etc/apt/sources.list.d/docker.sources << EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $VERSION_CODENAME
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
    apt-get update -q >> "$SETUP_LOG" 2>&1
    apt_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >> "$SETUP_LOG" 2>&1
    fresh=1
  fi
  docker info > /dev/null 2>&1 || systemctl enable --now docker >> "$SETUP_LOG" 2>&1
  local v
  v="$(docker version --format '{{.Server.Version}}')"
  if [ -n "$fresh" ]; then step_done "Docker $v"; else step_skip "Docker $v"; fi
}

gh_version_ok() {
  local v
  v="$(gh --version 2> /dev/null | sed -n 's/^gh version \([0-9.]*\).*/\1/p')"
  [ -n "$v" ] && [ "$(printf '2.102.0\n%s\n' "$v" | sort -V | head -n1)" = 2.102.0 ]
}

step_gh() {
  step_start "GitHub CLI from cli.github.com"
  # Debian 13's own gh (2.46) is older than 2.102, the first whose `gh attestation verify` matches
  # --signer-workflow and --source-ref exactly. It checks the images; no sign-in is needed.
  if ! gh_version_ok; then
    if installed gh && ! grep -rqs cli.github.com /etc/apt/sources.list.d/; then
      apt-get remove -y -q gh >> "$SETUP_LOG" 2>&1
    fi
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
    chmod a+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
    echo "deb [arch=$arch signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list
    apt-get update -q >> "$SETUP_LOG" 2>&1
    apt_install gh >> "$SETUP_LOG" 2>&1
    gh_version_ok || die "gh $(gh --version | head -n1) is still older than 2.102."
    step_done "GitHub CLI $(gh --version | sed -n 's/^gh version \([0-9.]*\).*/\1/p')"
  else
    step_skip "GitHub CLI $(gh --version | sed -n 's/^gh version \([0-9.]*\).*/\1/p')"
  fi
}

step_owner() {
  step_start "The owner in the docker group"
  local others
  others="$(getent group docker | cut -d: -f4 | tr ',' '\n' | grep -vx "$OWNER" | grep -v '^$' | paste -sd, || true)"
  if id -nG "$OWNER" | tr ' ' '\n' | has -x docker; then
    step_skip "$OWNER in the docker group"
  else
    usermod -aG docker "$OWNER"
    step_done "$OWNER in the docker group"
  fi
  [ -z "$others" ] || say_warn "      Also in the docker group: $others (each is as good as root here)"
}

step_folders() {
  step_start "Folders and permissions"
  install -d -m 755 -o "$OWNER" -g "$OWNER" "$APP_DIR"
  if [ ! -d "$APP_DIR/.git" ]; then
    as_owner git clone --quiet "${FAMILYOS_REPO:-https://github.com/$REPO_SLUG.git}" "$APP_DIR" >> "$SETUP_LOG" 2>&1
  fi
  [ "$(stat -c %U "$APP_DIR/.git")" = "$OWNER" ] || chown -R "$OWNER:$OWNER" "$APP_DIR"
  install -d -m 700 -o "$OWNER" -g "$OWNER" "$ETC" "$SECRETS" "$BACKUP_DIR"
  install -d -m 755 -o root -g root "$ETC/break-glass" "$ETC/setup-code"
  install -d -m 700 -o root -g root "$ETC/break-glass-certs" /var/lib/familyos /var/lib/familyos/lego
  local f
  for f in backup cert break-glass; do
    [ -e "/var/log/familyos-$f.log" ] || install -m 600 -o "$([ $f = backup ] && echo "$OWNER" || echo root)" /dev/null "/var/log/familyos-$f.log"
  done
  install -m 644 "$APP_DIR/deploy/logrotate/familyos" /etc/logrotate.d/familyos
  ln -sfn "$APP_DIR/scripts/familyos" /usr/local/bin/familyos
  step_done "Folders, owners and modes set"
}

# write_secret <file> <value> <owner> <mode>
write_secret() {
  local file="$SECRETS/$1"
  [ -e "$file" ] || install -m 600 /dev/null "$file"
  chown root:root "$file"
  chmod 600 "$file"
  printf '%s' "$2" > "$file"
  chown "$3" "$file"
  chmod "$4" "$file"
}

# What the running containers read, to see whether this run changed it. Printed as a checksum only.
# A file that isn't there yet counts as empty.
settings_sum() { { cat "$ENV_FILE" "$SECRETS/tunnel_token" 2> /dev/null || true; } | sha256sum; }

write_cloudflare_secrets() {
  [ -z "$TUNNEL_TOKEN" ] || write_secret tunnel_token "$TUNNEL_TOKEN" 65532:65532 400
  [ -e "$SECRETS/tunnel_token" ] || die "No tunnel token: run this again and paste it."
  # Compose needs the file even when break-glass is off; an empty one is never used then.
  if [ -n "$DNS_TOKEN" ]; then
    write_secret cf_dns_token "$DNS_TOKEN" "$OWNER:$OWNER" 600
  elif [ ! -e "$SECRETS/cf_dns_token" ]; then
    write_secret cf_dns_token "" "$OWNER:$OWNER" 600
  fi
}

step_settings_keys() {
  local list key _
  if [ -z "$KEEP_KEYS" ]; then
    list="$(backup_keys_list "$BACKUP_RECIPIENT")"
    write_backup_keys "$KEYS_FILE" "$OWNER" "$list" 2>> "$SETUP_LOG" \
      || die "age refused the backup's public key: a character in it is wrong." "Copy the whole line again (age-keygen -y prints it), then run this again."
    [ "$(backup_keys_kind "$KEYS_FILE")" = pq ] \
      || say_warn "      The backup key is the older kind. To change it: sudo familyos backup-key change"
    return
  fi
  [ -n "${FAMILYOS_SETUP_ANSWERS:-}" ] && [ -n "$BACKUP_RECIPIENT" ] || return 0
  while read -r key _; do
    if ! backup_keys_list "$KEYS_FILE" | cut -d' ' -f1 | has -Fx -- "$key"; then
      say_warn "      Kept the backup keys already here, not the answers file's. To change them: sudo familyos backup-key change"
      return
    fi
  done < <(backup_keys_list "$BACKUP_RECIPIENT")
}

step_settings() {
  step_start "Settings and keys"
  SETTINGS_BEFORE="$(settings_sum)"
  local made=() created=""
  if [ ! -e "$ENV_FILE" ]; then
    install -m 600 -o "$OWNER" -g "$OWNER" "$APP_DIR/familyos.env.example" "$ENV_FILE"
    created=1
  fi
  chown "$OWNER:$OWNER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"

  # Keys and passwords: made once, never replaced.
  local db_pass app_pass
  if ! secret_file_set db_password; then
    if docker volume inspect familyos_db_data > /dev/null 2>&1; then
      die "The database already exists but $SECRETS/db_password is empty." \
        "Put the database owner's password back in it (from the password manager), then run this again."
    fi
    db_pass="$(openssl rand -hex 24)"
    write_secret db_password "$db_pass" "$OWNER:$OWNER" 600
    set_setting MIGRATE_DATABASE_URL "postgresql://familyos:$db_pass@db:5432/familyos?schema=public" "$ENV_FILE"
    made+=("database password")
  fi
  if get_setting DATABASE_URL "$ENV_FILE" | has 'CHANGE_ME' || [ -z "$(get_setting DATABASE_URL "$ENV_FILE")" ]; then
    app_pass="$(openssl rand -hex 24)"
    set_setting DATABASE_URL "postgresql://familyos_app:$app_pass@db:5432/familyos?schema=public" "$ENV_FILE"
    made+=("app login")
  fi
  local key
  for key in BETTER_AUTH_SECRET INTEGRATION_ENCRYPTION_KEY; do
    if [ -z "$(get_setting "$key" "$ENV_FILE")" ]; then
      set_setting "$key" "$(openssl rand -base64 32)" "$ENV_FILE"
      made+=("$key")
    fi
  done

  set_setting BETTER_AUTH_URL "$APP_URL" "$ENV_FILE"
  set_setting CONTACT_EMAIL "$CONTACT_EMAIL" "$ENV_FILE"
  set_setting TZ "$TIME_ZONE" "$ENV_FILE"
  # The app refuses every request when the mode and Cloudflare's values disagree, so both are
  # written every time. The answers stay in setup.conf, for a move back.
  local team="" aud="" proxies=""
  case "$ACCESS" in
    cloudflare) team="$CF_TEAM_DOMAIN" aud="$CF_AUD" proxies=172.30.43.10 ;;
    home)
      proxies=172.30.43.30
      set_setting HOME_LAN_IP "$LAN_IP" "$ENV_FILE"
      set_setting DNS_PROVIDER "$DNS_PROVIDER" "$ENV_FILE"
      ;;
    proxy)
      proxies="$PROXY_ADDRESS"
      set_setting PROXY_BIND "$PROXY_BIND" "$ENV_FILE"
      ;;
  esac
  set_setting ACCESS_MODE "$ACCESS" "$ENV_FILE"
  set_setting CF_ACCESS_TEAM_DOMAIN "$team" "$ENV_FILE"
  set_setting CF_ACCESS_AUD "$aud" "$ENV_FILE"
  # Kept when the mode is the same: an admin with another Docker subnet has changed it.
  if [ "$ACCESS" != "$running_mode" ] || [ "$ACCESS" = proxy ] || [ -z "$(get_setting TRUSTED_PROXIES "$ENV_FILE")" ]; then
    set_setting TRUSTED_PROXIES "$proxies" "$ENV_FILE"
  fi
  if [ "$MICROSOFT" = yes ]; then
    set_setting MICROSOFT_TENANT_ID "$MS_TENANT_ID" "$ENV_FILE"
    set_setting MICROSOFT_CLIENT_ID "$MS_CLIENT_ID" "$ENV_FILE"
    [ -z "$MS_CLIENT_SECRET" ] || set_setting MICROSOFT_CLIENT_SECRET "$MS_CLIENT_SECRET" "$ENV_FILE"
  else
    set_setting MICROSOFT_TENANT_ID "" "$ENV_FILE"
    set_setting MICROSOFT_CLIENT_ID "" "$ENV_FILE"
    set_setting MICROSOFT_CLIENT_SECRET "" "$ENV_FILE"
  fi
  # Emptied when it's off: the app watches break-glass's certificate only while this is set.
  if [ "$BREAK_GLASS" = yes ]; then set_setting BREAK_GLASS_LAN_IP "$LAN_IP" "$ENV_FILE"; else set_setting BREAK_GLASS_LAN_IP "" "$ENV_FILE"; fi

  if [ "$ACCESS" = home ] && [ -n "$DNS_TOKEN$DNS_ENV" ]; then
    local lines="" pair
    if [ -n "$DNS_TOKEN" ]; then
      case "$DNS_PROVIDER" in
        cloudflare) lines="CF_DNS_API_TOKEN=$DNS_TOKEN"$'\n' ;;
        duckdns) lines="DUCKDNS_TOKEN=$DNS_TOKEN"$'\n' ;;
        digitalocean) lines="DO_AUTH_TOKEN=$DNS_TOKEN"$'\n' ;;
      esac
    fi
    for pair in $DNS_ENV; do lines+="$pair"$'\n'; done
    [ -n "$lines" ] || die "$DNS_PROVIDER needs its keys in DNS_ENV, as NAME=value."
    # Root's alone: only scripts/home-cert.sh, as root, reads it.
    write_secret dns.env "$lines" root:root 600
  fi
  if [ "$ACCESS" = cloudflare ]; then write_cloudflare_secrets; fi
  step_settings_keys
  save_answers

  if ((${#made[@]})); then
    step_done "Settings in $ENV_FILE; made: ${made[*]}"
    SETTINGS_NEW_KEYS=1
  elif [ -n "$created" ]; then
    step_done "Settings in $ENV_FILE"
  else
    step_done "Settings in $ENV_FILE (keys kept)"
  fi
}

step_nas() {
  step_start "NAS share"
  if [ "$NAS_TYPE" = none ]; then step_skip "No NAS share (copies stay on this server)" "not chosen"; return; fi
  local line opts marker="# familyos backups"
  if [ "$NAS_TYPE" = smb ]; then
    if [ -n "$NAS_PASSWORD" ] || [ ! -s "$ETC/nas-credentials" ]; then
      [ -n "$NAS_PASSWORD" ] || die "No SMB password: run this again with --reconfigure."
      install -m 600 -o root -g root /dev/null "$ETC/nas-credentials"
      printf 'username=%s\npassword=%s\n' "$NAS_USER" "$NAS_PASSWORD" > "$ETC/nas-credentials"
    fi
    opts="credentials=$ETC/nas-credentials,uid=$(id -u "$OWNER"),gid=$(id -g "$OWNER"),file_mode=0600,dir_mode=0700,vers=3.0,_netdev,nofail"
    line="$NAS_SOURCE $NAS_DIR cifs $opts 0 0 $marker"
  else
    line="$NAS_SOURCE $NAS_DIR nfs defaults,_netdev,nofail 0 0 $marker"
  fi
  # One line, marked, replaced when the answer changes.
  local before
  before="$(grep -F "$marker" /etc/fstab || true)"
  if [ "$before" != "$line" ]; then
    grep -vF "$marker" /etc/fstab > /etc/fstab.familyos-new || true
    echo "$line" >> /etc/fstab.familyos-new
    cat /etc/fstab.familyos-new > /etc/fstab
    rm -f /etc/fstab.familyos-new
    systemctl daemon-reload >> "$SETUP_LOG" 2>&1 || true
    mountpoint -q "$NAS_DIR" && umount "$NAS_DIR"
  fi
  mkdir -p "$NAS_DIR"
  mountpoint -q "$NAS_DIR" || mount "$NAS_DIR" >> "$SETUP_LOG" 2>&1
  local probe="$NAS_DIR/.familyos-write-test"
  as_owner sh -c "echo ok > '$probe' && rm -f '$probe'" >> "$SETUP_LOG" 2>&1 \
    || die "$OWNER can't write to $NAS_DIR." "Give that account write access to the share on the NAS, then run this again."
  step_done "NAS share mounted at $NAS_DIR"
}

# A step that needs the owner at the keyboard: the spinner stops while it runs.
step_offsite() {
  step_start "Off-site copy (rclone)"
  if [ -z "$RCLONE_REMOTE" ]; then step_skip "No off-site copy" "not chosen"; return; fi
  local remote="${RCLONE_REMOTE%%:*}"
  if as_owner rclone listremotes 2>> "$SETUP_LOG" | has -x "$remote:"; then
    step_skip "rclone remote $remote: exists"
    return
  fi
  [ -n "$INTERACTIVE" ] || die "No rclone remote named $remote for $OWNER." "Run: sudo -u $OWNER rclone config"
  spinner_stop
  say "  ${C_RUN}${I_INFO}${C_0} [$STEP_NO/$STEP_TOTAL] rclone config: make a new remote named $remote (for OneDrive: type onedrive)."
  echo >&7
  as_owner rclone config < /dev/tty > /dev/tty 2>&1
  as_owner rclone listremotes | has -x "$remote:" || die "There's still no rclone remote named $remote."
  as_owner rclone mkdir "$RCLONE_REMOTE" >> "$SETUP_LOG" 2>&1
  STEP_STARTED=$SECONDS
  step_done "rclone remote $remote: made"
}

TARGET=""
APP_REF=""
MIGRATE_REF=""

step_release() {
  step_start "Choosing the version and checking its signatures"
  if deployed; then
    TARGET="$(sed -n 's/^FAMILYOS_VERSION=sha-//p' "$APP_DIR/.env")"
    step_skip "Running ${TARGET:0:12} (familyos update for a newer one)"
    ALREADY_RUNNING=1
    return
  fi
  if [ -n "$RELEASE" ]; then
    TARGET="${RELEASE#sha-}"
  else
    # The newest commit on main whose Container run finished, so its images are published.
    TARGET="$(newest_release "$REPO_SLUG" 2>> "$SETUP_LOG")"
    [[ "$TARGET" =~ ^[0-9a-f]{40}$ ]] || die "Couldn't find a published version of $REPO_SLUG on GitHub." \
      "Without a sign-in GitHub allows 60 requests an hour per address: try again later."
  fi
  as_owner git -C "$APP_DIR" fetch --quiet origin >> "$SETUP_LOG" 2>&1
  if old_check_needs_sign_in "$TARGET"; then
    die "Version ${TARGET:0:12} is older than the image check that needs no GitHub sign-in, and gh isn't signed in." \
      "Choose a newer version (RELEASE), or sign gh in first: sudo -u $OWNER gh auth login"
  fi
  as_owner git -C "$APP_DIR" -c advice.detachedHead=false checkout --quiet "$TARGET" >> "$SETUP_LOG" 2>&1
  TARGET="$(as_owner git -C "$APP_DIR" rev-parse HEAD)"
  if [ "$ACCESS" != cloudflare ] && [ ! -e "$APP_DIR/scripts/stack-mode.sh" ]; then
    die "Version ${TARGET:0:12} can only be reached through Cloudflare." "Choose a newer version (RELEASE), or ACCESS=cloudflare."
  fi
  local out
  if ! out="$(cd "$APP_DIR" && as_owner scripts/deploy.sh --check 2>&1)"; then
    echo "$out" >> "$SETUP_LOG"
    die "scripts/deploy.sh --check refused version ${TARGET:0:12}:" "$(tail -n 2 <<< "$out")"
  fi
  echo "$out" >> "$SETUP_LOG"
  APP_REF="$(sed -n 's/.* deploy: app     //p' <<< "$out")"
  MIGRATE_REF="$(sed -n 's/.* deploy: migrate //p' <<< "$out")"
  if [ -z "$APP_REF" ] || [ -z "$MIGRATE_REF" ]; then die "scripts/deploy.sh --check didn't name both images."; fi
  step_done "Version ${TARGET:0:12}, signatures checked"
}

# pull_images <ref>...: docker pull each, one progress bar over all of them by layers done.
pull_images() {
  local n=$# i=0 ref line id state
  local -A seen=() fin=()
  for ref in "$@"; do
    seen=() fin=()
    progress $((i * 100)) $((n * 100)) "image $((i + 1)) of $n"
    while IFS= read -r line; do
      echo "$line" >> "$SETUP_LOG"
      if [[ "$line" =~ ^([0-9a-f]{12}):\ (.*)$ ]]; then
        id="${BASH_REMATCH[1]}" state="${BASH_REMATCH[2]}"
        seen[$id]=1
        case "$state" in "Pull complete" | "Already exists") fin[$id]=1 ;; esac
        progress $((i * 100 + ${#fin[@]} * 100 / ${#seen[@]})) $((n * 100)) "image $((i + 1)) of $n"
      fi
    done < <(docker pull "$ref" 2>&1)
    docker image inspect "$ref" > /dev/null 2>&1 || die "Couldn't download $ref (the log has Docker's reason)."
    i=$((i + 1))
  done
  progress 1 1 "$n images"
}

step_pull() {
  step_start "Downloading the images"
  if [ -n "${ALREADY_RUNNING:-}" ]; then step_skip "Images in place"; return; fi
  local refs=() other
  refs=("$APP_REF" "$MIGRATE_REF")
  while IFS= read -r other; do
    case "$other" in *familyos*) ;; ?*) refs+=("$other") ;; esac
  done < <(cd "$APP_DIR" && FAMILYOS_VERSION="sha-$TARGET" docker compose -f docker-compose.prod.yml \
    --profile tunnel --profile home --profile homecert --profile cert --profile breakglass config --images 2>> "$SETUP_LOG")
  pull_images "${refs[@]}"
  step_done "${#refs[@]} images downloaded"
}

step_deploy() {
  step_start "Database, migrations, first start"
  if [ -n "${ALREADY_RUNNING:-}" ]; then
    if [ "$SETTINGS_BEFORE" = "$(settings_sum)" ]; then step_skip "The app is running"; return; fi
    # Without stack-mode.sh (an older version), Cloudflare is the only way in and compose is enough.
    (
      cd "$APP_DIR"
      if [ -x scripts/stack-mode.sh ]; then as_owner scripts/stack-mode.sh apply; else as_owner docker compose -f docker-compose.prod.yml up -d --wait; fi
      # A new token is in a file the tunnel reads only when it starts.
      if [ "$ACCESS" = cloudflare ] && [ -n "$TUNNEL_TOKEN" ]; then as_owner docker compose -f docker-compose.prod.yml restart tunnel; fi
    ) >> "$SETUP_LOG" 2>&1
    step_done "The app runs with the new settings"
    return
  fi
  (cd "$APP_DIR" && as_owner scripts/deploy.sh) >> "$SETUP_LOG" 2>&1
  step_done "The app is running (${TARGET:0:12})"
}

# The zone this server's clock will be on, which cron runs by. A cloud image's is UTC, where 03:15 is
# the evening before in America: TIME_ZONE replaces it. One somebody chose stays.
clock_zone() {
  local now
  now="$(timedatectl show -p Timezone --value 2> /dev/null || true)"
  case "$now" in "" | UTC | Etc/UTC) echo "${TIME_ZONE:-UTC}" ;; *) echo "$now" ;; esac
}

step_jobs() {
  step_start "Nightly backup and other jobs"
  local zone clock_set=""
  zone="$(clock_zone)"
  if [ "$zone" != "$(timedatectl show -p Timezone --value)" ]; then
    timedatectl set-timezone "$zone" >> "$SETUP_LOG" 2>&1
    # Running programs keep the zone they started with.
    systemctl restart cron >> "$SETUP_LOG" 2>&1
    clock_set=1
  fi
  local hh="${BACKUP_TIME%%:*}" mm="${BACKUP_TIME##*:}" env_line="" file=/etc/cron.d/familyos new kept=""
  [ "$NAS_TYPE" = none ] || env_line+="BACKUP_NAS_DIR=$NAS_DIR "
  [ -z "$RCLONE_REMOTE" ] || env_line+="BACKUP_RCLONE_REMOTE=$RCLONE_REMOTE "
  # Setting lines the admin added (BACKUP_PING_URL=..., BACKUP_RCLONE_PRUNE=0) stay when the file is rewritten.
  if [ -f "$file" ]; then kept="$(grep -E '^[A-Z_][A-Z0-9_]*=' "$file" | grep -vE '^(SHELL|PATH)=' || true)"; fi
  new="$(
    echo "# Written by scripts/setup/install.sh; run it again to change the jobs. Setting lines (NAME=value) added below PATH are kept (admin guide \"Backups\", \"Break-glass\")."
    echo "SHELL=/bin/bash"
    echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
    if [ -n "$kept" ]; then printf '%s\n' "$kept"; fi
    echo "$((10#$mm)) $((10#$hh)) * * * $OWNER ${env_line}$APP_DIR/scripts/backup-prod.sh >> /var/log/familyos-backup.log 2>&1"
    # Not twice, when README's steps by hand already made one.
    if [ "$ACCESS" = home ] && ! grep -qs home-cert.sh /etc/cron.d/familyos-home; then
      echo "30 4 * * * root $APP_DIR/scripts/home-cert.sh >> /var/log/familyos-cert.log 2>&1"
    fi
    if [ "$BREAK_GLASS" = yes ]; then
      echo "0 4 * * 1 root $APP_DIR/scripts/break-glass-cert.sh >> /var/log/familyos-cert.log 2>&1"
      echo "*/10 * * * * root $APP_DIR/scripts/break-glass.sh check >> /var/log/familyos-break-glass.log 2>&1"
    fi
  )"
  if [ -f "$file" ] && [ "$(cat "$file")" = "$new" ]; then
    if [ -n "$clock_set" ]; then step_done "This server's clock is on $zone time (backup at $BACKUP_TIME)"; else step_skip "Jobs in $file"; fi
    return
  fi
  printf '%s\n' "$new" > "$file.new"
  chmod 644 "$file.new"
  mv "$file.new" "$file"
  step_done "Jobs in $file (backup at $BACKUP_TIME, $zone)"
}

step_homecert() {
  step_start "The home https certificate"
  local certs="$ETC/home-certs" host="${APP_URL#https://}"
  if [ -s "$certs/site.crt" ] && [ -s "$certs/site.key" ] \
    && cert_left "$certs/site.crt" 3 \
    && openssl x509 -checkhost "$host" -noout -in "$certs/site.crt" | has 'does match'; then
    step_skip "Certificate not due for renewal"
    return
  fi
  # This run's output on its own: its reason is what the admin has to act on, all of it.
  local output reason
  output="$(mktemp)"
  if ! "$APP_DIR/scripts/home-cert.sh" 2>&1 | tee -a "$SETUP_LOG" > "$output"; then
    reason="$(cert_problem "$output")"
    # It stopped before asking for one: its own last words.
    [ -n "$reason" ] || reason="$(grep 'home certificate: ' "$output" | tail -n 1 | sed 's/^.*home certificate: //' || true)"
    rm -f "$output"
    die "No certificate for $host, so the app can't start yet:" \
      "${reason:-no reason given}" \
      "$(cert_advice "$reason")" \
      "To change an answer: sudo $APP_DIR/scripts/setup/install.sh --reconfigure" \
      "Everything it said: $SETUP_LOG"
  fi
  rm -f "$output"
  step_done "Certificate for $host"
}

step_cert() {
  step_start "Break-glass certificate"
  if [ "$BREAK_GLASS" != yes ]; then step_skip "Break-glass off" "not chosen"; return; fi
  local crt="$ETC/break-glass-certs/site.crt"
  if [ -s "$crt" ] && cert_left "$crt" 3; then
    step_skip "Certificate not due for renewal"
    return
  fi
  if "$APP_DIR/scripts/break-glass-cert.sh" >> "$SETUP_LOG" 2>&1; then
    step_done "Certificate for ${APP_URL#https://}"
  else
    step_warn "No certificate yet: check the DNS token, then: sudo $APP_DIR/scripts/break-glass-cert.sh"
    WARNINGS=$((${WARNINGS:-0} + 1))
  fi
}

step_backup() {
  step_start "First backup"
  if find "$BACKUP_DIR" -maxdepth 1 -name '*.dump.age' -mmin -1440 2> /dev/null | has .; then
    step_skip "A backup from the last 24 hours exists"
    return
  fi
  local env=()
  [ "$NAS_TYPE" = none ] || env+=("BACKUP_NAS_DIR=$NAS_DIR")
  [ -z "$RCLONE_REMOTE" ] || env+=("BACKUP_RCLONE_REMOTE=$RCLONE_REMOTE")
  local code=0
  (cd "$APP_DIR" && as_owner env "${env[@]}" scripts/backup-prod.sh) >> "$SETUP_LOG" 2>&1 || code=$?
  if [ "$code" = 3 ]; then
    step_warn "The first backup is on this server, but a copy to another place failed: see /var/log/familyos-setup.log, then: familyos backup"
    WARNINGS=$((${WARNINGS:-0} + 1))
  elif [ "$code" = 0 ]; then
    step_done "First backup made$([ "$NAS_TYPE" = none ] && [ -z "$RCLONE_REMOTE" ] || echo " and copied")"
  else
    step_warn "The first backup failed: see /var/log/familyos-setup.log, then: familyos backup"
    WARNINGS=$((${WARNINGS:-0} + 1))
  fi
}

for step in "${STEPS[@]}"; do "step_$step"; done

# ---- The check, and what's next --------------------------------------------------------------

say_title "Checking everything (scripts/setup/doctor.sh)"
doctor_ok=yes
bash "$here/doctor.sh" --from-installer || doctor_ok=no

echo >&7
if [ "$doctor_ok" = yes ]; then
  say "${C_OK}${I_OK} The app is set up.${C_0}"
else
  say "${C_WARN}${I_WARN} The app is set up, with the problems listed above to fix.${C_0} Run ${C_B}familyos check${C_0} after fixing them."
fi
echo >&7
say "Address     $APP_URL"
say "Settings    $ENV_FILE"
[ -z "${SETTINGS_NEW_KEYS:-}" ] || say "            ${C_WARN}New keys were made: copy this file to the password manager now.${C_0}"
say "Backups     daily at $BACKUP_TIME ($(clock_zone)) to $BACKUP_DIR$([ "$NAS_TYPE" = none ] || echo " and $NAS_DIR")"
say "Log         $SETUP_LOG"
echo >&7
say "${C_B}Next${C_0}"
# Before the app can be opened: the hostname has to lead here.
case "$ACCESS" in
  home)
    say "First, on your router or Pi-hole, point ${C_B}${APP_URL#https://}${C_0} at ${C_B}$LAN_IP${C_0} (a local DNS record)."
    say "Then open it on a phone. If your home has separate networks (VLANs), the family's need to be"
    say "allowed to reach $LAN_IP on port 443 (admin guide \"Separate home networks\")."
    ;;
  proxy)
    say "First, have your reverse proxy pass ${C_B}${APP_URL#https://}${C_0} to ${C_B}http://$PROXY_BIND${C_0}, with the Host"
    say "the browser sent, and X-Forwarded-For set to the visitor's address."
    ;;
esac
# The setup code comes last, so nothing scrolls it away, and only on a terminal: an unattended
# install's output is usually kept. A version from before the code has no such script.
if [ ! -x "$APP_DIR/scripts/setup-code.sh" ]; then
  say "1. Open $APP_URL and finish the guided setup before telling anyone the address:"
  say "   whoever opens it first becomes the household's admin."
elif [ -z "$INTERACTIVE" ]; then
  say "1. Make the setup code, then open $APP_URL and type it: ${C_B}sudo familyos setup-code${C_0}"
elif (cd "$APP_DIR" && as_owner scripts/setup-code.sh needed); then
  show_code=1
  say "1. Open $APP_URL, type the setup code below and finish the guided setup."
else
  say "1. Open $APP_URL and sign in."
fi
say "2. Later: ${C_B}sudo familyos${C_0} for updates, roll-backs, checks, backups and the restore drill."
if [ -n "${show_code:-}" ]; then
  (cd "$APP_DIR" && scripts/setup-code.sh) || say_warn "No setup code yet: sudo familyos setup-code"
fi
echo >&7
