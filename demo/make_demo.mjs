// Make the demo records: four months of made-up trading for the fictional Driftwood Moon, written by the app itself.
// Usage (from the repository root): node demo/make_demo.mjs
// Needs Google Chrome, Node 22 or newer, python3 with Pillow and jsonschema. Run demo/make_assets.py first.
//
// How it works: it builds the app, opens it in headless Chrome with the clock moved back to August 2026, and acts out
// the business through the app's own functions (window.Hub): pieces made, deliveries to shops, market days with sales,
// shop sales reports, a stock check, costs and hours. Every record is shaped exactly as a phone would make it. It then
// takes a backup from the app and turns it into a restore file with _tools/make_restore.py: demo/demo.maker.json,
// which the demo build loads on first open. Every person, shop, number and piece is invented.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "maker-demo-"));
const dist = path.join(out, "dist");
const fail = (why) => { console.error("fail: " + why); process.exit(1); };

// 1. Build the app (without a demo file: this run makes it)
let r = spawnSync("python3", ["_tools/build_receipt_app.py", "--out", dist], { cwd: ROOT, encoding: "utf-8", env: { ...process.env, MAKER_NO_DEMO: "1" } });
if (r.status !== 0) fail(r.stdout + r.stderr);
{ const dj = path.join(dist, "data.js"); const src = fs.readFileSync(dj, "utf-8");
  const data = JSON.parse(src.replace(/^window\.APP_DATA = /, "").replace(/;\s*$/, "")); delete data.app.demo;
  fs.writeFileSync(dj, "window.APP_DATA = " + JSON.stringify(data) + ";\n"); }
const catalogue = JSON.parse(fs.readFileSync(path.join(ROOT, "demo/catalogue.json"), "utf-8"));
if (!fs.existsSync(path.join(ROOT, "demo/photos", catalogue[0].photo))) fail("run python3 demo/make_assets.py first");

// 2. Serve it and open headless Chrome
const PORT = 8791, DBG = 9391;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(dist, p);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((res) => server.listen(PORT, "127.0.0.1", res));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", `--remote-debugging-port=${DBG}`, `--user-data-dir=${path.join(out, "profile")}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
const done = (code) => { try { chrome.kill(); } catch {} server.close(); process.exit(code); };
process.on("exit", () => { try { chrome.kill(); } catch {} });
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let targets;
for (let i = 0; i < 60; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); if (targets.find((t) => t.type === "page")) break; } catch {}
  await sleep(200);
}
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((res) => (ws.onopen = res));
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const cdp = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => {
  const x = await cdp("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (x.result.exceptionDetails) { console.error(JSON.stringify(x.result.exceptionDetails).slice(0, 800)); done(1); }
  return x.result.result.value;
};
await cdp("Page.enable"); await cdp("Runtime.enable");
// A movable clock: window.__setNow("2026-08-01T10:00") makes the app think it is that moment (local time).
await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const R = Date; let off = 0;
  window.__setNow = (s) => { off = new R(s).getTime() - R.now(); };
  class F extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
  window.Date = F; })();` });
await cdp("Emulation.setTimezoneOverride", { timezoneId: "America/Port_of_Spain" });
await cdp("Page.navigate", { url: `http://localhost:${PORT}/` });
for (let i = 0; i < 100; i++) { if (await ev(`return !!window.__ready`)) break; await sleep(100); }

// 3. Act out the business
const H = (call) => ev(`return await Hub.${call}`);
const at = (when) => ev(`window.__setNow(${JSON.stringify(when)}); return 1`);
let seed = 7;
const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = (list) => list[Math.floor(rand() * list.length)];
const take = (list, n) => { const a = list.slice(); const outList = []; while (a.length && outList.length < n) outList.push(a.splice(Math.floor(rand() * a.length), 1)[0]); return outList; };
const photo = (f) => "data:image/jpeg;base64," + fs.readFileSync(path.join(ROOT, "demo/photos", f)).toString("base64");
const piecesAt = (code) => ev(`return Hub.piecesAt(${JSON.stringify(code)}).map((p) => typeof p === "string" ? p : p.serial)`);
const priceOf = (serial) => ev(`return Hub.S.pieces.get(${JSON.stringify(serial)}).price`);
const nameOf = (serial) => ev(`return Hub.S.pieces.get(${JSON.stringify(serial)}).name`);

