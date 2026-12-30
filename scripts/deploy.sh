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
#   2. checks each digest's signed build record: signed by this repository's Container workflow
#      (.github/workflows/container.yml) on a GitHub-hosted runner, on main, from this very
#      commit. Anything else stops it here;
#   3. backs up the database with scripts/backup-prod.sh (BACKUP_* settings pass through), when
#      one is running, so a migration that goes wrong has a copy from just before;
#   4. pins both digests in .env beside the compose file (the old one kept as .env.previous);
#   5. pulls, runs the migrations, stops the entrances ACCESS_MODE doesn't use, and starts
#      everything, waiting for the app to be healthy. scripts/stack-mode.sh reads ACCESS_MODE and
#      writes the entrance's lines to .env; settings it can't read stop the deploy before step 3.
#
# A digest, not a tag, is what runs: re-running CI pushes a tag again, a digest never changes.
# The records are public: they're read from GitHub's API without a sign-in and checked by
# `gh attestation verify --bundle`, which needs no sign-in either. GitHub allows 60 API requests
# an hour per address without one; a deploy makes 3. GH_TOKEN, when set, is sent to the API only.
# Needs gh 2.102 or newer (older ones matched --signer-workflow and --source-ref too loosely),
# curl, jq, and Docker's buildx plugin.
set -euo pipefail
cd "$(dirname "$0")/.."

check_only=""
target=""
for arg in "$@"; do
  case "$arg" in
    --check) check_only=1 ;;
    -h | --help) sed -n '2,24p' "$0"; exit 0 ;;
    -*) echo "unknown option $arg (scripts/deploy.sh --help)" >&2; exit 1 ;;
    *) [ -z "$target" ] || { echo "one commit at a time" >&2; exit 1; }; target="$arg" ;;
  esac
done

log() { echo "$(date -u +%FT%TZ) deploy: $*"; }
fail() { echo "$(date -u +%FT%TZ) deploy: STOPPED: $*" >&2; exit 1; }

gh_version="$(gh --version 2> /dev/null | sed -n 's/^gh version \([0-9.]*\).*/\1/p')"
if [ -z "$gh_version" ] || [ "$(printf '2.102.0\n%s\n' "$gh_version" | sort -V | head -n1)" != 2.102.0 ]; then
  fail "the GitHub CLI (gh) is ${gh_version:-missing}; 2.102 or newer checks the images' signed records"
fi
command -v curl > /dev/null || fail "curl isn't installed"
command -v jq > /dev/null || fail "jq isn't installed"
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

# api <path>: GET https://api.github.com/<path>. Public data; GH_TOKEN only raises the hourly limit.
api() {
  local auth=()
  [ -z "${GH_TOKEN:-}" ] || auth=(-H "Authorization: Bearer $GH_TOKEN")
  curl -fsS --retry 3 --max-time 30 -A FamilyOS -H "Accept: application/vnd.github+json" \
    ${auth[@]+"${auth[@]}"} "https://api.github.com/$1"
}
api_fail() { fail "GitHub's API didn't answer $1 (without a sign-in it allows 60 requests an hour per address; try again later)"; }

