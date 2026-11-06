# syntax=docker/dockerfile:1
FROM oven/bun:1.3 AS deps
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3 AS runtime
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json tsconfig.json ./
COPY proto/ proto/
COPY src/ src/
USER bun
ENV RUNNER_HOST=0.0.0.0 \
    RUNNER_PORT=50051 \
    RUNNER_LOG_LEVEL=info
EXPOSE 50051
ENTRYPOINT ["bun", "run", "src/main.ts"]
