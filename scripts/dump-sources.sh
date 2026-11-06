#!/usr/bin/env bash
# Collects every file under src/ into one Markdown file, each under a heading with its path.
# Usage: scripts/dump-sources.sh [output.md]   (default: sources.md in the repository root)

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
output="${1:-$root/sources.md}"

cd "$root"

if [[ ! -d src ]]; then
  echo "error: src/ not found in $root" >&2
  exit 1
fi

fence_language() {
  case "$1" in
    *.ts) echo "ts" ;;
    *.js) echo "js" ;;
    *.json) echo "json" ;;
    *.proto) echo "protobuf" ;;
    *.sh) echo "bash" ;;
    *) echo "" ;;
  esac
}

{
  echo "# Sources (src/)"
  echo

  find src -path src/generated -prune -o -type f -print0 | sort -z | while IFS= read -r -d '' file; do
    echo "## \`$file\`"
    echo
    echo "\`\`\`$(fence_language "$file")"
    cat "$file"

    # Keep the closing fence on its own line when the file has no trailing newline.
    [[ -n "$(tail -c 1 "$file")" ]] && echo

    echo "\`\`\`"
    echo
  done
} > "$output"

echo "wrote $output ($(find src -path src/generated -prune -o -type f -print | wc -l) files)"
