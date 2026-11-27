#!/usr/bin/env bash
# Restores a self-hosted OpenPencil Cloud from backup.sh's backups: puts back every object the
# bucket lacks, then restores a database dump into TARGET_DATABASE_URL, replacing what it holds.
# Run it with the Worker in maintenance (the Deploy workflow's "maintenance" input), then deploy
# again without it. See docs/openpencil-self-hosted/operations.md.
#
#   restore.sh latest          # the newest dump
#   restore.sh 2026-11-27T031500Z
#
# Environment: TARGET_DATABASE_URL, S3_ENDPOINT, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
# SOURCE_BUCKET (the bucket the server uses), BACKUP_BUCKET, optional PG_RESTORE.
set -euo pipefail
: "${TARGET_DATABASE_URL:?}" "${S3_ENDPOINT:?}" "${SOURCE_BUCKET:?}" "${BACKUP_BUCKET:?}"
which="${1:?Name a dump stamp, or latest}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
s3() { aws --endpoint-url "$S3_ENDPOINT" "$@"; }

if [[ "$which" == latest ]]; then
  name="$(s3 s3 ls "s3://$BACKUP_BUCKET/db/" | awk '{print $4}' | sort | tail -1)"
else
  name="$which.dump"
fi
[[ -n "$name" ]] || { echo "No dump found" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
s3 s3 cp --only-show-errors "s3://$BACKUP_BUCKET/db/$name" "$work/db.dump"

# Objects first: a restored row must never point at a file that is not there.
s3 s3 sync --only-show-errors "s3://$BACKUP_BUCKET/objects" "s3://$SOURCE_BUCKET"
"${PG_RESTORE:-pg_restore}" --clean --if-exists --no-owner --no-privileges --single-transaction \
  --dbname "$TARGET_DATABASE_URL" "$work/db.dump"
echo "restored db/$name and the bucket's objects"
