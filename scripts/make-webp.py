#!/usr/bin/env python3
"""写真・画面画像の軽い版（.webp）を、元の .png のとなりに作る。

  python3 scripts/make-webp.py            # 無いもの・元より古いものだけ作る
  python3 scripts/make-webp.py --force    # 全部作り直す
  python3 scripts/make-webp.py --check    # 作らずに、足りない・古いものがあれば exit 1

ページの <img> は .webp を読む。元の .png は SNS 共有用の画像（og:image）と
記事カードの生成に使うので消さない。必要なもの: Pillow（pip install pillow）

あわせて、元の写真に埋め込まれた撮影情報（EXIF。GPS の座標を含む）を外す。
画素は再圧縮しないので画質は変わらない（縦向きのスマホ写真だけは、向きを直して書き直す）。
対象フォルダ以外の画像も、GPS の座標が残っているものは同じように外す。

現場写真を足すときは、この前に番号・黒板・ナンバープレート・他社名を塗りつぶすこと
（ぼかしは不可。docs/redesign/07-update-guide.md を参照）。
"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STAMP = ROOT / "scripts" / "webp-manifest.json"

# (対象, 横幅の上限px, 品質)
RULES = [
    ("images/gallery/*.png", 800, 80),
    ("services/dog/pet-floor/images/*.png", 1280, 80),
    ("images/blog/**/*.png", 1600, 80),
]
SKIP_NAMES = {"card-art.png"}   # カード生成の素材。ページには出ない


def orientation_and_gps(src):
    """(向きの番号, GPS があるか)。向き 1 はそのまま表示してよい画像"""
    from PIL import Image
    with Image.open(src) as im:
        exif = im.getexif()
        return exif.get(0x0112, 1), 0x8825 in exif


def without_jpeg_metadata(b):
    """EXIF・連写用の埋め込み画像などを外す。画素と色の情報（ICC）は残す"""
    out, i = bytearray(b[:2]), 2
    while b[i + 1] != 0xDA:          # 画素データの手前までが付帯情報
        size = int.from_bytes(b[i + 2:i + 4], "big") + 2
        marker, body = b[i + 1], b[i + 4:i + size]
        if not (0xE1 <= marker <= 0xEF or marker == 0xFE) or \
                (marker == 0xE2 and body.startswith(b"ICC_PROFILE")) or \
                (marker == 0xEE and body.startswith(b"Adobe")):
            out += b[i:i + size]
        i += size
    # 画素データは最初の終端（FFD9）まで。後ろに付いた2枚目以降の画像は捨てる
    end = b.index(b"\xff\xd9", i) + 2
    return bytes(out + b[i:end])


def without_png_metadata(b):
    """PNG から撮影情報と文字情報のかたまりを外す"""
    out, i = bytearray(b[:8]), 8
    while i < len(b):
        size = int.from_bytes(b[i:i + 4], "big") + 12
        if b[i + 4:i + 8] not in (b"eXIf", b"tEXt", b"iTXt", b"zTXt", b"tIME"):
            out += b[i:i + size]
        i += size
    return bytes(out)


def strip_metadata(src):
    """元画像の撮影情報を外す。拡張子が .png でも中身が JPEG のものがあるので、中身で見分ける"""
    b = before = src.read_bytes()
    jpeg, png = b[:2] == b"\xff\xd8", b[:8] == b"\x89PNG\r\n\x1a\n"
    if not (jpeg or png):
        return False
    if b"Exif" in b or b"eXIf" in b:
        turn, _ = orientation_and_gps(src)
        if turn != 1:                # 向きの情報も消えるので、先に画素のほうを回しておく
            from PIL import Image, ImageOps
            with Image.open(src) as im:
                icc, up = im.info.get("icc_profile"), ImageOps.exif_transpose(im)
            up.save(src, "JPEG" if jpeg else "PNG", icc_profile=icc, **({"quality": 95} if jpeg else {}))
            b = src.read_bytes()
    out = without_jpeg_metadata(b) if jpeg else without_png_metadata(b)
    changed = out != before
    if out != b:
        src.write_bytes(out)
    return changed


def targets():
    for pattern, width, quality in RULES:
        for src in sorted(ROOT.glob(pattern)):
            if src.name not in SKIP_NAMES:
                yield src, width, quality


def others_with_gps():
    """対象フォルダの外にある画像のうち、GPS の座標が残っているもの"""
    mine = {src for src, _, _ in targets()}
    for src in sorted(ROOT.rglob("*")):
        parts = src.relative_to(ROOT).parts
        if any(p.startswith(".") or p == "node_modules" for p in parts) or src in mine:
            continue
        if src.suffix.lower() in (".png", ".jpg", ".jpeg") and orientation_and_gps(src)[1]:
            yield src


def main(argv):
    force, check = "--force" in argv, "--check" in argv
    old = json.loads(STAMP.read_text(encoding="utf-8")) if STAMP.exists() else {}
    new, stale, before, after = {}, [], 0, 0
    for src, width, quality in targets():
        key = src.relative_to(ROOT).as_posix()
        if not check and strip_metadata(src):
            print(f"撮影情報を外した: {key}")
        # git の取得時刻に左右されないよう、更新の判定は中身のハッシュで行う
        new[key] = hashlib.sha256(src.read_bytes()).hexdigest()[:16] + f"-{width}-q{quality}"
        dst = src.with_suffix(".webp")
        if force or not dst.exists() or old.get(key) != new[key]:
            stale.append(key)
            if not check:
                from PIL import Image
                im = Image.open(src)
                im = im.convert("RGBA" if "A" in im.getbands() or "transparency" in im.info else "RGB")
                if im.width > width:
                    im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
                im.save(dst, "WEBP", quality=quality, method=6)
        if dst.exists():
            before += src.stat().st_size
            after += dst.stat().st_size
    for src in others_with_gps():
        key = src.relative_to(ROOT).as_posix()
        if check:
            stale.append(f"{key}（GPS の座標が残っている）")
        elif strip_metadata(src):
            print(f"撮影情報を外した: {key}")
    if check:
        print("\n".join(stale) or "webp はすべて最新です")
        return 1 if stale else 0
    STAMP.write_text(json.dumps(new, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(stale)} 件を作成。合計 {before // 1024:,}KB → {after // 1024:,}KB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
