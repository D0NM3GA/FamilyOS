#!/usr/bin/env bash
# Phase 43: the nightly database backup on the home server (README "Running in production"), run
# by the host's cron as the owner, e.g.
#
#   15 3 * * *  /opt/familyos/scripts/backup-prod.sh >> /var/log/familyos-backup.log 2>&1
#
# A custom-format pg_dump through the running db container (no extra image, no second copy of the
# password), checked with pg_restore --list, kept BACKUP_KEEP_DAYS days (14). Files are 600 in 700
# folders. A dump is only usable with the same BETTER_AUTH_SECRET and INTEGRATION_ENCRYPTION_KEY:
# keep familyos.env in the password manager.
#
# Phase 61 (the owner's call: three copies, two places, one off site): the dump is encrypted with
# `age` to the public keys in BACKUP_AGE_RECIPIENTS (default /etc/familyos/backup-recipients.txt)
# and only the encrypted file is kept. The private key lives in the password manager, never on
# the server, so the server can make backups it can't read. No recipients: it stops, rather than
# quietly making a plain one. Then it's copied to BACKUP_NAS_DIR (a NAS share the owner mounts) and
# to BACKUP_RCLONE_REMOTE (an rclone remote, e.g. onedrive:Backups/app), each checked. It records
# how it went for the app's System card (Data & backups) and calls BACKUP_PING_URL when set,
# with /fail on the end when anything failed.
# BACKUP_NAS_NOT_A_MOUNT=1 skips the "is it mounted" check (a test on a machine without
# `mountpoint`, such as a Mac); never on the server.
#
# Phase 67c: besides the nightly copies (BACKUP_KEEP_DAYS), Sunday's is also kept in weekly/ for
# BACKUP_KEEP_WEEKS weeks (8) and the 1st of the month's in monthly/ for BACKUP_KEEP_MONTHS months
# (12), in each place, so corruption noticed after a fortnight still has a good copy.
# BACKUP_RCLONE_PRUNE=0 stops it deleting anything off site, for a remote whose credentials can
# only add files, with the provider's versioning or retention rules doing the tidying (README).
# After Phase 70: with it, nothing here deletes or overwrites anything off site (every name
# carries the time), so it works on a bucket with object lock on (README
# "Off-site copies the server can't remove").
#
# docs/design/backups.md, part 1: the whole dump is read back, not only its table of contents; the
# row counts come from the same database snapshot as the dump; and the NAS and the off-site copy
# each succeed or fail on their own. Exit codes: 0 everything worked, 3 the backup is on this server
# but a copy elsewhere failed (scripts/deploy.sh goes on with that), anything else no backup.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

dir="${BACKUP_DIR:-/var/backups/familyos}"
keep="${BACKUP_KEEP_DAYS:-14}"
keep_weekly_days="$(( ${BACKUP_KEEP_WEEKS:-8} * 7 ))"
keep_monthly_days="$(( ${BACKUP_KEEP_MONTHS:-12} * 31 ))"
# Which longer-kept folders tonight's copy also goes in (UTC, like the file names).
# BACKUP_TIERS ("weekly monthly") stands in for the date, for scripts/container-test.sh.
tiers=()
if [ -n "${BACKUP_TIERS:-}" ]; then
  for tier in $BACKUP_TIERS; do
    case "$tier" in weekly | monthly) tiers+=("$tier") ;; *) echo "BACKUP_TIERS takes weekly and monthly" >&2; exit 1 ;; esac
  done
else
  [ "$(date -u +%u)" = 7 ] && tiers+=(weekly)
  [ "$(date -u +%d)" = 01 ] && tiers+=(monthly)
fi
tier_days() { [ "$1" = weekly ] && echo "$keep_weekly_days" || echo "$keep_monthly_days"; }
recipients="${BACKUP_AGE_RECIPIENTS:-/etc/familyos/backup-recipients.txt}"
compose=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} -f docker-compose.prod.yml)
log() { echo "$(date -u +%FT%TZ) $*"; }

# How it went, for the System card. Fixed words and a size only.
heartbeat() { scripts/heartbeat.sh backup "$1" "$2"; }

ping() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  local url="${BACKUP_PING_URL%/}"
  [ "$1" = ok ] || url="$url/fail"
  curl -fsS -m 10 --retry 3 -o /dev/null "$url" || log "couldn't reach BACKUP_PING_URL"
}

step="starting"
finished=""
on_exit() {
  local status=$?
  [ -z "${tmp:-}" ] || rm -f "$tmp" "$tmp.age" "$tmp.counts" "$tmp.ask" "$tmp.answer"
  if [ "$status" -ne 0 ] && [ -z "$finished" ]; then
    heartbeat failed "Failed while $step"
    ping failed
  fi
}
trap on_exit EXIT

