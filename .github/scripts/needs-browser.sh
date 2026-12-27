#!/usr/bin/env bash
# Prints browser=false when a pull request changes only documents and the apps' own unit tests.
# HEAD must be the merge commit of the pull request, with its first parent fetched.
set -euo pipefail

if [ "${GITHUB_EVENT_NAME:-}" = pull_request ]; then
  files="$(git diff --name-only --no-renames HEAD^1 HEAD)"
  if [ -n "$files" ] && ! grep -qvE '^docs/|^apps/(api|mobile-client|mobile-business)/test/' <<< "$files"; then
    echo browser=false
    exit 0
  fi
fi
echo browser=true
