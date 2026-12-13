# AtCoder Discord Bot

社内メンバーの AtCoder 参加を自己申告・集計し、ランキングを発表する Discord Bot。参加記録を確認・追加できる Web UI も付いている。
本番は AWS の EC2 1 台で動いていて、main にマージすると GitHub Actions で自動デプロイされる。

このファイルは、前の作業内容を覚えていない Claude Code が作業を引き継ぐためのもの。**作業を始める前に「現在の状態」と「開発の進め方」を必ず読むこと。**

---

## 現在の状態（v2.0 / 2026-12-13 時点）

- 機能はすべて実装済み・本番稼働中（`/help` `/register` `/report` `/ranking` `/setperiod` `/export` `/mypage`、週次ランキング、Web UI）
- CI/CD 稼働中：PR で CI、main へのマージで「バックアップ → EC2 へデプロイ」
- **Open の Issue は #28 のみ**：EC2 インスタンスが置き換えられたときに安全に復旧できない（後述の「既知の問題」を参照）
- タグ：`v1.0`（CI/CD 導入前、2026-12-06 時点で本番稼働していた状態）、`v2.0`（この時点）

---

## 技術スタック

| 用途 | 技術 |
|---|---|
| Bot | Node.js 22 + TypeScript、discord.js v14 |
| Web API | Express 5、Discord OAuth2 + JWT（cookie） |
| Web 画面 | React 19 + Vite（`web-frontend/`、Bootstrap） |
| DB | PostgreSQL 16（`pg`） |
| 定期実行 | node-cron |
| テスト | Vitest + supertest |
| コンテナ | Docker Compose（ローカルは Podman でも可） |
| インフラ | AWS CDK（EC2 + EBS + IAM、`cdk/`） |
| CI/CD | GitHub Actions（AWS への認証は OIDC） |

---

## プロセス構成

`compose.yaml` で 3 つのコンテナが動く。bot と web は同じイメージで、起動コマンドだけ違う。

| サービス | 起動 | 役割 |
|---|---|---|
| `postgres` | `postgres:16-alpine` | データは `./postgres_data/pgdata` に保存 |
| `bot` | `node dist/index.js` | Discord Bot・週次ランキング。起動時に DB のテーブルを作成・更新する（`initDb`） |
| `web` | `node dist/web/server.js` | Web UI と API（ポート 3000）。`dist/web/public` にフロントのビルド結果を配置 |

**DB のスキーマ変更は `src/data/db.ts` の `initDb()` に書く**（マイグレーションの仕組みはない）。既存テーブルへの列追加は `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` を使う。`initDb` は bot の起動時にだけ実行される。

---

## ディレクトリ構成

```
src/
├── index.ts              # Bot のエントリポイント（commands/ を動的に読み込み、customId でルーティング）
├── deploy.ts             # スラッシュコマンドを Discord に登録（npm run deploy / node dist/deploy.js）
├── commands/             # 1 ファイル = 1 スラッシュコマンド（data と execute を export）
│   ├── help.ts / register.ts / report.ts / ranking.ts / export.ts / setperiod.ts / mypage.ts
├── tasks/weeklyRanking.ts  # 週次ランキング自動投稿
├── api/atcoder.ts        # kenkoooo（AtCoder Problems）と atcoder.jp からのデータ取得
├── data/db.ts            # pg Pool と initDb（テーブル定義）
├── data/store.ts         # DB の読み書き
├── lib/ranking.ts        # ランキング集計（dense ranking、上位3位+自分）
├── lib/discord.ts        # サーバーのニックネーム・アバターの取得
└── web/                  # Web UI のバックエンド
    ├── app.ts            # Express アプリ（テストから import できるよう listen と分離）
    ├── server.ts         # listen のみ
    ├── middleware/auth.ts  # JWT cookie の検証
    └── routes/           # auth（Discord OAuth2）, reports（自分の記録の CRUD）, contests
web-frontend/             # React（/ ログイン、/dashboard 記録の一覧・追加・削除）
test/                     # src/ と同じ構成のテスト（tsconfig も test/ に別途ある）
cdk/                      # AWS インフラとデプロイ用スクリプト（後述）
.github/workflows/        # ci.yml, deploy.yml
```

