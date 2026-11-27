"""Check Data/stockist_sales_monthly.csv. Prints `pass` or one `fail: <why>` line per problem; exit 1 on any fail.

Run from the business folder: `python3 _tools/check_stockist_sales.py`
Checks each logged row: the category columns (every column between gross_sales and
store_deductions that does not end in _units) add up to gross, gross minus deductions equals net, the store
exists in Catalogue/locations.csv, and the month is YYYY-MM. Rows with no gross (months with no
sheet) must have a note saying why. Known, accepted differences are listed in ACCEPTED.
"""
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ACCEPTED = set()  # add (store, "YYYY-MM", "categories") for differences accepted on purpose

with open(ROOT / "Catalogue" / "locations.csv", newline="") as f:
    stores = {row["location"] for row in csv.DictReader(f)}

fails = []
with open(ROOT / "Data" / "stockist_sales_monthly.csv", newline="") as f:
    reader = csv.DictReader(f)
    cols = reader.fieldnames
    CATEGORIES = [c for c in cols[cols.index("gross_sales") + 1 : cols.index("store_deductions")] if not c.endswith("_units")]
    for row in reader:
        key = f'{row["store"]} {row["month"]}'
        if row["store"] not in stores:
            fails.append(f"{key}: store not in locations.csv")
        if not re.fullmatch(r"\d{4}-\d{2}", row["month"]):
            fails.append(f"{key}: month is not YYYY-MM")
        if not row["gross_sales"]:
            if not row["notes"]:
                fails.append(f"{key}: empty row with no note")
            continue
        n = {k: float(row[k] or 0) for k in ("gross_sales", "store_deductions", "net_payout")}
        cats = sum(float(row[c] or 0) for c in CATEGORIES)
        if abs(cats - n["gross_sales"]) > 0.01 and (row["store"], row["month"], "categories") not in ACCEPTED:
            fails.append(f"{key}: categories {cats:.2f} != gross {n['gross_sales']:.2f}")
        if abs(n["gross_sales"] - n["store_deductions"] - n["net_payout"]) > 0.01:
            fails.append(f"{key}: gross minus deductions != net")

print("\n".join(f"fail: {x}" for x in fails) if fails else "pass")
sys.exit(1 if fails else 0)
