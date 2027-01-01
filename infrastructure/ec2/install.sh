#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
state="$HOME/tomato-harbor/deploy"

[[ $(whoami) == ubuntu && $(uname -m) == aarch64 ]]
root=$(sudo -n docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' tomato-harbor-web-1)
[[ "$root" == "$HOME/tomato-harbor/releases/"* && -f "$root/.env.compose" ]]
[[ ! -e "$root/compose.override.yml" && ! -e "$root/docker-compose.override.yml" ]]
[[ ! -e "$root/compose.override.yaml" ]] || grep -q '^# tomato-release ' "$root/compose.override.yaml"
for binary in curl jq sha256sum flock; do command -v "$binary" >/dev/null; done

mkdir -p "$state/bin"
exec 9>"$state/lock"
flock -n 9
printf '%s\n' "$root" > "$state/root"
install -m 700 deploy.sh rollout.sh fetch.sh layout.sh "$state/bin/"
sudo -n install -m 644 tomato-deploy.service tomato-deploy.timer /etc/systemd/system/
sudo -n systemctl daemon-reload
flock -u 9
sudo -n systemctl enable --now tomato-deploy.timer
sudo -n systemctl start tomato-deploy.service
