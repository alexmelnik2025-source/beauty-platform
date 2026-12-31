#!/usr/bin/env bash
# Verify the newest completed backup.sh dump in a disposable, offline PostgreSQL server.
set -euo pipefail

cd "$(dirname "$0")/.."
fail() {
  echo "Restore check FAILED: $1" >&2
  exit 1
}

# UTC timestamps sort chronologically. Never fall back from a broken latest dump.
export LC_ALL=C
file=
for candidate in backups/beauty-????????T??????Z.dump; do
  [[ $candidate =~ ^backups/beauty-[0-9]{8}T[0-9]{6}Z\.dump$ ]] || continue
  file=$candidate
done
[[ -n $file ]] || fail "no completed backup in backups/"
[[ -f $file && ! -L $file && -s $file ]] || fail "invalid or empty backup: $file"
echo "Checking $file"

# One snapshot for all three counts. This is the only access to the live service.
query="SELECT 'salons=' || (SELECT count(*) FROM public.location),
              'customers=' || (SELECT count(*) FROM public.customer),
              'appointments=' || (SELECT count(*) FROM public.appointment)"
# shellcheck disable=SC2016
source_counts=$(docker compose --env-file .env -f compose.production.yml exec -T postgres \
  sh -ec 'PGOPTIONS="-c default_transaction_read_only=on" psql -XAt -F " " -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$query" </dev/null) \
  || fail "cannot read source counts"

# No Compose volumes, credentials, network or host paths. Docker --rm also removes
# the anonymous data volume on failure. Only the dump enters via stdin.
# shellcheck disable=SC2016
restored_counts=$(docker run --rm --init -i --network none --user postgres postgres:17-alpine \
  sh -ec '
    initdb --auth-local=peer --auth-host=reject >/tmp/init.log 2>&1 || {
      echo "Cannot initialize temporary PostgreSQL" >&2
      exit 1
    }
    pg_ctl -o "-c listen_addresses=" -l /tmp/server.log -w start >/dev/null
    createdb restore_check
    # PostgreSQL error details can include customer data.
    pg_restore --exit-on-error --no-owner --no-privileges -d restore_check 2>/dev/null || {
      echo "pg_restore could not load the backup" >&2
      exit 1
    }
    psql -XAt -F " " -v ON_ERROR_STOP=1 -d restore_check -c "$1"
  ' sh "$query" < "$file") || fail "restore failed for $file"

echo "Source:   $source_counts"
echo "Restored: $restored_counts"
[[ -n $source_counts && $source_counts == "$restored_counts" ]] \
  || fail "count mismatch; check for changes since the backup"
echo "Restore check OK"
