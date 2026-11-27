#!/usr/bin/env bash
# Backs up a self-hosted OpenPencil Cloud: a dump of its database and a copy of every object in its
# bucket, into a separate backup bucket. Objects are immutable (each revision, image, and room
# snapshot has its own key), so the copy only ever adds; database dumps older than
# RETENTION_DAYS are deleted. Prints no secrets.
#
# Environment: DATABASE_URL (direct connection), S3_ENDPOINT, AWS_ACCESS_KEY_ID,
# AWS_SECRET_ACCESS_KEY (keys that can read SOURCE_BUCKET and write BACKUP_BUCKET), SOURCE_BUCKET,
# BACKUP_BUCKET, optional RETENTION_DAYS (default 30) and PG_DUMP (default pg_dump).
set -euo pipefail
: "${DATABASE_URL:?}" "${S3_ENDPOINT:?}" "${SOURCE_BUCKET:?}" "${BACKUP_BUCKET:?}"
retention_days="${RETENTION_DAYS:-30}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
s3() { aws --endpoint-url "$S3_ENDPOINT" "$@"; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
stamp="$(date -u +%Y-%m-%dT%H%M%SZ)"

"${PG_DUMP:-pg_dump}" --format=custom --no-owner --no-privileges --file "$work/db.dump" "$DATABASE_URL"
s3 s3 cp --only-show-errors "$work/db.dump" "s3://$BACKUP_BUCKET/db/$stamp.dump"
echo "database: db/$stamp.dump ($(stat -c %s "$work/db.dump") bytes)"

# Everything the database can point at, files cleanup moved under deleted/ included.
s3 s3 sync --only-show-errors "s3://$SOURCE_BUCKET" "s3://$BACKUP_BUCKET/objects"
echo "objects: $(s3 s3 ls --recursive "s3://$BACKUP_BUCKET/objects/" | wc -l) in the backup"

cutoff="$(date -u -d "-$retention_days days" +%Y-%m-%dT%H%M%SZ)"
s3 s3 ls "s3://$BACKUP_BUCKET/db/" | awk '{print $4}' | while read -r name; do
  if [[ -n "$name" && "${name%.dump}" < "$cutoff" ]]; then
    s3 s3 rm --only-show-errors "s3://$BACKUP_BUCKET/db/$name"
    echo "expired: db/$name"
  fi
done
