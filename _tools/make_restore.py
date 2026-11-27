"""Make a restore file from a backup, with number floors so no number is ever issued twice (PROTOCOL.md section 12).

Run from the business folder:
  python3 _tools/make_restore.py                              from the newest backup in Data/backups/
  python3 _tools/make_restore.py FILE.maker.json                from that backup
  options:
    --tag ER=43 --tag CH=12     highest serial physically tagged per type (confirm with the owner before a restore after a loss)
    --backups DIR               where to look for every backup (default Data/backups/)
    --out FILE                  where to write (default Data/exchange/restore-<date>.maker.json)

Floors are the highest number seen anywhere for each sequence: every backup's counters and records (superseded
backups in backups/superseded/ included, since 25 Nov 2026), the floors of every restore file made before
(the `exchange` folder beside the backups folder, Data/exchange/ by default), the numbers given out by every update applied (their refs), and the tags given. rev continues
above the highest rev of any of them, and every deleted delivery id stays deleted (settings.deletedDeliveries).
Only a backup in the top level of the backups folder is chosen as the source by default. Prints the floors, or `fail: <why>` and exits 1.
"""
import sys
from datetime import date
from pathlib import Path

import maker_exchange as X


def opt(name, many=False):
    vals = [sys.argv[i + 1] for i, a in enumerate(sys.argv) if a == name and i + 1 < len(sys.argv)]
    return vals if many else (vals[0] if vals else None)


def bump(floors, key, n):
    if n and floors.get(key, 0) < n:
        floors[key] = n


def main():
    skip = {opt("--out"), opt("--backups")} | set(opt("--tag", True))
    args = [a for a in sys.argv[1:] if not a.startswith("--") and a not in skip]
    bdir = Path(opt("--backups") or X.BACKUPS)
    every = sorted(bdir.glob("*.maker.json"))
    if args:
        src = Path(args[0]).expanduser()
    elif every:
        src = max(every, key=lambda p: X.read(p).get("created_at", ""))
    else:
        sys.exit(f"fail: no backups in {bdir}")
    base = X.read(src)
    errs = X.validate(base)
    if base.get("kind") != "backup":
        errs.append(f"{src.name} is a {base.get('kind')} file, not a backup")
    if errs:
        for e in errs[:40]:
            print(f"fail: {e}")
        sys.exit(1)

    floors, top_rev, gone = {}, 0, set()
    xdir = bdir.parent / "exchange"   # the restore files made beside this backups folder (Data/exchange for Data/backups)
    evidence = set(bdir.rglob("*.maker.json")) | {src} | set(xdir.rglob("restore-*.maker.json") if xdir.exists() else [])
    for p in evidence:
        try:
            d = X.read(p)
        except Exception:
            continue
        if d.get("business") not in (None, X.BUSINESS):
            continue
        gone |= set((d.get("settings") or {}).get("deletedDeliveries") or [])
        if d.get("kind") == "restore":
            top_rev = max(top_rev, d.get("rev", 0), (d.get("floors") or {}).get("rev", 0))
            for k, n in (d.get("floors") or {}).items():
                if k != "rev":
                    bump(floors, k, n)
            continue
        if d.get("kind") != "backup":
            continue
        top_rev = max(top_rev, d.get("rev", 0))
        for k, n in (d.get("counters") or {}).items():
            bump(floors, k, n)
        for k, n in (d.get("floors") or {}).items():
            if k != "rev":
                bump(floors, k, n)
        for coll, recs in d.get("records", {}).items():
            for rec in recs:
                for key in (rec.get("id"), rec.get("serial")) + tuple(l.get("serial") for l in rec.get("lines", []) if isinstance(l, dict)):
                    s = X.seq_of(key)
                    if s:
                        bump(floors, *s)
        for f in d.get("files", []):
            s = X.seq_of(f.get("id"))
            if s:
                bump(floors, *s)
        for a in d.get("applied_updates", []):
            for number in (a.get("refs") or {}).values():
                s = X.seq_of(number)
                if s:
                    bump(floors, *s)
    for t in opt("--tag", True):
        code, _, n = t.partition("=")
        if not n.isdigit():
            sys.exit(f"fail: --tag {t} is not like ER=43")
        bump(floors, f"serial:{code.upper()}", int(n))
    floors["rev"] = top_rev
    settings = dict(base.get("settings", {}))
    if gone:
        settings["deletedDeliveries"] = sorted(gone)

    doc = X.envelope("restore", "workspace", base["records"], base.get("files"),
                     rev=base["rev"], settings=settings, counters=base.get("counters", {}),
                     floors=floors, applied_updates=base.get("applied_updates", []), restored_from=base["id"])
    errs = X.validate(doc)
    if errs:
        for e in errs[:40]:
            print(f"fail: {e}")
        sys.exit(1)
    out = X.write(doc, opt("--out") or X.EXCHANGE / f"restore-{date.today():%Y%m%d}.maker.json")
    print(f"restore {doc['id']} from {base['id']} (rev {base['rev']}); rev continues above {top_rev}")
    print("floors: " + ", ".join(f"{k} {v}" for k, v in sorted(floors.items()) if k != "rev"))
    print(f"written {out}. On the phone: More, Open a file from the workspace, then confirm Replace everything.")


if __name__ == "__main__":
    main()
