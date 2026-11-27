"""Make the demo business's brand and product pictures: all drawn here, no real photos.

Run from the repository root:
  python3 demo/make_assets.py

Writes:
  Dashboard/brand/mark.png, Dashboard/brand/wordmark.png   logo masks (the app tints them with the brand colours)
  demo/photos/<n>.jpg                                       one illustrated "photo" per catalogue piece
  demo/catalogue.json                                       the made-up catalogue the demo generator reads

Deterministic: the same files every run (fixed random seed). Needs Pillow.
"""
import json
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "Dashboard" / "brand"
PHOTOS = ROOT / "demo" / "photos"
rnd = random.Random(20261127)

COLOURS = {
    "gold": (201, 160, 72), "silver": (190, 195, 200), "copper": (184, 115, 70), "brass": (181, 150, 80),
    "turquoise": (64, 176, 170), "coral": (235, 120, 100), "sea glass": (150, 200, 185), "pearl": (238, 232, 220),
    "black": (40, 40, 44), "amber": (214, 140, 40), "jade": (70, 140, 100), "rose": (220, 150, 160),
    "indigo": (70, 70, 140), "shell": (236, 214, 196), "wood": (150, 105, 70), "lapis": (40, 70, 150),
    "citrine": (230, 190, 70), "garnet": (140, 30, 50), "moonstone": (215, 220, 230), "seed bead": (200, 90, 60),
    "lavender": (170, 150, 200), "hibiscus": (210, 60, 90), "cocoa": (110, 70, 50), "vanilla": (240, 225, 190),
    "lime": (170, 200, 80), "mango": (240, 160, 50), "sorrel": (170, 40, 50), "sea salt": (225, 230, 230),
    "coconut": (245, 240, 230), "cedar": (160, 110, 80), "frangipani": (250, 235, 200), "nutmeg": (150, 95, 60),
}


def colours_in(name):
    low = name.lower()
    found = [c for w, c in sorted(COLOURS.items(), key=lambda kv: -len(kv[0])) if w in low]
    return found or [(180, 160, 140)]


# ---------- the made-up catalogue ----------
METALS = ["Gold", "Silver", "Copper", "Brass"]
STONES = ["turquoise", "coral", "sea glass", "pearl", "amber", "jade", "lapis", "citrine", "garnet", "moonstone", "shell", "wood", "rose", "indigo"]
EAR = ["drop earrings", "hoop earrings", "bar earrings", "stud earrings", "fringe earrings", "crescent earrings"]
COLLECTIONS = ["Low Tide", "Night Market", "Sargasso", None, None]
SCENTS = ["Hibiscus and lime", "Cocoa and vanilla", "Sea salt and cedar", "Mango and nutmeg", "Sorrel and frangipani", "Lavender and coconut"]


def catalogue():
    items = []

    def add(type_, name, price, materials=None, collection=None):
        items.append({"type": type_, "name": name, "price": price, "materials": materials, "collection": collection})

    for _ in range(50):
        m, s, e = rnd.choice(METALS), rnd.choice(STONES), rnd.choice(EAR)
        add("ER", f"{m} and {s} {e}", rnd.choice([120, 150, 150, 180, 200, 250]), f"{m.lower()} wire, {s}", rnd.choice(COLLECTIONS))
    for _ in range(14):
        m, s = rnd.choice(METALS), rnd.choice(STONES)
        add("R", f"{m} wire ring with {s}", rnd.choice([100, 120, 150, 180]), f"{m.lower()} wire, {s}", rnd.choice(COLLECTIONS))
    for _ in range(14):
        m, s = rnd.choice(METALS), rnd.choice(STONES)
        add("NC", f"{m} chain necklace with {s} pendant", rnd.choice([220, 250, 300, 350, 400]), f"{m.lower()} chain, {s}", rnd.choice(COLLECTIONS))
    for _ in range(12):
        s, t = rnd.choice(STONES), rnd.choice(["seed bead", "gold", "silver"])
        add("BR", f"{s.capitalize()} and {t} bracelet", rnd.choice([120, 150, 180, 200]), f"{t}, {s}", rnd.choice(COLLECTIONS))
    for _ in range(3):
        m, s = rnd.choice(METALS), rnd.choice(STONES)
        add("ST", f"{m} and {s} necklace and earring set", rnd.choice([450, 500, 600]), f"{m.lower()}, {s}", "Night Market")
    for scent in SCENTS:
        for _ in range(3):
            add("CD", f"{scent} candle", rnd.choice([150, 180]), "soy wax, cotton wick, glass jar")
    for scent in SCENTS:
        add("BB", f"{scent} body butter", rnd.choice([120, 140]), "shea, cocoa butter, coconut oil")
    for i, it in enumerate(items, start=1):
        it["photo"] = f"{i:03d}.jpg"
    return items


