#!/usr/bin/env bash
# Run at the Compose root on both the Linux builder and EC2. Ignore mtimes and modes.
set -euo pipefail

find compose.yaml infrastructure/caddy/Caddyfile packages/database/prisma packages/database/prisma.config.ts packages/database/scripts/migrate.ts -type f -print0 |
  LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
