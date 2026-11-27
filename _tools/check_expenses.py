"""Check Data/expenses.csv. Prints `pass` or one `fail: <why>` line per problem; exit 1 on any fail.

Run from the business folder: `python3 _tools/check_expenses.py`
Checks each row: date is YYYY-MM-DD, category is a code in Data/expense_categories.csv (and not the
materials category, which lives in Catalogue/materials.csv), the amount (the column starting with `amount`)
is a number above 0, location is blank or in Catalogue/locations.csv, a receipt (if given) exists in
Data/receipts/, and `other` has a description. Since app v1.7 the file is a mirror of the phone
(read_backup.py writes it), so a fail there means a fix on the phone or in an update, not in the CSV.
"""
import json
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "Data"

def column(path, name):
    with open(path, newline="") as f:
        return {row[name] for row in csv.DictReader(f)}

categories = column(DATA / "expense_categories.csv", "code")
config = json.loads(next(ROOT.glob("*/config/app.config.json")).read_text())
materials = ((config.get("receipt_app", {}).get("features") or {}).get("costs") or {}).get("materials_category", "materials")
locations = column(ROOT / "Catalogue" / "locations.csv", "location")

fails = []
with open(DATA / "expenses.csv", newline="") as f:
    reader = csv.DictReader(f)
    amount = next(c for c in reader.fieldnames if c.startswith("amount"))
    for i, row in enumerate(reader, start=2):
        key = f'row {i} ({row["date"]} {row["category"]})'
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", row["date"]):
            fails.append(f"{key}: date is not YYYY-MM-DD")
        if row["category"] not in categories:
            fails.append(f"{key}: category not in expense_categories.csv")
        if row["category"] == materials:
            fails.append(f"{key}: materials belong in Catalogue/materials.csv")
        try:
            if float(row[amount]) <= 0:
                fails.append(f"{key}: {amount} is not above 0")
        except ValueError:
            fails.append(f"{key}: {amount} is not a number")
        if row["location"] and row["location"] not in locations:
            fails.append(f"{key}: location not in locations.csv")
        if row["receipt"] and not (DATA / "receipts" / row["receipt"]).exists():
            fails.append(f"{key}: receipt file missing from Data/receipts/")
        if row["category"] == "other" and not row["description"]:
            fails.append(f"{key}: category other needs a description")

print("\n".join(f"fail: {x}" for x in fails) if fails else "pass")
sys.exit(1 if fails else 0)
