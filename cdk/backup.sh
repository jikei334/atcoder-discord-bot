#!/bin/bash
# cdk deploy / アプリのデプロイ前に実行されるバックアップスクリプト
# バックアップ先: EC2内 /opt/atcoder-bot/backups/ (EBS上)

set -euo pipefail

DIR=$(cd "$(dirname "$0")" && pwd)

echo "=== バックアップ開始 ==="
bash "$DIR/ssm-run.sh" --skip-if-no-instance --timeout 300 "$DIR/remote/backup.sh"
