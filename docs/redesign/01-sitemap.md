# 01. 改修後サイトマップ

フェーズ10完了時点（2026-08-30）の公開URL構成を、2026-12-31 時点に更新したもの。
**正となるデータは sitemap.xml**（`node scripts/generate-sitemap.mjs` で自動生成）。
以下のツリーは掲載中の41件 + 一時掲載停止8件（〔停止中〕印）+ 非公開の Insights 記事8件（〔非公開〕印）。
2026-08-30 発注者指示により、現状商品・提供体制の無い5サービス（8 URL）を
一時掲載停止にした（noindex + _redirects 404 + 全導線を撤去。戻し方は 07 の該当章）。

計画書（00-implementation-brief.md「改修後サイトマップ」）との差分:

- 計画では `/services/*` を「既存20ページ」と書いていたが、sitemap 掲載は **19 URL**
  （ディレクトリ18 + `/services/dog/breeds/detail.html` 1件）
- `/privacy/` は計画上「新規」扱いだが、実装はフェーズ4（Netlify Forms化）のコミット
  `a374031` で追加済み。それ以外のURL集合は計画どおり

---

## 1. URLツリー

★新設 = 今回の改修（2026-08-29〜）で追加したページ。

```
/                                        トップ
├─ /fde/                                 FDE・AI実装支援 ★新設
├─ /about/                               会社概要 ★新設
├─ /privacy/                             プライバシーポリシー ★新設
├─ /insights/                            Insights 記事一覧 ★新設
│   ├─ /insights/fde-toha/               FDEとは何か ★新設 〔非公開〕
│   ├─ /insights/genba-dx/               現場DXとは何か ★新設 〔非公開〕
│   ├─ /insights/ai-teichaku/            AI導入が現場に定着しない理由 ★新設 〔非公開〕
│   ├─ /insights/gyomu-flow/             業務フロー診断の進め方 ★新設 〔非公開〕
│   ├─ /insights/saas-vs-custom/         SaaS導入と個別開発の選び方 ★新設 〔非公開〕
│   ├─ /insights/ai-usecases/            現場・バックオフィスのAI活用例 ★新設 〔非公開〕
│   ├─ /insights/data-foundation/        散らばる情報を業務データへ変える方法 ★新設 〔非公開〕
│   └─ /insights/dx-roadmap/             中小企業がDXを進める12か月ロードマップ ★新設 〔非公開〕
├─ /services/                            （一覧ページなし。各サービスは直下ディレクトリ）
│   ├─ /services/ai/                     DX・業務効率化システム開発
│   ├─ /services/ai-tools/               AIツール紹介 / 学習 〔停止中〕
│   ├─ /services/construction/           建設業
│   ├─ /services/inspection/             調査・清掃
│   ├─ /services/tools/                  工具販売
│   ├─ /services/craft/                  オリジナルクラフト販売 〔停止中〕
│   ├─ /services/custom/                 オーダーメイド製品販売 〔停止中〕
│   ├─ /services/video/                  映像制作・編集
│   ├─ /services/document/               資料作成
│   ├─ /services/media/                  メディア運営 〔停止中〕
│   ├─ /services/web/                    Web制作・3D・アプリ開発
│   ├─ /services/dog/                    犬に携わる業務
│   │   ├─ /services/dog/breeds/         犬図鑑
│   │   │   └─ /services/dog/breeds/detail.html   犬種詳細（services 配下で唯一の .html 直URL）
│   │   └─ /services/dog/pet-floor/      CUCULペットの床
│   └─ /services/condo/                  オーナーズコモン 〔停止中〕
│       ├─ /services/condo/garage/       プライベートガレージ 〔停止中〕
│       ├─ /services/condo/hideaway/     共有型隠れ家 〔停止中〕
│       └─ /services/condo/mahjong/      高級麻雀スペース 〔停止中〕
├─ /blog/                                （一覧ページなし。22本。sitemap には .html なしで載る）
│   ├─ /blog/ai-guide/ai-news-2026-10-11.html
│   ├─ /blog/ai-guide/claude-code-2026-09.html
│   ├─ /blog/ai-guide/cursor-2026-09.html
│   ├─ /blog/ai-guide/gemini-workspace-2026-09.html
│   ├─ /blog/ai-guide/gpt-6-astra-sol-luna.html
│   ├─ /blog/ai-guide/grok-bot-vs-dots.html
│   ├─ /blog/ai-guide/refero-mcp.html
│   ├─ /blog/ai-guide/superwhisper-2026-09.html
│   ├─ /blog/dog/home-grooming.html
│   ├─ /blog/dog/puppy-preparation.html
│   ├─ /blog/dog/seasonal-health-care.html
│   ├─ /blog/dog/trust-relationship.html
│   ├─ /blog/inspection/aircon-cleaning.html
│   ├─ /blog/inspection/drone-wall-inspection.html
│   ├─ /blog/inspection/gutter-cleaning.html
│   ├─ /blog/inspection/manhole-safety.html
│   ├─ /blog/inspection/sewer-camera-methods.html
│   ├─ /blog/inspection/sewer-damage-report.html
│   ├─ /blog/inspection/sewer-exam-study.html
│   ├─ /blog/inspection/sewer-news-2026-10.html
│   ├─ /blog/inspection/sewer-qualifications.html
│   └─ /blog/inspection/solar-panel-cleaning.html
├─ /articles/                            記事一覧（旧）
├─ /event/                               開催したイベント（2026-12-31 に告知ページから変更）
└─ /recruit/                             アルバイト募集
```

