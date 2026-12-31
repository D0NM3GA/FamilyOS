# shellcheck shell=bash
# The backup's keys (docs/design/backups.md, part 2), shared by scripts/setup/install.sh,
# scripts/setup/doctor.sh and scripts/familyos, and by CI to install the same `age`.
#
# /etc/familyos/backup-recipients.txt holds one public key per key holder, in the format `age -R` reads:
# a line starting # directly above a key is its holder's name. Anyone holding one of the matching
# private keys can open a backup. There are two kinds of key, and age refuses to encrypt one file
# to both:
#   pq       age1pq1…, 1,959 characters: age 1.4's default, made to resist a future quantum computer
#   classic  age1…, 62 characters: what age made before
# No function here prints a key it refuses: it could be the private one.

# Debian 13 has age 1.2.1, which can't encrypt to a pq key. The checksums are of the release's
# tar.gz files; GitHub shows them on the release page. To move to a newer age, change all three
# lines together (README "Dependencies").
AGE_VERSION=1.4.0
AGE_SHA256_AMD64=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd
AGE_SHA256_ARM64=2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436

# age_ready [folder]: the age there is AGE_VERSION or newer.
age_ready() {
  local have
  have="$("${1:-/usr/local/bin}/age" --version 2> /dev/null | sed -n 's/^v\{0,1\}\([0-9][0-9.]*\).*/\1/p')"
  [ -n "$have" ] && [ "$(printf '%s\n%s\n' "$AGE_VERSION" "$have" | sort -V | head -n1)" = "$AGE_VERSION" ]
}

# install_age [folder]: age and age-keygen from the project's GitHub release, checked against the
# checksum above before anything is unpacked. /usr/local/bin comes before Debian's own age in PATH.
install_age() {
  local folder="${1:-/usr/local/bin}" arch sum work
  ! age_ready "$folder" || return 0
  arch="$(dpkg --print-architecture)"
  case "$arch" in
    amd64) sum="$AGE_SHA256_AMD64" ;;
    arm64) sum="$AGE_SHA256_ARM64" ;;
    *) echo "no pinned age for $arch" >&2; return 1 ;;
  esac
  work="$(mktemp -d)" || return 1
  if curl -fsSL --retry 3 --max-time 300 -o "$work/age.tar.gz" \
    "https://github.com/FiloSottile/age/releases/download/v$AGE_VERSION/age-v$AGE_VERSION-linux-$arch.tar.gz" \
    && echo "$sum  $work/age.tar.gz" | sha256sum -c - > /dev/null \
    && tar -xzf "$work/age.tar.gz" -C "$work" --no-same-owner age/age age/age-keygen \
    && mkdir -p "$folder" \
    && install -m 755 "$work/age/age" "$work/age/age-keygen" "$folder/" \
    && age_ready "$folder"; then
    rm -rf "$work"
    return 0
  fi
  rm -rf "$work"
  echo "couldn't install age $AGE_VERSION: the download failed or didn't match its checksum" >&2
  return 1
}

# backup_key_kind <key>: pq, classic, or nothing when it isn't a public key. The letters are the ones
# age's keys use (no 1, b, i or o after the prefix). age checks the key's own checksum later.
backup_key_kind() {
  local rest
  case "$1" in
    age1pq1*) rest="${1#age1pq1}"; [ ${#1} -eq 1959 ] || return 0 ;;
    age1*) rest="${1#age1}"; [ ${#1} -eq 62 ] || return 0 ;;
    *) return 0 ;;
  esac
  case "$rest" in *[!023456789acdefghjklmnpqrstuvwxyz]*) return 0 ;; esac
  case "$1" in age1pq1*) echo pq ;; *) echo classic ;; esac
}

# backup_key_short <key>: enough of it to tell keys apart by eye.
backup_key_short() { printf '%s...%s\n' "${1:0:16}" "${1: -8}"; }

