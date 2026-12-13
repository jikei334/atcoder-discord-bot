#!/bin/bash
# EC2 上で実行されるアプリ更新スクリプト（ssm-run.sh 経由で実行）
# 引数: デプロイするコミット SHA（main 上のコミット）

set -euo pipefail

TARGET_SHA="$1"
APP_DIR=/opt/atcoder-bot
COMPOSE=/usr/local/bin/docker-compose
export HOME=/root

cd "$APP_DIR"

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [[ "$BRANCH" != "main" ]]; then
  echo "❌ ${APP_DIR} が main ブランチではありません（現在: ${BRANCH}）" >&2
  exit 1
fi

BEFORE_SHA=$(git rev-parse HEAD)
git fetch origin main
git merge --ff-only "$TARGET_SHA"
echo "=== ソース更新: ${BEFORE_SHA:0:7} -> ${TARGET_SHA:0:7} ==="

$COMPOSE build

# systemd が docker-compose up を管理しているので、サービスごと再起動して新しいイメージで起動し直す
systemctl restart atcoder-bot

# postgres のヘルスチェック待ちがあるため、bot と web が起動するまで最大 3 分待つ
for i in $(seq 1 36); do
  RUNNING=$($COMPOSE ps --status running --services)
  if grep -qx bot <<< "$RUNNING" && grep -qx web <<< "$RUNNING"; then
    break
  fi
  if [[ $i -eq 36 ]]; then
    echo "❌ コンテナが起動しませんでした" >&2
    $COMPOSE ps -a >&2
    journalctl -u atcoder-bot -n 50 --no-pager >&2
    exit 1
  fi
  sleep 5
done
$COMPOSE ps

# スラッシュコマンドの定義が変わったときだけ Discord に再登録する（レート制限対策）
if ! git diff --quiet "$BEFORE_SHA" "$TARGET_SHA" -- src/commands src/deploy.ts; then
  echo "=== スラッシュコマンドを再登録 ==="
  $COMPOSE run --rm bot node dist/deploy.js
fi

# 古いイメージでディスクが埋まらないように掃除する
docker image prune -f

echo "=== デプロイ完了: ${TARGET_SHA:0:7} ==="