---

## 機能仕様

### コマンド共通
- `index.ts` が `customId` の先頭（`report:toggle:A` なら `report`）でコマンドに振り分ける。ボタン・セレクト・モーダルもコマンドの `execute` に届く
- 途中の状態（選択中の問題など）は各コマンドファイル内の `Map`（メモリ）に持つ。Bot を再起動すると消える
- エラー時は必ずエフェメラル（本人にだけ見える）で返す
- **AtCoder ID は他のメンバーに見せない**（投稿・ランキング・CSV に出さない）

### `/register <atcoder_id>`
- AtCoder ID を登録する（任意）。返答は常にエフェメラル。上書き確認なし、実在確認なし

### `/report [画像]`
1. コンテスト選択（セレクトメニュー、最大 25 件）
   - 対象は過去 2 週間〜今後 1 週間（30 日を超える常設コンテストは除外）
   - 終了済みを新しい順、その後に開催中・開催予定
   - **AtCoder Daily Training（ADT）は「AtCoder Daily Training」の 1 項目にまとめ**、選ぶと 2 段目で直近 25 回から選ぶ（ADT は数が多く、まとめないと他のコンテストが押し出される）
2. 解いた問題をトグルボタンで選択（コンテストの問題数に合わせて動的に生成。`/register` 済みなら AC 済み問題を自動チェック）
3. 「感想を入力」（モーダル。送信まで行う）または「送信」
4. チャンネルに Embed で投稿（名前・アイコンはサーバーのニックネーム・アバター）
- 任意の「画像」欄で GIF などの画像を 1 枚添付できる（`image/*`、10MB まで）。Bot が投稿に添付し直す
- 同じコンテストへの再報告は上書きで、**元の投稿を書き換える**（投稿は増えない）
- 投稿には「✏️ 修正」ボタンが付く。本人だけが押せて、エフェメラルの編集画面（現在の内容が初期値）から修正すると元の投稿が書き換わる。修正では画像はそのまま残る
- 投稿のチャンネル ID・メッセージ ID を `reports` に保存している。書き換えに失敗したら（投稿が削除済みなど）新しく投稿する

### `/ranking`
- 集計期間（`/setperiod` の開始日〜現在、未設定なら全期間）の参加回数ランキングをエフェメラルで表示
- 3 セクション：アルゴリズム全体（ABC+ARC+AGC+AWC+Other）、ABC のみ、ヒューリスティック（AHC-Short+AHC-Long）
- 各セクション：上位 3 位（同率は同順位の dense ranking）+ 自分（4 位以下なら追加）、種別内訳つき
- 期間の判定は報告日ではなく **コンテストの開始日（JST）** で行う

### `/setperiod`（管理者専用）
- 「管理者」という名前のロールを持つ人だけ実行可能。すべてエフェメラル
- 年・月はセレクトメニュー、日はモーダルで入力（セレクトの選択肢数の制約のため）

### `/export`
- 参加データを CSV（BOM 付き UTF-8）で返す。Discord 名と種別ごとの参加数・合計。AtCoder ID は含めない

### `/mypage`
- Web UI へのリンクボタンを返す（`WEB_BASE_URL`）

### 週次ランキング自動投稿（`src/tasks/weeklyRanking.ts`）
- 毎週月曜 9:00 JST、`RANKING_CHANNEL_ID` のチャンネルに 1 行投稿し、そのスレッドにランキングを掲載
- 集計期間は直前の月曜〜日曜（JST、コンテスト開始日で判定）、上位 3 位のみ。参加者 0 人ならスキップ

### Web UI
- Discord OAuth2（`identify` スコープ）でログイン → 自分の報告の一覧・追加・削除
- 主な用途は、`/report` の候補に出ない過去のコンテストの手入力（コンテスト ID の補完あり。不明なら `manual-<uuid>`）
- **Web UI での変更は Discord の投稿に反映しない**（意図的）。また `identify` ではサーバーのニックネームが取れないため、Web から追加した報告の名前はアカウントの表示名になる

