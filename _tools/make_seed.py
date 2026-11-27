"""Make the seed: the one-off starting file that moves the workspace records onto the phone (PROTOCOL.md, example 1).

Run from the business folder:
  python3 _tools/make_seed.py                  writes Data/exchange/seed-<date>.maker.json
  python3 _tools/make_seed.py --out FILE       writes it somewhere else (for example a test folder)

Reads types, locations, catalogue (with sets), stock movements, customers and the stamped photos. Sales come
from the mirror's Data/sales.csv when it exists (after cutover), else from the Receipt app CSV exports in
Data/sales_exports/ (before cutover). Their sold movements are generated again by the phone, so none are sent. Every other movement is sent with a ref, numbered
by the phone. The phone merges the seed: anything it already holds keeps the phone's version.

Prints a summary, or `fail: <why>` lines and exits 1. Validates the file against the protocol schema.
"""
import sys
from collections import OrderedDict
from datetime import date

import maker_exchange as X

TZ = "-04:00"


def main():
    out = None
    if "--out" in sys.argv:
        out = sys.argv[sys.argv.index("--out") + 1]
    fails = []
    types = X.rows(X.CATALOGUE / "types.csv")
    locs = X.rows(X.CATALOGUE / "locations.csv")
    code = {l["location"]: l["code"] for l in locs}
    code.update({l["code"]: l["code"] for l in locs})
    sets = {s["set_serial"]: s for s in X.rows(X.CATALOGUE / "sets.csv")}
    cat = X.rows(X.CATALOGUE / "catalogue.csv")
    moves = X.rows(X.CATALOGUE / "stock_movements.csv")
    custs = X.rows(X.DATA / "customers.csv")

    records = OrderedDict()
    records["types"] = [{"code": t["code"], "name": t["type"], "notes": t.get("notes") or None,
                         "active": not (t.get("notes") or "").startswith("Retired")} for t in types]
    records["locations"] = [{"code": l["code"], "name": l["location"], "kind": l["kind"], "terms": l.get("terms") or None, "contact": l.get("contact") or None, "notes": l.get("notes") or None,
                             "active": l.get("active", "Y") == "Y"} for l in locs]
    files, pieces = [], []
    for c in cat:
        serial = c["serial"]
        s = sets.get(serial)
        photo_ref = None
        if c.get("photo"):
            path = X.CATALOGUE / c["photo"]
            if path.exists():
                photo_ref = "new:file:" + serial.replace(".", "_")
                files.append(X.file_record(X.photo_bytes(path), serial + ".jpg", ref=photo_ref))
            else:
                fails.append(f"{serial}: photo missing {c['photo']}")
        status = c.get("status") or "active"
        if s and s.get("status") == "split":
            status = "split"
        if status not in ("active", "split", "retired"):
            fails.append(f"{serial}: status {status!r} is not active, split or retired")
        pieces.append({
            "serial": serial, "type": c["type"], "name": c["name"], "price": X.num(c.get("price_ttd")), "status": status,
            "design": c.get("design") or None, "collection": c.get("collection") or None, "materials": c.get("materials") or None,
            "recipe": c.get("recipe") or None, "notes": c.get("notes") or None,
            "one_of_a_kind": {"Y": True, "N": False}.get((c.get("one_of_a_kind") or "").upper()),
            "set_serial": c.get("set_serial") or None, "components": (s or {}).get("components") or None,
            "date_created": c["date_created"], "photo": photo_ref, "photo_stamped": True})
    records["pieces"] = pieces

    customers = []
    for c in custs:
        contact = (c.get("contact") or "").strip()
        email = contact if "@" in contact else None
        if "phone" in c or "email" in c:   # the mirror keeps both
            email = (c.get("email") or "").strip() or None
            contact = (c.get("phone") or "").strip() or (email or "")
        customers.append({
            "id": c["customer_id"], "name": c.get("name") or None, "phone": None if email or not contact else contact, "email": email,
            "instagram": c.get("instagram") or None, "first_seen": c["first_seen"],
            "source": c.get("source") if c.get("source") in ("market", "gift", "store", "online") else "other",
            "tags": [t.strip() for t in (c.get("tags") or "").split(";") if t.strip()], "crm_id": c.get("crm_id") or None,
            "merged_into": None, "notes": c.get("notes") or None})
    records["customers"] = customers

    # sales from the app exports; sold movements tell which customer each line went to
    cust_of, extra_notes = {}, {}
    for m in moves:
        if m["movement"] == "sold" and "receipt " in m.get("notes", ""):
            rid = m["notes"].split("receipt ")[1].split(";")[0].strip()
            cust_of[(rid, m["serial"])] = m.get("customer_id") or None
            # keep anything written on the sold line beyond event; receipt; payment (corrections, explanations)
            parts = [x.strip() for x in m["notes"].split(";")]
            at = next(i for i, x in enumerate(parts) if x.startswith("receipt "))
            rest = "; ".join(parts[at + 2:]).strip()
            if rest:
                extra_notes.setdefault(rid, []).append(f"{m['serial']}: {rest}")
    sales = OrderedDict()
    mirror_sales = X.DATA / "sales.csv"
    exports = [] if mirror_sales.exists() else sorted((X.DATA / "sales_exports").glob("*.csv"))
    if mirror_sales.exists():
        for r in X.rows(mirror_sales):
            rid = r["receipt_id"].strip()
            if rid not in sales:
                sales[rid] = {
                    "id": rid, "date": r["date"], "time": r["time"], "location": code.get(r["location"].strip(), r["location"].strip()),
                    "event": r.get("event") or None, "customer_id": r.get("customer_id") or None,
                    "buyer": {"name": r.get("buyer_name") or None, "phone": r.get("buyer_phone") or None,
                              "email": r.get("buyer_email") or None, "instagram": r.get("buyer_instagram") or None},
                    "payment": r["payment_method"], "lines": [], "total": 0,
                    "receipt": {"channel": r.get("receipt_channel") or None, "sent": r.get("receipt_sent") == "Y", "sent_at": None},
                    "voided": r.get("sale_voided") == "Y", "voided_at": None, "created_at": f"{r['date']}T{r['time']}:00{TZ}",
                    "notes": r.get("notes") or None}
            serial = r["serial"].strip()
            photo = None
            sp = X.CATALOGUE / "photos" / serial.rsplit(".", 1)[0] / (serial + ".jpg")
            if any(serial.startswith(f"{X.PREFIX}.{c}.") for c in X.CUSTOM_CODES) and sp.exists() and serial not in {c["serial"] for c in cat}:
                photo = "new:file:" + serial.replace(".", "_")
                files.append(X.file_record(X.photo_bytes(sp), serial + ".jpg", ref=photo))
            sales[rid]["lines"].append({"id": r.get("line_id") or f"{rid}#{len(sales[rid]['lines']) + 1}", "serial": serial,
                                        "description": r.get("description") or serial, "price": X.num(r.get("price_ttd")),
                                        "list_price": X.num(r.get("list_price_ttd")), "photo": photo,
                                        "voided": r.get("line_voided") == "Y", "voided_at": None})
    for path in exports:
        for r in X.rows(path):
            rid = r["receipt_id"].strip()
            if rid not in sales:
                contact = (r.get("customer_contact") or "").strip()
                email = contact if "@" in contact else None
                sales[rid] = {
                    "id": rid, "date": r["date"], "time": r["time"], "location": code.get(r["location"].strip(), r["location"].strip()),
                    "event": r.get("event") or None, "customer_id": None,
                    "buyer": {"name": r.get("customer_name") or None, "phone": None if email or not contact else contact,
                              "email": email, "instagram": r.get("customer_instagram") or None},
                    "payment": r["payment_method"], "lines": [], "total": 0,
                    "receipt": {"channel": r.get("receipt_channel") or None, "sent": r.get("receipt_sent") == "Y", "sent_at": None},
                    "voided": False, "voided_at": None, "created_at": f"{r['date']}T{r['time']}:00{TZ}",
                    "notes": None}
            s = sales[rid]
            serial = r["serial"].strip()
            s["lines"].append({"id": f"{rid}#{len(s['lines']) + 1}", "serial": serial, "description": r.get("description") or serial,
                               "price": X.num(r.get("price_ttd")), "list_price": X.num(r.get("list_price_ttd")),
                               "photo": None, "voided": False, "voided_at": None})
            s["customer_id"] = s["customer_id"] or cust_of.get((rid, serial))
    for s in sales.values():
        s["total"] = round(sum(l["price"] for l in s["lines"] if not l["voided"]), 2) if not s["voided"] else 0
        if not mirror_sales.exists():
            s["notes"] = " | ".join(extra_notes.get(s["id"], [])) or None
    records["sales"] = list(sales.values())
    sold_from_exports = {(l["serial"], s["id"]) for s in sales.values() for l in s["lines"]}

    movements = []
    for i, m in enumerate(moves, start=1):
        src = (m.get("source") or "").strip()
        if src.startswith("sale "):
            continue   # the phone generates it from the sale
        if src.startswith("store_report "):
            fails.append(f"stock_movements line {i + 1}: comes from a store report; a seed cannot carry store reports yet (restore from a backup instead)")
            continue
        if m["movement"] == "sold":
            rid = m["notes"].split("receipt ")[1].split(";")[0].strip() if "receipt " in m.get("notes", "") else None
            if rid and (m["serial"], rid) in sold_from_exports:
                continue   # the phone generates it from the sale
            fails.append(f"stock_movements line {i + 1}: sold {m['serial']} has no sale in Data/sales_exports (add the export, or log it another way)")
            continue
        loc = code.get(m["location"])
        if not loc:
            fails.append(f"stock_movements line {i + 1}: unknown location {m['location']!r}")
            continue
        movements.append({"ref": f"new:movement:{i}", "date": m["date"], "date_precision": "day", "serial": m["serial"],
                          "kind": m["movement"], "location": loc, "price": X.num(m.get("price_ttd")),
                          "customer_id": m.get("customer_id") or None, "delivery_id": m.get("delivery_id") or None,
                          "notes": m.get("notes") or None, "voided": False})
    records["movements"] = movements

    if fails:
        for f in fails:
            print(f"fail: {f}")
        sys.exit(1)
    doc = X.envelope("update", "workspace", records, files, purpose="seed")
    errs = X.validate(doc)
    if errs:
        for e in errs[:40]:
            print(f"fail: {e}")
        sys.exit(1)
    path = X.write(doc, out or X.EXCHANGE / f"seed-{date.today():%Y%m%d}.maker.json")
    size = path.stat().st_size / 1e6
    print(f"seed {doc['id']}: {len(pieces)} pieces ({len(files)} photos), {len(customers)} customers, {len(sales)} sales, "
          f"{len(movements)} movements, {len(records['locations'])} locations, {len(records['types'])} types")
    print(f"written {path}  ({size:.1f} MB). Send it to the phone (AirDrop or Files), then More, Open a file from the workspace.")


if __name__ == "__main__":
    main()
