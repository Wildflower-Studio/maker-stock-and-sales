# Data

Logged business data that is not part of the catalogue. Read by the app through `../Dashboard/config/app.config.json`.

## Files

### stockist_sales_monthly.csv

One row per store per month, taken from the stores' monthly stock sheets. Coarse on purpose: the goal is yearly averages of revenue and costs, not item level detail.

| Field | Meaning |
|---|---|
| store | Store name, matches `../Catalogue/locations.csv` |
| month | `YYYY-MM` |
| name_on_sheet | Trading name printed on the sheet |
| gross_sales | Total sales per the sheet, {currency} |
| category columns | Sales split by your product categories (rename to match yours) |
| category unit columns | Units sold per category |
| store_deductions | What the store kept: commission, or rent plus card fees, {currency} |
| net_payout | What the business received, {currency} |
| notes | What the deduction was made of, plus any discrepancies |

Rows with empty values mark months with no sheet; the notes say why (for example a break from that store). Leave them out of averages.

### customers.csv

One row per person who bought or was given something. Names and contacts live only here, so they can be hidden from roles that shouldn't see them (an accountant sees sales with the `customer_id` only).

| Field | Meaning |
|---|---|
| customer_id | `C.<N>`, unpadded, next number in the file |
| name | Person's name |
| contact | Phone or email (the receipt goes here) |
| first_seen | `YYYY-MM-DD` of the first sale or gift |
| source | `sale`, `gift` or `market` |
| tags | Semicolon separated: Customer, Gift Recipient, Ambassador |
| crm_id | Matching record in the CRM, once synced |
| notes | Anything else |

Check for an existing row (same contact) before adding a person.

### expenses.csv (mirror since app v1.7)

One row per cost that isn't a material and isn't already taken off a store sheet, written from the phone's costs (voided ones left out). Together with `materials.csv` and `store_deductions` it gives the full cost picture without counting anything twice.

| Field | Meaning |
|---|---|
| date | `YYYY-MM-DD` the money was paid |
| category | One of the codes in [`expense_categories.csv`](expense_categories.csv) |
| description | What it was, in a few words (required for `other`) |
| amount_ttd | Amount paid, TTD |
| location | Store, market or space it relates to, matches [`../Catalogue/locations.csv`](../Catalogue/locations.csv); blank if general |
| paid_to | Who was paid |
| receipt | File name of the receipt photo in `receipts/` (`<cost id>.jpg`); blank if none |
| notes | The market in progress when it was logged for that market, plus any notes |
| id | The phone's number for the cost, `EX.<n>` |

### expense_categories.csv

The cost categories: `code` (lower case, what records use), `name` (shown on the chip), `meaning` (shown under the chips), `active` (`Y` or `N`). They reach the phone with each build; the first cost logged keeps them on the phone, and from then on this file is mirrored from it (a change goes to the phone as an update). Which code counts as materials is set in config, `receipt_app.features.costs.materials_category`.

### time_log.csv (mirror, from app v1.7)

Hours worked, one row per entry not voided: `date`, `hours`, `activity` (from config, `receipt_app.features.time_log.activities`), `event` (the market, for hours at a market), `notes`, `id` (`TL.<n>`). Hours only: no rate is stored. A rate in config (`hourly_rate`) would show a labour cost on the phone, kept apart from cash costs.

Where each cost lives (one home per cost):

| Cost | Logged on the phone as | Mirrored to |
|---|---|---|
| Materials (wire, beads, wax, oils) | Category Materials, with quantity and unit | `../Catalogue/materials.csv` |
| Commission, rent or card fees a store deducted from its sheet | Not a cost: the store report's deductions | `store_deductions` in `stockist_sales_monthly.csv` |
| Everything else (tools, subscriptions, rent paid directly, market fees, packaging, transport, our own card fees) | Its category | `expenses.csv` |
| Labour | Hours (+ Time) | `time_log.csv` |

Receipt photos taken on the phone are written to `receipts/` as `<cost id>.jpg` by the mirror.

## Adding a store

Add rows to the same file. Fill the category split from the line items; if line items and the sheet total disagree, log the sheet total and note the difference.

## Check

After any change to `expenses.csv`, run `python3 _tools/check_expenses.py` from the business folder (date, category, amount, location, receipt file). After any change to `stockist_sales_monthly.csv`, run `python3 _tools/check_stockist_sales.py` from the business folder. It prints `pass`, or one `fail: <why>` line per problem (categories not adding up to gross, gross minus deductions not equal to net, unknown store, bad month, empty row with no note). A fail stops the work until fixed. A difference that is accepted on purpose gets added to `ACCEPTED` in the script with a comment.