step="checking the encryption key"
command -v age > /dev/null || { echo "age isn't installed (README \"Nightly backups\")" >&2; exit 1; }
[ -s "$recipients" ] || { echo "No public key at $recipients: refusing to make a backup that isn't encrypted (README \"Nightly backups\")" >&2; exit 1; }
# Before the dump, not after: a damaged key, two kinds of key, or an age too old for them.
echo test | age -R "$recipients" > /dev/null || { echo "age can't encrypt to the keys in $recipients (sudo familyos check)" >&2; exit 1; }

mkdir -p "$dir" && chmod 700 "$dir"
# A plain dump from a run that was killed outright (power cut, SIGKILL) never outlives one night.
find "$dir" -maxdepth 1 -name '.familyos-*.tmp*' -delete
stamp="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
final="$dir/familyos-$stamp.dump.age"
counts="$final.counts"
tmp="$dir/.familyos-$stamp.dump.tmp"

step="dumping the database"
# One psql session holds a snapshot open: the counts are read in it and pg_dump uses it, so an edit
# made meanwhile can't make the two disagree. Named pipes, since bash 3.2 (a Mac) has no coproc.
mkfifo "$tmp.ask" "$tmp.answer"
"${compose[@]}" exec -T db psql -U familyos -d familyos -qAt -F ' ' -v ON_ERROR_STOP=1 < "$tmp.ask" > "$tmp.answer" &
session=$!
exec 3> "$tmp.ask" 4< "$tmp.answer"
# If psql couldn't start, writing to it is an error to stop on, not a signal that ends the script.
trap '' PIPE
{
  echo "SET idle_in_transaction_session_timeout = 0;"
  echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
  echo "SELECT 'snapshot', pg_export_snapshot();"
  # Phase 42.6: row counts of the family's own tables, which the restore drill
  # (scripts/restore-drill.sh) compares a restored copy with. Table names and numbers only.
  cat scripts/drill-tables.sql
  printf '%s\n' '\echo done'
} >&3
trap - PIPE
snapshot="" counted=""
: > "$tmp.counts"
while IFS= read -r -t 120 line <&4; do
  case "$line" in
    "snapshot "*) snapshot="${line#snapshot }" ;;
    done) counted=1; break ;;
    *) printf '%s\n' "$line" >> "$tmp.counts" ;;
  esac
done
if [ -z "$snapshot" ] || [ -z "$counted" ]; then
  echo "couldn't read the database" >&2
  exit 1
fi
"${compose[@]}" exec -T db pg_dump -U familyos -d familyos -Fc --snapshot="$snapshot" > "$tmp"
exec 3>&- 4<&-
wait "$session"
# Reads every table's data, not only the list at the start: --list passes a file cut in half.
step="reading the dump back"
"${compose[@]}" exec -T db pg_restore -f /dev/null < "$tmp"

step="encrypting it"
age -R "$recipients" -o "$tmp.age" "$tmp"
rm -f "$tmp"
# What age writes starts with its header; anything else is not an encrypted backup.
[ "$(head -c 21 "$tmp.age")" = "age-encryption.org/v1" ] || { echo "the encrypted file doesn't look like age's" >&2; exit 1; }
mv "$tmp.counts" "$counts"
mv "$tmp.age" "$final"
chmod 600 "$final" "$counts"

step="keeping it on this server"
# limit <seconds> <command>: a share whose NAS has stopped answering can hold a command for good.
# (No `timeout` on a Mac, where only tests run.)
limit() {
  local seconds="$1"
  shift
  if command -v timeout > /dev/null; then timeout -k 10 "$seconds" "$@"; else "$@"; fi
}
# Copies tonight's two files into a folder, under a name that isn't a backup's until they compare
# equal, so a copy cut short is never mistaken for one.
put_copies() {
  local file part
  for file in "$counts" "$final"; do
    part="$1/.$(basename "$file").part"
    if ! limit 1800 cp "$file" "$part" || ! limit 1800 cmp -s "$file" "$part"; then
      limit 60 rm -f "$part" || true
      echo "the copy in $1 failed or doesn't match" >&2
      return 1
    fi
    limit 60 mv "$part" "$1/$(basename "$file")"
  done
}
expire() { limit 600 find "$1" -maxdepth 1 \( -name 'familyos-*.dump' -o -name 'familyos-*.dump.age' -o -name 'familyos-*.counts' -o -name '.familyos-*.part' \) -mtime +"${2:-$keep}" -delete; }
# Tonight's copy (and its counts) into the longer-kept folders of one place, then each folder's
# own expiry. Folders that exist are expired every night, so a weekly copy goes on time.
keep_tiers() {
  local place="$1" tier
  for tier in ${tiers[@]+"${tiers[@]}"}; do
    mkdir -p "$place/$tier"
    put_copies "$place/$tier"
  done
  for tier in weekly monthly; do
    [ -d "$place/$tier" ] && expire "$place/$tier" "$(tier_days "$tier")"
  done
  return 0
}
expire "$dir"
# Tier folders are 700 like the nightly one (made under umask 077).
keep_tiers "$dir"
size="$(du -h "$final" | cut -f1)"
log "backed up $size (encrypted) to $final"