内訳（sitemap 掲載分）: トップ1 + 新設4（fde / about / privacy / insights 一覧）+ services 11 + blog 22 + articles / event / recruit 3 = **41**。
ほかに一時掲載停止 8 URL（ファイルは残置・noindex・404配信）と、Insights の個別記事 8 URL（2026-10-23 から非公開。ファイルは残置・noindex・一覧へ302）。

changefreq / priority は `scripts/generate-sitemap.mjs` の `RULES` 配列が一元管理している
（トップ 1.0、insights 一覧・fde・services 0.9、記事・about 0.8、privacy 0.3 など）。

---

## 2. トップページ（index.html）のアンカー一覧

`<main>` 内の section id を上から順に。**変更禁止**＝下層ページ・ナビから深リンクされているもの。

| id | 内容 | 変更禁止 |
|---|---|---|
| `#hero` | ファーストビュー（キャラクター・音声・テーマ切替） | |
| `#statement` | 「現場と事業に、技術を定着させる。」 | |
| `#seq` | シネマティックシーケンス（canvas + 3D） | |
| `#fde-cross` | FDE横断セクション「技術を、現場で使われる仕組みへ。」 | |
| `#business` | OUR BUSINESS（3本柱 + サービスカード） | ✔ |
| `#challenges` | COMMON ISSUES | |
| `#roadmap` | HOW WE WORK（4ステップ） | |
| `#usecases` | WHERE TO START | |
| `#news` | BULLETIN BOARD | |
| `#about` | 会社情報 | ✔ |
| `#faq` | FAQ | |
| `#contact` | お問い合わせ（Netlify Forms） | ✔ |

`#business` 内の3本柱カード（`<article>` の id）もナビが参照するため**変更禁止**:

| id | 柱 |
|---|---|
| `#pillar-construction` | Construction & Infrastructure |
| `#pillar-creative` | Creative & Tech |
| `#pillar-lifestyle` | Lifestyle |

section 以外の主要 id: `#gnav`（ヘッダー）、`#index-overlay`（INDEXオーバーレイ。`<main>` 外・body 直下）、
`#site-bgm`（BGM audio）、`#loader`。

---

## 3. 主要導線の対応表

### グローバルヘッダー（`#gnav`。`<!-- BEGIN:nav -->` 区間 = build-content.mjs が注入）

| 表示 | リンク先 |
|---|---|
| CUCULFM.LLC（ブランド） | `#hero` |
| Our Service | `#business` |
| FDE・AI実装支援 | `/fde/` |
| Construction & Infrastructure | `#pillar-construction` |
| Creative & Tech | `#pillar-creative` |
| Lifestyle | `#pillar-lifestyle` |
| Insights | `/insights/` |
| About Us | `/about/` |
| Contact | `#contact` |
| 相談する（CTA。`data-ga-event="click_consultation_cta"`） | `#contact` |
| MENU（`#btn-index-gnav`） | `#index-overlay` を開く |

### フッター（`.site-footer`）

| 列 | リンク |
|---|---|
| Services | `/fde/`・`/services/ai/`・`/services/construction/`・`/services/inspection/`・`/services/tools/`・`/services/video/`・`/services/document/`・`/services/web/`・`/services/dog/`（9件。craft は停止に伴い削除） |
| News & Company | `/insights/`・`/articles/`・`/recruit/`・`/event/`・`/services/dog/#puppies`・`/about/`・`#about`・`#contact`・`/privacy/` |
| SNS | Instagram（cuculfm_llc）・X（madarame365） |

