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

  # isolate limits processes with RLIMIT_NPROC, which the kernel counts per UID across all containers
  # of the machine. Two runners with the same UIDs would use up each other's limit, and programs would
  # not start. So each start draws its own block of 1000 UIDs, out of two million blocks.
  # Skipped in a user namespace with fewer UIDs, where the count is separate anyway.
  if [ "$(awk '{ uids += $3 } END { print (uids >= 4294967295) }' /proc/self/uid_map)" = 1 ]; then
    random="$(od -An -N4 -tu4 /dev/urandom | tr -d ' ')"
    first_id=$((100000 + random % 2000000 * 1000))
    sed -i -e "s/^first_uid = .*/first_uid = $first_id/" -e "s/^first_gid = .*/first_gid = $first_id/" /usr/local/etc/isolate
    echo "entrypoint: boxes use UIDs from $first_id"
  fi
fi

exec bun run src/main.ts
