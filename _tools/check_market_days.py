"""Check Data/market_days.csv. Prints `pass` or one `fail: <why>` line per problem; exit 1 on any fail.

Run from the business folder: `python3 _tools/check_market_days.py`
Checks each row: dates are YYYY-MM-DD (end_date blank or not before date), location is in
Catalogue/locations.csv, gross_sales is a number, fee is blank or a number, net equals gross minus fee,
and source is memory, app or sheet. Also flags two rows with the same date and event.
"""
import csv
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

with open(ROOT / "Catalogue" / "locations.csv", newline="") as f:
    locations = {row["location"] for row in csv.DictReader(f)}


def day(text):
    return date.fromisoformat(text)


fails, seen = [], set()
with open(ROOT / "Data" / "market_days.csv", newline="") as f:
    for i, row in enumerate(csv.DictReader(f), start=2):
        key = f'row {i} ({row["date"]} {row["event"]})'
        try:
            start = day(row["date"])
            if row["end_date"] and day(row["end_date"]) < start:
                fails.append(f"{key}: end_date before date")
        except ValueError:
            fails.append(f"{key}: date or end_date is not YYYY-MM-DD")
        if row["location"] not in locations:
            fails.append(f"{key}: location not in locations.csv")
        if row["source"] not in ("memory", "app", "sheet"):
            fails.append(f"{key}: source must be memory, app or sheet")
        try:
            gross, fee, net = float(row["gross_sales"]), float(row["fee"] or 0), float(row["net"])
            if abs(gross - fee - net) > 0.01:
                fails.append(f"{key}: gross minus fee != net")
        except ValueError:
            fails.append(f"{key}: gross_sales, fee or net is not a number")
        if (row["date"], row["event"]) in seen:
            fails.append(f"{key}: same date and event twice")
        seen.add((row["date"], row["event"]))

print("\n".join(f"fail: {x}" for x in fails) if fails else "pass")
sys.exit(1 if fails else 0)
