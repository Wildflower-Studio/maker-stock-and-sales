# Maker Stock and Sales

An offline-first phone app for small makers who sell at markets and through shops. It takes a business from paper sheets and voice notes to a complete record of every piece: where it is, who bought it, what each shop owes, and what the business actually made.

Built by Kiwan Landreth-Smith (Wildflower Content Studio) for a handmade jewellery, candle and body care business in Trinidad and Tobago, where it runs the business day to day. This repository is a public copy with **completely made-up data**: the business "Driftwood Moon", its shops, customers, products, photos and figures are all invented.

**Live demo: https://maker-sales-demo.pages.dev**

<p>
  <img src="docs/screenshots/1-sell.png" width="200" alt="Sell: tap pieces to add them to a sale">
  <img src="docs/screenshots/3-buyer.png" width="200" alt="Buyer and payment, then a receipt by WhatsApp or email">
  <img src="docs/screenshots/4-sales-and-profit.png" width="200" alt="Sales totals and profit for any period or market">
  <img src="docs/screenshots/6-shop-page.png" width="200" alt="A shop's page: stock there, value after commission, missing pieces">
</p>

## The problem

The owner made every piece by hand and sold through pop-up markets and a handful of shops, each with different terms (commission, monthly rent, irregular stock checks). Records lived on paper stock sheets, in WhatsApp chats and in memory. Nobody could say quickly which pieces were in which shop, what had sold, or whether a market was worth its table fee.

## What was built

- **A sale in under 20 seconds, with no signal.** Tap the pieces, take the buyer's name and number, choose cash, card or transfer, and send a receipt by WhatsApp or email. Markets often have no reception, so everything works offline and is stored on the phone.
- **One identity per piece.** Every handmade piece gets a serial (`DM.ER.14`: brand, type, running number) and a photo. Sets can be sold whole or broken up; anything uncatalogued is sold as a Special Product.
- **Stock that follows the pieces.** Take pieces to a market or a shop (with a delivery sheet the shop signs), bring them back, and run stock checks: anything not seen is settled as sold, missing, gifted or damaged.
- **Shop sales reports.** Record what each shop sold in a month; commission and rent are worked out from the shop's terms.
- **Profit, not just sales.** Costs and hours are logged in two taps, so any month or market shows sales, shop payouts, costs, profit and profit per hour.
- **Customers.** Returning buyers are recognised by phone, email or Instagram; gift recipients and leads are kept apart from paying customers.

## How it was built

The real system went from paper to a working records system in **13 days**, then kept shipping:

| | |
|---|---|
| First version | Built and tested on a phone in two days, used at a real market the night it shipped |
| Releases | v1.0 to v1.13 in seven days, each driven by feedback from real use |
| Automated checks | 109 end-to-end checks in headless Chrome must pass before a build goes live |
| Method | Product Management practice: a requests backlog with a status for every request, small releases, a decision log, a shared glossary |
| Tools | Built with Claude Code as the engineering partner, structured with the Interpretable Context Methodology (ICM): every folder carries a `CONTEXT.md`, so any session or tool starts from the same facts |

The first market produced the first feedback list (a set sold as one piece, totals by date, the receipt image); every point became a tracked request and shipped the next morning.

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Phone (the record)"]
    UI["App screens<br/>app.js"] --> Hub["Hub: IndexedDB database<br/>hub.js"]
  end
  subgraph Workspace["Workspace (laptop)"]
    Tools["Python tools<br/>_tools/"] --> CSV["CSV mirror<br/>Catalogue/, Data/"]
  end
  Hub -- "backup file" --> Tools
  Tools -- "update / restore file" --> Hub
  Host["Static host<br/>(Cloudflare Pages)"] -. "app only, no data" .-> UI
```

- **The phone is the source of truth.** A static web app (no framework, no server) installed to the home screen. A service worker keeps it working offline; IndexedDB holds the records. The host serves only the app, never sales or customer data.
- **A versioned data exchange protocol** moves data between the phone and the workspace: backups out, updates and restores in. Files are validated against a JSON Schema ([`Dashboard/protocol/`](Dashboard/protocol/)) and by the app itself; a file is applied whole or not at all, a replay changes nothing, and number floors guarantee a serial or receipt number is never issued twice, even after a lost phone. Full rules: [`Dashboard/PROTOCOL.md`](Dashboard/PROTOCOL.md).
- **Nothing is deleted.** Mistakes are voided, so history stays complete and every figure can be traced back to the sale or movement behind it.
- **White label by design.** No business name, prefix, currency, shop or product type is in the code. Everything comes from [`Dashboard/config/app.config.json`](Dashboard/config/app.config.json) and the CSVs, so swapping the config and data produces the same app for another business. Features (costs, time, profit, gifts, shop reports) switch on and off in config.

## Try the demo

**Live demo: https://maker-sales-demo.pages.dev** (best on a phone)

The demo build loads the made-up records on first open and has a **Reset demo** button. Nothing you do leaves your browser. It is designed for a phone; on a laptop, narrow the window or use your browser's device view.

Run it locally (needs Python 3 with Pillow and jsonschema):

```bash
python3 _tools/build_receipt_app.py
```

```bash
python3 -m http.server 8080 --directory Dashboard/src/receipt-mvp/dist
```

Then open http://localhost:8080.

### How the demo data is made

The demo records are not hand-written. [`demo/make_demo.mjs`](demo/make_demo.mjs) opens the real app in headless Chrome with its clock moved back to August 2026 and acts out four months of trading through the app's own functions: pieces made, deliveries to three shops, four market days with sales and receipts, monthly shop reports, a stock check with a missing piece, a gift, costs and hours. It then backs up from the app and turns the backup into a restore file with the project's own tool. So the demo data has exactly the shape real data has. The product pictures are drawn by [`demo/make_assets.py`](demo/make_assets.py).

```bash
python3 demo/make_assets.py
```

```bash
node demo/make_demo.mjs
```

## Repository map

| Path | What it holds |
|---|---|
| [`Dashboard/src/receipt-mvp/app/`](Dashboard/src/receipt-mvp/app/) | The app: `index.html`, `app.js` (screens), `hub.js` (database and protocol), `app.css`, the service worker template |
| [`Dashboard/config/`](Dashboard/config/) | Every business-specific value |
| [`Dashboard/PROTOCOL.md`](Dashboard/PROTOCOL.md), [`Dashboard/protocol/`](Dashboard/protocol/) | The data exchange protocol, its JSON Schema and example files |
| [`_tools/`](_tools/) | Build, deploy, seed, backup reader (to the CSV mirror), update and restore makers, data checks |
| [`Catalogue/`](Catalogue/), [`Data/`](Data/) | The demo business's product types, places and cost categories (the workspace side) |
| [`demo/`](demo/) | Demo generators, drawn product pictures and the demo records |
| [`docs/screenshots/`](docs/screenshots/) | Screens from the demo ([`demo/screenshots.mjs`](demo/screenshots.mjs)) |

## Notes

- The full automated test suite (109 checks) runs on the live project's private records, so it is not included here.
- All names, phone numbers (`868 555 01xx`, a fictional range) and email addresses (`.example`) in the demo are invented.
- Shared for portfolio review. All rights reserved.