# backup_keys_text <input>: the text of a file (input starting /), or the input itself with one key
# per line. Takes out what Windows adds: line ends, UTF-16's empty bytes and the mark at the start.
backup_keys_text() {
  local text
  case "$1" in
    /*) text="$(head -c 65536 "$1" 2> /dev/null | LC_ALL=C tr -d '\r\000\376\377')" ;;
    *) text="$(printf '%s' "$1" | tr -s ' \t\r' '\n')" ;;
  esac
  printf '%s\n' "${text#$'\xef\xbb\xbf'}"
}

# backup_keys_list <input>: one line per key, "<key> <holder>"; the holder is empty without a name.
backup_keys_list() {
  local line name=""
  while IFS= read -r line; do
    # Spaces around it.
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    case "$line" in
      "") name="" ;;
      "#"*) name="${line#\#}"; name="${name# }" ;;
      *) printf '%s %s\n' "$line" "$name"; name="" ;;
    esac
  done < <(backup_keys_text "$1")
}

# backup_keys_problem <input>: why these can't be the backup's keys, or nothing.
backup_keys_problem() {
  local key _ kind kinds="" seen=" " count=0
  if [ -z "$1" ]; then echo "Paste the public key (age1...), or the path of a file holding it."; return 0; fi
  case "$1" in
    /*) { [ -f "$1" ] && [ -r "$1" ]; } || { echo "There's no file at that path on this server."; return 0; } ;;
  esac
  case "$(backup_keys_text "$1")" in
    *AGE-SECRET-KEY-* | *age-secret-key-*)
      echo "That's the private key. It must never be on this server: delete it from here, and use the public key (age1...)."
      return 0
      ;;
  esac
  while read -r key _; do
    count=$((count + 1))
    kind="$(backup_key_kind "$key")"
    if [ -z "$kind" ]; then
      case "$key" in
        age1pq1*) echo "Key $count is ${#key} characters, or has one that doesn't belong. A key starting age1pq1 is one line of 1959: copy all of it, or give the path of a file." ;;
        age1*) echo "Key $count is ${#key} characters, or has one that doesn't belong. A key starting age1 is one line of 62, or of 1959 when it starts age1pq1." ;;
        *) echo "A public key starts age1 (age-keygen -y prints it). To use a file, give its whole path, starting /." ;;
      esac
      return 0
    fi
    case "$seen" in *" $key "*) echo "The same key is there twice."; return 0 ;; esac
    seen="$seen$key "
    case "$kinds" in "" | "$kind") kinds="$kind" ;; *) echo "These are two kinds of key (age1pq1... and the older age1...), and a backup can only be encrypted to one kind. Every key holder needs the same kind."; return 0 ;; esac
  done < <(backup_keys_list "$1")
  [ "$count" -gt 0 ] || echo "There's no public key in it (a line starting age1)."
}

# backup_keys_kind <input>: pq or classic, for keys backup_keys_problem accepts.
backup_keys_kind() {
  local key _
  read -r key _ < <(backup_keys_list "$1") || true
  backup_key_kind "${key:-}"
}

backup_keys_count() { backup_keys_list "$1" | wc -l | tr -d ' '; }

# backup_keys_earlier <file>: the lines about keys no longer used whose backups may still be kept.
backup_keys_earlier() {
  local line today
  today="$(date -u +%F)"
  while IFS= read -r line; do
    case "$line" in "#: until "*) [[ "${line:9:10}" < "$today" ]] || printf '%s\n' "$line" ;; esac
  done < <(cat "$1" 2> /dev/null || true)
}

# write_backup_keys <file> <owner> <list> [earlier lines]: list is backup_keys_list's output. age tries
# the new keys on a test word first, so the nightly backup never meets a file it can't use; the old
# file stays until then.
write_backup_keys() {
  local file="$1" owner="$2" list="$3" earlier="${4:-}" new key name
  new="$(mktemp "$file.XXXXXX")" || return 1
  {
    echo "# Who can open the backups: one public key each, with the holder's name above it."
    echo "# Change it with: sudo familyos backup-key"
    while read -r key name; do
      echo
      [ -z "$name" ] || printf '# %s\n' "$name"
      printf '%s\n' "$key"
    done <<< "$list"
    [ -z "$earlier" ] || printf '\n%s\n' "$earlier"
  } > "$new"
  if ! echo test | age -R "$new" > /dev/null; then
    rm -f "$new"
    return 1
  fi
  chown "$owner:$owner" "$new" && chmod 644 "$new" && mv "$new" "$file"
}
