"""Build the Receipt MVP (offline sales and receipts web app) into a folder ready to host.

Run from the business folder:
  python3 _tools/build_receipt_app.py

Reads the app config (`*/config/app.config.json`, section `receipt_app`, including its feature switches), `Catalogue/types.csv`,
`Catalogue/locations.csv` and `Data/expense_categories.csv`, plus the app source in `<dashboard>/src/receipt-mvp/app/`. Writes everything to the config's
`receipt_app.build_dir` (default `src/receipt-mvp/dist/`), replacing what is there.

Since app v1.2 the hosted folder holds only the app, the business contact for receipts, and starting types
and locations. Pieces, photos, sales and customers never go to the host: they reach the phone as protocol
files (PROTOCOL.md), made by _tools/make_seed.py and later updates.

Prints a summary, or `fail: <why>` and exits 1 (missing photo for a piece, bad config).
"""
import csv
import hashlib
import json
import os
import re
import shutil
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
CATALOGUE = ROOT / "Catalogue"
configs = list(ROOT.glob("*/config/app.config.json"))
if len(configs) != 1:
    sys.exit(f"fail: expected one */config/app.config.json, found {len(configs)}")
CONFIG_PATH = configs[0]
DASHBOARD = CONFIG_PATH.parent.parent
CONFIG = json.loads(CONFIG_PATH.read_text())
APP_CFG = CONFIG.get("receipt_app") or {}
SRC = DASHBOARD / "src" / "receipt-mvp" / "app"
DIST = DASHBOARD / APP_CFG.get("build_dir", "src/receipt-mvp/dist/")
if "--out" in sys.argv:  # build somewhere else, for example a test folder, leaving dist/ untouched
    DIST = Path(sys.argv[sys.argv.index("--out") + 1]).expanduser().resolve()


def fail(why):
    print(f"fail: {why}")
    sys.exit(1)


def rows(name, folder=None):
    with open((folder or CATALOGUE) / name, newline="") as f:
        return list(csv.DictReader(f))


def cost_categories():
    """Starting cost categories (v1.7) from Data/expense_categories.csv; the phone keeps its own copy once it logs a cost."""
    path = ROOT / "Data" / "expense_categories.csv"
    if not path.exists():
        return []
    return [{"code": c["code"], "name": c.get("name") or c["code"], "notes": c.get("meaning") or None, "active": c.get("active", "Y") != "N"}
            for c in rows(path.name, path.parent)]


