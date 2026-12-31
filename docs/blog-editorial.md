# ブログ編集ルール（2026-08-20 文体リライト後）

並行作業: トップ / 3Dキャラ / `services/web` のポートフォリオ（床LP・犬図鑑）は別ライン。この文書の対象は `blog/`・`articles/`・サイトマップ・リダイレクト。`index.html`・`character-design/`・`services/dog/pet-floor/`・`services/dog/breeds/` は触らない。

## 文体ルール（現在公開している調査・清掃/犬関連13本に適用）

2026-08-20 に、Grok AIで下書きした定型的な文体を全面リライトした。以後この13本を書き直す・増やすときは次の型を守る。

- **型を作らない**: 「この記事でできるようになること / やらないこと」「結論」の見出し、「いまの仕事に印を付ける（コピペ）」の穴埋めテンプレ、「最終確認日: YYYY-MM-DD」のような事務的な言い回しは使わない。何を扱い何を扱わないかは導入の1〜2段落で会話的に伝え、要点は見出しなしで本文の流れに溶かし込む
- **語り口**: ククルFMの中の人が自社の現場経験を交えて語る、落ち着いた です・ます調。誇張・営業トークはせず、経験と事実ベースで書く
- **犬の店の書き方**: for all dogs CUCUL（群馬県桐生市）は、ククルFMとは別の個人事業者が運営する「協力店」。「当店」「私たちの店」とは書かない。店の話は「協力店のサロンでは」のように書き、運営者個人に関することは書かない。著者欄は `for all dogs CUCUL（協力店）`（構造化データには、かっこを除いた店名だけが入る）
- **出典の書き方**: 「〜が正」ではなく「判定の基準は発注者の仕様書と、日本下水道協会の維持管理指針に従います」のように自然な文で基準を示す
- **箇条書き・表**: 乱用しない。段落で語り、本当に比較が必要な表（方式の違い、道具、頻度など）だけ残す。実践的な手順や注意点で列挙が読みやすい場合は短いリストのままでよい
- **導入の変化**: 13本が同じ骨格に見えないよう、記事ごとに導入の入り方を変える
- 事実・数値・方式名・団体名・記事間の内部リンクは変更しない。新しい事実は創作しない
- 分量は元原稿の ±30% 程度に収める

古い「学習ゴール見出し」「コピペ穴埋め」の型は、現在非公開の AI学習・映像・Web 系の草稿（`blog/ai/`・`blog/ai-tools/`・`blog/video/`・`blog/web/`）にまだ残っている。これらを復活・公開する際は、上記の文体ルールでリライトしてから復活させる。

## 公開の合格線

- 読後に実際に使える内容がある（現場の判断軸、チェックリスト、比較表、禁止リスト）
- ツールの画面・料金は公式情報を基準にし、判断や基準の出典を本文中で自然に示す
- Unsplash の抽象AI画像は使わない。自社写真か表。なければヒーローなし
- `*-master` と `*-team-operations` は作らない
- 原稿は Markdown。公開HTMLは対象ファイルだけ生成する（手順は下の「生成の手順」）。HTMLだけを直接直すと、次の生成で消える
- 全件ビルド（`python3 scripts/build_blog.py --all`）は下書きの noindex を消すので使わない
- `scripts/cull_blog.py` はワンショット。再実行すると既存の301が消える

## 生成の手順（調査・清掃 / 犬関連）

1. `python3 scripts/make-webp.py` — 記事の `.png` のとなりに、軽い `.webp` を作る（Pillow が必要: `pip install pillow`）。画像を足した・差し替えたときは、記事の生成より先に必ず行う。現場写真は、その前に番号・黒板・ナンバー・他社名を塗りつぶす
2. `python3 scripts/build_blog.py blog/inspection/<slug>.md`（複数指定できる。例: `blog/inspection/*.md blog/dog/*.md`）
3. `node scripts/build-content.mjs --check` と `node scripts/test-build-content.mjs`

生成で決まること:

- **画像**: 原稿には `.png` のパスを書く。同じ場所に `.webp` があれば、ページの `<img>` は `.webp` になり、幅と高さも付く。`og:image`・`twitter:image`・構造化データは `.png` のまま。`.webp` がなければ何も変わらない
- **favicon と計測タグ**: `articles/index.html` から写す。計測IDを変えたら `build-content.mjs` を先に実行する
- **canonical・og:url**: `.html` を外した公開URL
- **相談の案内**: フォルダ名で決まる（`scripts/build_blog.py` の `CATEGORY_CTA`）。原稿には書かない

| フォルダ | 上部の「相談する」 | 記事末の相談枠 |
|---|---|---|
| `blog/inspection/` | `/?from=inspection#contact` | フォーム（同じ行き先）・会社の電話・調査清掃の事業ページ。ファイル名が `sewer-` `manhole-` で始まる記事は「下水道の調査・清掃」、ほかは「調査・清掃」と書く |
| `blog/dog/` | `/?from=dog#contact` | 予約・子犬・トリミングは協力店（`/services/dog/#shop` と店の電話）、ペットの床は `/?from=pet-floor#contact` |
| そのほか | `/#contact` | 出さない |

見た目は `blog/style.css` の `.header-cta` と `.article-cta`。AI記事（`blog/ai-guide/`）は別の生成スクリプトで、[redesign/10-blog-guide-ui.md](redesign/10-blog-guide-ui.md) を参照。

## 公開と下書き

- **公開**: 記事一覧に出す。sitemap に載せる
- **下書き（ディスクに残す）**: 書き直し待ち。sitemap に載せない。`<meta name="robots" content="noindex,follow">`（2026-08-19時点の下書きはなし）
- **廃止**: ファイル削除。`_redirects` で 301

URL対応は [blog-url-map.md](blog-url-map.md)。