const BUYERS = [
  ["Aaliyah M.", "868 555 0101"], ["Brianna S.", "868 555 0102"], ["Chris P.", null, "chris.p@example.com"], ["Danielle K.", "868 555 0104"],
  ["Imani L.", "868 555 0105"], ["Jordan W.", null, "jordan.w@example.com"], ["Keisha A.", "868 555 0107"], ["Nadia H.", "868 555 0108"],
  ["Renee B.", "868 555 0109"], ["Tariq D.", "868 555 0110"], ["Simone F.", null, "simone.f@example.com"], ["Zara N.", "868 555 0112"],
  ["Leah G.", "868 555 0113"], ["Omar J.", "868 555 0114"], ["Petra V.", null, "petra.v@example.com"], ["Gabrielle T.", "868 555 0116"],
];
const buyer = () => {
  if (rand() < 0.18) return { name: "", phone: "", email: "", instagram: "" };   // a walk-in who wanted no receipt details
  const [name, phone, email] = pick(BUYERS);
  return { name, phone: phone || "", email: email || "", instagram: "" };
};

// The starting file (seed) from the workspace CSVs: product types and places, as a new phone gets them
r = spawnSync("python3", ["_tools/make_seed.py", "--out", path.join(dist, "seed.maker.json")], { cwd: ROOT, encoding: "utf-8" });
if (r.status !== 0) { console.error(r.stdout + r.stderr); done(1); }
await at("2026-08-01T08:00");
await ev(`const buf = await (await fetch("seed.maker.json")).arrayBuffer(); const p = await Hub.readFile(new File([buf], "seed.maker.json"));
  if (p.error) throw new Error(p.error.join("; ")); await Hub.apply(p); return 1`);

// Shop terms as numbers (the app reads commission and rent from them for sales reports)
await at("2026-08-01T09:00");
await H(`updateLocation("SEAGRAPE", { commission_pct: 25 })`);
await H(`updateLocation("SALTHOUSE", { commission_pct: 10, rent: 450 })`);
await H(`updateLocation("HARBOUR", { commission_pct: 15 })`);

// Pieces are made in four batches
const batches = [["2026-08-01", 38], ["2026-09-05", 12], ["2026-10-03", 10], ["2026-11-07", 99]];
let next = 0;
const made = [];
async function makeBatch(date, n) {
  await at(date + "T10:00");
  for (let i = 0; i < n && next < catalogue.length; i++, next++) {
    const c = catalogue[next];
    const input = { type: c.type, name: c.name, price: c.price, materials: c.materials, collection: c.collection, date, photoDataUrl: photo(c.photo) };
    const p = await ev(`return (await Hub.addPiece(${JSON.stringify(input)})).serial`);
    made.push(p);
  }
}

async function deliver(date, store, n) {
  await at(date + "T11:00");
  const studio = (await piecesAt("STUDIO")).filter((s) => !/\.(CD|BB)\./.test(s) || store === "HARBOUR");
  const serials = take(studio, n);
  if (!serials.length) return;
  const d = await ev(`return (await Hub.makeDelivery(${JSON.stringify({ location: store, serials, date })})).id`);
  await at(date + "T16:00");
  await H(`closeDelivery(${JSON.stringify(d)})`);
}