# ---------- drawing ----------
W, H = 600, 750


def background():
    base = rnd.choice([(238, 233, 224), (229, 234, 230), (240, 236, 230), (226, 230, 236), (236, 228, 220)])
    img = Image.new("RGB", (W, H), base)
    px = img.load()
    for y in range(H):
        for x in range(0, W, 2):
            n = rnd.randint(-6, 6) - int(18 * y / H)
            c = tuple(max(0, min(255, v + n)) for v in base)
            px[x, y] = c
            if x + 1 < W:
                px[x + 1, y] = c
    return img


def shade(c, k):
    return tuple(max(0, min(255, int(v * k))) for v in c)


def shadow(img, box, radius=18):
    sh = Image.new("L", (W, H), 0)
    ImageDraw.Draw(sh).ellipse(box, fill=90)
    sh = sh.filter(ImageFilter.GaussianBlur(radius))
    dark = Image.new("RGB", (W, H), (60, 55, 50))
    img.paste(dark, (0, 0), sh)


def drop(d, cx, top, cols, style):
    metal, stone = cols[0], cols[-1]
    d.line([(cx, top - 70), (cx, top)], fill=metal, width=5)
    d.arc([cx - 18, top - 100, cx + 18, top - 64], 180, 360, fill=metal, width=5)
    if style == "hoop":
        d.ellipse([cx - 60, top, cx + 60, top + 130], outline=metal, width=9)
        d.ellipse([cx - 14, top + 112, cx + 14, top + 140], fill=stone)
    elif style == "bar":
        d.rectangle([cx - 8, top, cx + 8, top + 150], fill=metal)
        d.ellipse([cx - 22, top + 140, cx + 22, top + 184], fill=stone)
    elif style == "fringe":
        for i in range(-4, 5):
            d.line([(cx, top), (cx + i * 14, top + 140 + abs(i) * -8)], fill=stone, width=6)
        d.ellipse([cx - 16, top - 10, cx + 16, top + 22], fill=metal)
    elif style == "crescent":
        d.arc([cx - 60, top, cx + 60, top + 120], 60, 300, fill=metal, width=24)
        d.ellipse([cx - 14, top + 106, cx + 14, top + 134], fill=stone)
    elif style == "stud":
        d.ellipse([cx - 34, top - 40, cx + 34, top + 28], fill=stone, outline=metal, width=6)
    else:
        d.polygon([(cx, top), (cx - 42, top + 110), (cx, top + 170), (cx + 42, top + 110)], fill=stone)
        d.line([(cx, top), (cx - 42, top + 110), (cx, top + 170), (cx + 42, top + 110), (cx, top)], fill=metal, width=4)


