#!/usr/bin/env bash
# First launch on the server, after scripts/server-setup.sh and after you filled in SMTP in .env:
# builds the images, starts the database, applies the migrations, starts API and web, checks.
# Usage (as the app user, in the app folder): ./scripts/start.sh
set -euo pipefail

cd "$(dirname "$0")/.."

if grep -qE 'replace-|example\.invalid' .env; then
  echo "Fill in .env first — these lines still have example values:" >&2
  grep -nE 'replace-|example\.invalid' .env | sed -E 's/=.*/=…/' >&2
  exit 1
fi

exec ./scripts/update.sh --first-start
