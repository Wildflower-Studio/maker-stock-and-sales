"""Read a backup from the phone: check it, keep it, and write the CSV mirror (PROTOCOL.md section 10).

Run from the business folder:
  python3 _tools/read_backup.py FILE.maker.json                 check only: prints what is in it and what would change
  python3 _tools/read_backup.py FILE.maker.json --write         keeps it in Data/backups/ and rewrites the mirror CSVs
  python3 _tools/read_backup.py FILE.maker.json --out DIR       writes the mirror into DIR instead (for tests or a look)

The mirror is for reading and analysis, never edited as the record (the phone is the record). It writes
Catalogue/catalogue.csv, sets.csv, types.csv, locations.csv, stock_movements.csv (movements not voided, with
id, date_precision and source added), Data/customers.csv (phone, email and merged_into added) and
Data/sales.csv (one row per sale line, voided ones included) and Catalogue/stock_checks.csv; from app v1.7 also
Data/expenses.csv and Catalogue/materials.csv (costs not voided, split by the materials category in config),
Data/expense_categories.csv (once the phone keeps its own categories) and Data/time_log.csv (hours not voided). Photos of new pieces
and Special Product lines are written to Catalogue/photos/ when not already there (existing photos are never
overwritten); new piece photos are then stamped with _tools/stamp_photos.py, like the rest of the catalogue.

Prints a summary, or `fail: <why>` lines and exits 1 (nothing written).
"""
import csv
import shutil
import sys
from pathlib import Path

import maker_exchange as X

CAT_COLS = ["serial", "type", "name", "design", "collection", "materials", "recipe", "price_ttd", "one_of_a_kind", "set_serial",
            "photo", "date_created", "status", "notes"]
SET_COLS = ["set_serial", "name", "components", "set_price_ttd", "status", "photo"]
MOV_COLS = ["date", "serial", "qty", "movement", "location", "price_ttd", "sold_as_set", "delivery_id", "customer_id", "notes",
            "id", "date_precision", "source"]
CUST_COLS = ["customer_id", "name", "contact", "instagram", "first_seen", "source", "tags", "crm_id", "notes", "phone", "email", "merged_into"]
SALE_COLS = ["receipt_id", "line_id", "date", "time", "serial", "description", "price_ttd", "list_price_ttd", "location", "event",
             "customer_id", "buyer_name", "buyer_phone", "buyer_email", "buyer_instagram", "payment_method", "receipt_channel",
             "receipt_sent", "line_voided", "sale_voided", "notes"]

EXP_COLS = ["date", "category", "description", "amount_ttd", "location", "paid_to", "receipt", "notes", "id", "supplier_contact"]
MAT_COLS = ["date", "item", "qty", "unit", "cost_ttd", "supplier", "event", "reorder_level", "id", "notes", "supplier_contact"]


def yn(v):
    return {True: "Y", False: "N"}.get(v, "")


def photo_path(serial):
    return f"photos/{serial.rsplit('.', 1)[0]}/{serial}.jpg"


def keep_order(items, path, col):
    """The phone returns records sorted by key; keep the order already in the CSV (it sets the app's category order), new ones last."""
    try:
        known = [row[col] for row in X.rows(path)]
    except FileNotFoundError:
        known = []
    at = {c: i for i, c in enumerate(known)}
    return sorted(items, key=lambda x: (at.get(x["code"], len(known)), x["code"]))


