"""Make the Noto Sans JP subset used by the page.

Usage:  python -I scripts/subset-font.py <path to NotoSansJP[wght].ttf>
Needs:  pip install fonttools brotli   (a throwaway venv is fine)

The characters are every character found in site/index.html and site/assets/*.js (so a new industry's wording is
covered once you re-run this), plus printable ASCII. The list is written to site/assets/fonts/charset.txt and
tests/lp.test.mjs checks that the page text stays inside it.
"""
import pathlib
import sys

from fontTools import subset

root = pathlib.Path(__file__).resolve().parent.parent
site = root / "site"
chars = set(chr(c) for c in range(0x20, 0x7F))
for path in [site / "index.html", *sorted((site / "assets").glob("*.js"))]:
    chars.update(path.read_text(encoding="utf-8"))
chars -= set("\r\n\t")
charset = "".join(sorted(chars))

out_dir = site / "assets" / "fonts"
out_dir.mkdir(parents=True, exist_ok=True)
(out_dir / "charset.txt").write_text(charset, encoding="utf-8", newline="")

options = subset.Options()
options.flavor = "woff2"
options.layout_features = ["*"]
options.notdef_outline = True
font = subset.load_font(sys.argv[1], options)
subsetter = subset.Subsetter(options)
subsetter.populate(text=charset)
subsetter.subset(font)
subset.save_font(font, str(out_dir / "NotoSansJP-subset.woff2"), options)
print(f"{len(charset)} characters")
