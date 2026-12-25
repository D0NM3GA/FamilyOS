# shellcheck shell=bash
# The setup screens shared by scripts/setup/install.sh, scripts/setup/doctor.sh and
# scripts/familyos: the header, one status line per step (spinner while it runs, then ✔ or ✖),
# a progress bar, the error report, and the questions (whiptail dialogs, or an answers file).
#
# Screen output goes to file descriptor 7 (the terminal as it was at ui_setup); everything a
# step runs goes to SETUP_LOG, so the screen stays one line per step and the log has the detail.
# NO_COLOR=1 turns colours off; without a terminal (CI) there's no spinner and no dialogs.

SETUP_LOG="${SETUP_LOG:-/var/log/familyos-setup.log}"
STEP_NO=0
STEP_TOTAL=0
STEP_LABEL=""
STEP_STARTED=0
SPINNER_PID=""

ui_setup() {
  exec 7>&1
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
    C_OK=$'\e[32m' C_ERR=$'\e[31m' C_WARN=$'\e[33m' C_RUN=$'\e[36m' C_DIM=$'\e[2m' C_B=$'\e[1m' C_0=$'\e[0m'
  else
    C_OK="" C_ERR="" C_WARN="" C_RUN="" C_DIM="" C_B="" C_0=""
  fi
  if [ "$(locale charmap 2> /dev/null)" = UTF-8 ]; then
    I_OK="✔" I_ERR="✖" I_WARN="!" I_TODO="·" I_INFO="i"
    SPIN=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏) BAR_FULL="█" BAR_EMPTY="░"
  else
    I_OK="ok" I_ERR="XX" I_WARN="!!" I_TODO="--" I_INFO="ii"
    # shellcheck disable=SC1003 # a backslash, not an escape
    SPIN=('|' '/' '-' '\') BAR_FULL="#" BAR_EMPTY="."
  fi
  INTERACTIVE=""
  [ -t 1 ] && [ -t 0 ] && [ -z "${FAMILYOS_SETUP_ANSWERS:-}" ] && INTERACTIVE=1
  trap ui_on_error ERR
  trap ui_on_exit EXIT
}

# A log only root can read: it can hold command output from steps that handle settings.
ui_log_open() {
  if [ ! -e "$SETUP_LOG" ]; then install -m 600 /dev/null "$SETUP_LOG"; fi
  echo "===== $(date -u +%FT%TZ) $*" >> "$SETUP_LOG"
}

ui_header() {
  printf '%s' "$C_RUN" >&7
  cat >&7 << 'EOF'
   _____               _ _        ___  ____
  |  ___|_ _ _ __ ___ (_) |_   _ / _ \/ ___|
  | |_ / _` | '_ ` _ \| | | | | | | | \___ \
  |  _| (_| | | | | | | | | |_| | |_| |___) |
  |_|  \__,_|_| |_| |_|_|_|\__, |\___/|____/
                           |___/
EOF
  printf '%s  %s%s\n' "$C_DIM" "$1" "$C_0" >&7
  [ -z "${2:-}" ] || printf '%s  Log: %s%s\n' "$C_DIM" "$2" "$C_0" >&7
  echo >&7
}

# has <grep options>: grep that reads all its input, so with pipefail a writer never sees a closed
# pipe (grep -q stops at the first match).
has() { grep "$@" > /dev/null; }

# cert_left <file> <n>: more than 1/n of the certificate's own lifetime is left. Not a number of days:
# Let's Encrypt's certificates go from 90 days to 64 in February 2027 and 45 in February 2028. lego
# renews with a third left.
cert_left() {
  local from to
  from="$(date -d "$(openssl x509 -startdate -noout -in "$1" 2> /dev/null | cut -d= -f2)" +%s 2> /dev/null)" || return 1
  to="$(date -d "$(openssl x509 -enddate -noout -in "$1" 2> /dev/null | cut -d= -f2)" +%s 2> /dev/null)" || return 1
  (((to - $(date +%s)) * $2 > to - from))
}

cert_end() { date -d "$(openssl x509 -enddate -noout -in "$1" | cut -d= -f2)" +%F; }

# cert_problem <file>: lego's reason for not getting a certificate, from its output, without the time
# and level in front. Nothing when it gave none.
cert_problem() { sed -n -E 's/^.* ERROR (Error )?error="(.*)"$/\2/p' "$1" | tail -n 1; }

