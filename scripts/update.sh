#!/usr/bin/env bash
# Update a running installation. start.sh uses the same steps without pulling code.
set -Eeuo pipefail

cd "$(dirname "$0")/.."
COMPOSE=(docker compose --env-file .env -f compose.production.yml)
PREVIOUS=(docker compose --project-directory "$PWD" --env-file .env -f -)
SNAPSHOT=backups/.update-compose.yml
UP=(up -d --no-deps --no-build --pull never --wait --wait-timeout 180 api web)

# Build replaces the Compose tags. Save the IDs of the actual containers, even
# when the last build failed and a tag already points at another image.
declare -A image tag
remember() {
  local service=$1 container details
  container="$("${PREVIOUS[@]}" ps -q "$service" < "$SNAPSHOT")"
  if [[ -z "$container" ]]; then
    echo "$service is not running. Use scripts/start.sh for a first launch." >&2
    exit 1
  fi
  details="$(docker inspect --format '{{.Image}} {{.Config.Image}}' "$container")"
  read -r "image[$service]" "tag[$service]" <<< "$details"
  [[ -n ${image[$service]} && -n ${tag[$service]} ]]
}

restore() {
  # Use the old service definitions, never rebuild or touch PostgreSQL.
  docker image tag "${image[api]}" "${tag[api]}" &&
    docker image tag "${image[web]}" "${tag[web]}" &&
    "${PREVIOUS[@]}" "${UP[@]}" < "$SNAPSHOT" &&
    ./scripts/check.sh
}

failed() {
  echo "Deployment failed during $step." >&2
  if [[ $step == migration ]]; then
    echo "Check the migration logs before retrying. No database restore was attempted." >&2
  fi
  if [[ $rollback == yes ]]; then
    echo "Restoring the previous API and web images..." >&2
    if restore; then
      echo "Previous version restored and checked." >&2
    else
      echo "Rollback failed or could not be verified. Check Docker logs and docs/DEPLOY.md before retrying." >&2
    fi
  elif [[ $mode == update && $step != cleanup ]]; then
    echo "The API and web containers have not been replaced." >&2
  fi
  exit 1
}

deploy() {
  local mode=$1 step='deployment lock' rollback=no free api web
  trap 'failed' ERR
  if ! flock -n 9; then
    echo "Another deployment is in progress. Wait for it to finish." >&2
    exit 1
  fi

  step='disk space check'
  free="$(df -Pk . | awk 'END {print $4}')"
  if [[ ! $free =~ ^[0-9]+$ || $free -lt 1048576 ]]; then
    echo "Disk space check failed. Free at least 1 GiB on the application disk and retry." >&2
    exit 1
  fi

  if [[ $mode == update ]]; then
    step='saving the running images'
    # A failed attempt can already have fast-forwarded Git. Keep the original
    # (unexpanded) service definitions across retries until the checks pass.
    if [[ ! -e $SNAPSHOT ]]; then
      mkdir -p -m 700 backups
      cp compose.production.yml "$SNAPSHOT.tmp"
      mv "$SNAPSHOT.tmp" "$SNAPSHOT"
    fi
    remember api
    remember web

    step='Git update'
    echo "Getting new code from Git (main)"
    git fetch --quiet origin main
    git merge --ff-only origin/main
    git log -1 --format='    %h %s (%cd)' --date=short
  else
    step='checking for an existing installation'
    api="$("${COMPOSE[@]}" ps -q api)"
    web="$("${COMPOSE[@]}" ps -q web)"
    if [[ -n $api && -n $web ]]; then
      echo "API and web already running. Use scripts/update.sh to update them."
      ./scripts/check.sh
      return
    fi
  fi

  step=build
  echo "Building API, web and migration images"
  "${COMPOSE[@]}" --profile maintenance build --quiet

  if [[ $mode == update ]]; then
    step=backup
    echo "Backing up the database before migrations"
    ./scripts/backup.sh
  else
    step='database launch'
    echo "Starting the database"
    "${COMPOSE[@]}" up -d --wait --wait-timeout 180 postgres
  fi

  step=migration
  echo "Applying migrations"
  "${COMPOSE[@]}" --profile maintenance run --rm --no-deps migrate

  step=launch
  echo "Starting API and web"
  if [[ $mode == update ]]; then rollback=yes; fi
  "${COMPOSE[@]}" "${UP[@]}"
  step=check
  ./scripts/check.sh
  if [[ $mode == update ]]; then
    rollback=no
    step=cleanup
    rm -f "$SNAPSHOT"
  fi
}

# Parse the whole function before Git can replace this script.
case "${1:-update}" in
  update|--first-start) deploy "${1:-update}" 9<. ;;
  *) echo "Usage: ./scripts/update.sh" >&2; exit 1 ;;
esac