# The repository whose workflow must have signed the images: this checkout's origin on GitHub,
# spelled as GitHub spells it (the check compares names exactly).
origin="$(git config --get remote.origin.url || true)"
slug="$(printf '%s' "$origin" | sed -E 's#^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)##; s#\.git$##; s#/$##')"
[[ "$slug" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || fail "this checkout's origin ('$origin') isn't a GitHub repository"
repo="$(api "repos/$slug" | jq -r '.full_name // empty')" || api_fail "for $slug"
[ -n "$repo" ] || fail "GitHub has no repository $slug"
[ "$(printf '%s' "${repo%%/*}" | tr '[:upper:]' '[:lower:]')" = "$(printf '%s' "$owner" | tr '[:upper:]' '[:lower:]')" ] \
  || fail "the images ($image) and the checkout ($repo) belong to different owners"
signer="$repo/.github/workflows/container.yml"

# resolve <image>: the digest the registry holds for <image>:<tag>.
resolve() {
  local digest
  digest="$(docker buildx imagetools inspect "$1:$tag" --format '{{.Manifest.Digest}}')" || fail "no $1:$tag in the registry (is this commit on main, and did its Container run publish?)"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "the registry gave '$digest' for $1:$tag"
  printf '%s' "$digest"
}

# verify <image> <digest>: its signed build record says this repository's Container workflow
# built it on main from $commit. gh runs without GH_TOKEN, so the check is the same signed in or not.
verify() {
  local dir bundle built
  dir="$(mktemp -d)"
  bundle="$dir/bundle.jsonl" # gh reads a bundle file by its extension
  api "repos/$repo/attestations/$2" | jq -c '.attestations[].bundle' > "$bundle" || { rm -rf "$dir"; api_fail "for $1@$2's signed records"; }
  [ -s "$bundle" ] || { rm -rf "$dir"; fail "$1@$2 has no signed build record on GitHub"; }
  built="$(env -u GH_TOKEN -u GITHUB_TOKEN gh attestation verify "oci://$1@$2" --bundle "$bundle" \
    --repo "$repo" --signer-workflow "$signer" --source-ref refs/heads/main --deny-self-hosted-runners \
    --format json --jq '[.[].verificationResult.signature.certificate.sourceRepositoryDigest] | unique | join(" ")')" \
    || { rm -rf "$dir"; fail "$1@$2 has no valid signed build record from $signer on main"; }
  rm -rf "$dir"
  [ "$built" = "$commit" ] || fail "$1@$2 was built from '$built', not $commit"
}

log "looking up $tag"
app_digest="$(resolve "$image")"
migrate_digest="$(resolve "$image-migrate")"
log "app     $image@$app_digest"
log "migrate $image-migrate@$migrate_digest"
verify "$image" "$app_digest"
verify "$image-migrate" "$migrate_digest"
log "both signed records check out: built by $signer on main from $commit"
if [ -n "$check_only" ]; then
  log "--check: nothing changed"
  exit 0
fi

scripts/stack-mode.sh check || fail "the access settings need fixing first: nothing was changed"

# .env alone says what runs: a pin left in this shell's environment would win over it.
unset FAMILYOS_VERSION FAMILYOS_APP_DIGEST FAMILYOS_MIGRATE_DIGEST COMPOSE_PROFILES
compose=(docker compose -f docker-compose.prod.yml)
# On a first start there's no .env yet, and compose refuses every command without a version.
[ -e .env ] || export FAMILYOS_VERSION="$tag"
running="$("${compose[@]}" ps --status running --services)" || fail "couldn't ask Docker what's running"
if grep -qx db <<< "$running"; then
  log "backing up the database before anything changes"
  # 3: the backup is on this server but a copy elsewhere failed. That's enough to undo an update with,
  # and a NAS that's off shouldn't hold back a security fix.
  backed_up=0
  scripts/backup-prod.sh || backed_up=$?
  case "$backed_up" in
    0) ;;
    3) log "WARNING: the backup is on this server, but a copy to another place failed (named above). Going on" ;;
    *) fail "the backup failed: nothing was changed" ;;
  esac
else
  log "no database running (a first start): nothing to back up"
fi
unset FAMILYOS_VERSION

# Only these three lines and scripts/stack-mode.sh's change; anything else in .env stays.
[ ! -e .env ] || cp -p .env .env.previous
{
  grep -Ev '^FAMILYOS_(VERSION|APP_DIGEST|MIGRATE_DIGEST)=' .env 2> /dev/null || true
  echo "FAMILYOS_VERSION=$tag"
  echo "FAMILYOS_APP_DIGEST=$app_digest"
  echo "FAMILYOS_MIGRATE_DIGEST=$migrate_digest"
} > .env.new
mv .env.new .env
scripts/stack-mode.sh write
log "pinned $tag by digest in .env$([ -e .env.previous ] && echo " (the previous pins are in .env.previous)")"

on_error() {
  echo "$(date -u +%FT%TZ) deploy: STOPPED partway. .env now names $tag; what was running before is in .env.previous. README \"A migration failed\"." >&2
}
trap on_error ERR

log "pulling"
"${compose[@]}" pull --quiet migrate app
log "running the migrations"
"${compose[@]}" run --rm migrate
scripts/stack-mode.sh close
log "starting, and waiting for the app to be healthy"
"${compose[@]}" up -d --wait
trap - ERR
log "done: $tag is running ($image@$app_digest)"
# A server nobody has set up yet stays closed until there's a setup code. The code itself is never made
# here: this output usually goes to a log.
if scripts/setup-code.sh needed; then
  log "this app has no household yet: sudo familyos setup-code makes the code its setup page asks for"
fi