def font(size):
    for p in ("/System/Library/Fonts/Supplemental/Didot.ttc", "/System/Library/Fonts/Supplemental/Georgia.ttf"):
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def make_icon(path, size, text, colors, mark=None):
    bg, fg = colors.get("accent", "#2b2420"), colors.get("on_header", "#f6f1ea")
    img = Image.new("RGB", (size, size), bg)
    if mark:
        with Image.open(mark) as m:
            alpha = m.convert("RGBA").split()[3]
            alpha = alpha.crop(alpha.getbbox())
            alpha.thumbnail((int(size * 0.62), int(size * 0.66)), Image.LANCZOS)
            ink = Image.new("RGB", alpha.size, fg)
            img.paste(ink, ((size - alpha.width) // 2, (size - alpha.height) // 2), alpha)
    else:
        d = ImageDraw.Draw(img)
        f = font(int(size * 0.3))
        box = d.textbbox((0, 0), text, font=f)
        w, h = box[2] - box[0], box[3] - box[1]
        d.text(((size - w) / 2 - box[0], (size - h) / 2 - box[1]), text, font=f, fill=fg)
    img.save(path, "PNG")


def brand_asset(src, out, max_w, max_h):
    """Copy a logo PNG, trimmed and shrunk. The app tints it with CSS (it is used as a mask)."""
    with Image.open(src) as im:
        im = im.convert("RGBA")
        im = im.crop(im.split()[3].getbbox())
        im.thumbnail((max_w, max_h), Image.LANCZOS)
        im.save(out, "PNG", optimize=True)


def main():
    if not SRC.is_dir():
        fail(f"app source missing: {SRC}")
    business = CONFIG["business"]
    types = rows("types.csv")
    locations = rows("locations.csv")
    default_name = APP_CFG.get("default_location")
    default = next((l["code"] for l in locations if l["location"] == default_name or l["code"] == default_name), None)
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True)
    # Since v1.2 the build holds only the app and business settings. Pieces, photos, sales and customers reach
    # the phone as protocol files (PROTOCOL.md): the seed once, then updates. Types and locations are included
    # as starting values so the app works before the seed; the phone's own copies replace them after.
    data = {
        "business": {
            "name": business["name"],
            "short_name": business["short_name"],
            "currency": business["currency"],
            "contact_name": business["contact"]["name"],
            "contact_phone": business["contact"]["phone"],
            "contact_email": business["contact"]["email"],
            "instagram": business.get("instagram", ""),
            "owner_instagram": business.get("owner_instagram", ""),
        },
        "provider_credit": CONFIG.get("provider", {}).get("credit", ""),
        "app": {k: v for k, v in APP_CFG.items() if k not in ("build_dir", "photo_width", "brand")},
        "serial_prefix": CONFIG["serials"]["prefix"],
        "bootstrap": {
            "types": [{"code": t["code"], "name": t["type"], "active": not t.get("notes", "").startswith("Retired")} for t in types],
            "locations": [{"code": l["code"], "name": l["location"], "kind": l["kind"], "terms": l.get("terms") or None,
                           "active": l.get("active", "Y") == "Y"} for l in locations],
            "default_location": default,
            "cost_categories": cost_categories(),
        },
    }
    if not default or next(l["kind"] for l in locations if l["code"] == default) != "market":
        fail(f"receipt_app.default_location {default_name!r} is not a market in locations.csv")

    for f in SRC.iterdir():
        if f.is_file() and f.name != "sw.template.js":
            shutil.copy2(f, DIST / f.name)
    demo = (APP_CFG.get("demo") or {}).get("file")
    if demo and os.environ.get("MAKER_NO_DEMO") != "1":   # a public demo: the made-up records (a restore file from demo/make_demo.mjs) go with the app
        src = ROOT / "demo" / demo
        if not src.exists():
            fail(f"demo file missing: {src} (run node demo/make_demo.mjs first)")
        shutil.copy2(src, DIST / demo)
    (DIST / "data.js").write_text("window.APP_DATA = " + json.dumps(data, ensure_ascii=False, indent=1) + ";\n")

    brand = APP_CFG.get("brand") or {}
    colors = dict(brand.get("colors") or {})
    # A look being tried (receipt_app.brand.trial_colors) goes only into builds for the test address:
    # deploy.py test sets MAKER_TRIAL=1. Live builds and the automated checks never use it.
    if os.environ.get("MAKER_TRIAL") == "1" and brand.get("trial_colors"):
        colors.update(brand["trial_colors"])
        print("trial colours (test address only): " + ", ".join(f"{k} {v}" for k, v in brand["trial_colors"].items()))
    mark = (DASHBOARD / brand["mark"]).resolve() if brand.get("mark") else None
    wordmark = (DASHBOARD / brand["wordmark"]).resolve() if brand.get("wordmark") else None
    for f, label in ((mark, "mark"), (wordmark, "wordmark")):
        if f and not f.exists():
            fail(f"brand {label} not found: {f}")
    if mark:
        brand_asset(mark, DIST / "brand-mark.png", 240, 300)
    if wordmark:
        brand_asset(wordmark, DIST / "brand-wordmark.png", 720, 80)
    css_vars = "".join(f"  --{k.replace('_', '-')}: {v};\n" for k, v in colors.items())
    css_vars += f"  --has-mark: {1 if mark else 0};\n"
    trial = os.environ.get("MAKER_TRIAL") == "1" and bool(brand.get("trial_colors"))
    (DIST / "theme.css").write_text(("/* trial colours: test address only */\n" if trial else "") + ":root {\n" + css_vars + "}\n")
    html = (DIST / "index.html").read_text()
    html = html.replace("<html lang=\"en\">", "<html lang=\"en\" class=\"" + ("has-mark " if mark else "") + ("has-wordmark" if wordmark else "") + "\">")
    if colors.get("header"):
        html = html.replace('content="#2b2420"', 'content="' + colors["header"] + '"')
    (DIST / "index.html").write_text(html)

    app_name = APP_CFG.get("app_name", business["short_name"])
    make_icon(DIST / "icon-180.png", 180, business["short_name"], colors, mark)
    make_icon(DIST / "icon-512.png", 512, business["short_name"], colors, mark)
    (DIST / "manifest.webmanifest").write_text(json.dumps({
        "name": app_name,
        "short_name": app_name,
        "start_url": "./",
        "scope": "./",
        "display": "standalone",
        "background_color": colors.get("bg", "#f6f1ea"),
        "theme_color": colors.get("header", "#2b2420"),
        "icons": [
            {"src": "icon-180.png", "sizes": "180x180", "type": "image/png"},
            {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"},
        ],
    }, indent=1))
    (DIST / "robots.txt").write_text("User-agent: *\nDisallow: /\n")
    (DIST / "_headers").write_text(
        "/*\n  X-Robots-Tag: noindex, nofollow\n  Referrer-Policy: no-referrer\n"
        "/sw.js\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n/\n  Cache-Control: no-cache\n"
    )

    files = sorted(str(p.relative_to(DIST)) for p in DIST.rglob("*") if p.is_file() and p.name not in ("_headers", "robots.txt"))
    digest = hashlib.sha256()
    for name in files:
        digest.update(name.encode())
        digest.update((DIST / name).read_bytes())
    sw = (SRC / "sw.template.js").read_text()
    digest.update(sw.encode())
    version = digest.hexdigest()[:10]
    precache = ["./"] + [n for n in files if n != "index.html"] + ["index.html"]
    sw = sw.replace("__VERSION__", version).replace("__FILES__", json.dumps(precache))
    (DIST / "sw.js").write_text(sw)
    for name in ("index.html", "app.js"):
        text = (DIST / name).read_text()
        (DIST / name).write_text(re.sub(r"__VERSION__", version, text))

    size = sum(p.stat().st_size for p in DIST.rglob("*") if p.is_file())
    print("built {}  version {}".format(DIST.relative_to(ROOT) if str(DIST).startswith(str(ROOT)) else DIST, version))
    print("app only: pieces, photos, sales and customers reach the phone through protocol files (see PROTOCOL.md)")

if __name__ == "__main__":
    main()
