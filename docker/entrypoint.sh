#!/bin/sh
# Prepares cgroup v2 for isolate --cg, then starts the Runner.
# Needs a privileged container with its own cgroup namespace (Docker's default on cgroup v2).
set -eu

cgroup=/sys/fs/cgroup

if [ "${RUNNER_SANDBOX:-isolate}" = "isolate" ]; then
  if [ ! -f "$cgroup/cgroup.controllers" ]; then
    echo "entrypoint: cgroup v2 is not mounted at $cgroup" >&2
    exit 1
  fi

  if ! grep -qw memory "$cgroup/cgroup.controllers"; then
    echo "entrypoint: memory controller is not available in $cgroup" >&2
    exit 1
  fi

  # A cgroup that hands controllers to its children cannot hold processes itself,
  # so the Runner moves into a leaf before the root delegates controllers.
  mkdir -p "$cgroup/runner" "$cgroup/isolate"

  echo $$ > "$cgroup/runner/cgroup.procs"

  echo "+memory" > "$cgroup/cgroup.subtree_control"
  echo "+memory" > "$cgroup/isolate/cgroup.subtree_control"

  mkdir -p /run/isolate/locks
fi

exec bun run src/main.ts
