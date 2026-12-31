#!/usr/bin/env bash
# Runs scripts/setup/install.sh end to end on Debian 13 (the setup workflow, or by hand on a
# machine with Docker):
#
#   scripts/setup/test/run.sh
#
# In a privileged container booted with systemd (scripts/setup/test/Dockerfile), with its own
# Docker inside, it:
#   1. runs the installer from this checkout with answers and no questions, written as they were
#      before the question about reaching the app (so Cloudflare): the newest published images from
#      main, test values for Cloudflare (a well-formed token that can't connect), no NAS, no off-site
#      copy, break-glass on with no DNS token; and checks gh on the test machine was never signed in;
#   1b. runs this checkout's scripts/deploy.sh --check on the installed version with no token;
#   1c. runs this checkout's scripts/setup-code.sh there: no code without a terminal, a code at one,
#      only its hash in the file, nothing in any log, a new code each time, none once there's a
#      household; and the unattended install printed no code;
#   2. checks the doctor's problems are only the ones those test values cause;
#   3. runs the installer again and checks every step says "already done";
#   4. restores the installer's first backup with scripts/restore-drill.sh;
#   4b. adds a second key holder with this checkout's `familyos backup-key`, checks each key opens the
#      next backup alone, that a private key and a second kind of key are refused, and removes one;
#   5. runs scripts/break-glass-cert.sh against Let's Encrypt's staging server and checks lego
#      accepted its options (the request itself fails: the test token and address aren't real).
# No GitHub sign-in is needed. GH_TOKEN, when set (the workflow sets it), goes to GitHub's API only,
# for its higher hourly limit on a shared CI address; gh checks the records without it. Until this
# change is on main, the installer runs main's older scripts/deploy.sh, which needs GH_TOKEN.
# KEEP=1 leaves the container running. scripts/setup/test/home.sh installs without Cloudflare.
set -euo pipefail
cd "$(dirname "$0")/../../.."
name=familyos-setup-test
# shellcheck source=scripts/setup/test/vm.sh
. scripts/setup/test/vm.sh
boot_vm
make_backup_key -pq
tunnel_token="$(tunnel_token)"
lan_ip="$(address_of "$name")"
in_vm sh -c 'umask 077; cat > /root/answers.env' << ANSWERS
OWNER="admin"
APP_URL="https://home.example.com"
CONTACT_EMAIL="admin@example.com"
TIME_ZONE="America/New_York"
CF_TEAM_DOMAIN="setup-test.cloudflareaccess.com"
CF_AUD="$(openssl rand -hex 32)"
TUNNEL_TOKEN="$tunnel_token"
MICROSOFT="no"
BACKUP_RECIPIENT="$recipient"
NAS_TYPE="none"
BREAK_GLASS="yes"
LAN_IP="$lan_ip"
RELEASE="${RELEASE:-}"
ANSWERS

log "1. the installer"
in_vm env FAMILYOS_SETUP_ANSWERS=/root/answers.env NO_COLOR=1 bash /src/scripts/setup/install.sh 2>&1 | tee "$out/first" || {
  in_vm tail -n 60 /var/log/familyos-setup.log
  exit 1
}
grep -q 'The app is set up' "$out/first"
if in_vm runuser -u admin -- env -u GH_TOKEN HOME=/home/admin gh auth status > /dev/null 2>&1; then
  echo "gh is signed in on the test machine: the install must work without a sign-in"
  exit 1
fi

log "1b. this checkout's scripts/deploy.sh checks the installed version with no token at all"
# The installer ran main's own scripts/deploy.sh (until this change is on main, that one reads
# GH_TOKEN). This runs the checkout's copy in its place, then puts main's back.
in_vm cp /src/scripts/deploy.sh /opt/familyos/scripts/deploy.sh
in_vm runuser -u admin -- env -u GH_TOKEN -u GITHUB_TOKEN HOME=/home/admin bash -c 'cd /opt/familyos && scripts/deploy.sh --check' 2>&1 | tee "$out/check"
in_vm runuser -u admin -- git -C /opt/familyos checkout --quiet -- scripts/deploy.sh
grep -q 'both signed records check out' "$out/check"