### INDEXオーバーレイ（`#index-overlay`。3グループ）

| グループ | リンク |
|---|---|
| Services（9件） | フッター Services 列と同一の9件（`/fde/` 〜 `/services/dog/`） |
| News & Info（5件） | `/insights/`・`/articles/`・`/recruit/`・`/event/`・`/services/dog/#puppies` |
| Company（5件） | `/about/`・`#about`・`#contact`・`tel:09062623842`・`/privacy/` |

---

## 4. sitemap から除外しているもの

`scripts/generate-sitemap.mjs` 冒頭の `SKIP_DIRS` / `SKIP_FILES` に列挙。

| 除外 | 対象 |
|---|---|
| `SKIP_DIRS` | `.git` `.netlify` `.claude` `node_modules` `__pycache__` `scripts` `docs` `note` `documents` `terminals` `character-design` `content` `images` `audio` `videos` `logo` |
| `SKIP_FILES` | `404.html` |
| メタタグ | `<meta name="robots" content="noindex">` のページ（404.html が該当） |

補足:

- `character-design/` は sitemap 外だが**配信は生きている**（トップの3Dキャラが
  `/character-design/phantom-dj/model.glb` を読むため。_redirects で塞ぐのは開発用の `viewer-procedural.html` のみ）
- `index.html` はディレクトリURL（末尾スラッシュ）へ正規化、それ以外は `.html` を外して掲載（2026-09-25 統一）
- lastmod は git 最終コミット日（未コミット・git 管理外は mtime）

---

## 5. _redirects の概要

役割は2つ。詳細・経緯コメントは `_redirects` 実ファイル参照。

### 配信停止（`404!` force。社内向けファイルの公開防止・2026-08-29）

| パス | 備考 |
|---|---|
| `/docs/*` `/content/*` `/scripts/*` | ディレクトリごと停止 |
| `/AGENTS.md` `/CLAUDE.md` `/SEO_LMO_BEST_PRACTICES.md` | ルート直下の .md |
| `/character-design/phantom-dj/viewer-procedural.html` | 開発用ビューアのみ（model.glb は配信継続。viewer.html は /services/web/ の制作実績として公開しているため 2026-08-30 に遮断解除） |
| `/note/*` | 有料記事の下書き（`note/paid/`）。ファイルは残し、配信だけ停止（2026-12-31） |
| `/services/ai-tools/*` `/services/media/*` `/services/condo/*` `/services/custom/*` `/services/craft/*` | 一時掲載停止（2026-08-30 発注者指示） |

末尾の `!`（force）が無いと実在ファイルが優先されてルールが効かない（実測済み）。
日本語ファイル名（会社内容.md）はパス一致が効かなかったため docs/ へ移動して対応した。

### 301 リダイレクト（統廃合の受け皿）

| 旧 | 新 |
|---|---|
| `/top-v2/*` | `/`（トップ昇格に伴う） |
| `/blog/dog/dog-care-basics.html` | `/blog/dog/home-grooming.html` |
| `/blog/construction/*` | `/services/construction/` |
| `/blog/craft/*` `/blog/tools/*` | `/services/tools/` |
| `/blog/custom/*` | `/services/tools/` |
| `/blog/document/*` `/blog/media/*` `/blog/video/*` | `/services/video/` |
| `/blog/condo/*` | `/` |
| `/blog/ai-tools/*` `/blog/ai/*` | `/services/ai/` |
| `/blog/web/*` | `/services/web/` |

---

## 6. URL設計のルール

| ルール | 内容 |
|---|---|
| 基本形 | ディレクトリURL + 末尾スラッシュ（`/fde/` `/insights/fde-toha/`）。実体は各ディレクトリの `index.html` |
| `.html` 直URLの例外 | `/blog/` 配下の記事と `/services/dog/breeds/detail.html` のみ |
| 文字種 | 英小文字 + ハイフン（`saas-vs-custom` `pet-floor`）。アンダースコア・大文字・日本語は使わない |
| 記事スラッグ | ローマ字/英語の意味が通る短い語（`fde-toha` `genba-dx`）。計画時の `sas-vs-custom` は `saas-vs-custom` に修正済み |
| 新設ページ | ルート直下（`/fde/` `/about/`）または `/insights/` 配下。`/services/` 配下は既存事業のみ |
| sitemap への反映 | ページ追加・削除後に `node scripts/generate-sitemap.mjs` を実行して sitemap.xml を再生成する |
