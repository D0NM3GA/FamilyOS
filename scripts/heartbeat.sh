#!/usr/bin/env bash
# Records how one of the server's own jobs went, for Data & backups > System and the admins'
# reminder (lib/heartbeat-state.ts names the rows):
#
#   scripts/heartbeat.sh <name> ok|failed <detail>
#   scripts/heartbeat.sh <name> certificate <certificate file>
#
# An upsert into system_heartbeat through psql, in UTC as Prisma stores times. The detail is fixed
# words, a size or a date only: no names, no output of other programs. It never fails the job that
# calls it (no database yet on a first install, or one from before Phase 61 without the table).
#
# `certificate` judges the certificate, not the run that should have renewed it: lego renews with a
# third of its lifetime left, so under a quarter means every try for days has failed. One failed try
# with weeks to go tells nobody.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 0

name="${1:?usage: scripts/heartbeat.sh <name> ok|failed|certificate <detail>}" ok="${2:?}" detail="${3:-}"
if [ "$ok" = certificate ]; then
  # shellcheck source=scripts/setup/lib.sh
  . scripts/setup/lib.sh
  if [ ! -s "$detail" ]; then
    ok=failed detail="No certificate"
  else
    ends="$(cert_end "$detail")"
    if ! openssl x509 -checkend 0 -noout -in "$detail" > /dev/null; then
      ok=failed detail="Ran out $ends"
    elif cert_left "$detail" 4; then
      ok=ok detail="Good until $ends"
    else
      ok=failed detail="Not renewed, runs out $ends"
    fi
  fi
fi

compose=(docker compose ${COMPOSE_PROJECT:+-p "$COMPOSE_PROJECT"} -f docker-compose.prod.yml)
out="$("${compose[@]}" exec -T db psql -U familyos -d familyos -q -v ON_ERROR_STOP=1 -v name="$name" -v ok="$ok" -v detail="$detail" 2>&1 << 'SQL'
INSERT INTO system_heartbeat (name, "lastOkAt", "lastErrorAt", "lastError", detail, "updatedAt")
VALUES (:'name',
        CASE WHEN :'ok' = 'ok' THEN (now() AT TIME ZONE 'UTC') END,
        CASE WHEN :'ok' = 'ok' THEN NULL ELSE (now() AT TIME ZONE 'UTC') END,
        CASE WHEN :'ok' = 'ok' THEN NULL ELSE :'detail' END,
        CASE WHEN :'ok' = 'ok' THEN :'detail' END,
        (now() AT TIME ZONE 'UTC'))
ON CONFLICT (name) DO UPDATE SET
  "lastOkAt" = COALESCE(EXCLUDED."lastOkAt", system_heartbeat."lastOkAt"),
  "lastErrorAt" = COALESCE(EXCLUDED."lastErrorAt", system_heartbeat."lastErrorAt"),
  "lastError" = COALESCE(EXCLUDED."lastError", system_heartbeat."lastError"),
  detail = COALESCE(EXCLUDED.detail, system_heartbeat.detail),
  "updatedAt" = (now() AT TIME ZONE 'UTC');
SQL
)" || echo "$(date -u +%FT%TZ) couldn't record this run for the System card: $(printf '%s' "$out" | tail -n1)"
exit 0