def mirror(doc):
    r = doc["records"]
    r = dict(r, types=keep_order(r.get("types", []), X.CATALOGUE / "types.csv", "code"),
             locations=keep_order(r.get("locations", []), X.CATALOGUE / "locations.csv", "code"))
    loc_name = {l["code"]: l["name"] for l in r.get("locations", [])}
    files = {f["id"]: f for f in doc.get("files", [])}
    order = {t["code"]: i for i, t in enumerate(r.get("types", []))}
    pieces = sorted(r.get("pieces", []), key=lambda p: (order.get(p["type"], 99), int(p["serial"].split(".")[2])))
    out = {}
    out["Catalogue/catalogue.csv"] = (CAT_COLS, [{
        "serial": p["serial"], "type": p["type"], "name": p["name"], "design": p.get("design") or "", "collection": p.get("collection") or "",
        "materials": p.get("materials") or "", "recipe": p.get("recipe") or "", "price_ttd": X.money(p.get("price")),
        "one_of_a_kind": yn(p.get("one_of_a_kind")), "set_serial": p.get("set_serial") or "", "photo": photo_path(p["serial"]) if p.get("photo") else "",
        "date_created": p["date_created"], "status": p["status"], "notes": p.get("notes") or ""} for p in pieces])
    out["Catalogue/sets.csv"] = (SET_COLS, [{
        "set_serial": p["serial"], "name": p["name"].split(":")[0], "components": p.get("components") or "", "set_price_ttd": X.money(p.get("price")),
        "status": "split" if p["status"] == "split" else "intact", "photo": photo_path(p["serial"]) if p.get("photo") else ""}
        for p in pieces if p["type"] == "ST"])
    out["Catalogue/types.csv"] = (["code", "type", "notes"], [{"code": t["code"], "type": t["name"], "notes": t.get("notes") or ""} for t in r.get("types", [])])
    out["Catalogue/locations.csv"] = (["location", "code", "kind", "terms", "active", "contact", "notes", "commission_pct", "rent_ttd"], [{
        "location": l["name"], "code": l["code"], "kind": l["kind"], "terms": l.get("terms") or "", "active": yn(l["active"]),
        "contact": l.get("contact") or "", "notes": l.get("notes") or "",
        "commission_pct": "" if l.get("commission_pct") is None else X.money(l["commission_pct"]), "rent_ttd": "" if l.get("rent") is None else X.money(l["rent"])} for l in r.get("locations", [])])
    mv = sorted((m for m in r.get("movements", []) if not m.get("voided")), key=lambda m: (m["date"], int(m["id"].split(".")[1])))

    def src(m):
        s = m.get("source")
        if not s:
            return ""
        return s["type"] + " " + str(s.get("line") if s["type"] == "sale" else s.get("id")) + (f" line {s['line']} rev {s['report_rev']}" if s["type"] == "store_report" else "")
    out["Catalogue/stock_movements.csv"] = (MOV_COLS, [{
        "date": m["date"], "serial": m["serial"], "qty": "1", "movement": m["kind"], "location": loc_name.get(m["location"], m["location"]),
        "price_ttd": X.money(m.get("price")), "sold_as_set": "", "delivery_id": m.get("delivery_id") or "", "customer_id": m.get("customer_id") or "",
        "notes": m.get("notes") or "", "id": m["id"], "date_precision": m["date_precision"], "source": src(m)} for m in mv])
    custs = sorted(r.get("customers", []), key=lambda c: int(c["id"].split(".")[1]))
    out["Data/customers.csv"] = (CUST_COLS, [{
        "customer_id": c["id"], "name": c.get("name") or "", "contact": c.get("phone") or c.get("email") or "", "instagram": c.get("instagram") or "",
        "first_seen": c["first_seen"], "source": c["source"], "tags": "; ".join(c.get("tags") or []), "crm_id": c.get("crm_id") or "",
        "notes": c.get("notes") or "", "phone": c.get("phone") or "", "email": c.get("email") or "", "merged_into": c.get("merged_into") or ""} for c in custs])
    rows = []
    for s in sorted(r.get("sales", []), key=lambda s: s["created_at"]):
        b = s.get("buyer") or {}
        for l in s["lines"]:
            rows.append({"receipt_id": s["id"], "line_id": l["id"], "date": s["date"], "time": s["time"], "serial": l["serial"],
                         "description": l["description"], "price_ttd": X.money(l["price"]), "list_price_ttd": X.money(l.get("list_price")),
                         "location": loc_name.get(s["location"], s["location"]), "event": s.get("event") or "", "customer_id": s.get("customer_id") or "",
                         "buyer_name": b.get("name") or "", "buyer_phone": b.get("phone") or "", "buyer_email": b.get("email") or "",
                         "buyer_instagram": b.get("instagram") or "", "payment_method": s["payment"], "receipt_channel": (s.get("receipt") or {}).get("channel") or "",
                         "receipt_sent": yn((s.get("receipt") or {}).get("sent")), "line_voided": yn(l.get("voided")), "sale_voided": yn(s.get("voided")),
                         "notes": s.get("notes") or ""})
    out["Data/sales.csv"] = (SALE_COLS, rows)
    out["Catalogue/stock_checks.csv"] = (["check_id", "date", "location", "found", "missing", "unexpected", "notes"], [{
        "check_id": c["id"], "date": c["date"], "location": loc_name.get(c["location"], c["location"]), "found": "; ".join(c.get("found") or []),
        "missing": "; ".join(c.get("missing") or []), "unexpected": "; ".join(c.get("unexpected") or []), "notes": c.get("notes") or ""}
        for c in sorted(r.get("stock_checks", []), key=lambda c: int(c["id"].split(".")[1]))])
    # v1.7: costs and time. Materials go to materials.csv, every other cost to expenses.csv (one home per cost).
    mat = (X.APP.get("features", {}).get("costs") or {}).get("materials_category", "materials")
    costs = sorted((c for c in r.get("costs", []) if not c.get("voided")), key=lambda c: (c["date"], int(c["id"].split(".")[1])))
    out["Data/expenses.csv"] = (EXP_COLS, [{
        "date": c["date"], "category": c["category"], "description": c.get("description") or "", "amount_ttd": X.money(c["amount"]),
        "location": loc_name.get(c.get("location"), c.get("location") or ""), "paid_to": c.get("paid_to") or "",
        "receipt": f"{c['id']}.jpg" if c.get("receipt") else "", "notes": "; ".join(x for x in (c.get("event"), c.get("notes")) if x), "id": c["id"],
        "supplier_contact": c.get("supplier_contact") or ""} for c in costs if c["category"] != mat])
    out["Catalogue/materials.csv"] = (MAT_COLS, [{
        "date": c["date"], "item": c.get("description") or "", "qty": X.money(c.get("qty")) if c.get("qty") is not None else "", "unit": c.get("unit") or "",
        "cost_ttd": X.money(c["amount"]), "supplier": c.get("paid_to") or "", "event": "purchase", "reorder_level": "",
        "id": c["id"], "notes": "; ".join(x for x in (c.get("event"), c.get("notes")) if x),
        "supplier_contact": c.get("supplier_contact") or ""} for c in costs if c["category"] == mat])
    if r.get("cost_categories"):
        cats = keep_order(r["cost_categories"], X.DATA / "expense_categories.csv", "code")
        out["Data/expense_categories.csv"] = (["code", "name", "meaning", "active"], [{
            "code": c["code"], "name": c["name"], "meaning": c.get("notes") or "", "active": yn(c.get("active"))} for c in cats])
    out["Data/time_log.csv"] = (["date", "hours", "activity", "event", "notes", "id"], [{
        "date": t["date"], "hours": X.money(t["hours"]), "activity": t["activity"], "event": t.get("event") or "", "notes": t.get("notes") or "", "id": t["id"]}
        for t in sorted((t for t in r.get("time_entries", []) if not t.get("voided")), key=lambda t: (t["date"], int(t["id"].split(".")[1])))])
    photos = []
    for c in costs:
        if c.get("receipt") in files:
            photos.append((f"Data/receipts/{c['id']}.jpg", files[c["receipt"]], None))
    for p in pieces:
        if p.get("photo") in files:
            photos.append(("Catalogue/" + photo_path(p["serial"]), files[p["photo"]], None if p.get("photo_stamped") else p["serial"]))
    for s in r.get("sales", []):
        for l in s["lines"]:
            if l.get("photo") in files:
                photos.append(("Catalogue/" + photo_path(l["serial"]), files[l["photo"]], None))
    return out, photos


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    write = "--write" in sys.argv
    out_dir = Path(sys.argv[sys.argv.index("--out") + 1]) if "--out" in sys.argv else None
    if out_dir:
        args = [a for a in args if Path(a) != out_dir]
    if len(args) != 1:
        sys.exit(__doc__)
    src = Path(args[0]).expanduser()
    doc = X.read(src)
    errs = X.validate(doc)
    if doc.get("kind") != "backup":
        errs.append(f"this is a {doc.get('kind')} file, not a backup")
    if errs:
        for e in errs[:40]:
            print(f"fail: {e}")
        print("Nothing written.")
        sys.exit(1)
    r = doc["records"]
    sales = [s for s in r.get("sales", []) if not s.get("voided")]
    last = max((s["created_at"] for s in sales), default="none")
    print(f"backup {doc['id']}  rev {doc['rev']}  made {doc['created_at']}")
    print("  " + ", ".join(f"{len(v)} {k}" for k, v in r.items()) + f", {len(doc.get('files', []))} files")
    print(f"  {len(sales)} sales not voided, latest {last}; {len(doc.get('applied_updates', []))} updates applied")
    tables, photos = mirror(doc)
    base = out_dir or X.ROOT
    for rel, (cols, rows) in tables.items():
        cur = base / rel
        before = len(X.rows(cur)) if cur.exists() else 0
        print(f"  {rel}: {before} rows -> {len(rows)}")
    new_photos = [(rel, f, st) for rel, f, st in photos if not (base / rel).exists()]
    print(f"  photos to add: {len(new_photos)}")
    if not (write or out_dir):
        print("Check only. Run again with --write to keep the backup and rewrite the mirror.")
        return
    if write and not out_dir:
        X.BACKUPS.mkdir(parents=True, exist_ok=True)
        keep = X.BACKUPS / f"{doc['id']}.maker.json"
        if not keep.exists():
            shutil.copyfile(src, keep)
        print(f"kept {keep.relative_to(X.ROOT)}")
    for rel, (cols, rows) in tables.items():
        p = base / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=cols, lineterminator="\n")
            w.writeheader()
            w.writerows(rows)
    for rel, f, _ in new_photos:
        p = base / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(X.file_data(f))
    # photos of pieces made on the phone arrive unstamped; the catalogue copies carry the stamp, like every other
    to_stamp = [st for _, _, st in new_photos if st]
    if to_stamp and not out_dir:
        import subprocess
        r = subprocess.run([sys.executable, str(X.ROOT / "_tools" / "stamp_photos.py")] + to_stamp, capture_output=True, text=True, cwd=X.ROOT)
        print((r.stdout + r.stderr).strip())
    print(f"mirror written to {base}")


if __name__ == "__main__":
    main()