# cert_advice <reason>: what to do about it, in one line.
cert_advice() {
  case "$1" in
    *invalidContact* | *"contact email"*) echo "Let's Encrypt doesn't accept the contact email. Use a real address (example.com doesn't count)." ;;
    *rateLimited* | *"too many certificates"* | *"too many failed"*) echo "Let's Encrypt has had too many tries for this name. Wait for the time it gives above, then run this again." ;;
    *propagation* | *"time limit exceeded"* | *"No TXT record"* | *"Incorrect TXT record"*) echo "The DNS company was slow to show the new record. Run this again in a few minutes." ;;
    *presenting* | *"credentials"* | *"access token"* | *"API token"* | *"nauthorized"* | *"uthentication"*) echo "The DNS company refused the token, or it can't change this domain. Make a new one and enter it." ;;
    *"no such host"* | *"connection refused"* | *"i/o timeout"* | *"network is unreachable"*) echo "This server couldn't reach Let's Encrypt or the DNS company. Check its internet connection and DNS, then run this again." ;;
    *) echo "The whole output is in the log." ;;
  esac
}

say() { printf '  %s\n' "$*" >&7; }
say_ok() { printf '  %s%s%s %s\n' "$C_OK" "$I_OK" "$C_0" "$*" >&7; }
say_warn() { printf '  %s%s%s %s\n' "$C_WARN" "$I_WARN" "$C_0" "$*" >&7; }
say_fail() { printf '  %s%s%s %s\n' "$C_ERR" "$I_ERR" "$C_0" "$*" >&7; }
say_info() { printf '  %s%s%s %s\n' "$C_DIM" "$I_INFO" "$C_0" "$*" >&7; }
say_dim() { printf '  %s%s%s\n' "$C_DIM" "$*" "$C_0" >&7; }
say_title() { printf '\n  %s%s%s\n' "$C_B" "$*" "$C_0" >&7; }

# Stops with an explanation, outside a step (a check that failed before anything ran).
die() {
  spinner_stop
  say_fail "$1"
  shift
  local line
  for line in "$@"; do say_dim "  $line"; done
  trap - ERR
  exit 1
}

elapsed() {
  local s=$((SECONDS - STEP_STARTED))
  printf '%d:%02d' $((s / 60)) $((s % 60))
}

