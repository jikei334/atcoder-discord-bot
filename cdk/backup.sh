#!/bin/bash
# cdk deploy / アプリのデプロイ前に実行されるバックアップスクリプト
# バックアップ先: EC2内 /opt/atcoder-bot/postgres_data/backups/（データ用 EBS 上。インスタンスを作り直しても残る）

set -euo pipefail

DIR=$(cd "$(dirname "$0")" && pwd)

echo "=== バックアップ開始 ==="
bash "$DIR/ssm-run.sh" --skip-if-no-instance --timeout 300 "$DIR/remote/backup.sh"