### コンテスト種別（`contestType`）
`ABC` / `ARC` / `AGC` / `AHC-Short` / `AHC-Long` / `AWC` / `Other`（ID の接頭辞で判定。AHC は `duration_second < 86400` なら Short。ADT は `Other`）

---

## データ（PostgreSQL）

| テーブル | 内容 |
|---|---|
| `users` | `discord_user_id`（PK）, `atcoder_id`, `discord_display_name` |
| `reports` | `id`（uuid）, `discord_user_id`, `discord_display_name`, `contest_id`, `contest_name`, `contest_type`, `contest_start_date`（YYYY-MM-DD, JST）, `solved_problems`（TEXT[]）, `comment`, `reported_at`, `channel_id`, `message_id`。`UNIQUE(discord_user_id, contest_id)` |
| `config` | key-value（`periodStartDate`） |

- ランキング・CSV に出る名前は、各ユーザーの **最新の報告** に保存された表示名
- `channel_id` / `message_id` は Discord に投稿した報告だけ入る（Web から追加した報告や v2.0 以前の報告は NULL）

---

## AtCoder のデータ取得（`src/api/atcoder.ts`）

公式 API はないので AtCoder Problems（kenkoooo）を使い、足りない分を atcoder.jp の HTML から補う。取得結果はメモリに 10 分キャッシュする。

| データ | 取得元 |
|---|---|
| コンテスト一覧 | kenkoooo `contests.json` + atcoder.jp のコンテスト一覧・AWC アーカイブ（kenkoooo への反映が遅いコンテスト用。重複時は kenkoooo 優先） |
| 問題一覧 | kenkoooo `contest-problem.json`、なければ atcoder.jp のタスクページ |
| 提出（AC 判定） | kenkoooo `v3/user/submissions?user=…&from_second=<コンテスト開始>` |

- 問題ラベルは通常、問題 ID の末尾（`abc400_a` → `A`、Ex 問題も `H`）
- **ADT や一部の古い ABC は他のコンテストの問題を使い回している**（ADT の A 問題が `abc408_a` など）。問題 ID がそのコンテスト ID で始まらない場合は `problem_index` を使う。AC 判定も同じ対応表で変換する

---

## 環境変数（`.env`、テンプレートは `.env.example`）

| 変数 | 用途 |
|---|---|
| `DISCORD_TOKEN` / `CLIENT_ID` / `GUILD_ID` | Bot とコマンド登録 |
| `CLIENT_SECRET` | Web UI の Discord OAuth2 |
| `RANKING_CHANNEL_ID` | 週次ランキングの投稿先 |
| `POSTGRES_PASSWORD` / `DATABASE_URL` | DB（compose 内では host が `postgres`、ローカル開発では `localhost`） |
| `WEB_BASE_URL` | Web UI の URL（OAuth2 のリダイレクト先にも使う。Discord Developer Portal 側の Redirect URL と一致させる） |
| `SESSION_SECRET` | JWT の署名鍵 |
| `WEB_PORT` | 任意（既定 3000） |

---

## 開発

```bash
npm install
npm test                 # Vitest（外部 API と DB はモック。PostgreSQL もネットワークも不要）
npx tsc --noEmit         # 型チェック（本体）
npx tsc -p test --noEmit # 型チェック（テスト）
cd web-frontend && npm run build   # フロントのビルド
cd cdk && npx tsc --noEmit         # CDK の型チェック
```

- CI（`ci.yml`）は上記をすべて実行する。**PR を作る前に同じものをローカルで通すこと**
- テストしやすいように、ロジックは純粋な関数に切り出して export している（例：`buildRanking`、`splitContestsForSelect`、`buildReportPost`、`getLastWeekRange`、`buildWeeklyRankingMessages`）。新しいロジックも同じ方針で書き、テストを追加する
- `src/api/atcoder.ts` はモジュール内にキャッシュを持つので、テストでは `vi.resetModules()` してから import し直している
- Discord 上の動作（ボタン・モーダルなど）は自動テストできない。PR に「マージ後に本番で確認すること」を書き、ユーザーに確認してもらう
- コードのコメントやメッセージは日本語。周りのコードのスタイルに合わせる

