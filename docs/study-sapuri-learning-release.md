# スタサプ学習（kaz-context #445）release notes

Mini GAS + PWA. 読み取り専用。値・識別子・実データはこの文書に書かない。

## 経路

- PWA: ハンバーガーメニュー「暮らし」→「スタサプ学習」（`view: study-sapuri`、`#study-sapuri`）。Home launcherには出さない。
- Mini: 既存のGAS Web App 認証済みPOSTに action `studySapuriLearning.get` を1つだけ追加。`doGet` 経路はない。
- request bodyは `action` と `auth` のみ許可。spreadsheet / sheet / range / member / Home 等の追加keyは `INVALID_INPUT` で認証前に拒否。

## 認可（SpreadsheetApp・Script Properties参照より前に完了）

1. `resolveFirebaseAuthenticatedActor_`（既存resolver、短期read cacheは使わない）
2. `home.read` capability
3. role `admin` のみ（guardian / self_record は不可）
4. 既存canonical Home（Secret Manager `KAZ_OS_PROGRESS_OWNER_HOME_ID`、試合動画と同じ既存loader）と actor.homeId の一致

PWA側も `isViewAllowed_("study-sapuri")` を admin + Home に限定（表示制御のみ。正本はサーバー）。

## 設定

| 種類 | 名前 | 状態 |
| --- | --- | --- |
| Script Property（新規） | `STUDY_SAPURI_SNAPSHOT_SPREADSHEET_ID` | Release前に設定が必要。未設定/不正形式は `NOT_CONFIGURED` |
| Secret（既存） | `KAZ_OS_PROGRESS_OWNER_HOME_ID` | 既存のまま。変更不要 |
| 読み取り対象 | 上記spreadsheetのシート `Snapshot` のセル `A2`（JSON文字列、最大50,000文字） | 既存データ。書き込みなし |
| OAuth scope | `https://www.googleapis.com/auth/spreadsheets` | 既存manifestに含まれる。scope追加なし |

デプロイ主体（`executeAs: USER_DEPLOYING`）が対象spreadsheetを閲覧できる必要がある。共有設定は変更しない。

## Response DTO（`schemaVersion: study-sapuri-learning-1.0`）

- `period`: snapshotの期間表示（最大80文字）。`generated_for` は時刻と確認できない自由記述で、返さない。
- `generatedAt`: 常に `null`（snapshotに生成時刻がないため。サーバー時刻・ブラウザ時刻で代用しない）
- `metrics`: 既知14指標を固定英字keyへ変換（`studyDayRate` 等）。整数以外・欠損は `null`（0にしない）。`periodLabel` は `対象期間`
- `daily`: 新しい順で最大31件（`dailyTotal` に元件数）
- `units`: 最大300件、`badges`: 最大100件、`strengths` / `weaknesses`: 各最大20件
- 未知fieldは落とす。制御文字は除去

エラーcode: `FORBIDDEN` / `UNAUTHENTICATED` / `INVALID_INPUT` / `NOT_CONFIGURED` / `INVALID_SNAPSHOT` / `SERVICE_UNAVAILABLE`。例外文言・property値・シート内容は返さない。ログ・trace・cache・永続化なし。

## 日別判定の表示

- 回答数1以上（または既存 `studied` が肯定記号）→「学習あり」
- `period` の最終日（取得できなければ最新行）以降の日 →「集計待ち」
- それ以前で回答数0 →「学習なし」、回答数不明 →「記録不明」

## Build

- PWA `BUILD_ID`: `v20261202-study-sapuri-v1`（`build.js` / `sw.js` / `index.html`）
- Mini `PALURU_MINI_BUILD_ID`: `mini-20261202-study-sapuri-v1`
- Service WorkerはJS/CSSのみ追加。API responseはPOSTのためcacheされない。PWAはデータをメモリのみに保持し、lockで破棄。

## Release前提

1. Script Property `STUDY_SAPURI_SNAPSHOT_SPREADSHEET_ID` の設定（値は記録しない）
2. 本番版と編集HEADを照合し、スタサプ差分だけを含む不変版を作って読み戻す。リリース許可の範囲で既存deploymentの版のみを切り替え、URL・実行者・アクセス設定は維持する。未認証POSTの拒否と空のデータを確認してからPWAを公開する。
3. 実機受入: admin端末でメニュー表示・4指標・日別・単元・バッジ表示、390px幅で横スクロールなし、guardian/self_record端末でメニュー非表示かつAPIが `FORBIDDEN`

## Rollback

PWAは前Build（`v20261124-match-videos-load-v2`）を再publish。MiniはGAS deploymentを前versionへ戻す。Script Propertyを削除すれば `NOT_CONFIGURED` で閉じる。

## Tests

`node --test test/study-sapuri-backend.test.js test/study-sapuri-ui.test.js`
