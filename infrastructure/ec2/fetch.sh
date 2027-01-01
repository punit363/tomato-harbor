#!/usr/bin/env bash
# Only trust the build digest from the successful push workflow in the origin repository.
repository=punit363/tomato-harbor
api="https://api.github.com/repos/$repository"

github() {
  curl --fail --silent --show-error --max-time 25 --retry 1 "$api/$1"
}

latest_run() {
  github 'actions/workflows/pr-checks.yml/runs?event=push&branch=main&per_page=1' |
    jq -er --arg repo "$repository" '
      .workflow_runs[0] |
      select(.head_repository.full_name == $repo and .head_branch == "main"
        and .event == "push" and .path == ".github/workflows/pr-checks.yml") |
      [.id,.run_attempt,.head_sha,.status,(.conclusion // "pending")] | @tsv'
}

published_digest() {
  github "actions/runs/$1/attempts/$2/jobs" |
    jq -er '[.jobs[] | select(.conclusion == "success") | .name |
      capture("^EC2 image (?<hash>[0-9a-f]{64})$").hash] | select(length == 1) | .[0]'
}

fetch_image() {
  local run_id=$1 attempt=$2 sha=$3 digest
  local image="tomato-harbor-ci:$sha"
  local archive="$state/image.tar.gz"

  digest=$(published_digest "$run_id" "$attempt")
  [[ $(github commits/main | jq -er .sha) == "$sha" ]]

  if (( $(df -Pm "$state" | awk 'END {print $4}') < 4096 )); then
    echo "Less than 4 GiB free. Inspect Docker disk use before deploying." >&2
    return 1
  fi

  echo "Downloading $sha from verified main run $run_id"
  curl --fail --silent --show-error --location --proto '=https' --retry 2 \
    --max-time 300 --max-filesize 1610612736 -o "$archive" \
    "https://github.com/$repository/releases/download/ec2-latest/tomato-linux-arm64.tar.gz"
  echo "$digest  $archive" | sha256sum --check -
  engine load -i "$archive"
  rm -f "$archive"

  local expected actual layout
  layout=$(bash "$scripts/layout.sh")
  expected="linux/arm64 $sha $layout"
  actual=$(engine image inspect --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "io.tomato.layout"}}' "$image")

  if [[ "$actual" != "$expected" ]]; then
    echo "$sha" > "$state/failed"
    echo "Image platform, revision or Compose/Caddy/Prisma layout mismatch. Manual review required." >&2
    return 1
  fi

  # Do not activate a stale run if main moved while the image was downloading.
  [[ $(github commits/main | jq -er .sha) == "$sha" ]]
}
