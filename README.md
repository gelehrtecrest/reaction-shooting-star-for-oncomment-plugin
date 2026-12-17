# リアクション流星プラグイン for わんコメ (Reaction Shooting Star for OneComme)

YouTube のリアクション、ニコニコ生放送のエモーション、および自作プラグインや外部システムからの「❤（いいね）」をわんコメでまとめて受け取り、OBS 上に共通の**流星エフェクト**を流すわんコメプラグインです。

さらに、**YouTube Live・ニコニコ生放送・X Live・Instagram Live など各種配信サービスの通常コメント**でも、`★`・`☆`・`♥`・`♡`・`❤` などのマークが含まれると流星が飛びます（初期設定で有効）。

外部 npm パッケージ不要（Node.js 標準モジュールのみ）で動作します。

- **制作**: ゲレの工房
- **リポジトリ**: https://github.com/gelehrtecrest/reaction-shooting-star-for-oncomment-plugin

---

## 主な特徴

- **複数サービスのリアクション＆コメントを 1 種類の流星に統一**
  - YouTube リアクション / ニコニコ生放送エモーション（わんコメ `reactions` 購読）
  - **各種サービスの通常コメントに反応（デフォルト ON・全サービス対象）**
    - YouTube Live / ニコニコ生放送 / X Live / Instagram Live をはじめ、わんコメで取得できるすべてのサービスのコメントで `★`, `☆`, `⭐`, `🌟`, `❤`, `❤️`, `♥`, `♡`, `💖`, `💗` を検知して流星を飛ばします
    - `★★★` や `★☆♥` のように 1 コメント内に複数並んだ場合は、その個数分だけ少しずらして複数本飛びます（1 コメントあたりデフォルト最大 10 本）
  - わんコメの `POST http://localhost:11180/api/reactions` に送られた外部リアクション
  - 本プラグイン専用の直接トリガー API（外部ツールや自作プラグインから直接発射可能）
- **シンプルで上品な流星演出**
  - 画面の少し右上から左下へ、星マークと光の尾が 1 本スーッと流れる透過 Canvas オーバーレイ
- **`config.json`（コメント付き JSONC）による設定管理**
  - 流星の種類・出現比率、反応対象、個数制限・連打対策、角度や速度などを `config.json` で設定可能
  - 日本語・英語のコメント解説付きで、直接編集しやすい設計
- **将来のランダム拡張に対応済み**
  - 初期状態は星マーク (`star`) のみ有効
  - `config.json` の `shapes.items` で `heart`（ハート）や `snow`（雪）を有効化・重み設定するだけでランダム出現へ切り替え可能

---

## 導入手順

### 1. わんコメのプラグインフォルダへ配置する

リポジトリ内の `reaction-shooting-star-for-oncomment-plugin` フォルダを、そのままわんコメのプラグインフォルダ配下へコピーしてください。

```text
%APPDATA%\onecomme\plugins\reaction-shooting-star-for-oncomment-plugin\
├── config.json
├── plugin.js
├── lib\
│   ├── configLoader.js
│   └── triggerMatcher.js
└── public\
    ├── overlay.html
    ├── overlay.js
    ├── onesdk-bridge.js
    └── control.html
```

### 2. わんコメでプラグインを有効化する

1. わんコメを起動（または再起動）します。
2. わんコメのプラグイン設定画面で **リアクション流星プラグイン for わんコメ** を有効にします。

### 3. OBS にブラウザソースを追加する

1. OBS で「ソースを追加」→「ブラウザ」を作成します。
2. URL に以下を設定します（`config.json` でポートを変更していない場合）。

   ```text
   http://127.0.0.1:18391/overlay.html
   ```

3. 幅 `1920` × 高さ `1080`（配信キャンバスと同じサイズ）を設定します。背景は自動透過されます。

### 4. コントロール画面でテスト発射する

ブラウザで以下を開くと、テスト発射・`config.json` 再読込・受信イベントログの確認ができます。

```text
http://127.0.0.1:18391/control.html
```

- 「稼働ステータス」の **OneSDK リアクション接続** が `接続済` になっていれば、わんコメからのリアクション／エモーション受信経路が有効です。
- **「わんコメAPI経由リアクションテスト」** ボタンで、わんコメ標準 API 経由の発火もワンクリックで確認できます。

### 5. ニコニコ生放送のエモーションで流星を飛ばすための設定（重要）

ニコニコ生放送のエモーションボタン（♥・★ 等）に反応させるには、わんコメ側で以下を設定してください。

