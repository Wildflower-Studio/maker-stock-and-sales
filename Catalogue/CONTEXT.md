# {Business name} Catalogue

The stock and serial system for {Business name}. Plain CSV files plus one photo folder, so an LLM can query it now and the app in `../Dashboard/` can read it directly.

This file is the **data contract**: the app depends on these file names and fields. Change them here first, then update `../Dashboard/config/app.config.json` if a path changes.

## Read order

| Task | Read |
|---|---|
| Catalogue new pieces | This file (Intake), `types.csv`, `catalogue.csv` |
| Take pieces to a market, sell, bring back | This file (Stock flow) |
| Log a delivery | This file (Deliveries), `locations.csv` |
| Stock or sales question | This file (stock_movements.csv), then `stock_movements.csv` |
| Next serial | Only the phone issues serials: add pieces on the phone, or send them with `make_update.py --pieces` and the phone numbers them |

## Serial format

`{PREFIX}.<TYPE>.<N>`, for example `{PREFIX}.ER.14`. Each type has its own counter, starting at 1, with no leading zeros. Always sort serials by their number, not alphabetically (so `{PREFIX}.ER.2` comes before `{PREFIX}.ER.10`). **One serial per item** (decided 17 Nov 2026): every piece of every type (jewellery, candles, body butter) gets its own serial, even a repeat of an existing design, because each is handmade. So each type's highest serial is also a running count of items produced. Repeats point to their design through the `design` column, so switching later to one serial per design is a simple regrouping. Every serial has a photo.

Type codes live in `types.csv` (the single source; the build gives them to the phone). Add a type by adding a row to `types.csv`.

Variants with different prices (for example 1 wick and 2 wick candles) are separate designs with separate serials. There is no variant field.

Ideally stores enter these serials as their own item codes, so their sales reports show exactly which design sold. If a store's system rejects dots, use dashes (`{PREFIX}-ER-14`) for that store only.

## Files

| File | One row per | Purpose |
|---|---|---|
| `catalogue.csv` | Item | What the piece is, its design, price and photo |
| `sets.csv` | Set | Which pieces belong together and the set price |
| `stock_movements.csv` | Movement of stock | Every make, placement, sale, return, gift or loss. All stock and sales numbers come from here. |
| `locations.csv` | Store or market | Where stock can be, and the terms there |
| `materials.csv` | Material purchase or count | Raw material stock, costs, suppliers, reorder levels |
| `types.csv` | Type code | Valid type codes. Single source for codes. |
| `photos/` | Item | One photo per serial, in a folder per type: `photos/<PREFIX>.<TYPE>/<serial>.jpg` (for example `photos/{PREFIX}.ER/{PREFIX}.ER.14.jpg`). A repeat may use its design's photo). Each photo has its serial and price stamped in the bottom left corner. These photos are for cataloguing only, not social media. |
| `intake/` | Upload batch | Drop zone for new photos waiting to be catalogued |

### catalogue.csv

| Field | Example | Notes |
|---|---|---|
| serial | {PREFIX}.ER.14 | |
| type | ER | |
| name | Gold hoops, orange heishi, teal prism | Short, descriptive |
| design | {PREFIX}.ER.9 | For a repeat: the serial of the first piece of that design. Blank for the first piece or a one-of-a-kind. |
| collection | Unearthing Collection | Product line, blank if none. Lets a collection be measured without changing serials. |
| materials | gold wire; heishi beads; teal prism | Semicolon separated |
| recipe | wire 7 in; 2 hooks; 12 beads | Filled in on the first piece of a repeat design |
| price_price | 165 | |
| one_of_a_kind | Y | Y or N |
| set_serial | {PREFIX}.ST.3 | Blank if not in a set |
| photo | photos/{PREFIX}.ER/{PREFIX}.ER.14.jpg | |
| date_created | 14 Nov 2026 | |
| status | active | active or retired |
| notes | | |

### sets.csv

| Field | Example |
|---|---|
| set_serial | {PREFIX}.ST.3 |
| name | Orange bead set |
| components | {PREFIX}.ER.14; {PREFIX}.NC.6 |
| set_price_price | 350 |
| status | intact or split |
| photo | photos/{PREFIX}.ST/{PREFIX}.ST.3.jpg |

**Selling a set.** Sold whole: log a `sold` movement for each piece with `sold_as_set` filled in. The set price is shared across the pieces in proportion to their own prices. Sold in part: log only that piece at its own price and mark the set `split`. The rest sell as separate pieces.

### stock_movements.csv

| Field | Example | Notes |
|---|---|---|
| date | 14 Nov 2026 | |
| serial | {PREFIX}.ER.14 | |
| qty | 1 | Always 1, since every item has its own serial |
| movement | sold | made, to_store, sold, returned, gifted, damaged |
| location | Example Store | Must match `locations.csv` |
| price_price | 165 | Sale price actually received from the buyer |
| sold_as_set | {PREFIX}.ST.3 | Only when sold as part of a set |
| delivery_id | DEL.2026.11.14.EXAMPLE | Groups the `to_store` lines of one delivery |
| customer_id | C.12 | The buyer (`sold`) or gift recipient (`gifted`), from `../Data/customers.csv`. Blank if unknown. Never put names or contacts here. |
| notes | | |