def draw_piece(it):
    img = background()
    cols = colours_in(it["name"])
    t = it["type"]
    if t in ("ER", "ST"):
        style = next((s for s in ("hoop", "bar", "fringe", "crescent", "stud") if s in it["name"]), "drop")
        shadow(img, (130, 520, 470, 600))
        d = ImageDraw.Draw(img)
        if t == "ST":
            d.arc([150, 120, 450, 470], 20, 160, fill=cols[0], width=6)
            d.polygon([(300, 470), (270, 540), (300, 590), (330, 540)], fill=cols[-1])
            drop(d, 150, 470, cols, "stud")
            drop(d, 450, 470, cols, "stud")
        else:
            drop(d, 215, 280, cols, style)
            drop(d, 385, 280, cols, style)
    elif t == "R":
        shadow(img, (170, 470, 430, 560))
        d = ImageDraw.Draw(img)
        d.ellipse([180, 300, 420, 520], outline=cols[0], width=26)
        d.ellipse([255, 230, 345, 320], fill=cols[-1], outline=shade(cols[0], 0.8), width=6)
        d.ellipse([275, 248, 300, 270], fill=shade(cols[-1], 1.35))
    elif t == "NC":
        shadow(img, (200, 560, 400, 640))
        d = ImageDraw.Draw(img)
        for a in range(200, 341, 4):
            x = 300 + 210 * math.cos(math.radians(a)) * -1
            y = 140 + 300 * math.sin(math.radians(a)) * -1
            d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=cols[0])
        d.ellipse([255, 430, 345, 560], fill=cols[-1], outline=cols[0], width=6)
    elif t == "BR":
        shadow(img, (150, 470, 450, 570))
        d = ImageDraw.Draw(img)
        for a in range(0, 360, 15):
            x = 300 + 150 * math.cos(math.radians(a))
            y = 380 + 90 * math.sin(math.radians(a))
            c = cols[(a // 15) % len(cols)]
            d.ellipse([x - 20, y - 20, x + 20, y + 20], fill=c, outline=shade(c, 0.75), width=2)
    elif t == "CD":
        shadow(img, (160, 590, 440, 660))
        d = ImageDraw.Draw(img)
        wax = colours_in(it["name"])[0]
        d.rectangle([180, 330, 420, 620], fill=shade(wax, 1.05))
        d.ellipse([180, 300, 420, 360], fill=shade(wax, 1.15))
        d.ellipse([180, 590, 420, 650], fill=shade(wax, 0.9))
        d.rectangle([180, 430, 420, 520], fill=(250, 248, 240))
        d.line([(300, 330), (300, 290)], fill=(50, 40, 30), width=4)
        d.ellipse([285, 220, 315, 292], fill=(255, 196, 80))
        d.ellipse([292, 248, 308, 288], fill=(255, 240, 190))
    elif t == "BB":
        shadow(img, (150, 560, 450, 630))
        d = ImageDraw.Draw(img)
        cream = colours_in(it["name"])[0]
        d.rounded_rectangle([170, 390, 430, 600], 30, fill=(245, 242, 236), outline=(210, 205, 195), width=3)
        d.rounded_rectangle([160, 330, 440, 400], 18, fill=shade(cream, 0.85))
        d.rectangle([200, 450, 400, 540], fill=shade(cream, 1.1))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    return img


def font(size):
    for p in ("/System/Library/Fonts/Supplemental/Didot.ttc", "/System/Library/Fonts/Supplemental/Georgia.ttf",
              "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"):
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def brand():
    BRAND.mkdir(parents=True, exist_ok=True)
    # mark: a crescent moon over two waves, white on transparent (used as a mask)
    s = 600
    m = Image.new("L", (s, s), 0)
    d = ImageDraw.Draw(m)
    d.ellipse([110, 60, 490, 440], fill=255)
    d.ellipse([200, 20, 560, 380], fill=0)
    for i, y in enumerate((470, 530)):
        pts = [(x, y + 18 * math.sin((x - 90) / 50 + i)) for x in range(90, 511, 4)]
        d.line(pts, fill=255, width=22)
    out = Image.new("RGBA", (s, s), (255, 255, 255, 0))
    out.putalpha(m)
    out.save(BRAND / "mark.png")
    # wordmark
    f = font(110)
    text = "DRIFTWOOD MOON"
    box = ImageDraw.Draw(Image.new("L", (1, 1))).textbbox((0, 0), text, font=f)
    w, h = box[2] - box[0] + 40, box[3] - box[1] + 40
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).text((20 - box[0], 20 - box[1]), text, font=f, fill=255)
    out = Image.new("RGBA", (w, h), (255, 255, 255, 0))
    out.putalpha(m)
    out.save(BRAND / "wordmark.png")


def main():
    brand()
    PHOTOS.mkdir(parents=True, exist_ok=True)
    items = catalogue()
    for it in items:
        draw_piece(it).resize((480, 600), Image.LANCZOS).save(PHOTOS / it["photo"], "JPEG", quality=80, optimize=True)
    (ROOT / "demo" / "catalogue.json").write_text(json.dumps(items, indent=1) + "\n")
    print(f"brand mark and wordmark in {BRAND.relative_to(ROOT)}; {len(items)} pieces drawn in {PHOTOS.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
