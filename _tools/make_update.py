"""Make an update file for the phone (PROTOCOL.md section 11): new pieces from intake, and corrections.

Run from the business folder. Every option can be repeated; combine them in one file.
  python3 _tools/make_update.py --note R.2026.11.21.5 "Logged as card by mistake"     sale note (replaces the old one)
  python3 _tools/make_update.py --payment R.2026.11.21.5 transfer                       correct a sale's payment
  python3 _tools/make_update.py --receipt-sent R.2026.11.22.1 [whatsapp|email|image]    mark a receipt as sent (channel optional)
  python3 _tools/make_update.py --pieces Catalogue/intake/new.csv                        new pieces with photos
  python3 _tools/make_update.py --cost 2026-11-25 materials 350 "Gold wire"            a cost (v1.7), numbered EX.n by the phone
  options:
    --out FILE        where to write (default Data/exchange/update-<date>-<id>.maker.json)
    --backup FILE     the backup it is based on (default: the newest in Data/backups/)

Pieces CSV columns: photo (path from the business folder), type, name, price, and optionally materials,
collection, design, notes, date_created (default today), location (default STUDIO). Each piece goes with
a ref, numbered by the phone when the file is opened (the phone's summary lists the new serials for the
tags). Photos are sent unstamped, longest side 800 px.

Cost categories are the phone's (from the backup), else Data/expense_categories.csv. A phone before app v1.7
keeps costs aside without using them, so open a cost update only on v1.7 or later.

Checks: the backup is valid, receipts exist on it, payment methods and types are known. Prints a summary,
or `fail: <why>` and exits 1.
"""
import argparse
import sys
from datetime import date
from pathlib import Path

import maker_exchange as X


