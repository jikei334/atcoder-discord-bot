#!/bin/bash
# EC2 上で実行される PostgreSQL バックアップ（ssm-run.sh 経由で実行）
# バックアップ先: /opt/atcoder-bot/backups/ (EBS上)

set -euo pipefail
TIMESTAMP=$(date -u +%Y-%m-%d_%H-%M)
BACKUP_DIR=/opt/atcoder-bot/backups
BACKUP_FILE="${BACKUP_DIR}/atcoder_${TIMESTAMP}.sql.gz"
mkdir -p "$BACKUP_DIR"
PGPASS=$(grep '^POSTGRES_PASSWORD=' /opt/atcoder-bot/.env | cut -d= -f2-)
/usr/local/bin/docker-compose -f /opt/atcoder-bot/compose.yaml exec -T \
  -e PGPASSWORD="$PGPASS" \
  postgres pg_dump -U atcoder atcoder | gzip > "$BACKUP_FILE"
ls -lh "$BACKUP_FILE"
echo "=== バックアップ完了: $BACKUP_FILE ==="
