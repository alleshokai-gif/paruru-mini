# PALURU 通知 PoC

蔵人は確定イベントを Cloud Run の通知 API に投入する。サービスは GCS にイベントを一度保存し、登録端末へ Web Push を送る。購読がゼロでも通知一覧に表示される。GAS や PALURU の家族データの移行は不要。

## API

| メソッドとパス | 認証 | リクエストと結果 |
| --- | --- | --- |
| GET /health | なし | `{status: "ok"}` |
| GET /v1/config | なし | `{vapidPublicKey}` |
| POST /v1/events | 蔵人用 Bearer | 下記イベント。`{ok, event_id, duplicate, delivered, failed, removed}` |
| POST /v1/subscriptions | Firebase | `{subscription: {endpoint, keys: {p256dh, auth}}, deviceLabel}` → `{ok: true}` |
| DELETE /v1/subscriptions | Firebase | `{endpoint}` → `{ok: true}` |
| GET /v1/notifications?limit=30 | Firebase | `{items, unreadCount}`。各項目は `event_id, category, status, title, body, occurred_at, url, ref, read`。`ref` はあれば返す |
| POST /v1/notifications/read | Firebase | `{event_ids: [...]}` または `{all: true}` → `{ok: true}` |
| POST /v1/test | Firebase | 本人向けの `system/info` イベントを作成。応答はイベント投入と同じ |

JSON body には `Content-Type: application/json` を付ける。Firebase API は PALURU の既存ログインで得た Firebase ID token を Bearer として送る。設定プロジェクトの発行トークンについて署名、期限、issuer、audience を検証し、Google ログインの検証済みメールが設定した本人と一致する場合に `owner` として扱う。他メンバーは `403`。トークンなし・署名不正・期限切れは `401`。ブラウザの Origin は設定された完全一致の値だけを許可し、Origin ヘッダーなしのサーバー間通信も受け付ける。

## イベント契約

| 項目 | 形式 |
| --- | --- |
| `event_id` | `[A-Za-z0-9._:-]` の8〜160文字。再試行は元と同じ ID を使う |
| `category` | `dev` / `school` / `home` / `energy` / `system` / `approval` |
| `status` | `started` / `completed` / `failed` / `needs_approval` / `info` |
| `title`, `body`, `source` | `title` は最大80文字、`body` は最大200文字、`source` は最大40文字 |
| `occurred_at` | 日時とタイムゾーンを伴う ISO 8601。例 `2026-12-08T09:00:00+09:00` |
| `target` | `{ "member": "owner" }` |
| `url` | `./` から始まる PWA スコープ内の相対 URL。通知一覧を開くイベントは `./#notifications` を指定する |
| `ref` | 任意。`{label, href}`。ラベルは最大40文字、`href` は `https://github.com/` 始まり |

通知一覧の直リンクは既存のハッシュ遷移に合わせて `./#notifications` を使う。PWA は `./?view=notifications` でも開ける。通知をタップすると、同じスコープの起動済み PWA があればフォーカスして一覧を開き、なければ通知の相対 URL を開く。表示した一覧の未読項目だけを既読にし、「すべて既読」は一覧の対象となる直近200件に適用する。

## GCS と配信

- `events/{event_id}.json` は `ifGenerationMatch: 0` で作成する。`412` は重複として扱い、再送しない。
- `event-order/{降順時刻キー}/{event_id}.json` は一覧用の索引。ID の辞書順にかかわらず `occurred_at` の降順で最大200件を取得する。一覧の既定表示は30件。未読数は対象200件で計算する。
- `subscriptions/owner/{sha256(endpoint)}.json` に購読と端末ラベル、作成時刻、短縮 User-Agent を保存する。Push が `404` または `410` を返した購読は世代を照合して削除する。
- `reads/owner/{event_id}.json` は既読マーカー。サービスが生成する時刻は ISO 8601 の UTC、PWA での表示は Asia/Tokyo。
- `deliveries/{event_id}.json` は購読ハッシュ、Push サービスの応答コード、成功可否、失敗時の固定エラーコード、処理時刻のみ。Push の TTL は86400秒。`failed` / `needs_approval` は `high`、その他は `normal`。`category` が `home` のイベントは、古い到着・退出通知が後から届かないように `high` とし、TTL は `occurred_at` から10分までの残り秒数（最大600秒）。残り1秒未満なら Push を送らず、一覧にだけ残す。

`delivered` は Push サービスが受理した件数。Android に表示されたかは端末で確認する。PoC の配信は最大1回で、GCS 保存後の中断や配信失敗を再送しない。同じ ID で再試行すると不足した一覧索引を修復できる。アプリのログはサーバー生成の相関 ID、状態、件数、ステータスコードに限る。GCS バケットは非公開にし、通知本文は端末の通知欄に表示できる内容を使う。

購読の登録と送信には、許可リストにあるブラウザ Push サービスの HTTPS エンドポイント（既定ポート）を使う。許可リスト外の既存購読への送信はスキップし、`push_endpoint_skipped` を記録する。既存購読は解除 API で削除できる。

## ローカルテスト

