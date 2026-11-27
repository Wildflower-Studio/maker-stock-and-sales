# Maker Data Exchange Protocol, version 1

How data moves between the Maker app on the phone (the hub) and the workspace (Claude, the desktop, any outside LLM). Written 23 Nov 2026 after a design review. Machine-checkable rules: [`protocol/maker-exchange-v1.schema.json`](protocol/maker-exchange-v1.schema.json). Example files: [`protocol/examples/`](protocol/examples/).

**Status:** agreed; implemented in app v1.2 (built 23 Nov 2026, 40 checks pass) and the workspace tools `make_seed.py`, `read_backup.py`, `make_restore.py`. In force since cutover on 23 Nov 2026 (the business phone is the hub). Until then the current CSV rules in `../Catalogue/CONTEXT.md` and `../Data/CONTEXT.md` stand.

**Stability:** within version 1, changes may only add optional fields or new collections. Anything else is version 2, with a written migration. A version number names a format; the migration rules are what make old backups recoverable.

## 1. Principles

1. **The phone app is the source of truth.** One device. The workspace holds backups and a readable CSV mirror, and sends updates.
2. **Four file kinds.** `backup` (phone to workspace, the whole state), `update` (workspace or an LLM to phone, changes), `restore` (workspace to phone, replaces the whole state), and the one-off seed (an `update` with `purpose: "seed"`).
3. **Only the phone hands out numbers.** Serials, receipt ids, customer ids and record ids are issued by the phone. The workspace sends new things with a temporary `ref`; the phone numbers them on import. Existing numbers (DM.ER.1, C.1 and so on) are kept.
4. **Nothing is deleted.** Mistakes are voided or given a status, so history stays complete. One exception (app v1.8, at the owner's request): a delivery note can be deleted on the phone, together with the movements it made, only while none of its pieces has moved since; its id is never issued again (kept in `settings.deletedDeliveries`). The next backup simply no longer holds it.
5. **Every change is checked before anything is saved.** A file is applied completely or not at all.
6. **Unknown is not zero.** `null` means unknown; `0` means zero.

## 2. Scope of version 1

| On the phone (the phone is the record) | Stays with the workspace for now (the CSVs are the record) |
|---|---|
| Types, locations, pieces (catalogue and sets), stock movements, sales, customers, deliveries, stock checks, store reports, their files (photos, signed delivery notes, report sheets); from app v1.7 cost categories, costs (materials included) with their receipt photos, and hours worked | Receipt scans already in `Data/receipts/`, stockist sales before the first store report on the phone (`stockist_sales_monthly.csv`) |

Fields the phone does not use but must keep are carried untouched: `recipe` on pieces, `crm_id` on customers. A later version may move the right-hand column onto the phone by adding collections, which version 1 allows. App v1.7 did this for costs and time (24 Nov 2026): `expenses.csv`, `materials.csv`, `expense_categories.csv` and the new `time_log.csv` became part of the mirror.

## 3. Identifiers

**Phone-issued numbers.** Never reused, never issued below a floor (section 12).

| Record | Pattern | Example |
|---|---|---|
| Piece serial | `<PREFIX>.<TYPE>.<n>`, one sequence per type | `DM.ER.38` |
| Special Product line | `<PREFIX>.SP.<n>` (no piece record) | `DM.SP.1` |
| Receipt (sale) | `R.<YYYY.MM.DD>.<n>`, one sequence per day | `R.2026.11.21.2` |
| Sale line | `<receipt id>#<line>`, lines from 1 | `R.2026.11.21.2#1` |
| Customer | `C.<n>` | `C.7` |
| Movement | `MV.<n>` | `MV.1042` |
| Stock check | `SC.<n>` | `SC.3` |
| File | `F.<n>` | `F.215` |
| Cost (v1.7) | `EX.<n>` | `EX.12` |
| Time entry (v1.7) | `TL.<n>` | `TL.40` |
| Delivery | `DEL.<YYYY.MM.DD>.<LOCATION CODE>`, then `.2`, `.3` for a second the same day | `DEL.2026.11.24.SEAGRAPE` |

`DM.WP.1` is a legacy Special Product line (code WP, retired). It stays valid.

**Natural keys** (made from the data, so the workspace or an LLM may create them): store reports, `SR.<LOCATION CODE>.<YYYY-MM>`, for example `SR.SEAGRAPE.2026-11`. Types and locations are keyed by their code, cost categories by theirs (lower case, `materials`).

**Temporary references.** In an update, a new record carries `ref` instead of its number: `new:<collection>:<label>`, for example `new:piece:1` or `new:customer:maya`. A ref may be used anywhere a number is expected (a movement's serial, a sale's customer, a piece's photo). Refs are unique within one file and mean nothing outside it.

**File ids.** `BAK.<YYYYMMDD>.<HHMM>.<rand6>`, `UPD.<WS|LLM>.<YYYYMMDD>.<rand6>`, `RST.<YYYYMMDD>.<rand6>`, where `rand6` is six random lower-case letters or digits. Example: `UPD.LLM.20261203.k3f9qa`.

## 4. Values

- **Text:** UTF-8, trimmed, no control characters. Names keep the spelling given.
- **Money:** a number in the file's `currency` (TTD), zero or more, at most 2 decimal places. Anything computed (a total, a percentage off) is rounded half up to the cent. Unknown amounts are `null`, never `0`. The 2-decimal rule is checked by the reader, not the schema (schema tools misjudge cents because of floating point).
- **Dates:** `YYYY-MM-DD`, local to Trinidad and Tobago (UTC-4). **Times:** `HH:MM`, 24 hour. **Timestamps:** ISO 8601 with offset, `2026-11-24T18:30:00-04:00`. **Months:** `YYYY-MM`.
- **Locations** are always referred to by `code` (`SEAGRAPE`, `POPUP`, `STUDIO`), never by name.
- **Lists** in an update replace the whole list.
- **Booleans** are `true` or `false`; `null` where unknown is allowed.

## 5. Envelope

Every file:

```json
{
  "protocol": "maker-exchange",
  "version": 1,
  "kind": "backup",
  "id": "BAK.20261124.1830.p2x7mk",
  "created_at": "2026-11-24T18:30:00-04:00",
  "created_by": "phone",
  "business": "DM",
  "currency": "TTD",
  "rev": 418,
  "records": { },
  "files": [ ]
}
```

| Field | Required | Notes |
|---|---|---|
| `protocol`, `version` | always | `"maker-exchange"`, `1` |
| `kind` | always | `backup`, `update` or `restore` |
| `purpose` | seed only | `"seed"` |
| `id` | always | Pattern in section 3 |
| `created_at`, `created_by` | always | `phone`, `workspace` or `llm` |
| `business`, `currency` | always | Must match the app (`DM`, `TTD`) |
| `rev` | backup, restore | The phone's revision at the moment of backup |
| `based_on` | workspace updates | `{ "backup": "<BAK id>", "rev": 418 }`: the last backup the workspace saw. Not used by seeds or LLM files |
| `records` | always | Collections by name (section 6). Only the collections that change appear in an update |
| `files` | when there are files | Section 8 |
| `settings`, `counters`, `floors`, `applied_updates` | backup, restore | Sections 10 to 12 |

Readers ignore fields and collections they do not know, but **keep them** and write them back into the next backup, so a newer file never loses data on an older app.

## 6. Records

Every stored record also carries `rev` (the phone revision of its last change, section 9). The phone sets it; files sent to the phone omit it.

**types**

| Field | Type | Required | Notes |
|---|---|---|---|
| code | text | yes | `ER`, `R`, `CH`, `ST`, `SP`, `WP` (retired) |
| name | text | yes | |
| notes | text or null | | |
| active | boolean | yes | Retired codes stay, `false` |

**locations**

| Field | Type | Required | Notes |
|---|---|---|---|
| code | text | yes | Upper case, used in delivery and report ids |
| name | text | yes | `Seagrape Gallery` |
| kind | `store`, `market`, `studio`, `online` | yes | |
| terms | text or null | | `25% commission` |
| contact | text or null | | Who to deal with there and how to reach them (from app v1.11) |
| commission_pct | number 0 to 100 or null | | A shop's commission as a percentage (from app v1.13). When missing, the app reads a percentage from `terms` |
| rent | money or null | | Monthly rent the shop takes from the payout (from app v1.13) |
| notes | text or null | | Anything else about the place (from app v1.11) |
| active | boolean | yes | |

**pieces** (catalogue items, sets included)

| Field | Type | Required | Notes |
|---|---|---|---|
| serial | serial | yes | Phone-issued |
| type | type code | yes | Not `WP` (a retired code). `SP` may be a catalogued Special Product piece (since 23 Nov 2026, app v1.5), sharing the `DM.SP.n` sequence with Special Product lines typed in at a sale |
| name | text | yes | Colours plus type, the receipt description |
| price | money or null | yes | List price |
| status | `active`, `split`, `retired` | yes | Sold or placed is worked out from movements, never stored here |
| design, collection, materials, recipe, notes | text or null | | Carried as given |
| one_of_a_kind | boolean or null | | |
| set_serial | serial or null | | Older sets whose pieces have their own serials |
| components | text or null | | Sets only, in words |
| date_created | date | yes | |
| photo | file id or null | | Stored **unstamped** (section 8) |
| photo_stamped | boolean | yes | `true` only for legacy photos that already carry a stamp |

**movements**

| Field | Type | Required | Notes |
|---|---|---|---|
| id | `MV.<n>` | yes | |
| date | date | yes | |
| date_precision | `day` or `month` | yes | `month` only for store reports (section 7) |
| serial | serial | yes | A piece, or a Special Product line for `sold` |
| kind | `made`, `to_store`, `sold`, `returned`, `gifted`, `damaged` | yes | |
| location | location code | yes | Where the piece is after this movement (for `sold`, where it sold) |
| price | money or null | | Price received, for `sold` |
| customer_id | customer id or null | | Buyer or gift recipient |
| delivery_id | delivery id or null | | For `to_store` lines of a delivery |
| source | object or null | | Set on generated movements only: `{ "type": "sale", "line": "R.2026.11.21.2#1" }`, `{ "type": "delivery", "id": "DEL.2026.11.24.SEAGRAPE" }` or `{ "type": "store_report", "id": "SR.SEAGRAPE.2026-11", "line": 3, "report_rev": 1 }` |
| notes | text or null | | |
| voided | boolean | yes | |
| voided_at | timestamp or null | | |

**sales**

| Field | Type | Required | Notes |
|---|---|---|---|
| id | receipt id | yes | |
| date, time | date, time | yes | |
| location | location code | yes | |
| event | text or null | | Market name |
| customer_id | customer id or null | | |
| buyer | object | yes | What was typed at the sale: `{ "name", "phone", "email", "instagram" }`, each text or null. Kept even when linked to a customer, so the receipt can always be reproduced |
| payment | `cash`, `card`, `transfer`, `gift` | yes | The methods in the app config. `gift` (v1.12, config `features.gifts`): only for a sale whose lines are all at 0, a gift. A line at 0 in any sale is a gift worth its `list_price`; its movement stays `sold` at price 0 |
| lines | list | yes | At least one line (below) |
| total | money | yes | Sum of the prices of lines not voided; the phone recomputes it and rejects a mismatch |
| receipt | object | yes | `{ "channel": "whatsapp" or "email" or "image" or null, "sent": boolean, "sent_at": timestamp or null }` |
| voided | boolean | yes | Voiding a sale voids every line |
| voided_at | timestamp or null | | |
| created_at | timestamp | yes | |
| notes | text or null | | |

Sale line: `{ "id": "R.2026.11.21.2#1", "serial", "description", "price", "list_price", "photo", "voided", "voided_at" }`. `serial` is a piece serial, or a Special Product serial typed in at the sale (`DM.SP.n`, or legacy `DM.WP.1`), which needs no piece record. A catalogued Special Product piece is sold like any piece. `list_price` is money or null; above `price` it means a discount. `photo` is a file id or null (Special Product photos).

**customers**

| Field | Type | Required | Notes |
|---|---|---|---|
| id | `C.<n>` | yes | |
| name | text or null | | |
| phone, email, instagram | text or null | | Phone as typed; matching uses digits only, with the local country code added to 7-digit numbers. Instagram is the bare handle |
| first_seen | date | yes | |
| source | `market`, `gift`, `store`, `online`, `other` | yes | |
| tags | list of text | yes | `Customer`, `Gift Recipient`, `Ambassador`, `Lead` (from v1.13: a customer added by hand, replaced by `Customer` or `Gift Recipient` at their first sale or gift). Whether someone is a lead is worked out on the phone from their sales, so the tag is a convenience for the mirror and the CRM |
| crm_id | text or null | | Zoho CRM id, carried |
| merged_into | customer id or null | | A duplicate points to the record it was merged into; it is never deleted |
| notes | text or null | | |

**deliveries**

| Field | Type | Required | Notes |
|---|---|---|---|
| id | delivery id | yes | |
| date | date | yes | |
| location | location code | yes | A store, or a market (a market delivery is the list of pieces taken to a pop-up) |
| serials | list of serials | yes | |
| signed_file | file id or null | | Photo or scan of the signed note |
| notes | text or null | | |
| voided | boolean | yes | |
| status | `open`, `closed` or missing | | v1.8. Open from its first save until the user closes it; pieces may be added (new movements) or taken off (their movement voided) while open. Missing means closed (deliveries made before v1.8) |
| closed_at | timestamp or null | | v1.8 |

**stock_checks**

| Field | Type | Required | Notes |
|---|---|---|---|
| id | `SC.<n>` | yes | |
| date | date | yes | |
| location | location code | yes | |
| found | list of serials | yes | Seen there |
| missing | list of serials | yes | Expected there (by movements) but not seen |
| unexpected | list of serials | yes | Seen there but expected elsewhere |
| notes | text or null | | |

A stock check records what was seen. It never moves stock by itself: each difference is settled by an explicit movement (sold, returned, damaged), so nothing is guessed.

**Missing (v1.12, nothing stored):** a piece is flagged Missing while the latest stock check at the place it is at lists it in `missing` and its latest movement is older (lower `rev`) than that check. Any later movement (found there, sold on a store report, gifted, back at the Studio) or a later check that finds it clears the flag.

**store_reports**

| Field | Type | Required | Notes |
|---|---|---|---|
| id | `SR.<CODE>.<YYYY-MM>` | yes | Store code and the last month the sheet covers |
| store | location code | yes | A store |
| month | month | yes | Matches the id |
| covers | list of months | yes | Usually `[month]`; some shops send one sheet for two months |
| report_rev | integer from 1 | yes | Raise it to correct a report |
| name_on_sheet | text or null | | `Driftwood Moon`, `DM`, `DM Studio` |
| gross, deductions, net | money or null | yes | `null` when the sheet does not give it |
| categories | object | yes | `jewellery`, `candles`, `body_butter`, each `{ "amount": money or null, "units": integer or null }` |
| lines | list | yes | `{ "line": 1, "serial": serial or null, "description": text or null, "price": money or null }`; a line needs a serial or a description |
| report_date | date or null | | The day on the shop's sheet, or the day it came in (from app v1.13). The month stays the key and the sold movements stay dated at the month's end (`date_precision: month`), so monthly figures do not change |
| entered_at | timestamp or null | | When this revision was typed in (from app v1.13) |
| source_file | file id or null | | Photo of the sheet |
| notes | text or null | | Discrepancies, what the deduction was made of |

**cost_categories** (v1.7)

| Field | Type | Required | Notes |
|---|---|---|---|
| code | text, lower case | yes | `materials`, `tools`, `subscriptions`, `rent`, ... |
| name | text | yes | Shown on the chip |
| notes | text or null | | What belongs in it, shown under the chips |
| active | boolean | yes | |

Starting values come with the build from `Data/expense_categories.csv`; the first cost saved keeps them on the phone as records. Which code counts as materials is set in config (`receipt_app.features.costs.materials_category`).

**costs** (v1.7)

| Field | Type | Required | Notes |
|---|---|---|---|
| id | `EX.<n>` | yes | |
| date | date | yes | When it was paid |
| category | cost category code | yes | |
| description | text or null | | Needed for `other` |
| amount | money | yes | |
| qty, unit | number or null, text or null | | For materials: `2`, `rolls` |
| location | location code or null | | The place it was for; null for general |
| event | text or null | | The market in progress when logged for that market's place |
| paid_to | text or null | | The supplier or who was paid |
| supplier_contact | text or null | | How to reach the supplier (from app v1.13) |
| receipt | file id or null | | Photo of the receipt |
| notes | text or null | | |
| voided, voided_at | boolean, timestamp or null | yes | Mistakes are voided |
| created_at | timestamp | | |

**time_entries** (v1.7)

| Field | Type | Required | Notes |
|---|---|---|---|
| id | `TL.<n>` | yes | |
| date | date | yes | The day worked |
| hours | number above 0, at most 24 | yes | Hours only; a rate in config may value them, never stored |
| activity | text | yes | From config (`features.time_log.activities`) |
| event | text or null | | The market in progress, for the market activity |
| notes | text or null | | |
| voided, voided_at | boolean, timestamp or null | yes | |
| created_at | timestamp | | |

## 7. Derived movements and the rules they follow

Some movements are generated by the phone, never typed or sent:

- **Sale:** one `sold` movement per line, `source.type = "sale"`. Voiding a line voids its movement and the sale total is recomputed. Voiding a sale voids all its lines and movements.
- **Delivery:** one `to_store` movement per serial, with `delivery_id`. Voiding the delivery voids them. While a delivery is open, adding a piece adds its movement and taking one off voids it. Deleting a delivery (section 1, principle 4) removes it and its movements.
- **Store report:** one `sold` movement per report line that has a serial, dated the last day of `month`, `date_precision: "month"`, `customer_id: null`.

Generated movements change only through their source. An update may not patch them directly.

Rules:

1. **Where a piece is** is its latest movement that is not voided, ordered by date, then by movement number.
2. **A store report may only sell a piece that is at that store:** its latest movement is `to_store` into that store, and nothing later exists except movements generated by earlier revisions of the same report. Otherwise the file is rejected. This keeps month-dated movements from ever overriding real ones.
3. **Revenue counts once.** Store revenue comes from store reports (and, before the phone's first report for a store, from `stockist_sales_monthly.csv`). Market and direct revenue comes from sales. Movements are never added up as revenue.
4. **Correcting a store report:** send the same id with a higher `report_rev`. The phone voids the movements from the earlier revision and generates new ones, in the same save. The same `report_rev` with identical content does nothing; the same `report_rev` with different content, or a lower one, is rejected.

## 8. Files

```json
"files": [
  { "id": "F.215", "media_type": "image/jpeg", "name": "DM.ER.38.jpg", "sha256": "9f2c...", "data": "<base64>" }
]
```

- `data` is base64 of the file's bytes; `sha256` is of the bytes and must match.
- In an update, a new file carries `ref` (`new:file:1`) instead of `id`.
- **Photos are stored unstamped.** The stamp (serial and price in the corner, portrait frame) is drawn when a photo is shown or shared, so a price change can never leave a stale stamp. Legacy photos already stamped carry `photo_stamped: true`; changing the price of such a piece shows a warning until a clean photo replaces it.
- Images: JPEG or PNG, longest side at most 1600 px. Sheets and signed notes may also be PDF.

## 9. Revisions and conflicts

- The phone keeps one counter, `rev`. Every saved change (a sale, a void, an imported file) takes the next number, and every record it touches is stamped with it.
- A backup carries the phone's `rev`. A workspace update names it in `based_on`.
- **Conflict:** an update changes a record whose `rev` is higher than `based_on.rev` (the phone changed it after that backup). **Any conflict rejects the whole update.** The phone lists every conflicting record; the fix is a fresh backup and a remade update. One device makes this rare, and a rejected file is easier to reason about than a half-applied one.
- Seeds and LLM files carry no `based_on`. Seeds follow their own merge rule (section 14, example 1). LLM files may only add store reports or raise their `report_rev` (section 13).

## 10. Backup (phone to workspace)

- Made with one tap (Back up), saved through the share sheet. The app shows the date of the last backup and reminds after 7 days, or after any market day without one.
- Contains: every collection complete (voided records included), every file, `settings` (event, location, category order), `counters` (the next number for each sequence), `floors` (section 12), `applied_updates` (section 11), `rev`.
- The workspace keeps every backup in `Data/backups/` (kept out of git because of their size; a copy goes off the Mac, for example iCloud Drive), checks it against the schema, and writes the CSV mirror from the latest one. **The mirror is for reading and analysis. It is never edited as the record.**

## 11. Update (workspace or an LLM to phone)

**Record forms.** A record with a known key (`id`, `serial`, `code`) changes only the fields given: an omitted field is unchanged, `null` clears it, a list replaces the old list. A record with `ref` is new and must give every required field. Keys never change.

**What an update may change:**

| Collection | New records | Changes to existing |
|---|---|---|
| types, locations | yes | any field except the key |
| pieces | yes (numbered by the phone) | any field except `serial` |
| movements | yes, kinds `made`, `returned`, `gifted`, `damaged`, `to_store` (without delivery) | `voided`, `notes`; never generated movements |
| sales | no (sales come from the phone) | `payment`, `customer_id`, `notes`, `receipt` (whole object, for example marking a receipt sent outside the app), voiding a sale or line |
| customers | yes (numbered by the phone) | any field except `id` |
| deliveries | no (made on the phone) | `voided`, `signed_file`, `notes` |
| stock_checks | no | `notes` |
| store_reports | yes | only by a higher `report_rev` (whole report replaced). From v1.12 the phone makes them too (a shop's page, Record a sales report, or Sold in a stock check), under the same rules: section 7 rules 2 to 4 are checked on the phone before saving, and a correction is the next `report_rev`. A report made on the phone fills `categories` from config `features.store_reports.categories` (type codes per category) and `deductions` from the shop's commission and rent (from v1.13: `commission_pct`, else a percentage in its terms, plus `rent` for each month in `covers`; neither: `deductions` and `net` are null; a payout never goes below 0, and what is still owed to the shop is noted in `notes`); a typed shop total that differs from the lines is noted in `notes` |
| cost_categories (v1.7) | yes (by code) | any field except `code` |
| costs, time_entries (v1.7) | yes (numbered by the phone), for example an opening cost | any field except the id; mistakes by `voided` |

**Applying a file:**

1. Read the envelope. Reject a wrong `protocol`, a `version` the app does not know, or a wrong `business` or `currency`.
2. Take the fingerprint: SHA-256 of the file's bytes.
3. Check the applied list: the same `id` and fingerprint means it was applied already, so stop quietly and say so. The same `id` with a different fingerprint is rejected.
4. Check every record: schema, allowed changes, references (codes, serials, customers, files, refs), sale totals, store report rules.
5. Check conflicts against `based_on` (section 9).
6. Give numbers to every ref, in the order they appear in each collection, and rewrite every use of each ref.
7. Generate derived movements.
8. Save everything in **one database transaction**, together with the applied-list entry `{ id, fingerprint, applied_at, rev, refs }`, where `refs` maps each ref to the number it got. An interruption leaves nothing half-applied.
9. Show a summary: what was added and changed, and the numbers given to new pieces (so tags can be written).

Any failure in steps 1 to 6 changes nothing and lists every problem in plain words.

## 12. Restore and number floors

A restore replaces everything on the phone. It is made by the workspace from a backup, never by hand.

- **Floors:** before writing a restore file, the workspace sets the floor for every sequence to the highest number seen anywhere: every backup in `Data/backups/`, every update's applied refs, the mirror, and the highest serial physically tagged per type, which the owner confirms. The phone never issues a number at or below a floor, even when the backup's counters are older.
- `rev` after a restore continues above both the backup's `rev` and the highest `rev` the workspace has seen.
- A restore loads movements exactly as stored. It never generates movements again.
- Work done on the phone after the backup it came from is not in it. Sales can be re-entered from the receipts sent to buyers. This is why the backup reminder exists.
- The phone asks for confirmation, showing the backup's date and how many sales it holds.
- Since app v1.8.3 the phone checks the whole restore file first (records, keys, sale totals, file contents and types) and refuses it with a list of problems; and it never lowers a number it already knows: its own highest numbers become floors too, the change counter continues above both, and deleted delivery ids stay deleted.

## 13. Who may send what

| Sender (`created_by`) | Kinds | May change |
|---|---|---|
| `phone` | backup | (it is the record) |
| `workspace` | update, restore, seed | Section 11 |
| `llm` | update | Store reports only: new ones, or a higher `report_rev` of an existing one. Needs `created_at`; no `based_on` |

## 14. Worked examples

Each becomes an automated test that the app and the workspace tools must pass before v1.2 ships.

**Example 1: the first migration (seed).**
State: the phone runs v1.1 with sales in its old storage, including voided ones and DM.WP.1. The workspace CSVs hold the catalogue, all movements, the 21 Nov 2026 market sales (imported) and customers C.1 to C.6.

1. App v1.2 opens and converts its old storage into the new database: each sale becomes a sale record with numbered lines (voided lines kept), with generated `sold` movements. Nothing is lost, including void history and Special Product photos.
2. The workspace writes the seed from the CSVs: types, locations, pieces (photos with `photo_stamped: true`), customers with their existing ids, non-sale movements (`made`, `to_store`, `returned`) with refs, and the imported market sales rebuilt as sale records.
3. The phone merges the seed. A record whose key already exists on the phone keeps the phone's version, with no conflict. Seed sales whose receipt id is already on the phone are skipped with their movements, so `DM.ER.4` is never sold twice. Sales with no customer id are linked to a seed customer by matching phone digits or email, then Instagram. Floors are set from the highest numbers in both sources (for example C at 6, SP at 0 because only WP.1 exists).
4. Afterwards, corrections known to the workspace but not to the phone (DM.ER.29 logged as card, really cash or transfer) go as a normal update with `based_on` the first backup.

**Example 2: replaying an update.**
`UPD.WS.20261126.a81kd2` adds 3 new pieces (`new:piece:1` to `3`, each with a photo `new:file:1` to `3`) and voids movement `MV.88`. The phone gives them `DM.ER.38` to `40` and `F.301` to `303`, and saves. Opening the same file again: same id, same fingerprint, so "Already applied on 26 Nov 2026" and nothing changes. A different file reusing that id (an LLM picked the same id): rejected, nothing changes.

**Example 3: correcting a store report.**
`SR.SEAGRAPE.2026-11`, `report_rev: 1`, lists `DM.ER.14` (line 1) and `DM.ER.20` (line 2), so the phone generates two month-dated `sold` movements. The store then says line 2 was really `DM.ER.21`. A new file sends the report with `report_rev: 2`. In one save, the phone voids both revision 1 movements and generates movements for `DM.ER.14` and `DM.ER.21`. `DM.ER.20` is back at Seagrape Gallery (its latest movement not voided is the `to_store`). Sending revision 2 again changes nothing.

**Example 4: restoring an older backup.**
The phone is lost. The newest backup is `BAK.20261124.1830.p2x7mk` (counters: ER next 41). An update applied on 26 Nov issued `DM.ER.41` and `42`, and the owner has since tagged `DM.ER.43` from intake on the phone, never backed up. The workspace writes `RST.20261129.m4q8zt` from the 24 Nov backup, with the ER floor at 43 (the highest from the applied update's refs and the owner's confirmed tag). The new phone restores and its next earring is `DM.ER.44`. The 26 Nov update can be reapplied (it is not in the restored applied list, so it applies; its new pieces get fresh numbers above the floor, and the summary lists them so the tags on those pieces are checked and rewritten). Sales made after 24 Nov are re-entered from the receipts sent to buyers.

## 15. For an LLM making a store report outside this workspace

Give the LLM this section, the store's sheet, and the list of serials delivered to that store.

1. Make one `update` file: `created_by: "llm"`, a fresh id `UPD.LLM.<YYYYMMDD>.<rand6>`, `created_at`, `business: "DM"`, `currency: "TTD"`, and only `records.store_reports`. See [`protocol/examples/store_report_update.maker.json`](protocol/examples/store_report_update.maker.json).
2. One report per store per sheet: id `SR.<STORE CODE>.<last month covered>`, `report_rev: 1` (higher only when correcting a report already sent).
3. Copy figures exactly. Anything the sheet does not show is `null`, with a note. Never guess, never fill a gap with 0.
4. Each sold item is one line: the serial if the sheet shows it, otherwise a description, with the price.
5. Before sending, check: categories add up to gross (where all are given); gross minus deductions equals net; the store code is a store; the month looks like `2026-11`; every serial was delivered to that store. List anything that does not add up in `notes` instead of changing figures.
6. Send the file to the workspace keeper. The phone checks it again and rejects it whole if anything fails.

## 16. Cutover

When app v1.2 ships, in the same change:

- `../Catalogue/CONTEXT.md` and `../Data/CONTEXT.md`: the CSVs in scope (section 2) become the mirror. Intake, deliveries and corrections reach the phone as updates; Claude no longer writes those CSVs directly as the record.
- `next_serial.py` and `import_receipts.py`: retired at cutover (the phone gives serials and holds sales) and deleted on 25 Nov 2026.
- The earlier plan for a cloud database as source of truth is superseded by this protocol for as long as the phone is the hub.
- `../_tools/build_receipt_app.py`: builds only the app code; data reaches the phone through the seed and updates.
