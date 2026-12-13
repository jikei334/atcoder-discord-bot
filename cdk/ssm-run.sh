#!/bin/bash
# EC2 インスタンス上でローカルのシェルスクリプトを SSM 経由で実行し、完了まで待つ
#
# 使い方: ssm-run.sh [--skip-if-no-instance] [--timeout 秒] <スクリプト> [引数...]
#   --skip-if-no-instance  スタックにインスタンスがなければ何もせず正常終了する（初回デプロイ用）
#   --timeout              EC2 側の実行タイムアウト（既定: 600 秒）

set -euo pipefail

STACK_NAME="${STACK_NAME:-AtcoderBotStack}"
REGION="${AWS_DEFAULT_REGION:-${AWS_REGION:-ap-northeast-1}}"

SKIP_IF_NO_INSTANCE=false
TIMEOUT=600
while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-if-no-instance) SKIP_IF_NO_INSTANCE=true; shift ;;
    --timeout) TIMEOUT="$2"; shift 2 ;;
    *) break ;;
  esac
done

if [[ $# -lt 1 ]]; then
  echo "使い方: $0 [--skip-if-no-instance] [--timeout 秒] <スクリプト> [引数...]" >&2
  exit 2
fi
SCRIPT="$1"
shift

# CloudFormation からインスタンス ID を取得
INSTANCE_ID=$(aws cloudformation describe-stack-resources \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --query "StackResources[?ResourceType=='AWS::EC2::Instance'].PhysicalResourceId" \
  --output text 2>/dev/null || true)

if [[ -z "$INSTANCE_ID" || "$INSTANCE_ID" == "None" ]]; then
  if $SKIP_IF_NO_INSTANCE; then
    echo "インスタンスが見つかりません。初回デプロイとみなしてスキップします。"
    exit 0
  fi
  echo "❌ スタック ${STACK_NAME} にインスタンスが見つかりません。" >&2
  exit 1
fi

echo "Instance: $INSTANCE_ID"

# スクリプト本体と引数を Base64 で渡す（引数はコミット SHA などの英数字を想定）
# bash -s で stdin から読ませると、docker-compose exec/run がスクリプトの残りを stdin として
# 読み込んでしまい、後続の行が実行されずに正常終了する。一時ファイルに書き出してから実行する
REMOTE_SCRIPT=$(base64 -w0 < "$SCRIPT")
ARGS="$*"

TMPFILE=$(mktemp)
trap 'rm -f "$TMPFILE"' EXIT
cat > "$TMPFILE" << EOF
{
  "InstanceIds": ["$INSTANCE_ID"],
  "DocumentName": "AWS-RunShellScript",
  "TimeoutSeconds": 60,
  "Parameters": {
    "commands": ["f=\$(mktemp) && echo ${REMOTE_SCRIPT} | base64 -d > \"\$f\" && bash \"\$f\" ${ARGS} < /dev/null; rc=\$?; rm -f \"\$f\"; exit \$rc"],
    "executionTimeout": ["${TIMEOUT}"]
  }
}
EOF

COMMAND_ID=$(aws ssm send-command \
  --cli-input-json "file://$TMPFILE" \
  --region "$REGION" \
  --query "Command.CommandId" \
  --output text)

echo "実行中... (Command: $COMMAND_ID)"

# aws ssm wait は最大 100 秒で打ち切られるため、自前でポーリングする
DEADLINE=$(( $(date +%s) + TIMEOUT + 120 ))
while :; do
  STATUS=$(aws ssm get-command-invocation \
    --command-id "$COMMAND_ID" \
    --instance-id "$INSTANCE_ID" \
    --region "$REGION" \
    --query "Status" \
    --output text 2>/dev/null || echo "Pending")
  case "$STATUS" in
    Pending|InProgress|Delayed) ;;
    *) break ;;
  esac
  if (( $(date +%s) > DEADLINE )); then
    echo "❌ 完了を待てませんでした (Status: $STATUS)" >&2
    exit 1
  fi
  sleep 10
done

for STREAM in StandardOutputContent StandardErrorContent; do
  aws ssm get-command-invocation \
    --command-id "$COMMAND_ID" \
    --instance-id "$INSTANCE_ID" \
    --region "$REGION" \
    --query "$STREAM" \
    --output text
done

if [[ "$STATUS" != "Success" ]]; then
  echo "❌ 失敗しました (Status: $STATUS)" >&2
  exit 1
fi