---

## 開発の進め方（重要）

### ブランチと PR
- **main はブランチ保護されている**：CI の 3 ジョブ（`Backend (typecheck + test)` / `Frontend (build)` / `CDK (typecheck)`）の成功が必須で、管理者にも適用。main への直接 push は不可
- 作業は `feature/…` `fix/…` `docs/…` のブランチで行い、PR を作る。Issue を閉じる PR には `Closes #番号` を書く
- **PR のマージはユーザーが行う**。ユーザーが「マージしたので次…」と言ったら、まず Deploy ワークフローの成功とログ（`ソース更新` `デプロイ完了` の行、コンテナが作り直されたか）を確認して報告してから次に進む

### devcontainer からの push
- `origin` は SSH だが、devcontainer には GitHub のホスト鍵がなく SSH は失敗する。git の設定は変えず、毎回 HTTPS + gh の認証で push / fetch する：
  ```bash
  git -c credential.helper= -c credential.helper='!gh auth git-credential' push https://github.com/jikei334/atcoder-discord-bot.git <branch>
  git -c credential.helper= -c credential.helper='!gh auth git-credential' pull --ff-only https://github.com/jikei334/atcoder-discord-bot.git main
  ```
- gh のトークンには `workflow` スコープがある（ワークフローファイルの変更も push できる）
- `gh pr edit` や `gh issue view`（デフォルト出力）は「Projects (classic)」の GraphQL エラーで失敗する。`gh api`（REST）か `--json` 付きで使う

### AWS の操作
- Claude は AWS の認証情報を持っていない。AWS の操作は **ユーザーが AWS CloudShell で実行** する。コマンドは 1 行で、全角スペースが入らない形で渡すこと（改行や全角スペースで失敗したことがある）
- インフラ（`cdk/lib/bot-stack.ts`）を変えたら、CloudShell で **必ず `npx cdk diff` を見てから** `npm run deploy`（`cdk/` 内。バックアップ → `cdk deploy`）。`BotInstance` に `replace` が出たら止める

---

## 本番環境（AWS、`cdk/`）

| リソース | 内容 |
|---|---|
| スタック | `AtcoderBotStack`（ap-northeast-1） |
| EC2 | t3.micro、Amazon Linux 2023、**AMI は `ami-0d71b1617df761282` に固定**、デフォルト VPC のパブリックサブネット、SG は 3000 番のみ開放（SSH なし、接続は SSM） |
| EBS | データ用 20GB gp3（`RETAIN`、`cdk destroy` でも消えない）。`/opt/atcoder-bot/postgres_data` にマウント |
| アプリ | `/opt/atcoder-bot`（main の clone）。`.env` もここ（**ルートボリューム上**）。systemd の `atcoder-bot.service` が `docker-compose up` を実行（enable 済み） |
| IAM | インスタンス用ロール（SSM + EBS のアタッチ）、GitHub Actions 用の OIDC プロバイダーとデプロイ用ロール（main ブランチのワークフローのみ、対象インスタンスへの SSM 実行とスタック参照のみ） |

GitHub 側：リポジトリ変数 `AWS_DEPLOY_ROLE_ARN` にデプロイ用ロールの ARN を設定済み（未設定だとデプロイはスキップされる）。

### 自動デプロイの流れ（`deploy.yml`）
main への push（または Actions タブから手動実行）で：
1. CI（`ci.yml` を呼び出し）
2. OIDC で AWS に認証
3. `cdk/backup.sh`：pg_dump を `/opt/atcoder-bot/postgres_data/backups/atcoder_<日時>.sql.gz` に保存
4. `cdk/ssm-run.sh cdk/remote/deploy-app.sh <SHA>`：EC2 上で
   - 対象コミットまで fast-forward
   - `docker-compose build` → `systemctl enable` → `systemctl restart atcoder-bot`
   - bot / web コンテナが **今ビルドしたイメージ** で動いていることをイメージ ID で確認（最大 3 分）
   - `src/commands/` か `src/deploy.ts` が変わったときだけスラッシュコマンドを再登録
   - 古いイメージを削除

