# shellcheck shell=bash
# The Debian 13 test machine shared by scripts/setup/test/run.sh and home.sh: a privileged container
# booted with systemd (Dockerfile beside this), with its own Docker inside. Set `name` before
# sourcing it from the repository's folder. KEEP=1 leaves the machine running afterwards.
: "${name:?set name before sourcing vm.sh}"
out="$(mktemp -d)"
log() { echo "== $*"; }
# test_cleanup: what the test itself started, if it defines it.
test_cleanup() { :; }
cleanup() {
  if [ -z "${KEEP:-}" ]; then
    test_cleanup
    docker rm -f "$name" > /dev/null 2>&1 || true
    docker volume rm -f "$name-docker" "$name-containerd" > /dev/null 2>&1 || true
  fi
  rm -rf "$out"
}
trap cleanup EXIT
in_vm() { docker exec -i -e GH_TOKEN "$name" "$@"; }

boot_vm() {
  log "building the Debian 13 test machine"
  docker build -q -t familyos-setup-test scripts/setup/test > /dev/null
  docker rm -f "$name" > /dev/null 2>&1 || true
  docker volume rm -f "$name-docker" "$name-containerd" > /dev/null 2>&1 || true
  # Docker inside keeps its images on volumes: overlay storage can't sit on the container's own.
  docker run -d --name "$name" --hostname familyos-test --privileged --cgroupns=private \
    --tmpfs /run --tmpfs /run/lock -v "$name-docker:/var/lib/docker" -v "$name-containerd:/var/lib/containerd" -v "$PWD:/src:ro" familyos-setup-test > /dev/null
  local state="" _
  for _ in $(seq 1 60); do
    state="$(docker exec "$name" systemctl is-system-running 2> /dev/null || true)"
    [ "$state" = running ] || [ "$state" = degraded ] && break
    sleep 1
  done
  log "systemd: $state"
}

# make_backup_key [age-keygen option]: sets recipient, the backup key's public half; the key stays in
# /root/backup-key.txt and a second person's in /root/second-key.txt, with their public halves in
# .pub files. age goes in a folder of its own, so the installer still has to install its own.
make_backup_key() {
  log "two backup keys, as their holders would make on their own computers"
  # shellcheck disable=SC2016 # expanded on the test machine
  in_vm bash -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl > /dev/null
    . /src/scripts/setup/backup-keys.sh && install_age /root/own-computer && cd /root || exit 1
    for who in backup second; do own-computer/age-keygen "$@" -o $who-key.txt 2> /dev/null && own-computer/age-keygen -y -o $who-key.pub $who-key.txt || exit 1; done' make-keys "$@"
  # shellcheck disable=SC2034 # the script that sources this reads it
  recipient="$(in_vm cat /root/backup-key.pub)"
}
# This checkout's familyos command, on the installed app (which is main's, without this change).
familyos_here() { in_vm env FAMILYOS_DIR=/opt/familyos NO_COLOR=1 bash /src/scripts/familyos "$@" < /dev/null; }
newest_backup() { in_vm bash -c 'ls -t /var/backups/familyos/*.dump.age | head -n1'; }
# opens <private key file> <backup>
# shellcheck disable=SC2016 # expanded on the test machine
opens() { in_vm bash -c '/root/own-computer/age -d -i "$1" "$2" 2> /dev/null | head -c 5 | grep -q PGDMP' opens "$1" "$2"; }

address_of() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }

# Well-formed, but no tunnel has it.
tunnel_token() {
  printf '{"a":"%s","t":"%s","s":"%s"}' "$(openssl rand -hex 16)" \
    "$(cat /proc/sys/kernel/random/uuid 2> /dev/null || uuidgen | tr '[:upper:]' '[:lower:]')" "$(openssl rand -base64 32)" | base64 | tr -d '\n'
}
