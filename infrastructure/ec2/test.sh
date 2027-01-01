#!/usr/bin/env bash
# Local component checks. All Docker, GitHub and HTTPS interactions are fixtures.
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
source "$scripts/rollout.sh"
source "$scripts/fetch.sh"

state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT
cd "$state"
sha=0123456789012345678901234567890123456789

engine() {
  case "$1:$3" in
    inspect:'{{.Config.Image}}') echo "initial:$4" ;;
    inspect:'{{.Image}}'|image:-f) echo 'sha256:fixture' ;;
    *) echo 'unexpected Docker call' >&2; return 1 ;;
  esac
}

compose() {
  if [[ $2 == config ]]; then return 0; fi
  [[ "$*" == "$override up --no-deps --no-build --wait --wait-timeout 150 -d gateway trace-worker eval-worker refund-agent judge-gateway web" ]] || exit 1
  revision "$1" >> "$state/attempts"
}

verify_https() {
  [[ ! -f fail || $(revision "$override") != "$sha" ]]
}

touch fail
if (rollout "$sha"); then exit 1; fi
[[ $(revision "$override") == bootstrap ]]
[[ $(cat attempts) == "$sha"$'\n'bootstrap ]]
[[ $(cat failed) == "$sha" && ! -e pending ]]
grep -q 'initial:tomato-harbor-web-1' "$override"

rm fail
rollout "$sha"
[[ $(revision "$override") == "$sha" && $(revision previous) == bootstrap ]]
[[ $(grep -c "image: tomato-harbor-ci:$sha" "$override") == 7 ]]
cp previous pending
restore
[[ ! -e pending && $(revision "$override") == bootstrap ]]

github() {
  printf '{"workflow_runs":[{"id":42,"run_attempt":1,"head_sha":"%s","status":"completed","conclusion":"success","event":"%s","head_branch":"main","path":".github/workflows/pr-checks.yml","head_repository":{"full_name":"%s"}}]}' "$sha" "$event" "$repo"
}

event=push
repo=punit363/tomato-harbor
[[ $(latest_run) == $'42\t1\t'"$sha"$'\tcompleted\tsuccess' ]]
event=pull_request
if latest_run; then exit 1; fi
event=push
repo=other/fork
if latest_run; then exit 1; fi
github() {
  [[ "$1" == actions/runs/42/attempts/2/jobs ]] || return 1
  printf '{"jobs":[{"name":"PR checks","conclusion":"success"},{"name":"EC2 image %s","conclusion":"%s"}]}' "$digest" "$result"
}

digest=$(printf '%064d' 1)
result=success
[[ $(published_digest 42 2) == "$digest" ]]
result=failure
if published_digest 42 2; then exit 1; fi
digest=bogus
result=success
if published_digest 42 2; then exit 1; fi
echo "Rollout, rollback, recovery, run selection and digest checks passed"