1. わんコメで **ニコニコアカウントにログイン** しておく（わんコメ v9.1 以降、エモーション取得は公式 API 経由のためログインが必要です）。
2. わんコメの **設定 →「サイト別」→「ニコニコ生放送」** を開き、取得コマンド一覧の **「エモーション」** 行を以下に設定する：
   - **取得チェック**: **ON**
   - **通知表示**: **OFF**（★重要：ON のままだとアプリ内通知ポップのみで処理され、外部の OneSDK・プラグイン側へエモーションが流れません）
3. 設定変更後、対象枠の接続を一度 **OFF → ON（再接続）** する。

---

## `config.json` の設定について

[reaction-shooting-star-for-oncomment-plugin/config.json](reaction-shooting-star-for-oncomment-plugin/config.json) はコメント付き JSON（JSONC）として読み込まれます。各項目に日本語・英語の解説コメントを記載しています。

主な設定セクション：

| セクション | 内容 |
| --- | --- |
| `server` | オーバーレイ／コントロール画面のホスト・ポート（デフォルト `127.0.0.1:18391`） |
| `triggers.reactions` | わんコメ `reactions` 購読の ON/OFF、許可/除外サービス・キー、1イベントあたりの最大本数 |
| `triggers.comments` | 通常コメントのマーク・キーワード（`★`, `☆`, `♥`, `♡`, `❤` 等）発火の ON/OFF（デフォルト ON）、完全一致/部分一致、複数個カウント・1コメント上限（デフォルト 10 本） |
| `triggers.externalApi` | 外部トリガー API の ON/OFF、1リクエストあたりの最大本数 |
| `limits` | 画面上の同時表示上限、1秒あたりの最大発射数、最小発射間隔、複数本時のずらし間隔 |
| `shapes.items` | 流星モチーフの種類（`star`, `heart`, `snow`）、有効/無効、ランダム抽選の重み、色 |
| `animation` | 角度（デフォルト `155` 度＝少し右上→左下）、速度、尾の長さ、サイズ、出現エリア、発光 |
| `debug` | 生イベントログの記録設定 |

`config.json` を直接編集したあとは、コントロール画面の **「config.json を再読込」** ボタンを押すだけでわんコメを再起動せず反映できます（※`server.port` / `server.host` の変更のみ再起動が必要です）。

---

## X Live / Instagram Live 自作プラグイン・外部システムからの連携方法

今後 X Live / Instagram Live の自作プラグインに「いいね／リアクション取得」を追加する際は、以下の **どちらの方式でも** 流星を流せます。

### 方式 1（推奨）：わんコメの標準リアクション API へ送る

わんコメ本体のリアクション API を叩く方法です。本プラグインだけでなく、わんコメ標準機能とも自然に連携できます。

```javascript
await fetch('http://localhost:11180/api/reactions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    reactions: [{ key: 'heart', value: 1 }],
    effect: false,
  }),
});
```

### 方式 2：本プラグインの専用トリガー API を直接叩く

わんコメのプラグイン API 経由、またはローカルサーバー経由で直接流星を飛ばす方法です。

- **わんコメ経由**: `POST http://localhost:11180/api/plugins/com.reaction-shooting-star.plugin`
- **直接サーバー**: `POST http://127.0.0.1:18391/api/trigger`

```javascript
await fetch('http://127.0.0.1:18391/api/trigger', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    count: 1,
    source: 'x-live',
    service: 'x',
    key: 'like',
    // shape: 'heart', // 省略時は config.json の重み設定に従って自動選択
  }),
});
```

---

## わんコメ無しでの単体動作確認

Node.js が入っていれば、わんコメを起動せずに流星の見た目や自動テストを確認できます。

```powershell
# 自動テスト（JSONCパース・フィルタ・レート制限・SSE配信）
node scripts/test-standalone.js --self-test

# 単体プレビュー起動（ブラウザで http://127.0.0.1:18391/control.html と /overlay.html を確認）
node scripts/test-standalone.js
```

---

## 将来課題 (Roadmap)

- **設定編集 UI の追加**：`control.html` から `config.json` の設定値（反応条件・個数制限・モチーフ重み・角度/色など）を直接編集・保存できる UI を実装する
- **モチーフのさらなる拡充**：`heart`（ハート）・`snow`（雪）のランダム運用強化や、カスタム画像（PNG/SVG）モチーフ対応
- **X Live / Instagram Live 自作プラグインとのリアクション連携**：各サービスのいいね・リアクション取得機能から本プラグイン（または `/api/reactions`）へ接続する