**Gift recipients go to the CRM.** Add every gift recipient to `../Data/customers.csv` (source `gift`), and log them in the CRM as a Contact with the tag **Gift Recipient** (lead source "Gift"). If they later buy, refer someone, or promote the brand, add the tag **Customer** or **Ambassador**. Comparing those tags is how gift impact gets measured.

### locations.csv

| Field | Example |
|---|---|
| location | Example Store |
| code | SHOP1 (short code used in delivery ids) |
| kind | store, market, studio, online |
| terms | 25% commission |
| active | Y |
| contact | Who to deal with and how to reach them (from app v1.11) |
| notes | Anything else about the place (from app v1.11) |

**Pop-up markets** can share one location, `Pop-up market` (code `POPUP`), when they happen often at changing venues. Put the event name and date in the movement `notes`, and log the table fee on the phone (Sales, Costs and time, category Market fees, place `Pop-up market`; it carries the market's name). It reaches `../Data/expenses.csv` through the mirror.

### materials.csv

Since app v1.7 a mirror: purchases are costs in the Materials category on the phone (`event` is `purchase`; the market or notes go in `notes`, the phone's number in `id`). Counts and reorder levels are not on the phone yet.

| Field | Example |
|---|---|
| date | 14 Nov 2026 |
| item | 18g gold wire |
| qty | 1 |
| unit | spool |
| cost_price | 120 |
| supplier | |
| event | purchase or count |
| reorder_level | 1 |

## Intake: photo to serial

The phone gives every serial. Pieces are added on the phone (Stock, Add a new piece), or Claude prepares them from photos and the phone numbers them when the update is opened.

**The user provides** (in `intake/` or in chat):

1. A photo of each piece, or, if there's no time for photos, a quick list (colours, type, price). Pieces in a set: one photo of the set, plus one of each piece if possible.
2. Per piece, anything a photo cannot show: price, one of a kind or repeat, date made (defaults to upload date), where it is now (defaults to Studio; never assume a destination). A filename or a short line in chat is enough, for example `165 ooak.jpg` or "all $150, repeat design, at Example Store".

**Claude then:**

1. Converts HEIC photos to JPG (`sips -s format jpeg`). Never changes a photo in place without keeping the untouched original.
2. Looks at each photo and sets type, name and visible materials.
3. Checks `catalogue.csv` for an existing design that matches; a match goes in the `design` column as the first piece's serial.
4. Writes the pieces CSV (photo path, type, name, price, and optionally materials, collection, design, notes, date made, location) and runs `python3 _tools/make_update.py --pieces <file>`. Photos go unstamped: the phone draws the stamp, and the mirror (`read_backup.py`) files and stamps the catalogue copies.
5. Reports the pieces in a short table, and lists anything it was unsure of (type, materials, possible duplicate). Sets are listed for the user, since update files carry pieces, not sets.
6. Leaves `intake/` empty.

Anything Claude cannot tell from the photo and was not told gets left blank and listed, never guessed.

**Check:** the user reads the table and the flagged list, and corrects anything wrong before the update goes to the phone. When the update is opened, the phone's summary lists the new serials for the tags.

## Stock flow: make, price, then place

Pieces move through three stages. Each stage is logged when it happens, never in advance.

1. **Make and price (intake).** New pieces get a serial, a description and a price, and a `made` movement at `Studio`. Nothing else is assumed: no destination, no delivery. The user then puts the price tag and serial on each piece.
2. **Take to a market or pop-up.** When pieces go to a market, log a `to_store` line for each piece taken, at the market's location (usually `Pop-up market`, event name in `notes`), grouped under a `delivery_id` such as `DEL.2026.11.21.POPUP`. A delivery note is optional here (it works as a packing list). Each piece sold is a `sold` line at that location with the price received. After the market, each unsold piece comes back as a `returned` line at `Studio`.
3. **Place in a shop.** Later, some of the remaining pieces are chosen for a shop. Only then is the destination defined: log `to_store` lines with that shop's `delivery_id` and make the delivery note (see Deliveries).

A piece's current location is always its latest movement. Ask where pieces went if it isn't said; never guess.

## Deliveries

Every drop-off to a shop is one delivery. Each piece delivered is a `to_store` line in `stock_movements.csv`, and all lines from one drop-off share a `delivery_id`: `DEL.<YYYY.MM.DD>.<SHOP>`, for example `DEL.2026.11.14.SHOP1`.

`<SHOP>` is the shop's `code` in `locations.csv` (for example `SHOP1`).

**On the phone:** Stock, Take pieces out, choose the shop, tick the pieces, Save. The delivery note opens as an image to share; the shop signs it. More pieces can be added while the delivery is open; Close this delivery once it is handed over. A mistaken note can be voided or deleted on the phone. The mirror writes the `to_store` lines here after each backup.

**The note** has a header (shop, date, delivery id), the pieces grouped by category under a count (2 Earrings), each with serial, description and price, then the number of pieces, the retail value and a signature space. No photos in the note; the stamped photos can be shared alongside as a visual reference.

## App

The app is specified in `../Dashboard/SPEC.md`. The serial is the key across all files here, and photos are found by serial without a lookup.