copy_to_nas() {
  # An unmounted share is an empty folder on the VM's own disk: copying there would look like a
  # backup on the NAS and isn't. (Permissions on a NAS share are the share's, not chmod's.)
  if [ -z "${BACKUP_NAS_NOT_A_MOUNT:-}" ] && ! limit 60 mountpoint -q "$BACKUP_NAS_DIR"; then
    echo "$BACKUP_NAS_DIR isn't mounted: the NAS copy was NOT made" >&2
    return 1
  fi
  limit 60 ls "$BACKUP_NAS_DIR" > /dev/null || { echo "$BACKUP_NAS_DIR doesn't answer: the NAS copy was NOT made" >&2; return 1; }
  put_copies "$BACKUP_NAS_DIR"
  expire "$BACKUP_NAS_DIR"
  keep_tiers "$BACKUP_NAS_DIR"
  log "copied to $BACKUP_NAS_DIR"
}

copy_off_site() {
  command -v rclone > /dev/null || { echo "rclone isn't installed (README \"Nightly backups\")" >&2; exit 1; }
  local remote tier existing
  remote="${BACKUP_RCLONE_REMOTE%/}"
  rclone copyto "$final" "$remote/$(basename "$final")"
  rclone copyto "$counts" "$remote/$(basename "$counts")"
  # Both files arrived whole (size and hash), or it's a failure.
  # --max-depth 1: rclone filters match at any depth, and tonight's copy may also be in weekly/ or
  # monthly/ here already, which aren't on the remote's top level.
  rclone check --one-way --max-depth 1 --include "familyos-$stamp.*" "$dir" "$remote"
  for tier in ${tiers[@]+"${tiers[@]}"}; do
    rclone copyto "$final" "$remote/$tier/$(basename "$final")"
    rclone copyto "$counts" "$remote/$tier/$(basename "$counts")"
    rclone check --one-way --max-depth 1 --include "familyos-$stamp.*" "$dir" "$remote/$tier"
  done
  if [ "${BACKUP_RCLONE_PRUNE:-1}" != 0 ]; then
    # One day more than find's -mtime, so both ends keep the same nights. The nightly prune stays
    # in the top folder (rclone filters match at any depth), and each longer-kept folder has its own.
    rclone delete --max-depth 1 --min-age "$((keep + 1))d" --include "familyos-*" "$remote"
    # Only folders that are there, so a real error (an expired sign-in, a refused delete) still fails it.
    existing="$(rclone lsf --dirs-only --max-depth 1 "$remote")"
    for tier in weekly monthly; do
      if grep -qx "$tier/" <<< "$existing"; then
        rclone delete --min-age "$(( $(tier_days "$tier") + 1 ))d" --include "familyos-*" "$remote/$tier"
      fi
    done
  fi
  log "copied to $remote"
}

# Each place on its own (docs/design/backups.md, R6): one that fails is reported at the end, and
# doesn't stop the next. The function runs in a subshell with -e, which `if` or `||` would turn off.
copies=("this server") missed=()
to_place() {
  local name="$1" status
  set +e
  (set -e; "$2")
  status=$?
  set -e
  if [ "$status" = 0 ]; then copies+=("$name"); else missed+=("$name"); log "the copy to $name FAILED"; fi
}
[ -z "${BACKUP_NAS_DIR:-}" ] || to_place "the NAS" copy_to_nas
[ -z "${BACKUP_RCLONE_REMOTE:-}" ] || to_place "off site" copy_off_site

finished=1
list() { local all; all="$(printf ', %s' "$@")"; echo "${all#, }"; }
detail="$size, kept on $(list "${copies[@]}")"
for tier in ${tiers[@]+"${tiers[@]}"}; do detail="$detail, $tier copy"; done
if [ "${#missed[@]}" -gt 0 ]; then
  heartbeat failed "$detail. NOT copied to: $(list "${missed[@]}")"
  ping failed
  exit 3
fi
heartbeat ok "$detail"
ping ok