spinner_start() {
  [ -n "$INTERACTIVE" ] || return 0
  (
    trap - ERR EXIT
    local i=0
    while :; do
      printf '\r  %s%s%s [%d/%d] %s  %s%s%s\e[K' "$C_RUN" "${SPIN[i]}" "$C_0" "$STEP_NO" "$STEP_TOTAL" \
        "$STEP_LABEL" "$C_DIM" "$(elapsed)" "$C_0" >&7
      i=$(((i + 1) % ${#SPIN[@]}))
      sleep 0.1
    done
  ) &
  SPINNER_PID=$!
}

spinner_stop() {
  [ -n "$SPINNER_PID" ] || return 0
  kill "$SPINNER_PID" 2> /dev/null || true
  wait "$SPINNER_PID" 2> /dev/null || true
  SPINNER_PID=""
  printf '\r\e[K' >&7
}

# step_start <label>: the numbered line for the next step, with a spinner until step_done.
step_start() {
  STEP_NO=$((STEP_NO + 1))
  STEP_LABEL="$1"
  STEP_STARTED=$SECONDS
  echo "----- step $STEP_NO/$STEP_TOTAL: $STEP_LABEL" >> "$SETUP_LOG"
  if [ -n "$INTERACTIVE" ]; then
    spinner_start
  else
    printf '  %s [%d/%d] %s ...\n' "$I_TODO" "$STEP_NO" "$STEP_TOTAL" "$STEP_LABEL" >&7
  fi
}

# step_done [note]: ✔ with the time it took, and a note (a version, a path) in place of the label.
step_done() {
  spinner_stop
  printf '  %s%s%s [%d/%d] %-44s %s%s%s\n' "$C_OK" "$I_OK" "$C_0" "$STEP_NO" "$STEP_TOTAL" \
    "${1:-$STEP_LABEL}" "$C_DIM" "$(elapsed)" "$C_0" >&7
}

# step_skip <note> [why]: the step had nothing to do: "already done" (a run after the first), or
# another reason such as "not chosen".
step_skip() {
  spinner_stop
  printf '  %s%s%s [%d/%d] %-44s %s%s%s\n' "$C_OK" "$I_OK" "$C_0" "$STEP_NO" "$STEP_TOTAL" \
    "$1" "$C_DIM" "${2:-already done}" "$C_0" >&7
}

# step_warn <note>: finished, with something for the owner to look at.
step_warn() {
  spinner_stop
  printf '  %s%s%s [%d/%d] %s\n' "$C_WARN" "$I_WARN" "$C_0" "$STEP_NO" "$STEP_TOTAL" "$1" >&7
}

# progress <done> <total> <text>: one line with a bar, redrawn in place (a terminal only).
progress() {
  [ -n "$INTERACTIVE" ] || return 0
  local done="$1" total="$2" text="$3" width=24 pct filled
  ((total > 0)) || total=1
  pct=$((done * 100 / total))
  ((pct <= 100)) || pct=100
  filled=$((pct * width / 100))
  local bar="" i
  for ((i = 0; i < width; i++)); do
    if ((i < filled)); then bar+="$BAR_FULL"; else bar+="$BAR_EMPTY"; fi
  done
  printf '\r  %s%s%s [%d/%d] %s  %s%s%s %3d%%  %s\e[K' "$C_RUN" "${SPIN[SECONDS % ${#SPIN[@]}]}" "$C_0" \
    "$STEP_NO" "$STEP_TOTAL" "$STEP_LABEL" "$C_RUN" "$bar" "$C_0" "$pct" "$text" >&7
}

# A command that fails stops everything here: which step, which command and line, and the end of
# the log. Each step checks what's already done first, so running the installer again after a
# fix carries on from the step that failed.
ui_on_error() {
  local code=$? line="${BASH_LINENO[0]}" cmd="$BASH_COMMAND"
  trap - ERR
  # Inside ( ) or $( ): the shell that ran it reports, once.
  ((BASH_SUBSHELL == 0)) || exit "$code"
  spinner_stop
  if ((STEP_NO > 0)); then
    printf '  %s%s [%d/%d] %s%s\n' "$C_ERR" "$I_ERR" "$STEP_NO" "$STEP_TOTAL" "$STEP_LABEL" "$C_0" >&7
  else
    printf '  %s%s Stopped%s\n' "$C_ERR" "$I_ERR" "$C_0" >&7
  fi
  say_dim "  Command: $cmd (line $line, exit code $code)"
  if [ -s "$SETUP_LOG" ]; then
    say_dim "  The end of $SETUP_LOG:"
    tail -n 10 "$SETUP_LOG" | sed 's/^/      /' >&7
  fi
  echo >&7
  say "Fix what it says, then run the same command again: finished steps are skipped."
  exit "$code"
}

ui_on_exit() {
  spinner_stop
}

# ---- Questions -------------------------------------------------------------------------------
# Each takes the name of a variable to set. With FAMILYOS_SETUP_ANSWERS (a file of NAME=value
# lines, read by install.sh before asking) or without a terminal, the variable's current value or
# the default is used, and a required one that's missing stops the run.

WT_TITLE="FamilyOS setup"
ASKED=0
# ASK_ONLY_MISSING=1: a question whose variable already holds an accepted value isn't asked.

# have_answer <var> [validator]
have_answer() {
  [ -n "${ASK_ONLY_MISSING:-}" ] && [ -n "${!1:-}" ] || return 1
  [ -z "${2:-}" ] || [ -z "$($2 "${!1}")" ]
}

# ask_text <var> <title> <text> [default] [validator]: a validator is a function that prints why a
# value is refused, or nothing.
ask_text() {
  local var="$1" title="$2" text="$3" default="${4:-}" check="${5:-}" value reason
  have_answer "$var" "$check" && return 0
  if [ -z "$INTERACTIVE" ]; then
    value="${!var:-$default}"
    if [ -n "$check" ]; then
      reason="$($check "$value")"
      [ -z "$reason" ] || die "$var: $reason" "Set it in the answers file."
    fi
    printf -v "$var" '%s' "$value"
    return 0
  fi
  value="${!var:-$default}"
  ASKED=$((ASKED + 1))
  while :; do
    value="$(whiptail --backtitle "$WT_TITLE" --title "$title" --inputbox "$text" 13 76 "$value" 3>&1 1>&2 2>&3)" \
      || die "Setup was cancelled. Nothing after this point was changed; run it again to carry on."
    reason=""
    [ -z "$check" ] || reason="$($check "$value")"
    [ -z "$reason" ] && break
    whiptail --backtitle "$WT_TITLE" --title "$title" --msgbox "$reason" 10 70
  done
  printf -v "$var" '%s' "$value"
}

# ask_secret: as ask_text, but what's typed isn't shown.
ask_secret() {
  local var="$1" title="$2" text="$3" check="${4:-}" value reason
  have_answer "$var" "$check" && return 0
  if [ -z "$INTERACTIVE" ]; then
    value="${!var:-}"
    if [ -n "$check" ]; then
      reason="$($check "$value")"
      [ -z "$reason" ] || die "$var: $reason" "Set it in the answers file."
    fi
    printf -v "$var" '%s' "$value"
    return 0
  fi
  ASKED=$((ASKED + 1))
  while :; do
    value="$(whiptail --backtitle "$WT_TITLE" --title "$title" --passwordbox "$text" 11 76 3>&1 1>&2 2>&3)" \
      || die "Setup was cancelled. Nothing after this point was changed; run it again to carry on."
    reason=""
    [ -z "$check" ] || reason="$($check "$value")"
    [ -z "$reason" ] && break
    whiptail --backtitle "$WT_TITLE" --title "$title" --msgbox "$reason" 10 70
  done
  printf -v "$var" '%s' "$value"
}

# ask_yesno <var> <title> <text> <default yes|no>: sets the variable to yes or no.
ask_yesno() {
  local var="$1" title="$2" text="$3" default="$4"
  have_answer "$var" && return 0
  if [ -z "$INTERACTIVE" ]; then
    printf -v "$var" '%s' "${!var:-$default}"
    return 0
  fi
  ASKED=$((ASKED + 1))
  local opts=()
  [ "${!var:-$default}" = no ] && opts=(--defaultno)
  if whiptail --backtitle "$WT_TITLE" --title "$title" "${opts[@]}" --yesno "$text" 14 76; then
    printf -v "$var" yes
  else
    printf -v "$var" no
  fi
}

# ask_menu <var> <title> <text> <default> <tag> <label> [<tag> <label> ...]
ask_menu() {
  local var="$1" title="$2" text="$3" default="$4" value
  shift 4
  have_answer "$var" && return 0
  if [ -z "$INTERACTIVE" ]; then
    printf -v "$var" '%s' "${!var:-$default}"
    return 0
  fi
  ASKED=$((ASKED + 1))
  value="$(whiptail --backtitle "$WT_TITLE" --title "$title" --default-item "${!var:-$default}" \
    --menu "$text" $((12 + $# / 2)) 76 $(($# / 2)) "$@" 3>&1 1>&2 2>&3)" \
    || die "Setup was cancelled. Nothing after this point was changed; run it again to carry on."
  printf -v "$var" '%s' "$value"
}

msgbox() {
  [ -n "$INTERACTIVE" ] && [ -z "${ASK_ONLY_MISSING:-}" ] || return 0
  whiptail --backtitle "$WT_TITLE" --title "$1" --msgbox "$2" "${3:-18}" 78
}

# ---- The settings file -----------------------------------------------------------------------
# familyos.env is read by Docker Compose: values in double quotes, a literal $ written as $$.

# get_setting <name> <file>: the value, with $$ turned back into $.
# newest_release <owner/repo>: the newest commit on main whose Container run finished, so its
# images are published. GitHub's API answers this without a sign-in (60 requests an hour per
# address); GH_TOKEN, when set, only raises that limit.
newest_release() {
  local auth=()
  [ -z "${GH_TOKEN:-}" ] || auth=(-H "Authorization: Bearer $GH_TOKEN")
  curl -fsS --retry 3 --max-time 30 -A FamilyOS -H "Accept: application/vnd.github+json" ${auth[@]+"${auth[@]}"} \
    "https://api.github.com/repos/$1/actions/workflows/container.yml/runs?branch=main&event=push&status=success&per_page=1" \
    | jq -r '.workflow_runs[0].head_sha // empty'
}

# old_check_needs_sign_in <commit>: true when that commit's scripts/deploy.sh is from before
# 2026-12-16, when it needed gh signed in to check the images, and gh isn't signed in for the
# owner. The installer no longer signs gh in. Needs as_owner and APP_DIR.
old_check_needs_sign_in() {
  ! as_owner git -C "$APP_DIR" grep -q -e '--signer-workflow' "$1" -- scripts/deploy.sh 2> /dev/null \
    && ! as_owner gh auth status --hostname github.com > /dev/null 2>&1
}

get_setting() {
  [ -r "$2" ] || return 0
  sed -n "s/^$1=//p" "$2" | tail -n1 | sed 's/^"\(.*\)"$/\1/; s/\$\$/$/g'
}

# set_setting <name> <value> <file>: replaces the line, or adds it. Refuses a value Compose would
# misread (a double quote, a backslash or a line break).
set_setting() {
  local name="$1" value="$2" file="$3"
  case "$value" in *'"'* | *\\* | *$'\n'*) die "$name can't contain a double quote, a backslash or a line break" ;; esac
  FAMILYOS_SET_VALUE="${value//\$/\$\$}" awk -v name="$name" '
    BEGIN { line = name "=\"" ENVIRON["FAMILYOS_SET_VALUE"] "\"" }
    index($0, name "=") == 1 { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$file" > "$file.new"
  cat "$file.new" > "$file"
  rm -f "$file.new"
}