const MARKETS = [];
async function market(date, event, nTake, nSales, special, voidOne) {
  await at(date + "T14:00");
  const studio = await piecesAt("STUDIO");
  const serials = take(studio, nTake);
  const d = await ev(`return (await Hub.makeDelivery(${JSON.stringify({ location: "POPUP", serials, notes: event, date })})).id`);
  await H(`setSettings({ location: "POPUP", event: ${JSON.stringify(event)}, eventSetOn: ${JSON.stringify(date)} })`);
  let left = serials.slice(), minute = 0;
  for (let i = 0; i < nSales && left.length; i++) {
    minute += 12 + Math.floor(rand() * 25);
    const hh = 17 + Math.floor(minute / 60), mm = minute % 60;
    await at(`${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`);
    const lines = [];
    for (const s of take(left, rand() < 0.3 ? 2 : 1)) {
      left = left.filter((x) => x !== s);
      const list = await priceOf(s);
      const price = rand() < 0.15 ? Math.round(list * 0.8) : list;   // now and then 20% off
      lines.push({ serial: s, description: await nameOf(s), price, list_price: list });
    }
    if (special && i === 1) lines.push({ serial: null, description: special[0], price: special[1], list_price: special[1] });
    const b = buyer();
    const payment = pick(["cash", "cash", "card", "transfer"]);
    const sale = await ev(`return (await Hub.saveSale(${JSON.stringify({ lines, buyer: b, payment, location: "POPUP", event })})).id`);
    if (b.phone && rand() < 0.85) await H(`markSent(${JSON.stringify(sale)}, "whatsapp")`);
    else if (b.email) await H(`markSent(${JSON.stringify(sale)}, "email")`);
  }
  if (voidOne) {   // a mistake put right at the stall: one piece taken off a sale (voided, never deleted)
    const hit = await ev(`return [...Hub.S.sales.values()].filter((s) => s.event === ${JSON.stringify(event)} && s.lines.length > 1).map((s) => [s.id, s.lines[0].id])[0] || null`);
    if (hit) { await at(date + "T21:30"); await H(`voidLine(${JSON.stringify(hit[0])}, ${JSON.stringify(hit[1])})`); }
  }
  MARKETS.push(event);
  // Back to the studio the next morning; the market list is closed
  await at(addDays(date, 1) + "T10:00");
  const back = (await piecesAt("POPUP"));
  if (back.length) await H(`movePieces(${JSON.stringify(back)}, "returned", "STUDIO", "Back from Pop-up market")`);
  await H(`closeDelivery(${JSON.stringify(d)})`);
}

