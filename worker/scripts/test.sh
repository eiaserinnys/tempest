#!/usr/bin/env bash
set -euo pipefail

if [ ! -d worker/.venv ]; then
  python3 -m venv worker/.venv
fi
worker/.venv/bin/python -m pip install -e 'worker[dev]'
worker/.venv/bin/python -m pytest worker/tests -q -c worker/pyproject.toml