log "1c. the setup code"
# main's checkout has no scripts/setup-code.sh until this change is on main: the checkout's copy
# stands in, then goes.
setup_code=/opt/familyos/scripts/setup-code.sh
code_shape='[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}'
state_file=/etc/familyos/setup-code/state.json
in_db() { in_vm docker compose --project-directory /opt/familyos -f /opt/familyos/docker-compose.prod.yml exec -T db psql -U familyos -d familyos -Atqc "$1"; }
in_vm cp /src/scripts/setup-code.sh "$setup_code"
if grep -Eq "Setup code: |$code_shape" "$out/first"; then echo "the unattended install printed a code"; exit 1; fi
if in_vm "$setup_code" > "$out/no-terminal" 2>&1; then echo "it made a code without a terminal"; exit 1; fi
grep -q 'at a terminal' "$out/no-terminal"
in_vm test ! -e "$state_file"
if in_vm runuser -u admin -- "$setup_code" > /dev/null 2>&1; then echo "it ran without root"; exit 1; fi
# at_terminal: runs it at a pseudo-terminal and prints the code it showed.
at_terminal() { docker exec -t "$name" "$setup_code" | tr -d '\r' | grep -Eo "$code_shape" | tail -n 1; }
first_code="$(at_terminal)"
first_id="$(in_vm grep -o 'sc-[0-9a-f]*' "$state_file")"
[ "$(in_vm stat -c '%u %a' "$state_file")" = "1000 400" ] || { echo "the state file's owner or mode is wrong"; exit 1; }
in_vm grep -q "\"hash\":\"$(printf %s "${first_code//-/}" | openssl dgst -sha256 -r | cut -d' ' -f1)\"" "$state_file"
second_code="$(at_terminal)"
if [ "$first_code" = "$second_code" ] || [ "$first_id" = "$(in_vm grep -o 'sc-[0-9a-f]*' "$state_file")" ]; then
  echo "running it again didn't replace the code"
  exit 1
fi
[ "$(in_vm bash -c 'ls -A /etc/familyos/setup-code')" = state.json ] || { echo "it left a temporary file"; exit 1; }
for code in "$first_code" "$second_code"; do
  # The codes reach grep on its standard input, not as an argument the journal could record.
  if printf '%s\n%s\n' "$code" "${code//-/}" | in_vm bash -c 'cat > /run/codes; { journalctl --no-pager -q; docker ps -aq | xargs -rn1 docker logs 2>&1; cat /etc/familyos/setup-code/state.json /var/log/familyos-*.log; } | grep -Fq -f /run/codes'; then
    echo "a setup code is in a log or the state file"
    exit 1
  fi
done
in_vm rm -f /run/codes
in_vm "$setup_code" needed
in_db "INSERT INTO household (id, name, \"updatedAt\") VALUES ('setup-test', 'The Parkers', now())"
if in_vm "$setup_code" needed; then echo "'needed' should be no once there's a household"; exit 1; fi
docker exec -t "$name" "$setup_code" > "$out/set-up" 2>&1 && { echo "it made a code for an app that's set up"; exit 1; }
grep -q 'already set up' "$out/set-up"
in_vm test ! -e "$state_file"
in_db "DELETE FROM household WHERE id = 'setup-test'"
if in_vm runuser -u admin -- git -C /opt/familyos ls-files --error-unmatch scripts/setup-code.sh > /dev/null 2>&1; then
  in_vm runuser -u admin -- git -C /opt/familyos checkout --quiet -- scripts/setup-code.sh
else
  in_vm rm "$setup_code"
fi

log "2. the doctor's problems are the test values' only"
problems="$(grep -E '^ *XX ' "$out/first" | grep -v ' passed' | sed -E 's/^ *XX //' || true)"
echo "$problems"
# The example address, a tunnel token that can't connect, and no DNS token for the certificate.
unexpected="$(grep -Ev "^BETTER_AUTH_URL is 'https://home.example.com'$|^Tunnel not connected to Cloudflare$|^No break-glass certificate$" <<< "$problems" | grep -v '^$' || true)"
[ -z "$unexpected" ] || { echo "unexpected problems:"; echo "$unexpected"; exit 1; }

log "3. a second run changes nothing"
# A setting line added by the admin must survive the rewrite of /etc/cron.d/familyos.
in_vm sed -i '/^PATH=/a BACKUP_KEEP_WEEKS=8' /etc/cron.d/familyos
in_vm env FAMILYOS_SETUP_ANSWERS=/root/answers.env NO_COLOR=1 bash /src/scripts/setup/install.sh > "$out/second" 2>&1 || true
cat "$out/second"
done_steps="$(grep -cE '^ *ok \[[0-9]+/[0-9]+\] .*(already done|not chosen)$' "$out/second" || true)"
total="$(grep -oE '\[[0-9]+/([0-9]+)\]' "$out/second" | head -n1 | sed -E 's#.*/([0-9]+)\]#\1#')"
# Folders and settings set owners, modes and answers again on every run (keys kept); the
# break-glass certificate can't be made here.
[ "$done_steps" -ge $((total - 3)) ] || { echo "only $done_steps of $total steps were already done"; exit 1; }
grep -q 'keys kept' "$out/second"
in_vm test ! -e /usr/bin/age || { echo "Debian's age was installed"; exit 1; }
in_vm grep -qx 'BACKUP_KEEP_WEEKS=8' /etc/cron.d/familyos || { echo "the added setting line in /etc/cron.d/familyos was dropped"; exit 1; }

log "4. the first backup restores"
in_vm bash -c 'cp /root/backup-key.txt /home/admin/key.txt && chown admin /home/admin/key.txt && chmod 600 /home/admin/key.txt'
dump="$(in_vm bash -c 'ls -t /var/backups/familyos/*.dump.age | head -n1')"
in_vm runuser -u admin -- env HOME=/home/admin AGE_IDENTITY_FILE=/home/admin/key.txt bash -c "cd /opt/familyos && scripts/restore-drill.sh $dump" 2>&1 | tail -n 5 | tee "$out/drill"
grep -q 'drill: ok' "$out/drill"

log "4b. a second key holder, who opens a backup alone; then the first is removed"
in_vm test "$(in_vm readlink -f /usr/local/bin/age)" = /usr/local/bin/age
familyos_here backup-key add Grandma /root/second-key.pub
both="$(newest_backup)"
if [ "$both" = "$dump" ]; then echo "adding a key made no backup"; exit 1; fi
opens /root/backup-key.txt "$both" || { echo "the first key doesn't open a backup made for both"; exit 1; }
opens /root/second-key.txt "$both" || { echo "the second key doesn't open a backup made for both"; exit 1; }
if opens /root/second-key.txt "$dump"; then echo "the second key opens a backup from before it was added"; exit 1; fi
# A private key given by mistake, and the older kind beside the new one: refused, and nothing changes.
keys_before="$(in_vm sha256sum /etc/familyos/backup-recipients.txt)"
if familyos_here backup-key add Mom /root/second-key.txt > "$out/private" 2>&1; then echo "it took a private key"; exit 1; fi
grep -q "That's the private key" "$out/private"
in_vm bash -c 'cd /root && own-computer/age-keygen -pq=false 2> /dev/null | own-computer/age-keygen -y -o old-kind.pub -'
if familyos_here backup-key add Mom /root/old-kind.pub > "$out/mixed" 2>&1; then echo "it took a second kind of key"; exit 1; fi
grep -q 'older kind of key' "$out/mixed"
[ "$keys_before" = "$(in_vm sha256sum /etc/familyos/backup-recipients.txt)" ] || { echo "a refused key changed the file"; exit 1; }
if in_vm grep -rl AGE-SECRET-KEY- /etc/familyos /var/log/familyos-setup.log /var/log/familyos-admin.log; then echo "a private key was written down"; exit 1; fi
familyos_here backup-key remove 1
if familyos_here backup-key remove Grandma > "$out/last" 2>&1; then echo "it removed the only key"; exit 1; fi
familyos_here backup-key > "$out/holders"
grep -q '1. Grandma' "$out/holders"
[ "$(in_vm stat -c '%U %a' /etc/familyos/backup-recipients.txt)" = "admin 644" ] || { echo "the key file's owner or mode is wrong"; exit 1; }

log "5. lego accepts the certificate script's options"
in_vm bash -c 'printf test-token-not-real > /etc/familyos/secrets/cf_dns_token'
in_vm env FAMILYOS_VERSION=sha-test FAMILYOS_ACME_SERVER=https://acme-staging-v02.api.letsencrypt.org/directory bash -c 'cd /src && bash scripts/break-glass-cert.sh' > "$out/cert" 2>&1 || true
tail -n 5 "$out/cert"
if grep -Eq 'flag provided but not defined|Incorrect Usage|No help topic' "$out/cert"; then echo "lego refused the options"; exit 1; fi
grep -Eqi 'acme|cloudflare|account|registration' "$out/cert"

log "setup test passed"