リポジトリルートで `node --test notify/test/*.test.js` と `node --test test/notifications-pwa.test.js` を実行する。インメモリ GCS とテスト用 Push sender を使うので、クラウド資格情報や通知購読は不要。Cloud Run 提出前にネットワークが使える Node 24 環境で `notify/` の `npm install` を実行するとロックファイルが生成される。Dockerfile はロックファイルがあれば `npm ci` を使う。

## Secret と VAPID 鍵

対象プロジェクトに以下の Secret を作成する。Cloud Run 実行サービスアカウントには各 Secret の `roles/secretmanager.secretAccessor` と、専用バケットの `roles/storage.objectUser` を付与する。投入トークンは十分長い乱数を使い、蔵人の投入側も同じ値を Secret から読む。

| Secret 名 | 環境変数 | 内容 |
| --- | --- | --- |
| `PALURU_NOTIFY_VAPID_PRIVATE_KEY` | `VAPID_PRIVATE_KEY` | Web Push 秘密鍵 |
| `PALURU_NOTIFY_INGEST_TOKEN` | `NOTIFY_INGEST_TOKEN` | 蔵人用 Bearer |
| `PALURU_NOTIFY_OWNER_EMAIL` | `NOTIFY_OWNER_EMAIL` | 本人の Google メールアドレス |

以下は Bash の例。対象プロジェクトを表す `PROJECT_ID` を設定し、`notify/` で `npm install` を済ませてから実行する。`generateVAPIDKeys()` は `npx web-push generate-vapid-keys` と同じ方式で鍵を生成する。秘密鍵は Secret Manager の標準入力だけに渡り、公開鍵は後続のデプロイ用のシェル変数に入る。

```bash
set +x
VAPID_PUBLIC_KEY="$(
  node --input-type=module - "$PROJECT_ID" <<'NODE'
import { spawnSync } from "node:child_process";
import webPush from "web-push";
const keys = webPush.generateVAPIDKeys();
const upload = spawnSync("gcloud", [
  "secrets", "versions", "add", "PALURU_NOTIFY_VAPID_PRIVATE_KEY",
  "--project", process.argv[2], "--data-file=-", "--quiet",
], { input: keys.privateKey, stdio: ["pipe", "ignore", "ignore"] });
if (upload.status !== 0) {
  console.error("VAPID_SECRET_UPLOAD_FAILED");
  process.exit(1);
}
process.stdout.write(keys.publicKey);
NODE
)" || exit 1
```

購読は VAPID 鍵ペアに紐づく。鍵を差し替える場合は、端末で通知を解除してから登録し直す。

## Cloud Run デプロイ例

リポジトリルートで実行する。専用の既存バケット、実行サービスアカウント、照合済み Secret バージョン、および連絡先 `mailto:` を表す変数を設定する。`PORT` は Cloud Run が注入する。

```bash
gcloud run deploy paluru-notify-poc \
  --source ./notify \
  --project "$PROJECT_ID" \
  --region asia-northeast1 \
  --service-account "$RUN_SERVICE_ACCOUNT" \
  --allow-unauthenticated \
  --set-env-vars "NOTIFY_BUCKET=$NOTIFY_BUCKET,FIREBASE_PROJECT_ID=paluru-auth-p2-poc,ALLOWED_ORIGINS=https://alleshokai-gif.github.io,VAPID_PUBLIC_KEY=$VAPID_PUBLIC_KEY,VAPID_SUBJECT=$VAPID_SUBJECT" \
  --set-secrets "VAPID_PRIVATE_KEY=PALURU_NOTIFY_VAPID_PRIVATE_KEY:$VAPID_VERSION,NOTIFY_INGEST_TOKEN=PALURU_NOTIFY_INGEST_TOKEN:$INGEST_VERSION,NOTIFY_OWNER_EMAIL=PALURU_NOTIFY_OWNER_EMAIL:$OWNER_EMAIL_VERSION"
```

Cloud Run の入口はブラウザから到達可能にし、データを扱う API はアプリ内の Bearer 認証で保護する。デプロイ後に `/health`、`/v1/config`、許可 Origin の preflight を確認する。PWA 公開前に、Cloud Run の実 URL を `features/notifications/config.js` の `baseUrl` と照合する。現在の値は PoC 用の仮 URL。

Google Cloud 公式手順は [Secret バージョン追加](https://docs.cloud.google.com/sdk/gcloud/reference/secrets/versions/add)、[Cloud Run デプロイ](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy)。

## Android 受入と切り戻し

1. PALURU の設定で対象 Build ID を確認し、本人の Google アカウントで開く。
2. 「通知」で「この端末で通知を受け取る」を押し、端末の許可を与える。「テスト通知を送る」を押す。
3. アプリを前面に戻してバッジと一覧を確認する。バックグラウンドにした状態と閉じた状態それぞれで Push を受け、タップすると通知一覧が開くことを確認する。
4. 一覧を開いた時点で表示中の項目が既読になることと、「すべて既読」で未読数が消えることを確認する。通知解除後は一覧への保存を確認し、解除した端末への Push が来ないことを確認する。
5. 別の家族アカウントでは「この端末では利用できません」と表示され、許可のダイアログが自動で出ないことを確認する。

切り戻す場合は蔵人のイベント投入を止め、先行リビジョンがあれば Cloud Run のトラフィックを戻す。PWA の切り戻しは直前のコードを新しい Build ID で配信する。GCS に保存したイベントと既読マーカーは保持する。
