"""Stamp the serial and price in the corner of catalogue photos, in place.

Run from the business folder:
  python3 _tools/stamp_photos.py DM.ER.31 DM.ER.32   stamp these photos (after intake, or after a price change)
  python3 _tools/stamp_photos.py                       stamp every photo in the catalogue

Reads Catalogue/catalogue.csv and overwrites Catalogue/photos/<PREFIX>.<TYPE>/<serial>.jpg. The stamp is an opaque box of
fixed size, so stamping again (for example after a price change) covers the old stamp completely.
Landscape photos are turned into portrait first, without cutting anything out: the band at the bottom where a stamp
sits is trimmed (so an old stamp never shows), then the whole photo is centred on a 3:4 portrait frame filled with a
blurred, enlarged copy of itself. Portrait photos are left as they are.
Prints how many were stamped, plus any serial with no photo or not in the catalogue.
"""
import csv
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
CATALOGUE = ROOT / "Catalogue"
FONT = "/System/Library/Fonts/HelveticaNeue.ttc"
WIDEST = "DM.ER.9999  ·  TTD 99999"  # box is sized for this, so every stamp has the same box
configs = list(ROOT.glob("*/config/app.config.json"))
if len(configs) != 1:
    sys.exit(f"fail: expected one */config/app.config.json, found {len(configs)}")
CURRENCY = json.loads(configs[0].read_text())["business"]["currency"]


def stamp_box(w, h, draw):
    """Where the stamp goes on a w x h photo: (font, pad, box)."""
    size = max(24, w // 18)
    font = ImageFont.truetype(FONT, size)
    pad = size // 2
    left, top, right, bottom = draw.textbbox((0, 0), WIDEST, font=font)
    return font, pad, (pad, h - pad - (bottom - top) - 2 * pad, pad + (right - left) + 2 * pad, h - pad)


def to_portrait(img):
    w, h = img.size
    if w <= h:
        return img, False
    _, pad, box = stamp_box(w, h, ImageDraw.Draw(img))
    img = img.crop((0, 0, w, box[1] - pad))  # drop the stamp band
    w, h = img.size
    W, H = w, round(w * 4 / 3)
    scale = H / h
    bg = img.resize((round(w * scale), H)).crop(((round(w * scale) - W) // 2, 0, (round(w * scale) - W) // 2 + W, H))
    bg = bg.filter(ImageFilter.GaussianBlur(max(8, W // 40)))
    bg = Image.blend(bg, Image.new("RGB", bg.size, (243, 236, 224)), 0.35)
    bg.paste(img, (0, (H - h) // 2))
    return bg, True


def stamp(path, text):
    img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    img, cropped = to_portrait(img)
    if cropped:
        print(f"portrait: {path.name} was landscape, now set on a portrait frame")
    w, h = img.size
    size = max(24, w // 18)
    font = ImageFont.truetype(FONT, size)
    pad = size // 2
    draw = ImageDraw.Draw(img)
    left, top, right, bottom = draw.textbbox((0, 0), WIDEST, font=font)
    box = (pad, h - pad - (bottom - top) - 2 * pad, pad + (right - left) + 2 * pad, h - pad)
    draw.rounded_rectangle(box, radius=pad // 2, fill=(30, 30, 30))
    t_left, t_top, _, _ = draw.textbbox((0, 0), text, font=font)
    draw.text((box[0] + pad - t_left, box[1] + pad - t_top), text, font=font, fill=(255, 255, 255))
    img.save(path, quality=90)


with open(CATALOGUE / "catalogue.csv", newline="") as f:
    reader = csv.DictReader(f)
    price_col = next(c for c in reader.fieldnames if c.startswith("price"))
    rows = {r["serial"]: r for r in reader}

wanted = sys.argv[1:] or list(rows)
done, problems = 0, []
for serial in wanted:
    r = rows.get(serial)
    path = CATALOGUE / "photos" / serial.rsplit(".", 1)[0] / f"{serial}.jpg"
    if not r:
        problems.append(f"{serial} not in catalogue.csv")
    elif not path.exists():
        problems.append(f"{serial} has no photo")
    else:
        price = f"{CURRENCY} {r[price_col]}" if r[price_col] else "price to confirm"
        stamp(path, f"{serial}  ·  {price}")
        done += 1

print(f"{done} stamped in Catalogue/photos/")
for p in problems:
    print(f"fail: {p}")
sys.exit(1 if problems else 0)
