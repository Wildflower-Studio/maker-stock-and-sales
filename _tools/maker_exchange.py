"""Shared helpers for Maker Data Exchange Protocol v1 files (see `<dashboard>/PROTOCOL.md`).

Used by make_seed.py, read_backup.py and make_restore.py. Not run on its own.
Validation needs the jsonschema package (python3 -m pip install --user jsonschema).
"""
import base64
import csv
import hashlib
import io
import json
import re
import secrets
import string
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOGUE = ROOT / "Catalogue"
DATA = ROOT / "Data"
configs = list(ROOT.glob("*/config/app.config.json"))
if len(configs) != 1:
    raise SystemExit(f"fail: expected one */config/app.config.json, found {len(configs)}")
CONFIG = json.loads(configs[0].read_text())
DASHBOARD = configs[0].parent.parent
SCHEMA = DASHBOARD / "protocol" / "maker-exchange-v1.schema.json"
PREFIX = CONFIG["serials"]["prefix"]
CUR = CONFIG["business"]["currency"]
BUSINESS = CONFIG["business"]["short_name"]
APP = CONFIG.get("receipt_app", {})
CUSTOM = APP.get("custom_category") or {}
CUSTOM_CODES = [CUSTOM.get("code")] + CUSTOM.get("legacy_codes", []) if CUSTOM.get("code") else []
EXCHANGE = DATA / "exchange"     # files made for the phone (kept out of git)
BACKUPS = DATA / "backups"       # backups from the phone (kept out of git)
PHOTO_MAX = 800                  # longest side of photos sent to the phone, px


def now_ts():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def rand6():
    return "".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(6))


def file_id(kind, origin=None):
    d = datetime.now()
    if kind == "update":
        return f"UPD.{origin}.{d:%Y%m%d}.{rand6()}"
    if kind == "restore":
        return f"RST.{d:%Y%m%d}.{rand6()}"
    return f"BAK.{d:%Y%m%d}.{d:%H%M}.{rand6()}"


def envelope(kind, created_by, records, files=None, **extra):
    doc = {"protocol": "maker-exchange", "version": 1, "kind": kind,
           "id": file_id(kind, "WS" if created_by == "workspace" else "LLM"),
           "created_at": now_ts(), "created_by": created_by, "business": BUSINESS, "currency": CUR}
    doc.update(extra)
    doc["records"] = records
    if files:
        doc["files"] = files
    return doc


def photo_bytes(path, max_side=PHOTO_MAX):
    from PIL import Image, ImageOps
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((max_side, max_side), Image.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=78, optimize=True, progressive=True)
        return out.getvalue()


def file_record(data, name, media_type="image/jpeg", ref=None, fid=None):
    rec = {"ref": ref} if ref else {"id": fid}
    rec.update({"media_type": media_type, "name": name, "sha256": hashlib.sha256(data).hexdigest(),
                "data": base64.b64encode(data).decode()})
    return rec


def file_data(rec):
    return base64.b64decode(rec["data"])


def money_ok(v):
    return v is None or (isinstance(v, (int, float)) and v >= 0 and abs(round(v * 100) - v * 100) < 1e-6)


def validate(doc):
    """Returns a list of problems (empty when the file is valid)."""
    try:
        import jsonschema
    except ImportError:
        raise SystemExit("fail: needs the jsonschema package: python3 -m pip install --user jsonschema")
    schema = json.loads(SCHEMA.read_text())
    errs = [f"{'/'.join(map(str, e.path)) or 'file'}: {e.message[:200]}"
            for e in jsonschema.Draft202012Validator(schema).iter_errors(doc)]

    def walk(o, where):
        if isinstance(o, dict):
            for k, v in o.items():
                if k in ("price", "list_price", "total", "gross", "deductions", "net", "amount") and not money_ok(v):
                    errs.append(f"{where}/{k}: amount with more than 2 decimals")
                elif isinstance(v, (dict, list)):
                    walk(v, f"{where}/{k}")
        elif isinstance(o, list):
            for i, v in enumerate(o):
                walk(v, f"{where}/{i}")
    walk(doc.get("records", {}), "records")
    # v1.8.3: the file must be this business's, and a backup or restore holds complete records
    # (the schema's x-required-when-new lists are notes to readers; jsonschema does not enforce them).
    if doc.get("business") != BUSINESS:
        errs.append(f"business is {doc.get('business')!r}, not {BUSINESS!r}")
    if doc.get("currency") != CUR:
        errs.append(f"currency is {doc.get('currency')!r}, not {CUR!r}")
    if doc.get("kind") in ("backup", "restore"):
        defs = schema.get("$defs", {})
        coll_def = {"types": "type", "locations": "location", "pieces": "piece", "movements": "movement", "sales": "sale", "customers": "customer",
                    "deliveries": "delivery", "stock_checks": "stock_check", "store_reports": "store_report", "cost_categories": "cost_category",
                    "costs": "cost", "time_entries": "time_entry"}
        for coll, recs in (doc.get("records") or {}).items():
            need = (defs.get(coll_def.get(coll, ""), {}) or {}).get("x-required-when-new", [])
            for i, rec in enumerate(recs if isinstance(recs, list) else []):
                missing = [f for f in need if isinstance(rec, dict) and f not in rec]
                if missing:
                    errs.append(f"records/{coll}/{i}: missing {', '.join(missing)}")
    for f in doc.get("files", []):
        if hashlib.sha256(file_data(f)).hexdigest() != f.get("sha256"):
            errs.append(f"files/{f.get('id') or f.get('ref')}: sha256 does not match")
    return errs


def write(doc, path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    return path


def read(path):
    return json.loads(Path(path).read_text())


def rows(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def money(v):
    """CSV money: 150 not 150.0; blank for unknown."""
    if v is None or v == "":
        return ""
    v = float(v)
    return str(int(v)) if v == int(v) else f"{v:.2f}".rstrip("0")


def num(s):
    s = (s or "").strip()
    if not s:
        return None
    v = float(s)
    return int(v) if v == int(v) else round(v, 2)


def seq_of(key):
    """Sequence of a phone-issued number: DM.ER.12 -> ('serial:ER', 12), R.2026.11.21.3 -> ('receipt:2026.11.21', 3)."""
    key = str(key or "")
    m = re.fullmatch(r"([A-Z]+)\.([A-Z]+)\.(\d+)", key)
    if m and m.group(1) == PREFIX:
        return f"serial:{m.group(2)}", int(m.group(3))
    m = re.fullmatch(r"R\.(\d{4}\.\d{2}\.\d{2})\.(\d+)", key)
    if m:
        return f"receipt:{m.group(1)}", int(m.group(2))
    m = re.fullmatch(r"(C|MV|SC|F|EX|TL)\.(\d+)", key)
    if m:
        return m.group(1), int(m.group(2))
    return None
