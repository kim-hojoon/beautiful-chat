#!/usr/bin/env bash
# Keep this fork's `patched` branch on top of upstream and deploy it.
#
#   scripts/sync-upstream.sh --check    show how far upstream moved; change nothing
#   scripts/sync-upstream.sh            rebase, verify, push, deploy everywhere
#   scripts/sync-upstream.sh --deploy   deploy origin/patched only (no rebase)
#
# Branches: `main` mirrors upstream/main; `patched` = upstream/main + local
# commits and is the fork's default branch. Run on the orchestrator Mac.
# Each daemon runs the plugin from ~/paseo-plugins/beautiful-chat as a
# directory install, so `paseo plugin update` never touches it; this script
# is the update path.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
# Remote daemons that run this plugin. Override with BC_HOSTS="a b".
# Only our own machines by default. Someone else's machine (e.g. jina-imac)
# is updated only when asked: BC_HOSTS=jina-imac scripts/sync-upstream.sh --deploy
HOSTS="${BC_HOSTS:-Hojoon-Macbook-Tail malus101}"
# GitHub credentials from gh, never the macOS keychain helper (it can hang).
GIT_GH=(git -c credential.helper= -c 'credential.helper=!gh auth git-credential')
REMOTE_PATH='export PATH=/Applications/Paseo.app/Contents/Resources/bin:/opt/homebrew/bin:$HOME/.local/share/mise/shims:$HOME/.local/bin:$PATH'

mode="${1:-sync}"

ssh_host() {
  # malus101 is reachable directly only on the KAIST VPN; otherwise via MacBook.
  local host="$1"; shift
  if [ "$host" = malus101 ]; then
    if ssh -o BatchMode=yes -o ConnectTimeout=5 -o ClearAllForwardings=yes malus101 true 2>/dev/null; then
      ssh -o BatchMode=yes -o ClearAllForwardings=yes malus101 "$@"
    else
      ssh -o BatchMode=yes -o ClearAllForwardings=yes malus101-via-macbook "$@"
    fi
  else
    ssh -o BatchMode=yes "$host" "$@"
  fi
}

deploy() {
  echo "== local: reload"
  npm ci --include=dev --silent
  npm run -s typecheck
  paseo plugin reload beautiful-chat >/dev/null
  paseo plugin ls | awk '/beautiful-chat/{print "   ", $1, $2}'
  for host in $HOSTS; do
    echo "== $host"
    ssh_host "$host" "$REMOTE_PATH; set -e; cd ~/paseo-plugins/beautiful-chat
      if [ -n \"\$(git status --porcelain)\" ]; then git stash push -q -u -m sync-upstream-\$(date +%Y%m%d%H%M%S); echo '   stashed local edits'; fi
      git fetch -q origin && git checkout -q patched 2>/dev/null || git checkout -q -b patched origin/patched
      git reset -q --hard origin/patched
      npm ci --include=dev --silent && npm run -s typecheck
      paseo plugin reload beautiful-chat >/dev/null
      echo \"   \$(git log -1 --format='%h %s')\"
      paseo plugin ls | awk '/beautiful-chat/{print \"   \", \$1, \$2}'"
  done
}

git fetch -q upstream
git fetch -q origin
behind=$(git rev-list --count patched..upstream/main)
ours=$(git rev-list --count upstream/main..patched)
echo "upstream/main has $behind new commit(s); patched carries $ours local commit(s)."
if [ "$behind" -gt 0 ]; then git log --oneline patched..upstream/main | head -20; fi

case "$mode" in
  --check) exit 0 ;;
  --deploy) deploy; exit 0 ;;
  sync) ;;
  *) echo "usage: $0 [--check|--deploy]" >&2; exit 2 ;;
esac

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree has uncommitted changes; commit them first." >&2
  exit 1
fi
git checkout -q patched

if [ "$behind" -gt 0 ]; then
  tag="patched-before-$(date +%Y%m%d-%H%M%S)"
  git tag "$tag"
  echo "Saved the old patched as tag $tag (git reset --hard $tag to undo)."
  if ! git rebase upstream/main; then
    echo "Rebase stopped on a conflict. Resolve it, run 'git rebase --continue'," >&2
    echo "then run this script again. To give up: git rebase --abort." >&2
    exit 1
  fi
fi

npm ci --include=dev --silent
npm run -s typecheck
npm test --silent

"${GIT_GH[@]}" push -q --force-with-lease origin patched
"${GIT_GH[@]}" push -q origin upstream/main:refs/heads/main
echo "Pushed patched ($(git rev-parse --short HEAD)) and main to origin."

deploy
