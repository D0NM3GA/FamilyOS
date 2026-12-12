#!/usr/bin/env bash
# After Phase 70: start, update or roll back the server to one commit's published images (README
# "Start, update, roll back"), run as the owner from the checkout:
#
#   git fetch && git checkout <a commit on main>
#   scripts/deploy.sh             # the commit checked out
#   scripts/deploy.sh --check     # only look the images up and check their signed records
#
# For the app and migrate images tagged sha-<commit> it:
#   1. looks up the digest the registry holds for each tag;
#   2. checks each digest's signed build record (`gh attestation verify`): built by this
#      repository's owner, on main, from this very commit. Anything else stops it here;
#   3. backs up the database with scripts/backup-prod.sh (BACKUP_* settings pass through), when
#      one is running, so a migration that goes wrong has a copy from just before;
#   4. pins both digests in .env beside the compose file (the old one kept as .env.previous);
#   5. pulls, runs the migrations, and starts everything, waiting for the app to be healthy.
#
# A digest, not a tag, is what runs: re-running CI pushes a tag again, a digest never changes.
# Needs `gh` signed in (any account; nothing is written), and Docker's buildx plugin.
set -euo pipefail
cd "$(dirname "$0")/.."

check_only=""
target=""
for arg in "$@"; do
  case "$arg" in
    --check) check_only=1 ;;
    -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "unknown option $arg (scripts/deploy.sh --help)" >&2; exit 1 ;;
    *) [ -z "$target" ] || { echo "one commit at a time" >&2; exit 1; }; target="$arg" ;;
  esac
done

log() { echo "$(date -u +%FT%TZ) deploy: $*"; }
fail() { echo "$(date -u +%FT%TZ) deploy: STOPPED: $*" >&2; exit 1; }

command -v gh > /dev/null || fail "the GitHub CLI (gh) isn't installed: it checks the images' signed records"
docker buildx version > /dev/null 2>&1 || fail "Docker's buildx plugin isn't installed (it comes with Docker's own packages)"

# The commit: sha-<commit>, a full or short commit, or the checkout's own.
target="${target#sha-}"
commit="$(git rev-parse --verify --quiet "${target:-HEAD}^{commit}")" || fail "no commit $target in this checkout (git fetch first)"
tag="sha-$commit"
# Compose, the backup and break-glass scripts come from the checkout, so they and the images
# must be the same commit.
if [ -z "$check_only" ] && [ "$(git rev-parse HEAD)" != "$commit" ]; then
  fail "the checkout is on $(git rev-parse --short HEAD), not ${commit:0:12}: git checkout $commit first"
fi

# The registry name the compose file uses (FAMILYOS_IMAGE, else its default), so a fork that
# changed it there is read the same way here.
# shellcheck disable=SC2016 # the ${...} is the compose file's text, not this shell's
image="${FAMILYOS_IMAGE:-$(sed -n 's/.*\${FAMILYOS_IMAGE:-\([^}]*\)}.*/\1/p' docker-compose.prod.yml | head -n1)}"
[[ "$image" == ghcr.io/*/* ]] || fail "expected a ghcr.io/<owner>/<name> image, found '$image'"
owner="$(printf '%s' "$image" | cut -d/ -f2)"

# resolve <image>: the digest the registry holds for <image>:<tag>.
resolve() {
  local digest
  digest="$(docker buildx imagetools inspect "$1:$tag" --format '{{.Manifest.Digest}}')" || fail "no $1:$tag in the registry (is this commit on main, and did its Container run publish?)"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "the registry gave '$digest' for $1:$tag"
  printf '%s' "$digest"
}

# verify <image> <digest>: its signed build record says this owner's main built it from $commit.
verify() {
  local built
  built="$(gh attestation verify "oci://$1@$2" --owner "$owner" --source-ref refs/heads/main --format json \
    --jq '[.[].verificationResult.signature.certificate.sourceRepositoryDigest] | unique | join(" ")')" \
    || fail "$1@$2 has no valid signed build record from $owner on main"
  [ "$built" = "$commit" ] || fail "$1@$2 was built from '$built', not $commit"
}

log "looking up $tag"
app_digest="$(resolve "$image")"
migrate_digest="$(resolve "$image-migrate")"
log "app     $image@$app_digest"
log "migrate $image-migrate@$migrate_digest"
verify "$image" "$app_digest"
verify "$image-migrate" "$migrate_digest"
log "both signed records check out: built by $owner's Container workflow on main from $commit"
if [ -n "$check_only" ]; then
  log "--check: nothing changed"
  exit 0
fi

# .env alone says what runs: a pin left in this shell's environment would win over it.
unset FAMILYOS_VERSION FAMILYOS_APP_DIGEST FAMILYOS_MIGRATE_DIGEST
compose=(docker compose -f docker-compose.prod.yml)
# On a first start there's no .env yet, and compose refuses every command without a version.
[ -e .env ] || export FAMILYOS_VERSION="$tag"
running="$("${compose[@]}" ps --status running --services)" || fail "couldn't ask Docker what's running"
if grep -qx db <<< "$running"; then
  log "backing up the database before anything changes"
  scripts/backup-prod.sh || fail "the backup failed: nothing was changed"
else
  log "no database running (a first start): nothing to back up"
fi
unset FAMILYOS_VERSION

# Only these three lines change; anything else in .env stays.
[ ! -e .env ] || cp -p .env .env.previous
{
  grep -Ev '^FAMILYOS_(VERSION|APP_DIGEST|MIGRATE_DIGEST)=' .env 2> /dev/null || true
  echo "FAMILYOS_VERSION=$tag"
  echo "FAMILYOS_APP_DIGEST=$app_digest"
  echo "FAMILYOS_MIGRATE_DIGEST=$migrate_digest"
} > .env.new
mv .env.new .env
log "pinned $tag by digest in .env$([ -e .env.previous ] && echo " (the previous pins are in .env.previous)")"

on_error() {
  echo "$(date -u +%FT%TZ) deploy: STOPPED partway. .env now names $tag; what was running before is in .env.previous. README \"A migration failed\"." >&2
}
trap on_error ERR

log "pulling"
"${compose[@]}" pull --quiet migrate app
log "running the migrations"
"${compose[@]}" run --rm migrate
log "starting, and waiting for the app to be healthy"
"${compose[@]}" up -d --wait
trap - ERR
log "done: $tag is running ($image@$app_digest)"
