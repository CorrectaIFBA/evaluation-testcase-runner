#!/usr/bin/env bash
# Correcta Runner checks: codegen drift, typecheck, unit tests, gRPC smoke test.
# Usage: ./check.sh            (run from the repo root)
#        SMOKE_PORT=50999 ./check.sh
set -euo pipefail

SMOKE_PORT="${SMOKE_PORT:-50999}"
GENERATED_DIR="src/generated"
PROTO_DIR="proto"
PROTO_FILE="runner.proto"
SERVICE="correcta.runner.v1.Runner"

failures=0
pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; failures=$((failures + 1)); }
skip() { printf '  \033[33mSKIP\033[0m %s\n' "$1"; }
section() { printf '\n== %s\n' "$1"; }

# ---------------------------------------------------------------------------
section "1. Generated proto types are up to date"
# Snapshots src/generated, regenerates, and diffs. Works with or without git.
snapshot="$(mktemp -d)"
if [[ -d "$GENERATED_DIR" ]]; then
  cp -R "$GENERATED_DIR/." "$snapshot/"
else
  fail "$GENERATED_DIR does not exist"
fi
bun run proto:gen >/dev/null
if diff -r -q "$snapshot" "$GENERATED_DIR" >/dev/null; then
  pass "$GENERATED_DIR matches $PROTO_DIR/$PROTO_FILE"
else
  fail "$GENERATED_DIR was stale (now regenerated; review and commit):"
  diff -r -q "$snapshot" "$GENERATED_DIR" | sed 's/^/       /'
fi
rm -rf "$snapshot"

# If this is a git repo, also catch generated files that were never committed.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if [[ -n "$(git status --porcelain -- "$GENERATED_DIR")" ]]; then
    fail "$GENERATED_DIR has uncommitted changes:"
    git status --short -- "$GENERATED_DIR" | sed 's/^/       /'
  else
    pass "$GENERATED_DIR is committed"
  fi
else
  skip "not a git repository: commit check skipped"
fi

# Informational: how does the decoded request type the compilation_limits field?
limits_line="$(grep -rh "compilation_limits" "$GENERATED_DIR" --include='ExecuteRequest.ts' | tail -n1 || true)"
if [[ "$limits_line" == *null* ]]; then
  pass "ExecuteRequest__Output.compilation_limits includes null:$limits_line"
else
  fail "ExecuteRequest__Output.compilation_limits does not include null (check loader flags):$limits_line"
fi

# ---------------------------------------------------------------------------
section "2. Typecheck"
if bunx tsc --noEmit; then pass "tsc --noEmit"; else fail "tsc --noEmit"; fi

# ---------------------------------------------------------------------------
section "3. Tests"
if compgen -G "src/**/*.test.ts" >/dev/null || compgen -G "test/**/*.test.ts" >/dev/null \
   || [[ -n "$(find . -path ./node_modules -prune -o -name '*.test.ts' -print -quit)" ]]; then
  if bun test; then pass "bun test"; else fail "bun test"; fi
else
  skip "no *.test.ts files yet (add the Bun transport test)"
fi

# ---------------------------------------------------------------------------
section "4. gRPC smoke test against a live server (grpcurl)"
if ! command -v grpcurl >/dev/null; then
  skip "grpcurl not installed"
