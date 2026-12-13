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
# enable しておかないと EC2 再起動後にサービスが起動しない
systemctl enable atcoder-bot
systemctl restart atcoder-bot

# サービスのコンテナが、今ビルドしたイメージで動いているか
# （再起動直後は古いコンテナがまだ動いていることがあるため、起動しているかだけでなくイメージ ID を比較する）
PROJECT=$(basename "$APP_DIR")
is_updated() {
  local svc="$1" cid want got running
  cid=$($COMPOSE ps -q "$svc" | head -n1)
  [[ -n "$cid" ]] || return 1
  want=$(docker image inspect -f '{{.Id}}' "${PROJECT}-${svc}") || return 1
  read -r got running < <(docker inspect -f '{{.Image}} {{.State.Running}}' "$cid") || return 1
  [[ "$got" == "$want" && "$running" == "true" ]]
}

# postgres のヘルスチェック待ちがあるため、bot と web が新しいイメージで起動するまで最大 3 分待つ
for i in $(seq 1 36); do
  if is_updated bot && is_updated web; then
    break
  fi
  if [[ $i -eq 36 ]]; then
    echo "❌ コンテナが新しいイメージで起動しませんでした" >&2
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
