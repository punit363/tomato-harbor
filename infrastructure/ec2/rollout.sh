#!/usr/bin/env bash
# The host owns the Compose topology, credentials and data. Only replace application images.
services=(gateway trace-worker eval-worker refund-agent judge-gateway web)
override=compose.override.yaml

engine() {
  sudo -n docker "$@"
}

compose() {
  engine compose --env-file .env.compose --profile judge -f compose.yaml -f "$1" "${@:2}"
}

revision() {
  awk '/^# tomato-release / {print $3}' "$1"
}

snapshot() {
  local service ref actual
  printf '# tomato-release bootstrap\nservices:\n'

  for service in "${services[@]}"; do
    ref=$(engine inspect -f '{{.Config.Image}}' "tomato-harbor-$service-1")
    actual=$(engine inspect -f '{{.Image}}' "tomato-harbor-$service-1")
    [[ "$ref" =~ ^[a-z0-9._/-]+:[a-zA-Z0-9._-]+$ ]]
    [[ $(engine image inspect -f '{{.Id}}' "$ref") == "$actual" ]]
    printf '  %s:\n    image: %s\n' "$service" "$ref"
  done
}

candidate() {
  local service
  printf '# tomato-release %s\nservices:\n' "$1"

  for service in "${services[@]}" migrate; do
    printf '  %s:\n    image: tomato-harbor-ci:%s\n' "$service" "$1"
  done
}

verify_https() {
  local host
  host=$(engine inspect -f '{{range .Config.Env}}{{println .}}{{end}}' tomato-harbor-caddy-1 |
    sed -n 's/^TOMATO_PUBLIC_HOST=//p')
  [[ "$host" =~ ^[A-Za-z0-9.-]+$ ]] || return 1

  local -a probe=(curl -fsS --max-time 12 --retry 2 --resolve "$host:443:127.0.0.1")
  "${probe[@]}" "https://$host/healthz" | jq -e '.service=="gateway" and .status=="ok"' >/dev/null || return 1
  [[ $("${probe[@]}" -o /dev/null -w '%{http_code}' "https://$host/") == 200 ]] || return 1
}

activate() {
  local file=$1
  compose "$file" config --quiet || return 1
  install -m 600 "$file" "$override.next" || return 1
  mv "$override.next" "$override" || return 1
  compose "$override" up --no-deps --no-build --wait --wait-timeout 150 -d "${services[@]}" || return 1
  verify_https || return 1
}

restore() {
  # Leave the journal in place on a failed restore, so the next timer tries again.
  echo "Restoring $(revision "$state/pending")"
  activate "$state/pending" || return 1
  mv "$state/pending" "$state/previous"
}

rollout() {
  local sha=$1
  candidate "$sha" > "$state/next"
  compose "$state/next" config --quiet

  if [[ -f "$override" ]]; then
    cp "$override" "$state/snapshot"
  else
    snapshot > "$state/snapshot"
  fi

  compose "$state/snapshot" config --quiet
  mv "$state/snapshot" "$state/pending"

  if ! activate "$state/next"; then
    echo "Deployment failed for $sha" >&2
    echo "$sha" > "$state/failed"
    restore
    return 1
  fi

  mv "$state/pending" "$state/previous"
  echo "Healthy release $sha"
}

cleanup_images() {
  local tag
  while read -r tag; do
    [[ "$tag" =~ ^tomato-harbor-ci:[0-9a-f]{40}$ ]] || continue
    if ! grep -Fq "$tag" "$override" "$state/previous"; then
      engine image rm "$tag" || echo "Kept $tag (in use)" >&2
    fi
  done < <(engine image ls tomato-harbor-ci --format '{{.Repository}}:{{.Tag}}')
}
