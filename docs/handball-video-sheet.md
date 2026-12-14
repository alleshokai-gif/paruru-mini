# 試合動画リスト: Google Sheets 正本（kaz-context#540）

## 方針
- 正本は家族の非公開フォルダ「学校関係DB／ハンドボール動画」にある Google Sheet、1つだけです。シート名は `動画` です。
- 読み取りは既存の認証済み経路をそのまま使います（Firebase 認証 → 既存の家族/Home 境界 → `listHandballMatchVideos`）。UI（時系列・試合別・対戦相手別の 3 表示）と応答の形式は変えません。
- Script Property `HANDBALL_VIDEO_SHEET_ID` があれば、Sheet だけを読みます。旧 JSON（`HANDBALL_VIDEO_CATALOG_FILE_ID`）は移行時のバックアップとして残しますが、読みも更新もしません（正本は二重化しません）。
- Sheet ID・実データ・動画 ID は Git に置きません。公開シート・公開 JSON にもしません（PRIVATE でなければ読み取りを拒否します）。

## 列（1 行目は固定ヘッダ）
| 列 | 内容 |
|---|---|
| 動画ID | YouTube の 11 文字 ID。重複排除のキーです |
| URL | 空でもかまいません（動画ID から生成します）。入っている場合は動画ID と一致する必要があります |
| タイトル | 表示名です。`<>&`・URL・先頭の `=+@` は不可です |
| 試合日 | `YYYY-MM-DD`（`YYYY/M/D` も可）。空なら日付不明として扱います |
| 大会 | 例: 練習試合 / 紅白戦 / 東京都私学大会。空なら未分類です |
| 対戦相手 | 学校名。紅白戦は `紅白戦` と書きます。空なら対戦相手不明です |
| 注記 | 例: 学校名要確認 / 表彰式。対戦相手がある行では `vs学校（注記）` として表示します |
| 既存ID | 旧カタログの `hv_…`。旧データとの互換のために残します（新しい行は空です） |

不正な行・重複した行は、その行だけを除外し、件数を `linkCatalog.diagnostics.sheetInvalidRows/sheetDuplicateRows` に出します。リスト全体を空やエラーにはしません。

## AI からの行追加（内部 API）
`POST action=handballVideoAppendInternal`（calendarContextInternal と同じ内部 API の形です）
- 認証: 専用 token `PALURU_HANDBALL_VIDEO_WRITE_TOKEN`。GCP Secret Manager（paluru-bus）にだけ置き、GAS の Property や Git には置きません。他の内部 token とは共有しません。
- 入力: `rows: [{videoId, title, playedOn?, tournament?, opponent?, note?, legacyId?}]`（1〜100 行）、`dryRun?`、`createSheetIfMissing?`
- 1 行でも不正なら、何も書かずに `INVALID_INPUT` と `rowIndex` を返します。既にある動画ID は `skipped` に入れて書きません。追記だけを行い、行の編集・削除はしません。
- 書いた後は、UI と同じローダーで読み戻し、`total`・`catalogRevision` を返します。
- 初回だけ `createSheetIfMissing: true` を付けると、旧 JSON と同じフォルダに非公開の Sheet を作り、`HANDBALL_VIDEO_SHEET_ID` を設定します。

## 次のスクショからの追加
本人が GAS を操作したり、ファイルを差し替えたりする必要はありません。蔵人が動画ID とタイトルを確認し（oEmbed）、この API に追加の行を送ります。読み戻しで件数を確認します。本人が Sheet を直接編集してもかまいません。
