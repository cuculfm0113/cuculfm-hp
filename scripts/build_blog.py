#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
CUCUL FM Blog Builder

Source of truth: blog/**.md
Output (public): blog/**.html  (same basename; Plan A)

No external dependencies.

- canonical・og:url・og:image は公開URL（https://cucul-fm.com/…）で出す
- favicon などの <link> と計測タグは articles/index.html から写す
- 本文と冒頭の画像は、同じ場所に .webp があればそちらを <img> に使う
  （og:image・twitter:image・JSON-LD は .png のまま。.webp は scripts/make-webp.py で作る）
- 上部の「相談する」と記事末の相談枠は、フォルダ名（inspection / dog）で決まる → CATEGORY_CTA
"""

from __future__ import annotations

import html as _html
import json
import os
import re
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Tuple, List


ROOT = Path(__file__).resolve().parents[1]
BLOG_DIR = ROOT / "blog"
SITE = "https://cucul-fm.com"
DEFAULT_OG_IMAGE = SITE + "/images/ogp/ogp-default.png"
# favicon などの <link> と計測タグの写し元。記事のビルドで上書きされないページを使う
REFERENCE_HTML = ROOT / "articles" / "index.html"


@dataclass
class Article:
    title: str
    date_display: str
    date_iso: Optional[str]
    category: str
    author: str
    hero_image: Optional[Tuple[str, str]]  # (src, alt)
    description: str
    body_md: str
    rel_css: str
    rel_back: str
    rel_home: str


def _strip_markdown(text: str) -> str:
    s = text
    s = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = re.sub(r"`([^`]+)`", r"\1", s)
    s = s.replace("**", "").replace("*", "")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _normalize_date_iso(date_display: str) -> Optional[str]:
    s = date_display.strip()
    # 2026.01.01
    m = re.search(r"(\d{4})\.(\d{2})\.(\d{2})", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    # 2024年12月10日
    m = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日", s)
    if m:
        y, mo, d = m.group(1), int(m.group(2)), int(m.group(3))
        return f"{y}-{mo:02d}-{d:02d}"
    # 2025-12-16
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    return None


def _best_og_image(url: str) -> str:
    # If it's an Unsplash image, try to ensure it's share-friendly size.
    if "images.unsplash.com/" not in url:
        return url
    if "w=" in url or "h=" in url:
        return url
    joiner = "&" if "?" in url else "?"
    return f"{url}{joiner}w=1200&h=600&fit=crop"


def _first_paragraph(md: str) -> str:
    lines = md.splitlines()
    buf: List[str] = []
    in_code = False
    for ln in lines:
        if ln.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        if not ln.strip():
            if buf:
                break
            continue
        if ln.lstrip().startswith(("#", "-", "*", ">", "|")):
            continue
        if re.match(r"^\d+\.\s+", ln.strip()):
            continue
        if ln.strip().startswith("![" ):
            continue
        buf.append(ln.strip())
        # stop paragraph on next blank in outer loop
    return _strip_markdown(" ".join(buf))


# ---------------------------------------------------------------- 公開URL・画像・共通の <head>
# build_blog_guide.py（AI記事）も、ここの関数を使う

def site_url(rel_path: Path) -> str:
    """ページの公開URL。本番（Netlify の Pretty URLs）に合わせて .html を外す。"""
    rel = rel_path.relative_to(ROOT).as_posix()
    if rel.endswith("/index.html"):
        rel = rel[: -len("index.html")]
    elif rel.endswith(".html"):
        rel = rel[: -len(".html")]
    return SITE + "/" + rel


def is_remote(src: str) -> bool:
    return re.match(r"^(?:https?:)?//|^data:", src) is not None


def local_path(src: str, md_dir: Path) -> Path:
    """記事から見た画像パスを、リポジトリ内の実ファイルのパスにする。"""
    return (ROOT / src.lstrip("/") if src.startswith("/") else md_dir / src).resolve()


def absolute_asset(src: str, md_dir: Path) -> str:
    if is_remote(src):
        return src
    return SITE + "/" + local_path(src, md_dir).relative_to(ROOT).as_posix()


def image_size(path: Path):
    """PNG / JPEG / WebP の幅・高さ（標準ライブラリのみ）。読めなければ None。"""
    try:
        data = path.read_bytes()
    except OSError:
        return None
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", data[16:24])
        return w, h
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        kind = data[12:16]
        if kind == b"VP8X":
            return (int.from_bytes(data[24:27], "little") + 1,
                    int.from_bytes(data[27:30], "little") + 1)
        if kind == b"VP8L":
            bits = int.from_bytes(data[21:25], "little")
            return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        if kind == b"VP8 ":
            w, h = struct.unpack("<HH", data[26:30])
            return w & 0x3FFF, h & 0x3FFF
        return None
    if data[:2] == b"\xff\xd8":
        i = 2
        while i < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack(">HH", data[i + 5:i + 9])
                return w, h
            seg = struct.unpack(">H", data[i + 2:i + 4])[0]
            i += 2 + seg
    return None


def img_attrs(src: str, md_dir: Path) -> str:
    size = None if is_remote(src) else image_size(local_path(src, md_dir))
    return f' width="{size[0]}" height="{size[1]}"' if size else ""


def prefer_webp(src: str, md_dir: Path) -> str:
    """同じ場所に .webp がある .png は、.webp のパスに替える。なければそのまま返す。"""
    if is_remote(src) or not src.lower().endswith(".png"):
        return src
    webp = src[: -len(".png")] + ".webp"
    return webp if local_path(webp, md_dir).is_file() else src


def head_shared_blocks():
    """全ページ共通の favicon 群と計測タグを REFERENCE_HTML から写す（字下げは記事に合わせる）。"""
    ref = REFERENCE_HTML.read_text(encoding="utf-8")
    icons = re.search(r'([ \t]*<link rel="icon" href="/favicon\.ico".*?<meta name="theme-color"[^>]*>\n)', ref, re.S)
    analytics = re.search(r"(<!-- 計測。.*?<!-- END:analytics -->\n)", ref, re.S)
    if not icons or not analytics:
        raise SystemExit(f"favicon か計測タグが見つかりません: {REFERENCE_HTML.relative_to(ROOT)}")
    return re.sub(r"^[ \t]+", "  ", icons.group(1), flags=re.M), analytics.group(1)


# ---------------------------------------------------------------- 相談の案内

COMPANY_TEL = ("090-6262-3842", "tel:09062623842")
SHOP_TEL = ("0277-54-1311", "tel:0277541311")
CTA_ATTR = 'data-ga-event="click_consultation_cta"'


def _cta_inspection(md_path: Path) -> str:
    # 下水道の記事だけ「下水道の」と名乗る。エアコン・雨樋などは調査・清掃とだけ書く
    sewer = md_path.stem.startswith(("sewer-", "manhole-"))
    title = "下水道の調査・清掃を相談する" if sewer else "調査・清掃を相談する"
    what = "下水道の管路調査や清掃" if sewer else "調査・清掃"
    return f"""
    <aside class="article-cta" aria-labelledby="article-cta-title">
      <p class="article-cta__eyebrow">CONSULTATION</p>
      <h2 id="article-cta-title" class="article-cta__title">{title}</h2>
      <p>関東圏で、{what}のご相談を受けています。場所や状況が固まっていない段階でも構いません。</p>
      <div class="article-cta__actions">
        <a class="article-cta__btn" href="/?from=inspection#contact" {CTA_ATTR}>フォームで相談する</a>
        <a class="article-cta__btn article-cta__btn--line" href="{COMPANY_TEL[1]}" data-ga-event="click_phone">電話 {COMPANY_TEL[0]}</a>
      </div>
      <p class="article-cta__more"><a href="/services/inspection/">調査・清掃の事業ページを見る</a></p>
    </aside>
"""


def _cta_dog(md_path: Path) -> str:
    # 店（for all dogs CUCUL）は会社とは別の事業者。予約などは店へ、床は会社のフォームへ分ける
    return f"""
    <aside class="article-cta" aria-labelledby="article-cta-title">
      <p class="article-cta__eyebrow">CONSULTATION</p>
      <h2 id="article-cta-title" class="article-cta__title">犬のことを相談する</h2>
      <div class="article-cta__split">
        <section>
          <h3>予約・子犬・トリミング</h3>
          <p>協力店の for all dogs CUCUL（群馬県桐生市）が受け付けています。ククルFMとは別の事業者が運営するお店です。</p>
          <div class="article-cta__actions">
            <a class="article-cta__btn article-cta__btn--line" href="/services/dog/#shop">お店の案内を見る</a>
            <a class="article-cta__btn article-cta__btn--line" href="{SHOP_TEL[1]}">電話 {SHOP_TEL[0]}</a>
          </div>
        </section>
        <section>
          <h3>ペットの床</h3>
          <p>ペットの床の施工は、ククルFMが承ります。広さや今の床の種類が分かれば、あわせてお知らせください。</p>
          <div class="article-cta__actions">
            <a class="article-cta__btn" href="/?from=pet-floor#contact" {CTA_ATTR}>ペットの床を相談する</a>
          </div>
          <p class="article-cta__more"><a href="/services/dog/pet-floor/">ペットの床のページを見る</a></p>
        </section>
      </div>
    </aside>
"""


# フォルダ名 → （上部ボタンの行き先, 記事末の相談枠）。ここにないフォルダは、上部ボタンだけを出す
CATEGORY_CTA = {
    "inspection": ("/?from=inspection#contact", _cta_inspection),
    "dog": ("/?from=dog#contact", _cta_dog),
}


def parse_md(md_path: Path) -> Article:
    raw = md_path.read_text(encoding="utf-8")
    lines = raw.splitlines()

    title = ""
    hero: Optional[Tuple[str, str]] = None
    date_display = ""
    category = ""
    author = "ククルFM編集部"
    summary = ""

    # Extract header block (until first ---)
    sep_idx = None
    for i, ln in enumerate(lines):
        if ln.strip() == "---":
            sep_idx = i
            break

    header_lines = lines[:sep_idx] if sep_idx is not None else lines[:20]
    body_lines = lines[sep_idx + 1 :] if sep_idx is not None else lines

    for ln in header_lines:
        if not title and ln.startswith("# "):
            title = ln[2:].strip()
            continue
        if hero is None:
            m = re.match(r"!\[(.*?)]\((.*?)\)", ln.strip())
            if m:
                hero = (m.group(2).strip(), m.group(1).strip() or title or "image")
                continue
        m = re.match(r"\*\*公開日\*\*:\s*(.+?)\s*$", ln.strip())
        if m and not date_display:
            date_display = m.group(1).strip()
            continue
        m = re.match(r"\*\*カテゴリ\*\*:\s*(.+?)\s*$", ln.strip())
        if m and not category:
            category = m.group(1).strip()
            continue
        m = re.match(r"\*\*著者\*\*:\s*(.+?)\s*$", ln.strip())
        if m:
            author = m.group(1).strip()
            continue
        m = re.match(r"\*\*概要\*\*:\s*(.+?)\s*$", ln.strip())
        if m:
            summary = m.group(1).strip()
            continue

    if not title:
        title = md_path.stem
    if not category:
        # fallback from directory name
        category = md_path.parent.name
    if not date_display:
        date_display = ""

    body_md = "\n".join(body_lines).strip() + "\n"
    description = summary or _first_paragraph(body_md) or title
    description = (description[:117] + "…") if len(description) > 120 else description

    date_iso = _normalize_date_iso(date_display) if date_display else None

    # Calculate relative path depth from blog directory
    # e.g., blog/ai/chatgpt/file.md -> depth 2 (ai/chatgpt/)
    try:
        rel_to_blog = md_path.relative_to(BLOG_DIR)
        depth = len(rel_to_blog.parts) - 1  # exclude filename
    except ValueError:
        depth = 1

    # Build relative paths based on depth
    up = "../" * depth
    rel_css = f"{up}style.css"
    rel_back = f"{up}../articles/index.html"
    rel_home = f"{up}../index.html"

    return Article(
        title=title,
        date_display=date_display,
        date_iso=date_iso,
        category=category,
        author=author,
        hero_image=hero,
        description=description,
        body_md=body_md,
        rel_css=rel_css,
        rel_back=rel_back,
        rel_home=rel_home,
    )


def _escape(s: str) -> str:
    return _html.escape(s, quote=True)


def _render_inlines(text: str) -> str:
    # Escape first
    s = _escape(text)

    # Inline code: `code`
    def repl_code(m):
        return f"<code>{m.group(1)}</code>"

    s = re.sub(r"`([^`]+)`", repl_code, s)

    # Links: [text](url)
    def repl_link(m):
        label = m.group(1)
        url = m.group(2)
        # already escaped
        attrs = ""
        if url.startswith("http"):
            attrs = ' target="_blank" rel="noopener"'
        return f'<a href="{url}"{attrs}>{label}</a>'

    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", repl_link, s)

    # Bold: **text**
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    # Italic: *text*
    s = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", s)

    return s


def md_to_html(md: str) -> str:
    lines = md.splitlines()
    out: List[str] = []

    in_code = False
    code_buf: List[str] = []

    in_ul = False
    in_ol = False

    in_blockquote = False

    table_header: Optional[List[str]] = None
    table_rows: List[List[str]] = []
    in_table = False

    def close_lists():
        nonlocal in_ul, in_ol
        if in_ul:
            out.append("</ul>")
            in_ul = False
        if in_ol:
            out.append("</ol>")
            in_ol = False

    def close_blockquote():
        nonlocal in_blockquote
        if in_blockquote:
            out.append("</blockquote>")
            in_blockquote = False

    def flush_table():
        nonlocal in_table, table_header, table_rows
        if not in_table:
            return
        out.append("<table>")
        if table_header:
            out.append("<thead><tr>" + "".join(f"<th>{_render_inlines(c.strip())}</th>" for c in table_header) + "</tr></thead>")
        if table_rows:
            out.append("<tbody>")
            for r in table_rows:
                out.append("<tr>" + "".join(f"<td>{_render_inlines(c.strip())}</td>" for c in r) + "</tr>")
            out.append("</tbody>")
        out.append("</table>")
        in_table = False
        table_header = None
        table_rows = []

    def flush_code():
        nonlocal in_code, code_buf
        if in_code:
            out.append("<pre><code>" + _escape("\n".join(code_buf)) + "</code></pre>")
            in_code = False
            code_buf = []

    paragraph_buf: List[str] = []

    def flush_paragraph():
        nonlocal paragraph_buf
        if paragraph_buf:
            txt = " ".join(paragraph_buf).strip()
            if txt:
                out.append(f"<p>{_render_inlines(txt)}</p>")
        paragraph_buf = []

    def is_table_divider(ln: str) -> bool:
        s = ln.strip()
        if "|" not in s:
            return False
        # looks like: | --- | --- |
        parts = [p.strip() for p in s.strip("|").split("|")]
        return all(re.match(r"^:?-{3,}:?$", p) for p in parts if p)

    for ln in lines:
        raw_ln = ln.rstrip("\n")
        s = raw_ln.strip()

        # fenced code
        if s.startswith("```"):
            flush_paragraph()
            close_lists()
            close_blockquote()
            flush_table()
            if in_code:
                flush_code()
            else:
                in_code = True
                code_buf = []
            continue

        if in_code:
            code_buf.append(raw_ln)
            continue

        # table detection
        if "|" in s and not s.startswith(">"):
            # candidate header row, if next line is divider we will handle when divider hits
            if in_table:
                # data row
                row = [c.strip() for c in s.strip("|").split("|")]
                table_rows.append(row)
                continue
            # start table when see header; don't emit yet until divider line comes
            if table_header is None and s.count("|") >= 2:
                # peek-ish: handle via divider recognition line; we'll buffer header and wait
                # If this line is divider (unlikely) skip
                if is_table_divider(s):
                    continue
                # store header temp and mark "pending table" using table_header but in_table False
                table_header = [c.strip() for c in s.strip("|").split("|")]
                continue

        if table_header is not None and is_table_divider(s):
            flush_paragraph()
            close_lists()
            close_blockquote()
            in_table = True
            table_rows = []
            continue

        # if we had a header buffered but table didn't start, flush it back as paragraph
        if table_header is not None and not in_table and s and not is_table_divider(s):
            # turn the buffered header into paragraph, then continue parsing current line normally
            paragraph_buf.append("| " + " | ".join(table_header) + " |")
            table_header = None

        # close table when blank line or non-table content
        if in_table and (not s or "|" not in s):
            flush_table()

        # HR
        if s == "---":
            flush_paragraph()
            close_lists()
            close_blockquote()
            flush_table()
            out.append("<hr>")
            continue

        # headings
        m = re.match(r"^(#{1,4})\s+(.*)$", s)
        if m:
            flush_paragraph()
            close_lists()
            close_blockquote()
            flush_table()
            level = len(m.group(1))
            if level == 1:
                # in-body H1 is demoted to H2 to keep template H1 unique
                level = 2
            out.append(f"<h{level}>{_render_inlines(m.group(2).strip())}</h{level}>")
            continue

        # blockquote
        if s.startswith(">"):
            flush_paragraph()
            close_lists()
            flush_table()
            if not in_blockquote:
                out.append("<blockquote>")
                in_blockquote = True
            out.append(f"<p>{_render_inlines(s.lstrip('>').strip())}</p>")
            continue
        else:
            close_blockquote()

        # images (standalone line)
        m = re.match(r"^!\[(.*?)]\((.*?)\)\s*$", s)
        if m:
            flush_paragraph()
            close_lists()
            flush_table()
            alt = _escape(m.group(1).strip() or "image")
            src = _escape(m.group(2).strip())
            out.append(f'<p><img src="{src}" alt="{alt}" loading="lazy"></p>')
            continue

        # lists
        m_ul = re.match(r"^[-*]\s+(.*)$", s)
        m_ol = re.match(r"^\d+\.\s+(.*)$", s)
        if m_ul:
            flush_paragraph()
            flush_table()
            close_blockquote()
            if in_ol:
                out.append("</ol>")
                in_ol = False
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            out.append(f"<li>{_render_inlines(m_ul.group(1).strip())}</li>")
            continue
        if m_ol:
            flush_paragraph()
            flush_table()
            close_blockquote()
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if not in_ol:
                out.append("<ol>")
                in_ol = True
            out.append(f"<li>{_render_inlines(m_ol.group(1).strip())}</li>")
            continue

        if not s:
            flush_paragraph()
            close_lists()
            flush_table()
            continue

        # normal paragraph
        paragraph_buf.append(s)

    flush_paragraph()
    close_lists()
    close_blockquote()
    flush_table()
    flush_code()

    return "\n".join(out).strip() + "\n"


def _hero_html(a: Article, md_dir: Path) -> str:
    if not a.hero_image:
        return ""
    src, alt = a.hero_image
    shown = prefer_webp(src, md_dir)
    attrs = img_attrs(shown, md_dir) if shown != src else ""
    return (
        f'<div class="article-featured-image">'
        f'<img src="{_escape(shown)}" alt="{_escape(alt)}"{attrs} loading="lazy">'
        f"</div>"
    )


def _body_images_to_webp(body: str, md_dir: Path) -> str:
    def repl(m):
        src = _html.unescape(m.group(1))
        shown = prefer_webp(src, md_dir)
        if shown == src:
            return m.group(0)
        return f'<img src="{_escape(shown)}" alt="{m.group(2)}"{img_attrs(shown, md_dir)} loading="lazy">'

    return re.sub(r'<img src="([^"]*)" alt="([^"]*)" loading="lazy">', repl, body)


def render_article(a: Article, out_path: Path) -> str:
    md_dir = out_path.parent
    url = site_url(out_path)
    og_img = _best_og_image(absolute_asset(a.hero_image[0], md_dir)) if a.hero_image else DEFAULT_OG_IMAGE
    hero_img_html = _hero_html(a, md_dir)
    body_html = _body_images_to_webp(md_to_html(a.body_md), md_dir)
    icons, analytics = head_shared_blocks()
    contact_href, cta_block = CATEGORY_CTA.get(md_dir.name, ("/#contact", None))
    cta_html = cta_block(out_path) if cta_block else ""

    # minimal JSON-LD Article
    date_published = a.date_iso or ""
    json_ld = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": a.title,
        "datePublished": date_published,
        "dateModified": date_published,
        # 「（協力店）」のような補足は画面だけに出し、構造化データには名前だけを入れる
        "author": {"@type": "Organization", "name": re.sub(r"（[^）]*）$", "", a.author)},
        "publisher": {"@type": "Organization", "name": "CUCUL FM LLC"},
    }
    if a.hero_image:
        json_ld["image"] = [og_img]

    json_ld_str = json.dumps(json_ld, ensure_ascii=False)
    # Avoid accidental </script> termination
    json_ld_str = json_ld_str.replace("</", "<\\/")

    # Consistent back link text
    back_text = "記事一覧へ戻る"

    time_html = f'<time class="article-date">{_escape(a.date_display)}</time>' if a.date_display else ""

    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{_escape(a.title)} | CUCUL FM</title>
  <meta name="description" content="{_escape(a.description)}">
  <link rel="canonical" href="{url}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="{url}">
  <meta property="og:locale" content="ja_JP">
  <meta property="og:title" content="{_escape(a.title)} | CUCUL FM">
  <meta property="og:description" content="{_escape(a.description)}">
  <meta property="og:image" content="{_escape(og_img)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{_escape(a.title)} | CUCUL FM">
  <meta name="twitter:description" content="{_escape(a.description)}">
  <meta name="twitter:image" content="{_escape(og_img)}">
  <script type="application/ld+json">{json_ld_str}</script>
{icons}  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&family=Orbitron:wght@500;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="{_escape(a.rel_css)}">
{analytics}</head>
<body>
  <header class="blog-header blog-header--cta">
    <div class="header-container">
      <a href="{_escape(a.rel_back)}" class="back-link">
        <svg viewBox="0 0 24 24" fill="none"><path d="M19 12H5M5 12L12 19M5 12L12 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span>{_escape(back_text)}</span>
      </a>
      <a href="{_escape(a.rel_home)}" class="header-logo">CUCUL FM</a>
      <a class="header-cta" href="{contact_href}" {CTA_ATTR}>相談する</a>
    </div>
  </header>

  <article class="article-container">
    <header class="article-header">
      <span class="article-category">{_escape(a.category)}</span>
      <h1 class="article-title">{_escape(a.title)}</h1>
      <div class="article-meta">
        {time_html}
        <span class="article-author">{_escape(a.author)}</span>
      </div>
    </header>

    {hero_img_html}

    <div class="article-content">
{body_html}
    </div>
{cta_html}  </article>

  <footer class="blog-footer">
    <p class="footer-text">© 2026 CUCUL FM LLC. All rights reserved.</p>
  </footer>
</body>
</html>
"""


def build(md_files: Optional[List[Path]] = None, allow_all: bool = False):
    if not BLOG_DIR.exists():
        raise SystemExit(f"blog dir not found: {BLOG_DIR}")

    if md_files is None:
        if not allow_all:
            raise SystemExit(
                "全件ビルドは下書きHTMLの noindex を消します。"
                "対象の .md を指定するか、意図があるときだけ --all を付けてください。"
            )
        md_files = sorted(BLOG_DIR.glob("**/*.md"))

    count = 0
    for md_path in md_files:
        md_path = Path(md_path)
        if not md_path.is_absolute():
            md_path = ROOT / md_path
        # skip draft storage
        if "note" in md_path.parts:
            continue
        # 解説記事（blog/ai-guide/）は別テンプレート。scripts/build_blog_guide.py で出力する
        if "ai-guide" in md_path.parts:
            continue
        out_html = md_path.with_suffix(".html")
        a = parse_md(md_path)
        html_txt = render_article(a, out_html)
        out_html.write_text(html_txt, encoding="utf-8")
        count += 1

    print(f"Built {count} html files from md.")


if __name__ == "__main__":
    import sys

    argv = sys.argv[1:]
    allow_all = "--all" in argv
    paths = [Path(a) for a in argv if a != "--all"]
    if paths:
        build(paths)
    else:
        build(allow_all=allow_all)