def main():
    ap = argparse.ArgumentParser(description="Make an update file for the phone")
    ap.add_argument("--note", nargs=2, action="append", default=[], metavar=("RECEIPT", "TEXT"))
    ap.add_argument("--payment", nargs=2, action="append", default=[], metavar=("RECEIPT", "METHOD"))
    ap.add_argument("--receipt-sent", nargs="+", action="append", default=[], metavar="RECEIPT [CHANNEL]")
    ap.add_argument("--pieces", action="append", default=[])
    ap.add_argument("--cost", nargs=4, action="append", default=[], metavar=("DATE", "CATEGORY", "AMOUNT", "DESCRIPTION"))
    ap.add_argument("--out")
    ap.add_argument("--backup")
    a = ap.parse_args()
    if not (a.note or a.payment or a.pieces or a.receipt_sent or a.cost):
        sys.exit(__doc__)

    backups = sorted(X.BACKUPS.glob("*.maker.json"))
    src = Path(a.backup) if a.backup else (max(backups, key=lambda p: X.read(p).get("created_at", "")) if backups else None)
    if not src:
        sys.exit("fail: no backup in Data/backups/ (an update must be based on the phone's latest backup)")
    base = X.read(src)
    errs = X.validate(base)
    if errs:
        sys.exit("fail: the backup does not validate: " + errs[0])
    sales = {s["id"]: s for s in base["records"].get("sales", [])}
    types = {t["code"] for t in base["records"].get("types", [])}
    locs = {l["code"] for l in base["records"].get("locations", [])}
    methods = X.APP.get("payment_methods", ["cash", "card", "transfer"])
    fails = []

    patch = {}
    for rid, text in a.note:
        if rid not in sales:
            fails.append(f"no sale {rid} on the phone")
        patch.setdefault(rid, {"id": rid})["notes"] = text
    for rid, method in a.payment:
        if rid not in sales:
            fails.append(f"no sale {rid} on the phone")
        if method not in methods:
            fails.append(f"payment {method!r} is not one of {', '.join(methods)}")
        patch.setdefault(rid, {"id": rid})["payment"] = method

    for args in a.receipt_sent:
        rid, ch = args[0], (args[1] if len(args) > 1 else None)
        if rid not in sales:
            fails.append(f"no sale {rid} on the phone")
        if ch not in (None, "whatsapp", "email", "image"):
            fails.append(f"receipt channel {ch!r} is not whatsapp, email or image")
        old = (sales.get(rid) or {}).get("receipt") or {}
        patch.setdefault(rid, {"id": rid})["receipt"] = {"channel": ch or old.get("channel"), "sent": True, "sent_at": old.get("sent_at")}

    pieces, moves, files = [], [], []
    n = 0
    for csvp in a.pieces:
        for r in X.rows(csvp):
            n += 1
            t = (r.get("type") or "").strip().upper()
            if t not in types or t in X.CUSTOM.get("legacy_codes", []):
                fails.append(f"{csvp} row {n}: unknown type {t!r}")
            photo = X.ROOT / (r.get("photo") or "").strip()
            if not r.get("photo") or not photo.exists():
                fails.append(f"{csvp} row {n}: photo not found {r.get('photo')!r}")
                continue
            price = X.num(r.get("price"))
            if price is None:
                fails.append(f"{csvp} row {n}: no price")
            loc = (r.get("location") or "STUDIO").strip().upper()
            if loc not in locs:
                fails.append(f"{csvp} row {n}: unknown location {loc}")
            when = (r.get("date_created") or "").strip() or date.today().isoformat()
            pref, fref = f"new:piece:{n}", f"new:file:{n}"
            files.append(X.file_record(X.photo_bytes(photo), photo.name, ref=fref))
            pieces.append({"ref": pref, "type": t, "name": r["name"].strip(), "price": price, "status": "active",
                           "materials": r.get("materials") or None, "collection": r.get("collection") or None,
                           "design": r.get("design") or None, "notes": r.get("notes") or None,
                           "date_created": when, "photo": fref, "photo_stamped": False})
            moves.append({"ref": f"new:movement:{n}", "date": when, "date_precision": "day", "serial": pref, "kind": "made",
                          "location": loc, "voided": False})
    cats = {c["code"] for c in base["records"].get("cost_categories", [])}
    if not cats and (X.DATA / "expense_categories.csv").exists():
        cats = {c["code"] for c in X.rows(X.DATA / "expense_categories.csv")}
    costs = []
    for i, (when, cat, amount, desc) in enumerate(a.cost, start=1):
        try:
            date.fromisoformat(when)
        except ValueError:
            fails.append(f"cost {i}: date {when!r} is not like 2026-11-24")
        if cat not in cats:
            fails.append(f"cost {i}: unknown category {cat!r} (one of {', '.join(sorted(cats))})")
        try:
            amt = X.num(amount)
        except ValueError:
            amt = None
        if amt is None or amt <= 0:
            fails.append(f"cost {i}: amount {amount!r} is not above 0")
        costs.append({"ref": f"new:cost:{i}", "date": when, "category": cat, "description": desc.strip() or None, "amount": amt,
                      "qty": None, "unit": None, "location": None, "event": None, "paid_to": None, "receipt": None,
                      "notes": "Sent from the workspace", "voided": False, "voided_at": None, "created_at": X.now_ts()})
    if fails:
        for f in fails:
            print(f"fail: {f}")
        sys.exit(1)

    if not (pieces or patch or costs):
        sys.exit("fail: nothing to send (no pieces in the CSV and no corrections)")
    records = {}
    if pieces:
        records["pieces"] = pieces
        records["movements"] = moves
    if patch:
        records["sales"] = list(patch.values())
    if costs:
        records["costs"] = costs
    doc = X.envelope("update", "workspace", records, files, based_on={"backup": base["id"], "rev": base["rev"]})
    errs = X.validate(doc)
    if errs:
        for e in errs[:40]:
            print(f"fail: {e}")
        sys.exit(1)
    out = X.write(doc, a.out or X.EXCHANGE / f"update-{date.today():%Y%m%d}-{doc['id'].split('.')[-1]}.maker.json")
    print(f"update {doc['id']} based on {base['id']} (rev {base['rev']}): {len(pieces)} new pieces, {len(patch)} sale corrections, {len(costs)} costs")
    for p in patch.values():
        print("  " + p["id"] + ": " + ", ".join(f"{k} = {v}" for k, v in p.items() if k != "id"))
    print(f"written {out}. On the phone: More, Open a file from the workspace. Then back up.")


if __name__ == "__main__":
    main()