`cdk/ssm-run.sh` は任意のスクリプトを SSM で EC2 上で実行し、完了まで待って出力を表示する共通スクリプト。

### よく使う確認コマンド（CloudShell）
```bash
# スタックの出力（インスタンス ID、データ用ボリューム ID、デプロイ用ロール ARN）
aws cloudformation describe-stacks --stack-name AtcoderBotStack --region ap-northeast-1 --query "Stacks[0].Outputs[].[OutputKey,OutputValue]" --output table
# サービスとコンテナの状態
aws ssm start-session --target <インスタンスID> --region ap-northeast-1 --document-name AWS-StartInteractiveCommand --parameters '{"command":["sudo sh -c \"cd /opt/atcoder-bot; systemctl status atcoder-bot --no-pager | head -15; docker-compose ps; journalctl -u atcoder-bot -n 30 --no-pager\""]}'
```

### バックアップと復元
- 自動：デプロイのたびに `postgres_data/backups/`（データ用 EBS 上）に pg_dump
- 手動の例（2026-12-13 に実施）：同じ場所への pg_dump、ローカルへのダウンロード（SSM セッションで base64 出力して復元）、EBS スナップショット（`atcoder-bot-manual-2026-12-13`）
- 復元：`zcat <ファイル> | docker-compose exec -T postgres psql -U atcoder atcoder`

---

## 既知の問題・過去のハマりどころ

### 未解決：インスタンスの置き換えに弱い（Issue #28）
UserData を変更する（`userDataCausesReplacement: true`）、AMI を更新するなどでインスタンスが置き換わると：
- CloudFormation は新インスタンスを作ってから旧インスタンスを消すため、データ用 EBS が旧インスタンスに付いたままで、新インスタンスの UserData がアタッチに失敗して止まる
- `.env` がルートボリューム上にあるため消える
- パブリック IP が変わる（Elastic IP なし）→ `WEB_BASE_URL` と OAuth2 のリダイレクト URL の変更が必要
- 新旧インスタンスで Bot が二重に動く可能性

→ **UserData や AMI を変える変更は、#28 を解決するまで避ける**。どうしても必要ならバックアップを取り、ユーザーと手順を確認してから。

### 解決済み（同じ失敗を繰り返さないために）
- **AMI の自動更新でインスタンスが置き換わる**：`MachineImage.latestAmazonLinux2023()` は新しい AMI が出るたびに置き換えが発生する。AMI は固定にしてある（意図的に更新するときだけ `AMI_ID` を変える）
- **バックアップがルートボリュームに保存されていた**：`/opt/atcoder-bot/backups/` はインスタンス置き換えで消える。保存先は `postgres_data/backups/`（データ用 EBS）
- **IAM の description に日本語は使えない**（ASCII / Latin-1 のみ。CfnOutput の description は日本語で OK）
- **SSM でスクリプトを `bash -s`（標準入力）で実行すると途中で終わる**：`docker-compose exec/run` が残りのスクリプトを標準入力として読んでしまう。`ssm-run.sh` は一時ファイルに書き出して `< /dev/null` で実行している
- **デプロイ後の起動確認**：再起動直後は古いコンテナがまだ動いていることがあるので、「動いているか」ではなくイメージ ID で確認する
- **週次ランキング**：JST の扱いで集計期間が 1 日ずれていた／node-cron は `timezone` を指定すると式もその時刻で解釈される（9:00 JST は `'0 9 * * 1'`）
- **表示名**：`interaction.user.displayName` はアカウント名。サーバーのニックネームは `src/lib/discord.ts` の `getMemberDisplayName` を使う
- **メッセージの添付ファイル**：編集時に `attachments` を指定しなければ既存の添付は残る。新しいファイルを付けて編集すると置き換わる
- **スラッシュコマンドの添付 URL は期限付き**：そのまま Embed に使わず、Bot がダウンロードして投稿に添付し直す
