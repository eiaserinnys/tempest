#!/usr/bin/env bash
set -euo pipefail

NODE_BIN="${NODE_BIN:-/opt/node/24/bin}"
export PATH="$NODE_BIN:${PATH:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}"
ROOT="$(dirname "$(dirname "$(dirname "$(realpath "$0")")")")"

(
  cd "$ROOT"
  corepack pnpm install --frozen-lockfile
  corepack pnpm -r run build
)
