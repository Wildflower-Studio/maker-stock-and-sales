// Hub: the phone's database (IndexedDB) and the Maker Data Exchange Protocol v1 (../../../PROTOCOL.md).
// The phone is the record. Everything is saved through commit(), one IndexedDB transaction per change,
// each change taking the next revision number. Files in and out follow PROTOCOL.md sections 10 to 12.
(function () {
  "use strict";

  const D = window.APP_DATA;
  const PREFIX = D.serial_prefix;
  const CUR = D.business.currency;
  const BUSINESS = D.business.short_name;
  const DB_NAME = BUSINESS.toLowerCase() + "-hub";
  const LEGACY_KEY = BUSINESS.toLowerCase() + "-receipt-mvp-v1";
  const STORES = { types: "code", locations: "code", pieces: "serial", movements: "id", sales: "id", customers: "id",
    deliveries: "id", stock_checks: "id", store_reports: "id", cost_categories: "code", costs: "id", time_entries: "id", files: "id" };
  const COLLS = Object.keys(STORES).filter((c) => c !== "files");
  const CC = D.app.custom_category && D.app.custom_category.code ? D.app.custom_category : null;
  const CUSTOM_CODES = CC ? [CC.code].concat(CC.legacy_codes || []) : [];
  // v1.12 (tracker 57): a sale line at 0 is a gift. A sale that is all gifts takes the gift payment (config features.gifts).
  const FEATS = D.app.features || {};
  const GIFT = FEATS.gifts && FEATS.gifts.enabled ? (FEATS.gifts.payment || "gift") : null;
  const REPORT_CATS = (FEATS.store_reports && FEATS.store_reports.categories) || {};

  // ---------- state ----------
  const S = { meta: null };
  COLLS.concat("files").forEach((c) => { S[c] = new Map(); });
  const urls = new Map();   // file id -> object URL
  let db = null;

  const pad = (n) => String(n).padStart(2, "0");
  const isoDate = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const hhmm = (d) => pad(d.getHours()) + ":" + pad(d.getMinutes());
  function nowTs() { return tsOf(new Date()); }
  // Local time with offset, the protocol's timestamp form: 2026-11-24T18:30:05-04:00.
  function tsOf(d) {
    const off = -d.getTimezoneOffset();
    return isoDate(d) + "T" + hhmm(d) + ":" + pad(d.getSeconds()) + (off >= 0 ? "+" : "-") + pad(Math.floor(Math.abs(off) / 60)) + ":" + pad(Math.abs(off) % 60);
  }
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const cents = (n) => Math.round(Number(n) * 100) / 100;
  const digits = (s) => String(s || "").replace(/\D/g, "");
  function rand6() {
    const a = "abcdefghijklmnopqrstuvwxyz0123456789";
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => a[x % 36]).join("");
  }
  function blankMeta() {
    return { key: "meta", rev: 0, counters: {}, floors: {}, applied_updates: [], settings: {}, unknown: {}, created_at: nowTs() };
  }

  // ---------- IndexedDB ----------
  function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  function openDb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 2);   // 2: v1.7 adds cost_categories, costs, time_entries
      r.onupgradeneeded = () => {
        const d = r.result;
        Object.entries(STORES).forEach(([name, key]) => { if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: key }); });
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "key" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function load() {
    db = await openDb();
    const tx = db.transaction(Object.keys(STORES).concat("meta"), "readonly");
    for (const c of Object.keys(STORES)) {
      const all = await req(tx.objectStore(c).getAll());
      S[c] = new Map(all.map((r) => [r[STORES[c]], r]));
    }
    S.meta = (await req(tx.objectStore("meta").get("meta"))) || blankMeta();
    reindex();
  }
  // One transaction: puts per store, optional meta replacement, optional clearing (restore), optional deletes (v1.8, delivery notes only).
  function writeTx(puts, meta, clearAll, dels) {
    return new Promise((res, rej) => {
      const names = Object.keys(STORES).concat("meta");
      const tx = db.transaction(names, "readwrite");
      if (clearAll) names.forEach((n) => tx.objectStore(n).clear());
      Object.entries(puts).forEach(([c, list]) => list.forEach((r) => tx.objectStore(c).put(r)));
      Object.entries(dels || {}).forEach(([c, keys]) => keys.forEach((k) => tx.objectStore(c).delete(k)));
      tx.objectStore("meta").put(meta);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error("save aborted"));
    });
  }

  // ---------- numbering ----------
  // Sequence of a phone-issued number: DM.ER.12 -> serial:ER, R.2026.11.21.3 -> receipt:2026.11.21, C.7 -> C, MV.3, SC.2, F.5, EX.4 (cost), TL.9 (time).
  function seqOf(key) {
    let m = /^([A-Z]+)\.([A-Z]+)\.(\d+)$/.exec(key);
    if (m && m[1] === PREFIX) return ["serial:" + m[2], Number(m[3])];
    m = /^R\.(\d{4}\.\d{2}\.\d{2})\.(\d+)$/.exec(key);
    if (m) return ["receipt:" + m[1], Number(m[2])];
    m = /^(C|MV|SC|F|EX|TL)\.(\d+)$/.exec(key);
    if (m) return [m[1], Number(m[2])];
    return null;
  }
  let seen = {};
  function see(key) {
    const s = key && seqOf(key);
    if (s && !(seen[s[0]] >= s[1])) seen[s[0]] = s[1];
  }
  function reindex() {
    seen = {};
    for (const c of Object.keys(STORES)) S[c].forEach((r, k) => {
      see(k);
      if (c === "sales") (r.lines || []).forEach((l) => see(l.serial));
      if (c === "movements") see(r.serial);
    });
  }
  // Allocation during one change: `alloc` holds the numbers given out so far in that change.
  function allocate(seq, ctx) {
    const top = Math.max(S.meta.counters[seq] || 0, S.meta.floors[seq] || 0, seen[seq] || 0, ctx.alloc[seq] || 0);
    ctx.alloc[seq] = top + 1;
    return top + 1;
  }
  function newKey(seq, ctx) {
    const n = allocate(seq, ctx);
    if (seq.startsWith("serial:")) return PREFIX + "." + seq.slice(7) + "." + n;
    if (seq.startsWith("receipt:")) return "R." + seq.slice(8) + "." + n;
    return seq + "." + n;
  }

  // ---------- commit ----------
  function newCtx() { return { alloc: {}, puts: {}, files: [], dels: {} }; }
  function put(ctx, coll, rec) { (ctx.puts[coll] = ctx.puts[coll] || []).push(rec); }
  async function commit(ctx, metaPatch) {
    const meta = clone(S.meta);
    delete meta.unknownFilesKept;
    meta.rev = (meta.rev || 0) + 1;
    Object.entries(ctx.alloc).forEach(([seq, n]) => { if (!(meta.counters[seq] >= n)) meta.counters[seq] = n; });
    if (metaPatch) metaPatch(meta);
    const puts = {};
    Object.entries(ctx.puts).forEach(([c, list]) => { puts[c] = list.map((r) => Object.assign({}, r, { rev: meta.rev })); });
    await writeTx(puts, meta, false, ctx.dels);
    S.meta = meta;
    Object.entries(ctx.dels || {}).forEach(([c, keys]) => keys.forEach((k) => S[c].delete(k)));
    Object.entries(puts).forEach(([c, list]) => list.forEach((r) => {
      S[c].set(r[STORES[c]], r);
      see(r[STORES[c]]);
      if (c === "sales") (r.lines || []).forEach((l) => see(l.serial));
    }));
    return meta.rev;
  }
  const setSettings = (patch) => commit(newCtx(), (m) => { m.settings = Object.assign({}, m.settings, patch); });

  // ---------- reading ----------
  const mvNum = (id) => Number(String(id).split(".")[1]) || 0;
  function movementsOf(serial) {
    const out = [];
    S.movements.forEach((m) => { if (m.serial === serial) out.push(m); });
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : mvNum(a.id) - mvNum(b.id)));
  }
  function latest(serial, ignore) {
    const list = movementsOf(serial).filter((m) => !m.voided && !(ignore && ignore(m)));
    return list.length ? list[list.length - 1] : null;
  }
  const locKind = (code) => (S.locations.get(code) || {}).kind || ((D.bootstrap.locations.find((l) => l.code === code) || {}).kind);
  // On sale at a market: active, and its latest movement leaves it at the studio or a market (or it has none yet).
  function available(serial) {
    const p = S.pieces.get(serial);
    if (!p || p.status !== "active") return false;
    const m = latest(serial);
    if (!m) return true;
    if (["sold", "gifted", "damaged"].includes(m.kind)) return false;
    return ["studio", "market"].includes(locKind(m.location));
  }
  function soldInfo(serial) {
    const m = latest(serial);
    return m && m.kind === "sold" ? m : null;
  }
  // A typed catch-all line (Special Product or legacy WP) that is not a catalogued piece.
  const isCustomSerial = (s) => !S.pieces.has(s) && CUSTOM_CODES.some((c) => String(s).startsWith(PREFIX + "." + c + "."));
  function fileUrl(id) {
    if (!id) return "";
    if (urls.has(id)) return urls.get(id);
    const f = S.files.get(id);
    if (!f || !f.blob) return "";
    const u = URL.createObjectURL(f.blob);
    urls.set(id, u);
    return u;
  }
  const saleTotal = (lines) => cents(lines.filter((l) => !l.voided).reduce((t, l) => t + Number(l.price), 0));

  // ---------- customers ----------
  function normPhone(p) {
    let d = digits(p);
    const cc = String(D.app.phone_country_code || "");
    if (cc && d.length === 7) d = cc + d;
    return d;
  }
  function findCustomer(buyer) {
    const ph = buyer.phone ? normPhone(buyer.phone) : "";
    const em = (buyer.email || "").trim().toLowerCase();
    const ig = (buyer.instagram || "").trim().toLowerCase();
    let hit = null;
    S.customers.forEach((c) => {
      if (hit || c.merged_into) return;
      if ((ph && c.phone && normPhone(c.phone) === ph) || (em && c.email && c.email.toLowerCase() === em)) hit = c;
    });
    if (!hit && ig) S.customers.forEach((c) => { if (!hit && !c.merged_into && c.instagram && c.instagram.toLowerCase() === ig) hit = c; });
    return hit;
  }

  // ---------- sales (made on the phone) ----------
  // lines: [{ serial or null (new Special Product), description, price, list_price, photoDataUrl }]
  async function saveSale(input) {
    const ctx = newCtx();
    const now = new Date();
    const date = isoDate(now);
    const id = newKey("receipt:" + date.replace(/-/g, "."), ctx);
    const buyer = input.buyer;
    let customer = findCustomer(buyer);
    if (!customer && (buyer.name || buyer.phone || buyer.email || buyer.instagram)) {
      customer = { id: newKey("C", ctx), name: buyer.name || null, phone: buyer.phone || null, email: buyer.email || null, instagram: buyer.instagram || null,
        first_seen: date, source: GIFT && input.payment === GIFT ? "gift" : "market", tags: [GIFT && input.payment === GIFT ? (FEATS.gifts.recipient_tag || "Gift Recipient") : "Customer"], crm_id: null, merged_into: null, notes: "First receipt " + id };
      put(ctx, "customers", customer);
    } else if (customer && ((buyer.instagram && !customer.instagram) || (customer.tags || []).includes(LEAD))) {
      // a lead who buys (or is given a gift) becomes a customer or a gift recipient (v1.13, tracker 69)
      const tag = GIFT && input.payment === GIFT ? (FEATS.gifts.recipient_tag || "Gift Recipient") : "Customer";
      const tags = (customer.tags || []).includes(LEAD) ? (customer.tags || []).filter((t) => t !== LEAD).concat((customer.tags || []).includes(tag) ? [] : [tag]) : customer.tags;
      customer = Object.assign({}, customer, { tags }, buyer.instagram && !customer.instagram ? { instagram: buyer.instagram } : {});
      put(ctx, "customers", customer);
    }
    const lines = [];
    for (let i = 0; i < input.lines.length; i++) {
      const l = input.lines[i];
      const serial = l.serial || newKey("serial:" + CC.code, ctx);
      let photo = null;
      if (l.photoDataUrl) {
        photo = newKey("F", ctx);
        const blob = dataUrlBlob(l.photoDataUrl);
        put(ctx, "files", { id: photo, media_type: blob.type, name: serial + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
      }
      lines.push({ id: id + "#" + (i + 1), serial, description: l.description, price: cents(l.price), list_price: l.list_price == null ? null : cents(l.list_price), photo, voided: false, voided_at: null });
    }
    if (GIFT && input.payment === GIFT && lines.some((l) => !l.voided && Number(l.price) > 0)) throw new Error("A sale with something to pay needs a payment method, not " + GIFT);
    const sale = { id, date, time: hhmm(now), location: input.location, event: input.event || null, customer_id: customer ? customer.id : null,
      buyer: { name: buyer.name || null, phone: buyer.phone || null, email: buyer.email || null, instagram: buyer.instagram || null },
      payment: input.payment, lines, total: saleTotal(lines), receipt: { channel: null, sent: false, sent_at: null },
      voided: false, voided_at: null, created_at: nowTs(), notes: null };
    put(ctx, "sales", sale);
    lines.forEach((l) => put(ctx, "movements", saleMovement(sale, l, ctx)));
    await commit(ctx);
    return S.sales.get(id);
  }
  function saleMovement(sale, line, ctx, existingId) {
    return { id: existingId || newKey("MV", ctx), date: sale.date, date_precision: "day", serial: line.serial, kind: "sold", location: sale.location,
      price: line.price, customer_id: sale.customer_id, delivery_id: null, source: { type: "sale", line: line.id },
      notes: [sale.event, "receipt " + sale.id, sale.payment, sale.notes].filter(Boolean).join("; "), voided: !!(sale.voided || line.voided), voided_at: line.voided_at || sale.voided_at || null };
  }
  function movementsFrom(type, key) {
    const out = [];
    S.movements.forEach((m) => { if (m.source && m.source.type === type && (m.source.line === key || m.source.id === key)) out.push(m); });
    return out;
  }
  async function markSent(saleId, channel) {
    const s = clone(S.sales.get(saleId));
    s.receipt = { channel, sent: true, sent_at: nowTs() };
    const ctx = newCtx(); put(ctx, "sales", s); await commit(ctx);
  }
  // Set a receipt's status by hand (the app cannot see whether WhatsApp or email actually sent it).
  async function setReceipt(saleId, sent, channel) {
    const s = clone(S.sales.get(saleId));
    s.receipt = { channel: sent ? (channel || null) : null, sent: !!sent, sent_at: sent ? (s.receipt.sent_at || nowTs()) : null };
    const ctx = newCtx(); put(ctx, "sales", s); await commit(ctx);
  }
  async function voidSale(saleId) {
    const s = clone(S.sales.get(saleId));
    const at = nowTs();
    s.voided = true; s.voided_at = at;
    s.lines.forEach((l) => { if (!l.voided) { l.voided = true; l.voided_at = at; } });
    s.total = 0;
    const ctx = newCtx(); put(ctx, "sales", s);
    s.lines.forEach((l) => movementsFrom("sale", l.id).forEach((m) => { if (!m.voided) put(ctx, "movements", Object.assign({}, m, { voided: true, voided_at: at })); }));
    await commit(ctx, (meta) => { meta.settings.archived = (meta.settings.archived || []).filter((x) => !s.lines.some((l) => l.serial === x)); });
  }
  async function voidLine(saleId, lineId) {
    const s = clone(S.sales.get(saleId));
    const at = nowTs();
    const l = s.lines.find((x) => x.id === lineId);
    l.voided = true; l.voided_at = at;
    s.total = saleTotal(s.lines);
    const ctx = newCtx(); put(ctx, "sales", s);
    movementsFrom("sale", lineId).forEach((m) => put(ctx, "movements", Object.assign({}, m, { voided: true, voided_at: at })));
    await commit(ctx, (meta) => { meta.settings.archived = (meta.settings.archived || []).filter((x) => x !== l.serial); });
  }
  // Undo straight after saving: the sale and its movements are voided and marked undone (records are never deleted).
  async function undoSale(saleId) {
    await voidSale(saleId);
    const s = clone(S.sales.get(saleId));
    s.notes = "Undone at the till";
    const ctx = newCtx(); put(ctx, "sales", s); await commit(ctx);
  }

  // ---------- places (v1.5): a new shop or market made on the phone; its code comes from its name ----------
  async function addLocation(input) {
    const name = input.name.trim();
    if (!name) throw new Error("no name");
    if (Array.from(S.locations.values()).some((l) => l.name.toLowerCase() === name.toLowerCase())) throw new Error(name + " is already a place");
    const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter((w) => w && !["THE", "AND", "OF"].includes(w));
    let base = (words[0] && words[0].length >= 4 ? words[0] : words.join("")).slice(0, 10) || "PLACE";
    let code = base, n = 1;
    const taken = (c) => S.locations.has(c) || D.bootstrap.locations.some((l) => l.code === c);
    while (taken(code)) code = base.slice(0, 9) + (++n);
    const ctx = newCtx();
    const l = { code, name, kind: input.kind, terms: input.terms || null, contact: (input.contact || "").trim() || null, notes: (input.notes || "").trim() || null, active: true };
    setTermNumbers(l, input);
    put(ctx, "locations", l);
    await commit(ctx);
    return S.locations.get(code);
  }

  // A shop's commission (a percentage) and monthly rent as numbers (v1.13, tracker 65); blank clears them. Terms stay as free text for anything else.
  function setTermNumbers(l, input) {
    const num = (v, what, max) => {
      if (v == null || String(v).trim() === "") return null;
      const n = Number(String(v).replace(/[%,\s]/g, ""));
      if (!(n >= 0 && n <= max)) throw new Error(what + " must be a number from 0 to " + max);
      return Math.round(n * 100) / 100;
    };
    if ("commission_pct" in input) l.commission_pct = num(input.commission_pct, "Commission", 100);
    if ("rent" in input) l.rent = num(input.rent, "Rent", 1e7);
  }

  // ---------- editing a place (v1.11): name, terms, contact, notes, in use. The code never changes, so past sales and deliveries follow the new name ----------
  async function updateLocation(code, patch) {
    const old = S.locations.get(code);
    if (!old) throw new Error("unknown place " + code);
    const l = clone(old);
    if ("name" in patch) {
      const name = String(patch.name || "").trim();
      if (!name) throw new Error("no name");
      if (Array.from(S.locations.values()).some((x) => x.code !== code && x.name.toLowerCase() === name.toLowerCase())) throw new Error(name + " is already a place");
      l.name = name;
    }
    ["terms", "contact", "notes"].forEach((f) => { if (f in patch) l[f] = String(patch[f] || "").trim() || null; });
    setTermNumbers(l, patch);
    if ("active" in patch) {
      const on = !!patch.active;
      if (!on && (code === "STUDIO" || code === D.bootstrap.default_location)) throw new Error(l.name + " is always in use");
      const n = piecesAt(code).length;
      if (!on && n) throw new Error(l.name + " still holds " + n + " piece" + (n === 1 ? "; bring it back first" : "s; bring them back first"));
      l.active = on;
    }
    const ctx = newCtx(); put(ctx, "locations", l); await commit(ctx);
    return S.locations.get(code);
  }

  // ---------- editing (v1.6): customer details and piece details, changed on the phone ----------
  const CUSTOMER_FIELDS = ["name", "phone", "email", "instagram", "notes"];
  const PIECE_FIELDS = ["name", "price", "materials", "collection", "design", "notes", "components", "status"];
  // A customer added by hand (v1.13, tracker 69): a lead until they buy something or are given a gift.
  const LEAD = "Lead";
  async function addCustomer(input) {
    const t = (v) => (v == null || String(v).trim() === "" ? null : String(v).trim());
    const c0 = { name: t(input.name), phone: t(input.phone), email: t(input.email) && t(input.email).toLowerCase(), instagram: t(input.instagram) };
    if (!c0.name) throw new Error("Add the name");
    const dup = findCustomer(c0);
    if (dup) throw new Error((dup.name || dup.id) + " already has that " + (c0.phone && dup.phone && normPhone(dup.phone) === normPhone(c0.phone) ? "phone number" : c0.email && dup.email === c0.email ? "email" : "Instagram"));
    const ctx = newCtx();
    const id = newKey("C", ctx);
    put(ctx, "customers", Object.assign({ id }, c0, { first_seen: isoDate(new Date()), source: "other", tags: [LEAD], crm_id: null, merged_into: null, notes: t(input.notes) }));
    await commit(ctx);
    return S.customers.get(id);
  }
  // Has this customer received a gift: a sale line at 0 (v1.12 gifts) on one of their sales, or a piece marked Gifted to them.
  function giftedTo(id) {
    if (!GIFT || !id) return false;
    let yes = false;
    S.sales.forEach((s) => { if (!yes && !s.voided && s.customer_id === id && s.lines.some((l) => !l.voided && Number(l.price) === 0)) yes = true; });
    if (!yes) S.movements.forEach((m) => { if (!yes && !m.voided && m.kind === "gifted" && m.customer_id === id) yes = true; });
    return yes;
  }
  // Lead: a customer with no sale and no gift yet (worked out, so it clears itself on the first sale).
  function isLead(id) {
    let any = false;
    S.sales.forEach((s) => { if (!any && !s.voided && s.customer_id === id) any = true; });
    if (!any) S.movements.forEach((m) => { if (!any && !m.voided && m.customer_id === id && (m.kind === "gifted" || m.kind === "sold")) any = true; });
    return !any;
  }
  async function updateCustomer(id, patch) {
    const c = clone(S.customers.get(id));
    CUSTOMER_FIELDS.forEach((f) => { if (f in patch) c[f] = patch[f] === "" ? null : patch[f]; });
    const ctx = newCtx(); put(ctx, "customers", c); await commit(ctx);
    return S.customers.get(id);
  }
  async function updatePiece(serial, patch, photoDataUrl) {
    const p = clone(S.pieces.get(serial));
    PIECE_FIELDS.forEach((f) => { if (f in patch) p[f] = f === "price" ? cents(patch[f]) : (patch[f] === "" ? null : patch[f]); });
    const ctx = newCtx();
    if (photoDataUrl) {
      const id = newKey("F", ctx);
      const blob = dataUrlBlob(photoDataUrl);
      put(ctx, "files", { id, media_type: blob.type, name: serial + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
      p.photo = id; p.photo_stamped = false;
    }
    put(ctx, "pieces", p); await commit(ctx);
    return S.pieces.get(serial);
  }

  // ---------- stock (v1.4): new pieces, deliveries to a market or shop, returns, stock checks ----------
  // A new piece made on the phone: numbered now, photo kept unstamped (the stamp is drawn when shown or shared).
  async function addPiece(input) {
    const ctx = newCtx();
    const date = input.date || isoDate(new Date());
    const serial = newKey("serial:" + input.type, ctx);
    let photo = null;
    if (input.photoDataUrl) {
      photo = newKey("F", ctx);
      const blob = dataUrlBlob(input.photoDataUrl);
      put(ctx, "files", { id: photo, media_type: blob.type, name: serial + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
    }
    put(ctx, "pieces", { serial, type: input.type, name: input.name, price: cents(input.price), status: "active", design: null, collection: input.collection || null,
      materials: input.materials || null, recipe: null, notes: input.notes || null, one_of_a_kind: null, set_serial: null, components: input.components || null,
      date_created: date, photo, photo_stamped: false });
    put(ctx, "movements", { id: newKey("MV", ctx), date, date_precision: "day", serial, kind: "made", location: input.location || "STUDIO", price: null,
      customer_id: null, delivery_id: null, source: null, notes: null, voided: false, voided_at: null });
    await commit(ctx);
    return S.pieces.get(serial);
  }
  // Pieces taken to a market or delivered to a shop: one delivery, one to_store movement per piece.
  // v1.8: a delivery stays open until closed; taking more pieces to a place with an open delivery adds them to it.
  const isOpen = (d) => !!d && !d.voided && d.status === "open";
  function openDeliveryAt(location) {
    let hit = null;
    S.deliveries.forEach((d) => { if (isOpen(d) && d.location === location && (!hit || d.id > hit.id)) hit = d; });
    return hit;
  }
  const deliveryMove = (id, serial, date, notes, ctx) => ({ id: newKey("MV", ctx), date, date_precision: "day", serial, kind: "to_store", location: S.deliveries.get(id) ? S.deliveries.get(id).location : null,
    price: null, customer_id: null, delivery_id: id, source: { type: "delivery", id }, notes: notes || null, voided: false, voided_at: null });
  async function makeDelivery(input) {
    const open = openDeliveryAt(input.location);
    if (open) return addToDelivery(open.id, input.serials);
    const ctx = newCtx();
    const date = input.date || isoDate(new Date());
    const base = "DEL." + date.replace(/-/g, ".") + "." + input.location;
    const gone = S.meta.settings.deletedDeliveries || [];
    let id = base, n = 1;
    while (S.deliveries.has(id) || gone.includes(id)) id = base + "." + (++n);
    const del = { id, date, location: input.location, serials: input.serials.slice(), signed_file: null, notes: input.notes || null, voided: false, status: "open", closed_at: null };
    put(ctx, "deliveries", del);
    input.serials.forEach((serial) => put(ctx, "movements", Object.assign(deliveryMove(id, serial, date, input.notes, ctx), { location: input.location })));
    await commit(ctx);
    return S.deliveries.get(id);
  }
  async function addToDelivery(id, serials) {
    const d = clone(S.deliveries.get(id));
    if (!isOpen(d)) throw new Error(id + " is closed");
    const ctx = newCtx();
    const date = isoDate(new Date());
    const add = serials.filter((s) => !d.serials.includes(s));
    add.forEach((serial) => put(ctx, "movements", deliveryMove(id, serial, date, d.notes, ctx)));
    d.serials = d.serials.concat(add);
    put(ctx, "deliveries", d);
    await commit(ctx);
    return S.deliveries.get(id);
  }
  // Taking a piece off an open delivery: its movement is voided, so the piece is back where it was.
  async function removeFromDelivery(id, serial) {
    const d = clone(S.deliveries.get(id));
    if (!isOpen(d)) throw new Error(id + " is closed");
    const ctx = newCtx();
    const at = nowTs();
    movementsFrom("delivery", id).forEach((m) => { if (m.serial === serial && !m.voided) put(ctx, "movements", Object.assign({}, m, { voided: true, voided_at: at })); });
    d.serials = d.serials.filter((s) => s !== serial);
    put(ctx, "deliveries", d);
    await commit(ctx);
    return S.deliveries.get(id);
  }
  async function closeDelivery(id) {
    const d = clone(S.deliveries.get(id));
    d.status = "closed"; d.closed_at = nowTs();
    const ctx = newCtx(); put(ctx, "deliveries", d); await commit(ctx);
    return S.deliveries.get(id);
  }
  async function voidDelivery(id) {
    const d = clone(S.deliveries.get(id));
    const at = nowTs();
    d.voided = true;
    const ctx = newCtx(); put(ctx, "deliveries", d);
    movementsFrom("delivery", id).forEach((m) => { if (!m.voided) put(ctx, "movements", Object.assign({}, m, { voided: true, voided_at: at })); });
    await commit(ctx);
  }
  // Deleting a delivery note (v1.8, the one exception to "nothing is deleted"): the note and every movement it made go,
  // so its pieces are back where they were. Refused when a piece moved since; then void it instead.
  function whyNotDelete(id) {
    const d = S.deliveries.get(id);
    if (!d) return "it is not on this phone";
    if (d.voided) return null;   // its movements are already voided: deleting it moves nothing
    const mine = new Set(movementsFrom("delivery", id).map((m) => m.id));
    const moved = movementsFrom("delivery", id).filter((m) => !m.voided).map((m) => m.serial).filter((s) => { const l = latest(s); return !l || !mine.has(l.id); });
    return moved.length ? moved.join(", ") + (moved.length === 1 ? " has" : " have") + " moved since (sold, returned or taken elsewhere)" : null;
  }
  async function deleteDelivery(id) {
    const why = whyNotDelete(id);
    if (why) throw new Error("Cannot delete " + id + ": " + why + ". Void it instead");
    const ctx = newCtx();
    ctx.dels = { deliveries: [id], movements: movementsFrom("delivery", id).map((m) => m.id) };
    await commit(ctx, (meta) => { meta.settings.deletedDeliveries = (meta.settings.deletedDeliveries || []).concat(id); });
  }
  // Simple movements made on the phone: returned to the Studio, gifted, damaged.
  async function movePieces(serials, kind, location, notes) {
    const ctx = newCtx();
    const date = isoDate(new Date());
    serials.forEach((serial) => put(ctx, "movements", { id: newKey("MV", ctx), date, date_precision: "day", serial, kind, location, price: null,
      customer_id: null, delivery_id: null, source: null, notes: notes || null, voided: false, voided_at: null }));
    await commit(ctx);
  }
  async function saveStockCheck(input) {
    const ctx = newCtx();
    const id = newKey("SC", ctx);
    put(ctx, "stock_checks", { id, date: input.date || isoDate(new Date()), location: input.location, found: input.found, missing: input.missing,
      unexpected: input.unexpected, notes: input.notes || null });
    await commit(ctx);
    return S.stock_checks.get(id);
  }
  // Pieces whose latest movement leaves them at a location (not sold, gifted or damaged). The Studio also holds pieces with no movement.
  function piecesAt(code) {
    const out = [];
    S.pieces.forEach((p) => {
      if (p.status !== "active") return;
      const m = latest(p.serial);
      const at = m ? (["sold", "gifted", "damaged"].includes(m.kind) ? null : m.location) : "STUDIO";
      if (at === code) out.push(p);
    });
    return out;
  }
  function whereIs(serial) {
    const m = latest(serial);
    if (!m) return "STUDIO";
    return ["sold", "gifted", "damaged"].includes(m.kind) ? null : m.location;
  }

  // ---------- shops (v1.12, tracker 54 to 56) ----------
  // A commission read from a shop's terms ("15% commission" gives 15); null when the terms name none (rent, for example).
  // From v1.13 the shop's own commission field comes first; older places without it fall back to the terms text.
  function commissionOf(code) {
    const l = S.locations.get(code) || {};
    if (l.commission_pct != null) return Number(l.commission_pct);
    const m = String(l.terms || "").match(/(\d+(?:\.\d+)?)\s*%/);
    return m ? Number(m[1]) : null;
  }
  // Monthly rent the shop takes from the payout (v1.13), or null.
  const rentOf = (code) => { const l = S.locations.get(code) || {}; return l.rent != null ? Number(l.rent) : null; };
  // A piece still at a place that the latest stock check there could not see, with nothing done to it since: flagged Missing
  // until it is found, sold or settled. Worked out from the records, so nothing new is stored (tracker 56).
  function missingSince(serial) {
    const at = whereIs(serial);
    if (!at) return null;
    let last = null;
    S.stock_checks.forEach((sc) => {
      if (sc.location !== at || !(sc.found.includes(serial) || sc.missing.includes(serial) || sc.unexpected.includes(serial))) return;
      if (!last || (sc.rev || 0) > (last.rev || 0)) last = sc;
    });
    if (!last || !last.missing.includes(serial)) return null;
    const m = latest(serial);
    return m && (m.rev || 0) > (last.rev || 0) ? null : last;
  }
  function reportCategories(lines) {
    const cats = {};
    Object.keys(REPORT_CATS).forEach((k) => { cats[k] = { amount: 0, units: 0 }; });
    lines.forEach((l) => {
      const p = l.serial && S.pieces.get(l.serial);
      const k = p && Object.keys(REPORT_CATS).find((c) => (REPORT_CATS[c] || []).includes(p.type));
      if (k) { cats[k].amount = cents(cats[k].amount + Number(l.price || 0)); cats[k].units++; }
    });
    return cats;
  }
  const monthEndOf = (month) => { const [y, mo] = month.split("-").map(Number); return month + "-" + pad(new Date(y, mo, 0).getDate()); };
  // A shop's sales report made on the phone: the same record and rules as a report from the workspace (PROTOCOL.md section 7).
  // Saving it again for the same shop and month is a correction: the next report_rev, the earlier revision's sold movements voided.
  // input: { store, month, lines: [{ serial or null, description, price }], gross (the shop's own total, optional), notes, sheetDataUrl }
  async function saveStoreReport(input) {
    const id = "SR." + input.store + "." + input.month;
    const cur = S.store_reports.get(id);
    const lines = input.lines.map((l, i) => ({ line: i + 1, serial: l.serial || null,
      description: (l.description || "").trim() || (l.serial && S.pieces.has(l.serial) ? S.pieces.get(l.serial).name : null), price: l.price == null || l.price === "" ? null : cents(l.price) }));
    const sum = cents(lines.reduce((t, l) => t + Number(l.price || 0), 0));
    const gross = input.gross == null || input.gross === "" ? sum : cents(input.gross);
    const pct = commissionOf(input.store), rent = rentOf(input.store);
    const covers = cur ? cur.covers : [input.month];
    // Deductions: the commission on the gross plus the rent for each month the report covers (v1.13); null when the shop has neither.
    const owed = pct == null && rent == null ? null : cents((pct == null ? 0 : gross * pct / 100) + (rent == null ? 0 : rent * covers.length));
    // A payout cannot go below 0: when rent and commission come to more than the sales, the rest is noted as owed to the shop.
    const deductions = owed == null ? null : Math.min(owed, gross);
    const short = owed != null && owed > gross ? "Rent and commission come to " + owed + ", more than the sales; " + cents(owed - gross) + " is owed to the shop." : null;
    const note = [gross !== sum ? "Shop's total " + gross + "; the lines add up to " + sum + "." : null, short].filter(Boolean).join(" ") || null;
    const ctx = newCtx();
    let source = cur ? cur.source_file || null : null;
    if (input.sheetDataUrl) {
      source = newKey("F", ctx);
      const blob = dataUrlBlob(input.sheetDataUrl);
      put(ctx, "files", { id: source, media_type: blob.type, name: id + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
    }
    const typed = input.notes == null ? (cur ? cur.notes : null) : (String(input.notes).trim() || null);
    const notes = [typed && typed.replace(/ ?Shop's total [^.]*\.(?= |$)/, "").replace(/ ?Rent and commission come to [^;]*; [^.]*\.$/, "").trim(), note].filter(Boolean).join(" ") || null;
    // report_date: the day on the shop's sheet, or the day it came in (v1.13, tracker 64). The month stays the key and the sold
    // movements stay dated at its end (date_precision month), so monthly figures are unchanged; entered_at is when it was typed in.
    const reportDate = input.report_date || (cur && cur.report_date) || isoDate(new Date());
    if (!realDate(reportDate)) throw new Error("The report date is not a real date");
    const rep = { id, store: input.store, month: input.month, covers, report_rev: cur ? cur.report_rev + 1 : 1, report_date: reportDate, entered_at: nowTs(),
      name_on_sheet: cur ? cur.name_on_sheet || null : null, gross, deductions, net: deductions == null ? null : cents(gross - deductions),
      categories: reportCategories(lines), lines, source_file: source, notes };
    const errs = [];
    checkRecord("store_reports", rep, true, "store_reports " + id, errs);
    const plan = checkReport(rep, {}, errs, []);
    if (errs.length || !plan) throw new Error(errs.map((e) => e.replace("store_reports " + id + " ", "").replace("store_reports " + id + ": ", "")).join("; ") || "Nothing to save");
    writeReport(ctx, rep, plan.old);
    await commit(ctx);
    return S.store_reports.get(id);
  }
  // A piece settled as Sold in a stock check joins that month's report for the shop, at its tag price (tracker 56).
  async function addToReport(store, month, serial) {
    const cur = S.store_reports.get("SR." + store + "." + month);
    const lines = cur ? cur.lines.map((l) => ({ serial: l.serial, description: l.description, price: l.price })) : [];
    if (lines.some((l) => l.serial === serial)) return cur;
    const p = S.pieces.get(serial);
    lines.push({ serial, description: p.name, price: p.price });
    const oldSum = cur ? cur.lines.reduce((t, l) => t + Number(l.price || 0), 0) : 0;
    const gross = cur && cur.gross != null && Math.abs(cur.gross - oldSum) >= 0.005 ? cur.gross + Number(p.price) : null;
    return saveStoreReport({ store, month, lines, gross, notes: cur ? cur.notes : null, report_date: cur ? cur.report_date : null });
  }

  // ---------- costs and time (v1.7; switches in config receipt_app.features) ----------
  // Cost categories come with the build (from the data file); the first cost saved keeps them on the phone as records.
  function categoriesToKeep(ctx) {
    if (S.cost_categories.size) return;
    (D.bootstrap.cost_categories || []).forEach((c) => put(ctx, "cost_categories", Object.assign({}, c)));
  }
  // input: { date, category, description, amount, qty, unit, location, event, paid_to, notes, receiptDataUrl }
  async function addCost(input) {
    const ctx = newCtx();
    categoriesToKeep(ctx);
    const id = newKey("EX", ctx);
    let receipt = null;
    if (input.receiptDataUrl) {
      receipt = newKey("F", ctx);
      const blob = dataUrlBlob(input.receiptDataUrl);
      put(ctx, "files", { id: receipt, media_type: blob.type, name: id + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
    }
    const t = (v) => (v == null || String(v).trim() === "" ? null : String(v).trim());
    put(ctx, "costs", { id, date: input.date || isoDate(new Date()), category: input.category, description: t(input.description), amount: cents(input.amount),
      qty: input.qty == null || input.qty === "" ? null : Number(input.qty), unit: t(input.unit), location: t(input.location), event: t(input.event), paid_to: t(input.paid_to),
      supplier_contact: t(input.supplier_contact), receipt, notes: t(input.notes), voided: false, voided_at: null, created_at: nowTs() });
    await commit(ctx);
    return S.costs.get(id);
  }
  // Edit a cost (v1.13, tracker 67): the same record saved again with the changes, a new rev; the receipt stays unless a new photo is given.
  // The event it was logged at is kept. A voided cost is not edited (log it again instead).
  async function updateCost(id, input) {
    const cur = S.costs.get(id);
    if (!cur) throw new Error("No cost " + id);
    if (cur.voided) throw new Error(id + " is voided; log it again instead");
    if (!(Number(input.amount) > 0)) throw new Error("Type the amount.");
    const ctx = newCtx();
    let receipt = cur.receipt || null;
    if (input.receiptDataUrl) {
      receipt = newKey("F", ctx);
      const blob = dataUrlBlob(input.receiptDataUrl);
      put(ctx, "files", { id: receipt, media_type: blob.type, name: id + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
    }
    const t = (v) => (v == null || String(v).trim() === "" ? null : String(v).trim());
    const r = Object.assign(clone(cur), { date: input.date || cur.date, category: input.category || cur.category, description: t(input.description), amount: cents(input.amount),
      qty: input.qty == null || input.qty === "" ? null : Number(input.qty), unit: t(input.unit), location: t(input.location), paid_to: t(input.paid_to),
      supplier_contact: t(input.supplier_contact), receipt, notes: t(input.notes) });
    const errs = [];
    checkRecord("costs", r, false, "costs " + id, errs);
    if (errs.length) throw new Error(errs.join("; "));
    put(ctx, "costs", r);
    await commit(ctx);
    return S.costs.get(id);
  }
  // input: { date, hours, activity, event, notes }
  async function addTime(input) {
    const ctx = newCtx();
    const id = newKey("TL", ctx);
    const hours = Math.round(Number(input.hours) * 100) / 100;
    if (!(hours > 0 && hours <= 24)) throw new Error("hours must be above 0 and at most 24");
    put(ctx, "time_entries", { id, date: input.date || isoDate(new Date()), hours, activity: input.activity, event: input.event || null,
      notes: input.notes || null, voided: false, voided_at: null, created_at: nowTs() });
    await commit(ctx);
    return S.time_entries.get(id);
  }
  // Mistakes are voided, never deleted (PROTOCOL.md section 1).
  async function voidRecord(coll, id) {
    const r = clone(S[coll].get(id));
    r.voided = true; r.voided_at = nowTs();
    const ctx = newCtx(); put(ctx, coll, r); await commit(ctx);
  }
  const voidCost = (id) => voidRecord("costs", id);
  const voidTime = (id) => voidRecord("time_entries", id);

  // ---------- files ----------
  function dataUrlBlob(url) {
    const [head, b64] = url.split(",");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: (head.match(/data:([^;]+)/) || [])[1] || "image/jpeg" });
  }
  function b64ToBlob(b64, type) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  function bufToB64(buf) {
    const bytes = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  async function sha256Hex(buf) {
    const h = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ---------- migration from v1.1 (browser storage) ----------
  // Runs whenever v1.1 data is still in browser storage. Afterwards that data is kept under <key>-moved
  // (a safety copy, never imported again), so a later restore cannot bring old sales back by accident.
  const legacyTs = (v) => (v ? tsOf(new Date(v)) : null);
  async function migrateLegacy() {
    let raw = null, old = null;
    try { raw = localStorage.getItem(LEGACY_KEY); old = JSON.parse(raw || "null"); } catch (e) { old = null; }
    if (!old) return 0;
    const ctx = newCtx();
    const codeOf = (name) => { const l = D.bootstrap.locations.find((x) => x.name === name || x.code === name); return l ? l.code : name; };
    let n = 0;
    if (old && Array.isArray(old.sales)) {
      for (const o of old.sales) {
        if (S.sales.has(o.id)) continue;
        const lines = [];
        for (let i = 0; i < o.items.length; i++) {
          const it = o.items[i];
          let photo = null;
          if (it.photo) {
            photo = newKey("F", ctx);
            const blob = dataUrlBlob(it.photo);
            put(ctx, "files", { id: photo, media_type: blob.type, name: it.serial + ".jpg", sha256: await sha256Hex(await blob.arrayBuffer()), blob });
          }
          lines.push({ id: o.id + "#" + (i + 1), serial: it.serial, description: it.name, price: cents(it.price), list_price: it.list_price == null ? null : cents(it.list_price),
            photo, voided: !!(it.voided || o.voided), voided_at: legacyTs(it.voidedAt || o.voidedAt) });
        }
        const isEmail = /@/.test(o.contact || "");
        const sale = { id: o.id, date: o.date, time: o.time, location: codeOf(o.location), event: o.event || null, customer_id: null,
          buyer: { name: o.name || null, phone: !isEmail && o.contact ? o.contact : null, email: isEmail ? o.contact : null, instagram: o.instagram || null },
          payment: o.payment, lines, total: o.voided ? 0 : saleTotal(lines),
          receipt: { channel: (o.receipt && o.receipt.channel) || null, sent: !!(o.receipt && o.receipt.sent), sent_at: legacyTs(o.receipt && o.receipt.at) },
          voided: !!o.voided, voided_at: legacyTs(o.voidedAt), created_at: o.createdAt ? legacyTs(o.createdAt) : o.date + "T" + o.time + ":00-04:00", notes: "Moved from app v1.1 storage" };
        put(ctx, "sales", sale);
        lines.forEach((l) => put(ctx, "movements", saleMovement(sale, l, ctx)));
        n++;
      }
    }
    await commit(ctx, (meta) => {
      meta.migrated_legacy = nowTs();
      {
        meta.settings = Object.assign({ event: old.event || "", location: codeOf(old.location || D.app.default_location), archived: old.archived || [],
          chipOrder: old.chipOrder || null, lastCsvExport: old.lastExport || null }, meta.settings);
      }
    });
    try { localStorage.setItem(LEGACY_KEY + "-moved", raw); localStorage.removeItem(LEGACY_KEY); } catch (e) { /* the ids already in the database stop a second import */ }
    return n;
  }

  // ---------- validation (PROTOCOL.md sections 4 to 6, 11, 13) ----------
  const ENUMS = {
    locations: { kind: ["store", "market", "studio", "online"] },
    pieces: { status: ["active", "split", "retired"] },
    movements: { kind: ["made", "to_store", "sold", "returned", "gifted", "damaged"], date_precision: ["day", "month"] },
    deliveries: { status: ["open", "closed"] },
    sales: { payment: D.app.payment_methods.concat(GIFT ? [GIFT] : []) },
    customers: { source: ["market", "gift", "store", "online", "other"] },
  };
  const NUMBERS = { qty: [0, 1e9], hours: [0.01, 24], commission_pct: [0, 100] };   // allowed ranges (v1.7)
  const REQUIRED = {
    types: ["code", "name", "active"], locations: ["code", "name", "kind", "active"],
    pieces: ["serial", "type", "name", "price", "status", "date_created", "photo_stamped"],
    movements: ["id", "date", "date_precision", "serial", "kind", "location", "voided"],
    sales: ["id", "date", "time", "location", "buyer", "payment", "lines", "total", "receipt", "voided", "created_at"],
    customers: ["id", "first_seen", "source", "tags"], deliveries: ["id", "date", "location", "serials", "voided"],
    stock_checks: ["id", "date", "location", "found", "missing", "unexpected"],
    store_reports: ["id", "store", "month", "covers", "report_rev", "gross", "deductions", "net", "categories", "lines"],
    cost_categories: ["code", "name", "active"], costs: ["id", "date", "category", "amount", "voided"],
    time_entries: ["id", "date", "hours", "activity", "voided"],
  };
  const MONEY = ["price", "list_price", "total", "gross", "deductions", "net", "amount", "rent"];
  // v1.8.3: a date must exist on the calendar (2026-02-30 is refused), and text fields must be text.
  function realDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }
  const TEXT = { customers: ["name", "phone", "email", "instagram", "notes", "crm_id"], pieces: ["name", "materials", "collection", "design", "notes", "recipe"],
    costs: ["description", "unit", "paid_to", "supplier_contact", "notes", "event"], time_entries: ["activity", "notes", "event"], locations: ["name", "terms", "contact", "notes"], types: ["name", "notes"] };
  const isRef = (v) => typeof v === "string" && /^new:[a-z_]+:[A-Za-z0-9_-]+$/.test(v);
  function moneyOk(v) { return v === null || v === undefined || (typeof v === "number" && v >= 0 && Math.abs(Math.round(v * 100) - v * 100) < 1e-6); }
  function checkMoney(obj, where, errs) {
    if (!obj || typeof obj !== "object") return;
    Object.entries(obj).forEach(([k, v]) => {
      if (MONEY.includes(k) && !moneyOk(v)) errs.push(where + ": " + k + " must be an amount with at most 2 decimals, or null");
      else if (v && typeof v === "object") checkMoney(v, where, errs);
    });
  }
  function checkRecord(coll, r, isNew, where, errs) {
    if (isNew) (REQUIRED[coll] || []).forEach((f) => { if (f !== STORES[coll] && !(f in r)) errs.push(where + ": missing " + f); });
    Object.entries(ENUMS[coll] || {}).forEach(([f, allowed]) => { if (f in r && r[f] !== null && !allowed.includes(r[f])) errs.push(where + ": " + f + " cannot be " + JSON.stringify(r[f])); });
    checkMoney(r, where, errs);
    if (coll === "costs" && "amount" in r && !(typeof r.amount === "number")) errs.push(where + ": amount must be a number");
    Object.entries(NUMBERS).forEach(([f, [lo, hi]]) => { if (r[f] != null && !(typeof r[f] === "number" && r[f] >= lo && r[f] <= hi)) errs.push(where + ": " + f + " must be a number from " + lo + " to " + hi); });
    ["date", "first_seen", "date_created"].forEach((f) => { if (r[f] != null && !realDate(r[f])) errs.push(where + ": " + f + " is not a real date like 2026-11-24"); });
    (TEXT[coll] || []).forEach((f) => { if (f in r && r[f] !== null && typeof r[f] !== "string") errs.push(where + ": " + f + " must be text or null"); });
  }
  function checkEnvelope(doc, errs) {
    if (!doc || typeof doc !== "object") { errs.push("This is not a Maker data file."); return; }
    if (doc.protocol !== "maker-exchange") errs.push("This is not a Maker data file (protocol).");
    else if (doc.version !== 1) errs.push("This file uses protocol version " + doc.version + "; this app reads version 1. Update the app first.");
    if (doc.business !== BUSINESS) errs.push("This file is for " + doc.business + ", not " + BUSINESS + ".");
    if (doc.currency !== CUR) errs.push("This file is in " + doc.currency + ", not " + CUR + ".");
    if (!["backup", "update", "restore"].includes(doc.kind)) errs.push("Unknown file kind " + JSON.stringify(doc.kind) + ".");
    if (!doc.id || !doc.created_at || !doc.created_by) errs.push("The file has no id, created_at or created_by.");
    if (!doc.records || typeof doc.records !== "object") errs.push("The file has no records.");
  }

  // ---------- reading a file ----------
  // Returns { kind, summary, plan } for the screen to confirm (restore) or report; apply() saves it.
  async function readFile(file) {
    const buf = await file.arrayBuffer();
    const fingerprint = await sha256Hex(buf);
    let doc;
    try { doc = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { return { error: ["The file is not readable JSON."] }; }
    const errs = [];
    checkEnvelope(doc, errs);
    if (errs.length) return { error: errs };
    if (doc.kind === "backup") return { error: ["This is a backup made by the phone. To bring it back onto a phone, the workspace turns it into a restore file first (PROTOCOL.md section 12)."] };
    const done = S.meta.applied_updates.find((a) => a.id === doc.id);
    if (done) {
      if (done.fingerprint === fingerprint) return { already: done };
      return { error: ["A different file with the id " + doc.id + " was already applied. The sender must give this file a new id."] };
    }
    if (doc.kind === "restore") return prepareRestore(doc, fingerprint);
    if (doc.purpose === "seed") return prepareMerge(doc, fingerprint, true);
    return prepareMerge(doc, fingerprint, false);
  }

  // ---------- update and seed ----------
  const ALLOWED = {   // fields an update may change on an existing record (PROTOCOL.md section 11)
    types: "any", locations: "any", pieces: "any", customers: "any",
    movements: ["voided", "voided_at", "notes"], sales: ["payment", "customer_id", "notes", "voided", "lines", "receipt"],
    deliveries: ["voided", "signed_file", "notes"], stock_checks: ["notes"],
    cost_categories: "any", costs: "any", time_entries: "any",
  };
  const NEW_OK = { types: 1, locations: 1, pieces: 1, movements: 1, customers: 1, store_reports: 1, cost_categories: 1, costs: 1, time_entries: 1 };
  const CODE_KEYED = ["types", "locations", "cost_categories"];   // natural keys: an update may create them by code
  const NEW_MOVEMENT_KINDS = ["made", "returned", "gifted", "damaged", "to_store"];

  async function prepareMerge(doc, fingerprint, seed) {
    const errs = [], skipped = [], conflicts = [];
    const recs = doc.records;
    const byLlm = doc.created_by === "llm";
    if (doc.created_by === "phone") errs.push("Updates come from the workspace or an LLM, not from a phone.");
    if (byLlm) {
      Object.keys(recs).forEach((c) => { if (c !== "store_reports") errs.push("An LLM file may only carry store reports, not " + c + "."); });
      if (doc.based_on) errs.push("An LLM file has no based_on.");
    }
    if (!seed && !byLlm && !doc.based_on) errs.push("A workspace update must say which backup it is based on (based_on).");
    if (doc.based_on && !(Number.isInteger(doc.based_on.rev) && doc.based_on.rev >= 0)) errs.push("based_on.rev must be a whole number (the backup's rev).");
    const basedRev = doc.based_on && Number.isInteger(doc.based_on.rev) ? doc.based_on.rev : null;
    if (basedRev !== null && basedRev > S.meta.rev) errs.push("This update is based on a backup newer than this phone (rev " + basedRev + " > " + S.meta.rev + "). Is this the right phone?");

    // refs: which collection each one creates
    const refColl = {};
    const files = doc.files || [];
    files.forEach((f, i) => { if (f.ref) refColl[f.ref] = "files"; else if (!f.id) errs.push("File " + (i + 1) + " has neither id nor ref."); });
    Object.entries(recs).forEach(([c, list]) => {
      if (!Array.isArray(list)) { errs.push(c + " must be a list."); return; }
      if (c !== "store_reports" && !STORES[c]) return;   // unknown collection: kept, not applied
      list.forEach((r, i) => {
        if (r.ref) {
          if (!isRef(r.ref)) errs.push(c + " " + (i + 1) + ": bad ref " + r.ref);
          else if (refColl[r.ref]) errs.push("The ref " + r.ref + " is used twice.");
          else refColl[r.ref] = c;
        }
      });
    });
    const known = (coll, key) => (isRef(key) ? refColl[key] === coll : S[coll].has(key) || (recs[coll] || []).some((r) => r[STORES[coll]] === key));

    const plan = { puts: {}, refs: {}, reports: [], counts: {}, newPieces: [], links: [] };
    const work = {};   // collection -> list of [record, isNew]
    Object.entries(recs).forEach(([c, list]) => {
      if (!STORES[c] || !Array.isArray(list)) return;
      list.forEach((r, i) => {
        const key = r[STORES[c]];
        const where = c + " " + (key || r.ref || "#" + (i + 1));
        const exists = key && S[c].has(key);
        if (!key && !r.ref) { errs.push(where + ": needs " + STORES[c] + " or ref"); return; }
        if (seed) {
          if (c === "store_reports") return;   // handled with the report rules below
          if (exists) { skipped.push(where); return; }
          checkRecord(c, r, true, where, errs);
          (work[c] = work[c] || []).push([r, true]);
          return;
        }
        if (c === "store_reports") { checkRecord(c, r, true, where, errs); plan.reports.push(r); return; }
        if (!exists) {
          if (!NEW_OK[c]) { errs.push(where + ": new " + c + " come from the phone, not from an update."); return; }
          if (key && !CODE_KEYED.includes(c)) { errs.push(where + ": a new record carries a ref; the phone gives it its number."); return; }
          if (c === "movements" && (!NEW_MOVEMENT_KINDS.includes(r.kind) || r.source || (r.kind === "to_store" && r.delivery_id))) errs.push(where + ": an update may only add made, returned, gifted, damaged or to_store (without delivery) movements.");
          checkRecord(c, r, true, where, errs);
          (work[c] = work[c] || []).push([r, true]);
          return;
        }
        const cur = S[c].get(key);
        const allowed = ALLOWED[c];
        Object.keys(r).forEach((f) => {
          if (f === STORES[c] || f === "rev") return;
          if (allowed !== "any" && !allowed.includes(f)) errs.push(where + ": an update cannot change " + f + ".");
        });
        if (c === "movements" && cur.source) errs.push(where + ": generated by a " + cur.source.type + "; change its source instead.");
        if (c === "sales" && "receipt" in r && !(r.receipt && typeof r.receipt.sent === "boolean" && [null, undefined, "whatsapp", "email", "image"].includes(r.receipt.channel))) errs.push(where + ": receipt needs sent (true or false) and a channel of whatsapp, email, image or null.");
        if (basedRev !== null && cur.rev > basedRev) conflicts.push(where + " changed on the phone after the backup this update is based on");
        checkRecord(c, r, false, where, errs);
        (work[c] = work[c] || []).push([r, false]);
      });
    });
    if (seed && recs.store_reports) recs.store_reports.forEach((r) => { checkRecord("store_reports", r, true, "store_reports " + r.id, errs); plan.reports.push(r); });

    // references must resolve
    const need = (cond, msg) => { if (!cond) errs.push(msg); };
    const locOk = (code) => S.locations.has(code) || (recs.locations || []).some((l) => l.code === code) || D.bootstrap.locations.some((l) => l.code === code);
    const pieceOk = (s) => known("pieces", s) || isCustomSerial(s);
    Object.entries(work).forEach(([c, list]) => list.forEach(([r]) => {
      const where = c + " " + (r[STORES[c]] || r.ref);
      if ("location" in r && r.location != null) need(locOk(r.location), where + ": unknown location code " + r.location);
      if (c === "movements" && "serial" in r) need(pieceOk(r.serial), where + ": unknown piece " + r.serial);
      if ("customer_id" in r && r.customer_id) need(known("customers", r.customer_id), where + ": unknown customer " + r.customer_id);
      if (c === "costs" && "category" in r) need(S.cost_categories.has(r.category) || (recs.cost_categories || []).some((x) => x.code === r.category) || (D.bootstrap.cost_categories || []).some((x) => x.code === r.category), where + ": unknown cost category " + r.category);
      if ("receipt" in r && r.receipt && c === "costs") need(isRef(r.receipt) ? refColl[r.receipt] === "files" : S.files.has(r.receipt) || files.some((f) => f.id === r.receipt), where + ": unknown receipt file " + r.receipt);
      if ("photo" in r && r.photo) need(isRef(r.photo) ? refColl[r.photo] === "files" : S.files.has(r.photo) || files.some((f) => f.id === r.photo), where + ": unknown photo " + r.photo);
      if (c === "pieces" && "type" in r) need(!(CC && (CC.legacy_codes || []).includes(r.type)), where + ": " + r.type + " is a retired code; it cannot be a piece");
      if (c === "pieces" && "type" in r) need(S.types.has(r.type) || (recs.types || []).some((x) => x.code === r.type) || D.bootstrap.types.some((x) => x.code === r.type), where + ": unknown type " + r.type);
      if (c === "sales" && r.lines) r.lines.forEach((l) => need(l.id && (seed || S.sales.get(r.id).lines.some((x) => x.id === l.id)), where + ": unknown line " + l.id));
      if (c === "sales" && seed) need(Math.abs(saleTotal(r.lines) - Number(r.total)) < 0.005, where + ": total does not match its lines");
    }));
    // file contents
    for (const f of files) {
      const blob = b64ToBlob(f.data || "", f.media_type);
      const h = await sha256Hex(await blob.arrayBuffer());
      if (h !== f.sha256) errs.push("File " + (f.id || f.ref) + ": its sha256 does not match its contents.");
      f._blob = blob;
    }
    // store reports (PROTOCOL.md section 7, rules 2 and 4)
    const reportPlans = [];
    plan.reports.forEach((r) => {
      const pr = checkReport(r, recs, errs, skipped);
      if (pr) reportPlans.push(pr);
    });
    if (conflicts.length) errs.push.apply(errs, ["Conflicts (back up the phone and ask for a new update):"].concat(conflicts.map((c) => "  " + c)));
    if (errs.length) return { error: errs };
    return { kind: seed ? "seed" : "update", doc, fingerprint, work, files, reportPlans, skipped, refColl };
  }
  // Store report rules (PROTOCOL.md section 7, rules 2 and 4), for files and (v1.12) reports made on the phone.
  // Returns { report, old } to apply, or null when it is skipped or refused (errs then says why).
  function checkReport(r, recs, errs, skipped) {
    const where = "store_reports " + r.id;
    if (!/^SR\.[A-Z0-9_]+\.\d{4}-\d{2}$/.test(r.id || "") || r.id !== "SR." + r.store + "." + r.month) errs.push(where + ": id must be SR.<store code>.<month>");
    if (locKindAfter(r.store, recs) !== "store") errs.push(where + ": " + r.store + " is not a store");
    const cur = S.store_reports.get(r.id);
    if (cur) {
      if (r.report_rev < cur.report_rev) { errs.push(where + ": report_rev " + r.report_rev + " is older than the one on the phone (" + cur.report_rev + ")"); return null; }
      if (r.report_rev === cur.report_rev) {
        const same = JSON.stringify(stripRev(cur)) === JSON.stringify(stripRev(r));
        if (same) { skipped.push(where + " (revision " + r.report_rev + " already on the phone)"); return null; }
        errs.push(where + ": revision " + r.report_rev + " is already on the phone with different content; raise report_rev to correct it");
        return null;
      }
    }
    if ([r.gross, r.deductions, r.net].every((v) => typeof v === "number") && Math.abs(r.gross - r.deductions - r.net) >= 0.005) errs.push(where + ": gross minus deductions is not net");
    const old = movementsFrom("store_report", r.id).filter((m) => !m.voided);
    const oldIds = new Set(old.map((m) => m.id));
    const [ry, rmo] = String(r.month || "").split("-").map(Number);
    const monthEnd = ry && rmo ? r.month + "-" + pad(new Date(ry, rmo, 0).getDate()) : null;
    const twice = new Set();
    (r.lines || []).forEach((l) => {
      if (l.serial && twice.has(l.serial)) errs.push(where + " line " + l.line + ": " + l.serial + " is on the report twice");
      if (l.serial) twice.add(l.serial);
      if (!l.serial && !l.description) errs.push(where + " line " + l.line + ": needs a serial or a description");
      if (!l.serial) return;
      if (!S.pieces.has(l.serial)) { errs.push(where + " line " + l.line + ": unknown piece " + l.serial); return; }
      const m = latest(l.serial, (x) => oldIds.has(x.id));
      if (!m || m.kind !== "to_store" || m.location !== r.store) errs.push(where + " line " + l.line + ": " + l.serial + " is not at " + r.store + " (its latest movement is " + (m ? m.kind + " at " + m.location : "none") + ")");
      else if (monthEnd && m.date > monthEnd) errs.push(where + " line " + l.line + ": " + l.serial + " reached " + r.store + " on " + m.date + ", after the report's month");
    });
    return { report: r, old };
  }
  // Void the earlier revision's movements and generate this revision's: one sold movement per line with a serial, dated the month's last day.
  function writeReport(ctx, report, old) {
    const at = nowTs();
    old.forEach((m) => put(ctx, "movements", Object.assign({}, m, { voided: true, voided_at: at })));
    const rep = clone(report); delete rep.rev;
    put(ctx, "store_reports", rep);
    const [y, mo] = rep.month.split("-").map(Number);
    const last = rep.month + "-" + pad(new Date(y, mo, 0).getDate());
    rep.lines.filter((l) => l.serial).forEach((l) => put(ctx, "movements", {
      id: newKey("MV", ctx), date: last, date_precision: "month", serial: l.serial, kind: "sold", location: rep.store, price: l.price,
      customer_id: null, delivery_id: null, source: { type: "store_report", id: rep.id, line: l.line, report_rev: rep.report_rev },
      notes: "Store report " + rep.id + " line " + l.line, voided: false, voided_at: null }));
  }
  const stripRev = (r) => { const x = clone(r); delete x.rev; return x; };
  function locKindAfter(code, recs) {
    const l = (recs.locations || []).find((x) => x.code === code);
    return l ? l.kind : locKind(code);
  }

  async function applyMerge(p) {
    const ctx = newCtx();
    const refs = {};
    const seqForRef = (coll, rec) => {
      if (coll === "pieces") return "serial:" + rec.type;
      return { customers: "C", movements: "MV", files: "F", stock_checks: "SC", costs: "EX", time_entries: "TL" }[coll];
    };
    // 0. numbers arriving with the file count as used before any new number is given (a seed's C.6 means the next is C.7)
    Object.entries(p.work).forEach(([c, list]) => list.forEach(([r]) => {
      if (r[STORES[c]]) see(r[STORES[c]]);
      (r.lines || []).forEach((l) => see(l.serial));
      if (c === "movements" && typeof r.serial === "string") see(r.serial);
    }));
    p.files.forEach((f) => { if (f.id) see(f.id); });
    // 1. numbers for every ref, in order of appearance
    p.files.forEach((f) => { if (f.ref) refs[f.ref] = newKey("F", ctx); });
    Object.entries(p.work).forEach(([c, list]) => list.forEach(([r]) => { if (r.ref) refs[r.ref] = newKey(seqForRef(c, r), ctx); }));
    const fix = (v) => (isRef(v) ? refs[v] : v);
    const fixDeep = (v) => (Array.isArray(v) ? v.map(fixDeep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fixDeep(x)])) : fix(v));
    // 2. files
    p.files.forEach((f) => put(ctx, "files", { id: f.id || refs[f.ref], media_type: f.media_type, name: f.name || null, sha256: f.sha256, blob: f._blob }));
    // 3. records
    const newPieces = [];
    const touchedSales = [];
    Object.entries(p.work).forEach(([c, list]) => list.forEach(([r, isNew]) => {
      const key = r.ref ? refs[r.ref] : r[STORES[c]];
      const plain = Object.assign({}, r); delete plain.ref; delete plain.rev;
      const rec = fixDeep(plain);
      rec[STORES[c]] = key;
      if (isNew) {
        if (c === "movements") Object.assign(rec, { source: null }, rec.voided === undefined ? { voided: false } : {});
        put(ctx, c, rec);
        if (c === "pieces") newPieces.push(key + " " + rec.name);
        if (c === "sales") touchedSales.push(rec);
        return;
      }
      const cur = clone(S[c].get(key));
      if (c === "sales") {
        const at = nowTs();
        if (rec.lines) rec.lines.forEach((pl) => { const l = cur.lines.find((x) => x.id === pl.id); if (pl.voided && !l.voided) { l.voided = true; l.voided_at = at; } });
        delete rec.lines;
        Object.assign(cur, rec);
        if (cur.voided) cur.lines.forEach((l) => { if (!l.voided) { l.voided = true; l.voided_at = at; } });
        cur.total = saleTotal(cur.lines);
        put(ctx, "sales", cur);
        touchedSales.push(cur);
        return;
      }
      if (c === "deliveries" && rec.voided && !cur.voided) movementsFrom("delivery", key).forEach((m) => put(ctx, "movements", Object.assign({}, m, { voided: true, voided_at: nowTs() })));
      put(ctx, c, Object.assign(cur, rec));
    }));
    // costs arriving before the phone keeps its own categories: keep the build's categories too
    if ((ctx.puts.costs || []).length && !(ctx.puts.cost_categories || []).length) categoriesToKeep(ctx);
    // 4. generated movements: sales (seed sales are new; changed sales update theirs)
    touchedSales.forEach((s) => s.lines.forEach((l) => {
      const existing = movementsFrom("sale", l.id)[0];
      put(ctx, "movements", saleMovement(s, l, ctx, existing && existing.id));
    }));
    // 5. store reports: void the earlier revision's movements, generate this revision's
    p.reportPlans.forEach(({ report, old }) => writeReport(ctx, report, old));
    // 6. seed: link phone sales to customers
    if (p.kind === "seed") {
      const pending = new Map();
      (ctx.puts.customers || []).forEach((c) => pending.set(c.id, c));
      const all = () => Array.from(S.customers.values()).concat(Array.from(pending.values()));
      S.sales.forEach((s) => {
        if (s.customer_id) return;
        const b = s.buyer || {};
        const ph = b.phone ? normPhone(b.phone) : "", em = (b.email || "").toLowerCase(), ig = (b.instagram || "").toLowerCase();
        let c = all().find((x) => (ph && x.phone && normPhone(x.phone) === ph) || (em && x.email && x.email.toLowerCase() === em));
        if (!c && ig) c = all().find((x) => x.instagram && x.instagram.toLowerCase() === ig);
        if (!c && !s.voided && (b.name || b.phone || b.email)) {
          c = { id: newKey("C", ctx), name: b.name, phone: b.phone, email: b.email, instagram: b.instagram, first_seen: s.date, source: "market",
            tags: ["Customer"], crm_id: null, merged_into: null, notes: "First receipt " + s.id };
          pending.set(c.id, c); put(ctx, "customers", c);
        }
        if (!c) return;
        const ns = Object.assign(clone(s), { customer_id: c.id });
        put(ctx, "sales", ns);
        ns.lines.forEach((l) => { const m = movementsFrom("sale", l.id)[0]; if (m) put(ctx, "movements", Object.assign({}, m, { customer_id: c.id })); });
      });
    }
    // unknown collections are kept for the next backup
    const unknown = {};
    Object.entries(p.doc.records).forEach(([c, list]) => { if (!STORES[c] && c !== "store_reports") unknown[c] = list; });
    await commit(ctx, (meta) => {
      meta.applied_updates = meta.applied_updates.concat([{ id: p.doc.id, fingerprint: p.fingerprint, applied_at: nowTs(), rev: meta.rev, refs }]);
      Object.entries(unknown).forEach(([c, list]) => { meta.unknown[c] = (meta.unknown[c] || []).concat(list); });
    });
    reindex();
    return { newPieces, refs, skipped: p.skipped, counts: Object.fromEntries(Object.entries(ctx.puts).map(([c, l]) => [c, l.length])) };
  }

  // ---------- restore ----------
  const MEDIA = ["image/jpeg", "image/png", "application/pdf"];
  async function prepareRestore(doc, fingerprint) {
    const errs = [];
    if (doc.created_by !== "workspace") errs.push("A restore file comes from the workspace.");
    ["rev", "counters", "floors", "applied_updates", "settings"].forEach((f) => { if (!(f in doc)) errs.push("The restore file has no " + f + "."); });
    Object.entries(doc.records).forEach(([c, list]) => {
      if (!STORES[c]) return;
      if (!Array.isArray(list)) { errs.push(c + " must be a list."); return; }
      const keys = new Set();
      list.forEach((r, i) => {
        const key = r && r[STORES[c]];
        if (!key) { errs.push(c + " " + (i + 1) + ": no " + STORES[c]); return; }
        if (keys.has(key)) errs.push(c + " " + key + " appears twice");
        keys.add(key);
        checkRecord(c, r, true, c + " " + key, errs);
        if (c === "sales" && Array.isArray(r.lines) && Math.abs(saleTotal(r.lines) - Number(r.total)) >= 0.005) errs.push("sales " + key + ": total does not match its lines");
      });
    });
    if (!(Number.isInteger(doc.rev) && doc.rev >= 0)) errs.push("The restore file's rev is not a whole number.");
    const fileIds = new Set();
    for (const f of doc.files || []) {
      if (!f.id || fileIds.has(f.id)) errs.push("File " + (f.id || "(no id)") + " is missing its id or appears twice.");
      fileIds.add(f.id);
      if (!MEDIA.includes(f.media_type)) errs.push("File " + f.id + ": " + f.media_type + " is not a JPEG, PNG or PDF.");
      try { if ((await sha256Hex(await b64ToBlob(f.data || "", f.media_type).arrayBuffer())) !== f.sha256) errs.push("File " + f.id + ": its sha256 does not match its contents."); }
      catch (e) { errs.push("File " + f.id + " could not be read."); }
    }
    if (errs.length) return { error: errs };
    const sales = (doc.records.sales || []).filter((s) => !s.voided);
    return { kind: "restore", doc, fingerprint, summary: { made: doc.created_at, sales: sales.length, pieces: (doc.records.pieces || []).length, customers: (doc.records.customers || []).length } };
  }
  async function applyRestore(p) {
    const doc = p.doc;
    const puts = {};
    Object.entries(doc.records).forEach(([c, list]) => { if (STORES[c]) puts[c] = list.map((r) => Object.assign({}, r)); });
    puts.files = [];
    for (const f of doc.files || []) puts.files.push({ id: f.id, media_type: f.media_type, name: f.name || null, sha256: f.sha256, blob: b64ToBlob(f.data, f.media_type) });
    // v1.8.3: a restore never lowers a number this phone already knows (its records, counters, floors), so nothing is issued twice,
    // and deleted delivery ids stay deleted. On an empty phone this is simply the file's own numbers.
    const known = {};
    Object.keys(Object.assign({}, seen, S.meta.counters, S.meta.floors)).forEach((k) => { known[k] = Math.max(seen[k] || 0, S.meta.counters[k] || 0, S.meta.floors[k] || 0); });
    const meta = blankMeta();
    meta.rev = Math.max(Number(doc.rev) || 0, Number(doc.floors.rev) || 0, S.meta.rev || 0) + 1;
    meta.counters = clone(doc.counters);
    meta.floors = clone(doc.floors);
    Object.entries(known).forEach(([k, n]) => { if (!(meta.floors[k] >= n)) meta.floors[k] = n; });
    meta.applied_updates = clone(doc.applied_updates);
    meta.settings = clone(doc.settings);
    const gone = new Set([].concat(doc.settings.deletedDeliveries || [], (S.meta.settings && S.meta.settings.deletedDeliveries) || []));
    if (gone.size) meta.settings.deletedDeliveries = Array.from(gone);
    meta.restored_from = { id: doc.id, at: nowTs() };
    Object.entries(doc.records).forEach(([c, list]) => { if (!STORES[c]) meta.unknown[c] = list; });
    urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear();
    await writeTx(puts, meta, true);
    await load();
    return { sales: (puts.sales || []).length, pieces: (puts.pieces || []).length };
  }

  async function apply(p) {
    if (p.kind === "restore") return applyRestore(p);
    return applyMerge(p);
  }

  // ---------- backup ----------
  async function buildBackup() {
    const d = new Date();
    const stamp = isoDate(d).replace(/-/g, "") + "." + hhmm(d).replace(":", "");
    const id = "BAK." + stamp + "." + rand6();
    // v1.8.3: records, numbers and settings are all read before any waiting, so they describe the same moment.
    const records = {};
    COLLS.forEach((c) => { records[c] = Array.from(S[c].values()); });
    Object.entries(S.meta.unknown || {}).forEach(([c, list]) => { records[c] = list; });
    const rev = S.meta.rev, settings = clone(S.meta.settings), floors = clone(S.meta.floors), applied = clone(S.meta.applied_updates);
    const counters = {};
    Object.keys(Object.assign({}, seen, S.meta.counters, S.meta.floors)).forEach((k) => { counters[k] = Math.max(seen[k] || 0, S.meta.counters[k] || 0, S.meta.floors[k] || 0); });
    const fileList = Array.from(S.files.values());
    const files = [];
    for (const f of fileList) {
      const buf = await f.blob.arrayBuffer();
      files.push({ id: f.id, media_type: f.media_type, name: f.name || undefined, sha256: f.sha256, data: bufToB64(buf) });
    }
    const doc = { protocol: "maker-exchange", version: 1, kind: "backup", id, created_at: nowTs(), created_by: "phone", business: BUSINESS, currency: CUR,
      rev, settings, counters, floors, applied_updates: applied, records, files };
    const text = JSON.stringify(doc);
    return { id, rev, file: new File([text], BUSINESS.toLowerCase() + "-backup-" + stamp + ".maker.json", { type: "application/json" }) };
  }
  const markBackedUp = (b) => setSettings({ lastBackup: { id: b.id, at: nowTs(), rev: b.rev } });

  // ---------- one change at a time (v1.8.3) ----------
  // Every command that reads the state and then saves runs alone, in order: numbers are allocated and written before the next
  // command starts, and a backup never captures half a change. Commands call each other's plain versions inside, so nothing waits on itself.
  let queue = Promise.resolve();
  const serial = (fn) => (...args) => { const run = queue.then(() => fn(...args)); queue = run.catch(() => {}); return run; };
  const Q = Object.fromEntries(Object.entries({ migrateLegacy, commit, setSettings, saveSale, markSent, voidSale, voidLine, undoSale, addToDelivery, removeFromDelivery,
    closeDelivery, deleteDelivery, readFile, apply, buildBackup, markBackedUp, addCost, updateCost, addCustomer, addTime, voidCost, voidTime, setReceipt, updateCustomer, updatePiece,
    addLocation, updateLocation, addPiece, makeDelivery, voidDelivery, movePieces, saveStockCheck, saveStoreReport, addToReport }).map(([k, f]) => [k, serial(f)]));

  window.Hub = Object.assign({
    S, load, newCtx, put, openDeliveryAt, whyNotDelete, piecesAt, whereIs, available, soldInfo, latest, movementsOf, isCustomSerial, fileUrl,
    findCustomer, locKind, isoDate, hhmm, nowTs, cents, sha256Hex, dataUrlBlob, commissionOf, rentOf, giftedTo, isLead, missingSince, monthEndOf, GIFT,
    get rev() { return S.meta.rev; },
    // test hook: numbers that would be given next, without giving them
    peek: (seq) => Math.max(S.meta.counters[seq] || 0, S.meta.floors[seq] || 0, seen[seq] || 0) + 1,
  }, Q);
})();
