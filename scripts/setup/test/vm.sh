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

# Sets recipient, the backup key's public half; the key stays in /root/backup-key.txt.
make_backup_key() {
  log "a backup key, as the owner would make on their own computer"
  in_vm bash -c 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq age > /dev/null && age-keygen -o /root/backup-key.txt 2>&1' > "$out/key"
  # shellcheck disable=SC2034 # the script that sources this reads it
  recipient="$(sed -n 's/^Public key: //p' "$out/key")"
}

address_of() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }

# Well-formed, but no tunnel has it.
tunnel_token() {
  printf '{"a":"%s","t":"%s","s":"%s"}' "$(openssl rand -hex 16)" \
    "$(cat /proc/sys/kernel/random/uuid 2> /dev/null || uuidgen | tr '[:upper:]' '[:lower:]')" "$(openssl rand -base64 32)" | base64 | tr -d '\n'
}