else
  server_log="$(mktemp)"
  RUNNER_HOST=127.0.0.1 RUNNER_PORT="$SMOKE_PORT" RUNNER_LOG_LEVEL=debug \
    bun src/main.ts >"$server_log" 2>&1 &
  server_pid=$!
  trap 'kill "$server_pid" 2>/dev/null || true; rm -f "$server_log"' EXIT

  # Wait up to 10s for the port to accept TCP connections.
  ready=0
  for _ in $(seq 1 50); do
    if (exec 3<>"/dev/tcp/127.0.0.1/$SMOKE_PORT") 2>/dev/null; then ready=1; break; fi
    sleep 0.2
  done

  if [[ $ready -eq 0 ]]; then
    fail "server did not start on port $SMOKE_PORT; log:"
    sed 's/^/       /' "$server_log"
  else
    # call <expected grpc code> <method> <json body> <label>
    call() {
      local expected="$1" method="$2" body="$3" label="$4" out
      out="$(grpcurl -plaintext -max-time 5 \
              -import-path "$PROTO_DIR" -proto "$PROTO_FILE" \
              -d "$body" "127.0.0.1:$SMOKE_PORT" "$SERVICE/$method" 2>&1 || true)"
      if grep -q "Code: $expected" <<<"$out"; then
        pass "$label -> $expected"
      else
        fail "$label: expected $expected, got:"
        sed 's/^/       /' <<<"$out"
      fi
    }

    valid_request='{
      "execution_id": "smoke-1",
      "language": "cpp",
      "source_code": "int main(){}",
      "test_cases": [{"testcase_id": "t1", "input": "", "time_limit_ms": 1000, "memory_limit_bytes": 67108864}],
      "compilation_limits": {"time_limit_ms": 10000, "memory_limit_bytes": 268435456},
      "max_output_bytes": 65536,
      "max_parallel_test_cases": 1
    }'

    # Server streaming over Bun's HTTP/2, end to end.
    call Unimplemented    Execute            "$valid_request"                        "Execute (valid, streaming)"
    # Validation runs before the engine.
    call InvalidArgument  Execute            '{"execution_id": ""}'                 "Execute (empty execution_id)"
    call InvalidArgument  Execute            '{"execution_id":"x","language":"cpp","source_code":"a"}' \
                                                                                   "Execute (no test cases)"
    call InvalidArgument  Execute            "$(sed 's/"t1"/"dup"/; s/}],/}, {"testcase_id":"dup"}],/' <<<"$valid_request")" \
                                                                                   "Execute (duplicate testcase_id)"
    # Gaps still expected to fail until validation is tightened:
    call InvalidArgument  Execute            "$(grep -v compilation_limits <<<"$valid_request")" \
                                                                                   "Execute (missing compilation_limits)"
    call InvalidArgument  Execute            "$(sed 's/"cpp"/"cobol-9000"/' <<<"$valid_request")" \
                                                                                   "Execute (unknown language)"
    # Unary RPCs.
    call Unimplemented    Cancel             '{"execution_id": "smoke-1"}'          "Cancel"
    call InvalidArgument  Cancel             '{"execution_id": ""}'                 "Cancel (empty execution_id)"
    call Unimplemented    GetExecutionStatus '{"execution_id": "smoke-1"}'          "GetExecutionStatus"

    # Graceful shutdown on SIGTERM.
    kill -TERM "$server_pid"
    exit_code=0
    stopped=0
    for _ in $(seq 1 75); do
      if ! kill -0 "$server_pid" 2>/dev/null; then stopped=1; break; fi
      sleep 0.2
    done
    if [[ $stopped -eq 1 ]]; then
      wait "$server_pid" || exit_code=$?
      sleep 0.2  # let any buffered output reach the log file
      if grep -q "event=server_stopped" "$server_log" && [[ $exit_code -eq 0 ]]; then
        pass "SIGTERM -> server_stopped, exit 0"
      else
        fail "SIGTERM: exit code $exit_code, server_stopped logged: $(grep -q 'event=server_stopped' "$server_log" && echo yes || echo no). Server log:"
        sed 's/^/       /' "$server_log"
      fi
    else
      fail "server still running 15s after SIGTERM. Server log:"
      sed 's/^/       /' "$server_log"
    fi
  fi
fi

# ---------------------------------------------------------------------------
section "Summary"
if [[ $failures -eq 0 ]]; then
  printf '\033[32mAll checks passed.\033[0m\n'
else
  printf '\033[31m%d check(s) failed.\033[0m\n' "$failures"
  exit 1
fi