#!/usr/bin/env bash
# The one-line installer for a fresh Debian 13 server (admin guide "The server"):
#
#   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/D0NM3GA/FamilyOS/main/install.sh)"
#
# It installs git and whiptail, clones the repository to /opt/familyos (FAMILYOS_DIR), and starts
# scripts/setup/install.sh from that clone, which asks its questions and does the rest. To read
# everything before it runs, clone the repository yourself and run scripts/setup/install.sh.
set -euo pipefail

repo="${FAMILYOS_REPO:-https://github.com/D0NM3GA/FamilyOS.git}"
dir="${FAMILYOS_DIR:-/opt/familyos}"

if [ "$(id -u)" != 0 ]; then
  echo "Run it as root: sudo bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/D0NM3GA/FamilyOS/main/install.sh)\"" >&2
  exit 1
fi
# shellcheck source=/dev/null
. /etc/os-release
if [ "${ID:-}" != debian ] || [ "${VERSION_ID:-}" != 13 ]; then
  echo "This is ${PRETTY_NAME:-an unknown system}; the installer needs Debian 13 (trixie)." >&2
  exit 1
fi

has() { grep "$@" > /dev/null; }
missing=()
for p in ca-certificates curl git whiptail; do
  dpkg-query -W -f='${Status}' "$p" 2> /dev/null | has 'install ok installed' || missing+=("$p")
done
if ((${#missing[@]})); then
  echo "Installing ${missing[*]} ..."
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${missing[@]}" > /dev/null
fi

if [ ! -d "$dir/.git" ]; then
  echo "Downloading the app's scripts to $dir ..."
  git clone --quiet "$repo" "$dir"
fi
# The questions read the keyboard, whichever way this script itself was started.
{ exec < /dev/tty; } 2> /dev/null || true
FAMILYOS_DIR="$dir" FAMILYOS_REPO="$repo" exec bash "$dir/scripts/setup/install.sh" "$@"
