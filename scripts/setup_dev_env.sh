#!/usr/bin/env bash
# Create .venv-ha with Home Assistant + test dependencies (run again after requirements.txt changes).
#   scripts/setup_dev_env.sh            — python3.14 from PATH
#   PYTHON=/opt/homebrew/bin/python3.14 scripts/setup_dev_env.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${PYTHON:-python3.14}"
[ -d .venv-ha ] || "$PY" -m venv .venv-ha
# A virtualenv made by uv has no pip
.venv-ha/bin/python -m pip --version > /dev/null 2>&1 || .venv-ha/bin/python -m ensurepip
.venv-ha/bin/python -m pip install -U pip wheel
# HA + test dependencies with pinned versions
.venv-ha/bin/python -m pip install -r requirements.txt
# Check: modules the frontend queries via get_services must import
.venv-ha/bin/python -c "from homeassistant.helpers.service import _base_components; _base_components(); print('HA base components OK')"
echo "✅ .venv-ha is ready. Next: npm ci, then scripts/dev_ha.sh up"
