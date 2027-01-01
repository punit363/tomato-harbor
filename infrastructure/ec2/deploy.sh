#!/usr/bin/env bash
set -euo pipefail
umask 077
scripts=$(cd "$(dirname "$0")" && pwd)
state="$HOME/tomato-harbor/deploy"

source "$scripts/fetch.sh"
source "$scripts/rollout.sh"

cd "$(cat "$state/root")"
exec 9>"$state/lock"
flock -n 9 || exit 0
[[ -f .env.compose && ! -L .env.compose && $(stat -c %a .env.compose) == 600 ]]
[[ ! -L "$override" ]]
if [[ -e "$override" && -z $(revision "$override") ]]; then
  echo "Unmanaged Compose override, refusing to replace it" >&2
  exit 1
fi

if [[ -f "$state/pending" ]]; then
  echo "Interrupted deployment. Recovering before checking for updates."
  restore
  exit 0
fi

case "${1:-poll}" in
  rollback)
    [[ -s "$state/previous" ]]
    touch "$state/paused"
    cp "$state/previous" "$state/pending"
    restore
    exit 0 ;;
  resume)
    rm -f "$state/paused" "$state/failed" ;;
  poll)
    [[ ! -e "$state/paused" ]] || exit 0 ;;
  *) exit 2 ;;
esac

run=$(latest_run)
read -r id attempt sha status conclusion <<< "$run"
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$id" =~ ^[0-9]+$ && "$attempt" =~ ^[0-9]+$ ]]
[[ "$status" == completed && "$conclusion" == success ]] || exit 0
[[ ! -f "$override" || $(revision "$override") != "$sha" ]] || exit 0
[[ ! -f "$state/failed" || $(cat "$state/failed") != "$sha" ]] || exit 0

trap 'rm -f "$state/image.tar.gz"' EXIT
fetch_image "$id" "$attempt" "$sha"
rollout "$sha"
cleanup_images
