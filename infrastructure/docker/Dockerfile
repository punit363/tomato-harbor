FROM oven/bun:1.4.3-debian AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json bun.lock turbo.json ./
COPY apps ./apps
COPY packages ./packages
RUN bun install --frozen-lockfile
RUN bun run build --concurrency=1 \
    --filter=@tomato/gateway \
    --filter=@tomato/refund-agent \
    --filter=@tomato/trace-worker \
    --filter=@tomato/eval-worker \
    --filter=web

FROM oven/bun:1.4.3-debian
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=bun:bun /app /app
COPY --chown=bun:bun infrastructure/docker/healthcheck.ts infrastructure/docker/healthcheck.ts
USER bun