function addDays(date, n) { const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

async function report(store, month, n, reportDate) {
  await at(reportDate + "T12:00");
  const there = await piecesAt(store);
  const sold = take(there, n);
  if (!sold.length) return;
  const lines = [];
  for (const s of sold) lines.push({ serial: s, price: await priceOf(s) });
  await H(`saveStoreReport(${JSON.stringify({ store, month, lines, report_date: reportDate })})`);
}

async function cost(date, category, description, amount, extra = {}) {
  await at(date + "T19:00");
  await H(`addCost(${JSON.stringify(Object.assign({ date, category, description, amount }, extra))})`);
}
async function hours(date, activity, h, event) {
  await at(date + "T20:00");
  await H(`addTime(${JSON.stringify({ date, hours: h, activity, event: event || null })})`);
}

// August
await makeBatch(...batches[0]);
await cost("2026-08-01", "materials", "Gold-filled wire", 420, { qty: 3, unit: "m", paid_to: "Bead and wire supplier" });
await cost("2026-08-01", "materials", "Soy wax and wicks", 360, { qty: 2, unit: "pack", paid_to: "Candle supply shop" });
await cost("2026-08-02", "packaging", "Kraft boxes and tissue", 180, { paid_to: "Packaging wholesaler" });
await hours("2026-08-01", "Making", 6);
await deliver("2026-08-03", "SEAGRAPE", 10);
await deliver("2026-08-04", "SALTHOUSE", 8);
await hours("2026-08-04", "Deliveries", 2);
await cost("2026-08-05", "subscriptions", "Phone plan", 199, { paid_to: "Mobile network" });
await cost("2026-08-15", "market_fee", "Table fee", 250, { event: "Lantern Walk Night Market" });
await hours("2026-08-15", "Markets", 6, "Lantern Walk Night Market");
await market("2026-08-15", "Lantern Walk Night Market", 18, 7, ["Two loose sea glass beads", 40]);
await hours("2026-08-22", "Making", 5);
await at("2026-08-24T11:00");
await H(`addCustomer({ name: "Monique R.", phone: "868 555 0120", notes: "Asked about a custom ring for a wedding" })`);

// September
await report("SEAGRAPE", "2026-08", 3, "2026-09-02");
await report("SALTHOUSE", "2026-08", 2, "2026-09-03");
await makeBatch(...batches[1]);
await cost("2026-09-05", "materials", "Turquoise and coral beads", 310, { qty: 4, unit: "pack", paid_to: "Bead and wire supplier" });
await cost("2026-09-05", "subscriptions", "Phone plan", 199, { paid_to: "Mobile network" });
await hours("2026-09-05", "Making", 7);
await deliver("2026-09-07", "SEAGRAPE", 5);
await cost("2026-09-12", "market_fee", "Booth fee", 300, { event: "Harbourfront Craft Fair" });
await hours("2026-09-12", "Markets", 7, "Harbourfront Craft Fair");
await market("2026-09-12", "Harbourfront Craft Fair", 20, 8);
await hours("2026-09-20", "Social media and admin", 3);
await cost("2026-09-21", "marketing", "Product photography props", 150);

// October
await report("SEAGRAPE", "2026-09", 4, "2026-10-01");
await report("SALTHOUSE", "2026-09", 2, "2026-10-02");
await makeBatch(...batches[2]);
await cost("2026-10-03", "materials", "Shea and cocoa butter", 280, { qty: 2, unit: "g", paid_to: "Candle supply shop" });
await cost("2026-10-05", "subscriptions", "Phone plan", 199, { paid_to: "Mobile network" });
await hours("2026-10-03", "Making", 6);
await deliver("2026-10-10", "HARBOUR", 9);
await hours("2026-10-10", "Deliveries", 3);
await cost("2026-10-17", "market_fee", "Table fee", 200, { event: "Full Moon Pop-up" });
await hours("2026-10-17", "Markets", 5, "Full Moon Pop-up");
await market("2026-10-17", "Full Moon Pop-up", 16, 6, ["Palo santo bundle", 60]);
// a friend's birthday: a piece given as a gift (a sale at 0)
await at("2026-10-24T13:00");
{ const s = (await piecesAt("STUDIO")).find((x) => /\.ER\./.test(x));
  if (s) await H(`saveSale(${JSON.stringify({ lines: [{ serial: s, description: await nameOf(s), price: 0, list_price: await priceOf(s) }], buyer: { name: "Renee B.", phone: "868 555 0109", email: "", instagram: "" }, payment: "gift", location: "STUDIO", event: "" })})`); }

// November
await report("SEAGRAPE", "2026-10", 3, "2026-11-02");
await report("SALTHOUSE", "2026-10", 3, "2026-11-03");
await report("HARBOUR", "2026-10", 2, "2026-11-04");
await at("2026-11-05T11:00");
{ const there = await piecesAt("SEAGRAPE");
  const missing = there.slice(-1), found = there.slice(0, -1);
  await H(`saveStockCheck(${JSON.stringify({ location: "SEAGRAPE", found, missing, unexpected: [], notes: "Monthly check with Rhea" })})`); }
await makeBatch(...batches[3]);
await cost("2026-11-07", "materials", "Brass findings and chain", 390, { qty: 1, unit: "pack", paid_to: "Bead and wire supplier" });
await cost("2026-11-05", "subscriptions", "Phone plan", 199, { paid_to: "Mobile network" });
await hours("2026-11-07", "Making", 8);
await deliver("2026-11-09", "SALTHOUSE", 6);
await deliver("2026-11-10", "HARBOUR", 4);
await cost("2026-11-21", "market_fee", "Booth fee", 350, { event: "Christmas Makers Market" });
await hours("2026-11-21", "Markets", 7, "Christmas Makers Market");
await market("2026-11-21", "Christmas Makers Market", 22, 9, ["Gift wrapping for three pieces", 30], true);
await hours("2026-11-25", "Making", 6);

// 4. Back up from the app, then make the restore file the demo loads
await at("2026-11-27T18:00");
await H(`setSettings({ event: "", location: "POPUP" })`);   // between markets: the grid shows everything on sale
const text = await ev(`const b = await Hub.buildBackup(); await Hub.markBackedUp(b); const b2 = await Hub.buildBackup(); return await b2.file.text()`);
const backups = path.join(out, "backups");
fs.mkdirSync(backups);
const doc = JSON.parse(text);
fs.writeFileSync(path.join(backups, doc.id + ".maker.json"), text);
const summary = await ev(`const S = Hub.S; return { pieces: S.pieces.size, sales: S.sales.size, customers: S.customers.size, deliveries: S.deliveries.size,
  reports: S.store_reports.size, costs: S.costs.size, hours: S.time_entries.size, checks: S.stock_checks.size }`);
r = spawnSync("python3", ["_tools/make_restore.py", path.join(backups, doc.id + ".maker.json"), "--backups", backups, "--out", path.join(ROOT, "demo/demo.maker.json")], { cwd: ROOT, encoding: "utf-8" });
if (r.status !== 0) { console.error(r.stdout + r.stderr); done(1); }
console.log("demo records: " + Object.entries(summary).map(([k, v]) => v + " " + k).join(", ") + "; markets: " + MARKETS.join(", "));
console.log(r.stdout.trim());
fs.rmSync(out, { recursive: true, force: true });
done(0);
