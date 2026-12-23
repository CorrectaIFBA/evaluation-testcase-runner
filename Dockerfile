# syntax=docker/dockerfile:1
ARG BUN_IMAGE=oven/bun:1.3

FROM ${BUN_IMAGE} AS deps
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production

FROM ${BUN_IMAGE} AS runtime
# gcc and libc6-dev compile student C code. libcap2 and libseccomp2 are isolate's runtime libraries.
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc libc6-dev libcap2 libseccomp2 \
 && rm -rf /var/lib/apt/lists/*
# Prebuilt by scripts/build-isolate.sh in this base image; see vendor/isolate/SOURCE.
# --check-config fails the build if the binary does not load (e.g. base image moved to a new glibc).
COPY vendor/isolate/isolate /usr/local/bin/isolate
COPY docker/isolate.cf /usr/local/etc/isolate
RUN chmod 4755 /usr/local/bin/isolate \
 && install -d -m 0755 /var/local/lib/isolate \
 && isolate --check-config
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json tsconfig.json ./
COPY proto/ proto/
COPY src/ src/
COPY docker/entrypoint.sh /usr/local/bin/runner-entrypoint
# Root: the entrypoint configures cgroups and the sandbox mounts a tmpfs per box (CAP_SYS_ADMIN).
ENV RUNNER_HOST=0.0.0.0 \
    RUNNER_PORT=50051 \
    RUNNER_LOG_LEVEL=info \
    RUNNER_ISOLATE_PATH=/usr/local/bin/isolate
EXPOSE 50051
ENTRYPOINT ["runner-entrypoint"]
