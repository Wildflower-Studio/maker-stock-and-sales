// Maker app screens: pick pieces, capture buyer and payment, send a receipt, back up, take in files.
// Data lives in the phone's database through hub.js (the phone is the record; PROTOCOL.md).
// data.js holds only the business settings from the config and starting types and locations.
(function () {
  "use strict";

  const D = window.APP_DATA;
  const H = window.Hub;
  const S = H.S;
  const CUR = D.business.currency;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  // Catch-all category (Special Product): typed description and price, no catalogue piece.
  // Cart keys look like "custom:3" until the sale is saved, when each gets the next DM.SP.n serial.
  const CC = D.app.custom_category && D.app.custom_category.code ? D.app.custom_category : null;
  let extras = {};
  let extraSeq = 0;
  const piece = (s) => S.pieces.get(s) || extras[s];
  // Special Product (and legacy WP) serials, catalogued or typed in at the till.
  // The buyer on a sale: the linked customer's current details (so a corrected number or spelling is used from then on),
  // falling back to what was typed at the till, which stays on the sale as its history.
  function bOf(s) {
    const c = s.customer_id && S.customers.get(s.customer_id);
    const b = s.buyer || {};
    const pick = (f) => (c && c[f]) || b[f] || null;
    return { name: pick("name"), phone: c ? (c.phone || (c.email ? null : b.phone) || null) : b.phone || null, email: c ? (c.email || (c.phone ? null : b.email) || null) : b.email || null, instagram: pick("instagram") };
  }
  const isSpecial = (s) => !!CC && [CC.code].concat(CC.legacy_codes || []).some((c) => String(s).startsWith(D.serial_prefix + "." + c + "."));
  const isExtra = (s) => !S.pieces.has(s) && !!extras[s];
  const $ = (id) => document.getElementById(id);
  const settings = () => S.meta.settings || {};

  // ---------- helpers ----------
  const pad = (n) => String(n).padStart(2, "0");
  const isoDate = H.isoDate;
  const hhmm = H.hhmm;
  function human(iso, withDay) {
    const [y, m, d] = iso.split("-").map(Number);
    const s = d + " " + MONTHS[m - 1] + " " + y;
    return withDay ? DAYS[new Date(y, m - 1, d).getDay()] + " " + s : s;
  }
  const money = (n) => CUR + " " + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  // Gifts (v1.12, tracker 57): a line at 0 is a gift; a sale that is all gifts takes the gift payment.
  const GIFT = H.GIFT;
  const isGiftLine = (l) => !!GIFT && Number(l.price) === 0;
  const payWord = (m) => (GIFT && m === GIFT ? "Gift" : cap(m));
  const sales = () => Array.from(S.sales.values()).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const live = () => sales().filter((s) => !s.voided);
  const liveLines = (s) => s.lines.filter((l) => !l.voided);
  const isArchived = (serial) => (settings().archived || []).includes(serial);
  const lastBackup = () => settings().lastBackup || null;
  const notBackedUp = () => { const b = lastBackup(); return sales().filter((s) => !b || s.rev > b.rev).length; };
  // Every other change saved since the last backup (v1.8.3): pieces, stock moves, deliveries, checks, customers, costs, files taken in.
  // Counted as saves (one revision each), leaving out the saves that were sales, so nothing reads "Nothing new since" after an edit.
  const othersSince = () => {
    const b = lastBackup();
    const after = (r) => !b || r.rev > b.rev;
    const saleRevs = new Set(sales().filter(after).map((s) => s.rev));
    const revs = new Set();
    Object.keys(S).forEach((c) => { if (c === "meta" || c === "sales" || c === "files" || !(S[c] instanceof Map)) return; S[c].forEach((r) => { if (after(r) && !saleRevs.has(r.rev)) revs.add(r.rev); }); });
    return revs.size;
  };
  const isEmail = (c) => /@/.test(c || "");
  // Accepts "@name", "name" or an instagram.com link; returns the bare handle.
  const cleanIg = (v) => (v || "").trim().replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "").replace(/^@+/, "").trim();
  const igUrl = (h) => "instagram.com/" + h;
  const locName = (code) => ((S.locations.get(code) || D.bootstrap.locations.find((l) => l.code === code) || {}).name) || code;
  // The phone's database returns records sorted by key, so types and locations keep the catalogue's order from the build.
  const byBootOrder = (list, boot) => { const at = Object.fromEntries(boot.map((x, i) => [x.code, i])); return list.slice().sort((a, b) => (at[a.code] ?? 999) - (at[b.code] ?? 999)); };
  const types = () => (S.types.size ? byBootOrder(Array.from(S.types.values()), D.bootstrap.types) : D.bootstrap.types);
  const typeOrder = () => Object.fromEntries(types().map((t, i) => [t.code, i]));
  const serialNum = (s) => Number(String(s).split(".")[2]) || 0;
  // Search (v1.11.1): a number finds that serial number in every type (14: ER.14, CH.14...); a type and a number
  // find one piece (er14, er 14, ER.14, dm.er.14); other words match the serial or the description (colours).
  function searchWords(q) {
    const codes = types().map((t) => t.code).join("|");
    let s = q.toLowerCase().trim();
    if (codes) s = s.replace(new RegExp("\\b(?:" + D.serial_prefix.toLowerCase() + "[.\\s-]*)?(" + codes.toLowerCase() + ")[.\\s-]*(\\d+)\\b", "g"), "$1$2");
    return s.split(/\s+/).filter(Boolean);
  }
  function wordMatches(p, w) {
    if (/^\d+$/.test(w)) return serialNum(p.serial) === Number(w);
    const m = w.match(/^([a-z]+)(\d+)$/);
    if (m && types().some((t) => t.code.toLowerCase() === m[1])) return p.type.toLowerCase() === m[1] && serialNum(p.serial) === Number(m[2]);
    return (p.serial + " " + p.name).toLowerCase().includes(w);
  }
  const today = () => isoDate(new Date());
  function shiftDay(iso, n) { const [y, m, d] = iso.split("-").map(Number); return isoDate(new Date(y, m - 1, d + n)); }

  function toast(msg, actionLabel, action) {
    const t = $("toast");
    t.innerHTML = "<span>" + esc(msg) + "</span>" + (actionLabel ? "<button type=\"button\">" + esc(actionLabel) + "</button>" : "");
    t.hidden = false;
    if (actionLabel) t.querySelector("button").onclick = () => { t.hidden = true; action(); };
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 5000);
  }
  // Returns the command's result (true when it returns nothing), or null when the save failed: callers stop on null,
  // so no success message ever follows a failed save (v1.8.3).
  async function guard(fn) {
    try { const r = await fn(); return r === undefined ? true : r; } catch (e) {
      alert("This could not be saved on the phone (" + (e && e.message ? e.message : e) + "). Back up now and write the sale down.");
      return null;
    }
  }

  // ---------- home address (config receipt_app.hosting.home_url) ----------
  // A copy opened anywhere else (the old host after a move, a stray preview link) is only a spare copy of the
  // records kept on that address: no selling and no changes, only a backup. Test addresses (test.*) and this Mac are exempt.
  const HOME = (D.app.hosting && D.app.hosting.home_url) || "";
  function offHome(host) {
    if (!HOME || host === "localhost" || host === "127.0.0.1" || host.startsWith("test.")) return false;
    try { return host !== new URL(HOME).hostname; } catch (e) { return false; }
  }
  window.__offHome = offHome;
  const MOVED = offHome(location.hostname);
  if (MOVED) {
    document.body.classList.add("moved");
    const m = document.createElement("div");
    m.className = "moved-note"; m.id = "moved-note";
    m.innerHTML = "<p><strong>This app has moved</strong></p><p>Sell and record everything from the new icon, opened from <a href=\"" + esc(HOME) + "\">" + esc(HOME.replace(/^https?:\/\//, "").replace(/\/$/, "")) + "</a>. What is on this old icon stays here as a spare copy; nothing can be changed on it. Keep the old icon.</p>";
    document.querySelector("header.top").after(m);
  }

  // ---------- navigation ----------
  let screen = MOVED ? "more" : "pick";
  function go(name) {
    if (MOVED) name = "more";
    if (name !== screen) { $("file-result").hidden = true; $("info").hidden = true; }
    if (name === "stock" && screen !== "stock") { stockMode = "home"; stockResult = null; stockSel = new Set(); }
    if (name === "costs" && screen !== "costs") { costAll = false; costRange = "month"; costEdit = null; costDraft = null; }   // Costs opens on this month, not mid-edit
    screen = name;
    ["pick", "buyer", "receipt", "sales", "archive", "stock", "customers", "costs", "more"].forEach((n) => { $("screen-" + n).hidden = n !== name; });

    window.scrollTo(0, 0);
    render();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    // Tapping Stock while already in Stock goes back to its main list; tapping Sell or Sales scrolls to the top.
    if (b.dataset.tab === "stock" && screen === "stock") { stockMode = "home"; stockResult = null; stockSel = new Set(); render(); window.scrollTo(0, 0); return; }
    go(b.dataset.go);
  });

  // ---------- pick screen ----------
  let cart = [];
  let filter = "all";
  let query = "";

  // Pieces on the grid: on sale, plus pieces sold today on this phone (greyed) unless archived.
  // When pieces have been taken to the market set on the Sales screen, the grid shows just those (Show everything undoes it).
  let showAll = false;
  function marketHere() {
    const loc = settings().location;
    if (!loc || H.locKind(loc) !== "market") return null;
    const n = H.piecesAt(loc).length;
    return n ? { loc, n } : null;
  }
  function gridPieces() {
    const t = today();
    const order = typeOrder();
    const here = showAll ? null : marketHere();
    return Array.from(S.pieces.values()).filter((p) => {
      if (p.status !== "active") return false;
      const m = H.soldInfo(p.serial);
      const soldToday = !!(m && m.source && m.source.type === "sale" && m.date === t && !isArchived(p.serial));
      if (here) return H.whereIs(p.serial) === here.loc || (soldToday && m.location === here.loc);
      return H.available(p.serial) || soldToday;
    }).sort((a, b) => (order[a.type] ?? 99) - (order[b.type] ?? 99) || serialNum(a.serial) - serialNum(b.serial));
  }
  function soldOnSale(serial) {
    const m = H.soldInfo(serial);
    return m && m.source && m.source.type === "sale" ? m.source.line.split("#")[0] : m ? "elsewhere" : null;
  }

  function renderPick() {
    const ev = $("event-bar");
    const day = human(today(), true);
    const st = settings();
    // An event name not used since before yesterday is probably an old market: ask, so new sales are not filed under it.
    let lastUse = st.eventSetOn || "";
    if (st.event) S.sales.forEach((s) => { if ((s.event || "").trim() === st.event && s.date > lastUse) lastUse = s.date; });
    const stale = st.event && lastUse && lastUse < shiftDay(today(), -1);
    if (st.event && stale) {
      ev.className = "event missing";
      ev.innerHTML = "Still at <strong>" + esc(st.event) + "</strong>? Last used " + esc(human(lastUse)) + ". Tap to change &middot; " + day;
    } else if (st.event) {
      ev.className = "event";
      ev.innerHTML = esc(locName(st.location)) + " &middot; <strong>" + esc(st.event) + "</strong> &middot; " + day;
    } else {
      ev.className = "event missing";
      ev.innerHTML = "Tap to add today's event name &middot; " + day;
    }
    const shownPieces = gridPieces();
    const here = marketHere();
    const note = $("grid-note");
    note.hidden = !here;
    if (here) note.innerHTML = showAll ? "Showing everything on sale. <button type=\"button\" class=\"link\" data-gridmode=\"here\">Show only the " + here.n + " pieces at " + esc(locName(here.loc)) + "</button>"
      : "Showing the " + here.n + " pieces brought to " + esc(locName(here.loc)) + ". <button type=\"button\" class=\"link\" data-gridmode=\"all\">Show everything</button>";
    $("chips").innerHTML = [{ code: "all", name: "All" }].concat(chipList(shownPieces)).map((t) =>
      "<button type=\"button\" role=\"tab\" class=\"chip" + (filter === t.code ? " on" : "") + (moving === t.code ? " moving" : "") + "\" data-type=\"" + esc(t.code) + "\">" + esc(t.name) + "</button>"
    ).join("");
    const mv = $("chip-move");
    mv.hidden = !moving;
    if (moving) {
      const list = chipList(shownPieces);
      const at = list.findIndex((c) => c.code === moving);
      mv.innerHTML = "<span>Move <b>" + esc(list[at].name) + "</b></span>" +
        "<button type=\"button\" data-move=\"-1\"" + (at === 0 ? " disabled" : "") + " aria-label=\"Move left\">&#8249; Left</button>" +
        "<button type=\"button\" data-move=\"1\"" + (at === list.length - 1 ? " disabled" : "") + " aria-label=\"Move right\">Right &#8250;</button>" +
        "<button type=\"button\" class=\"done\" data-move=\"done\">Done</button>";
    }
    const customMode = CC && filter === CC.code;
    $("custom-card").hidden = !customMode;
    $("search").parentNode.hidden = !!customMode;
    if (customMode) renderCustom();
    const words = customMode ? [] : searchWords(query);
    const shown = shownPieces.filter((p) => {
      if (filter !== "all" && p.type !== filter) return false;
      return words.every((w) => wordMatches(p, w));
    });
    const listView = settings().sellView === "list";
    $("grid").classList.toggle("list", listView);
    $("view-toggle").textContent = listView ? "Grid" : "List";
    $("view-toggle").setAttribute("aria-label", listView ? "Show pieces as a photo grid" : "Show pieces as a list");
    $("grid").innerHTML = shown.map((p) => {
      const sold = soldOnSale(p.serial);
      const sm = sold ? H.soldInfo(p.serial) : null;
      const word = sold ? (GIFT && sm && Number(sm.price) === 0 ? "Gifted" : "Sold") : "";   // a gift is a sale at 0 (v1.12): stamp it Gifted
      const cls = sold ? " sold" : cart.includes(p.serial) ? " sel" : "";
      const src = H.fileUrl(p.photo);
      const img = src ? "<img src=\"" + esc(src) + "\" alt=\"\" decoding=\"async\">" : "<span class=\"no-photo\">" + esc(p.type) + "</span>";
      const head = "<button type=\"button\" class=\"tile" + cls + "\" data-serial=\"" + esc(p.serial) + "\"" + (word ? " data-stamp=\"" + word + "\"" : "") + " aria-label=\"" +
        esc(p.serial + ", " + p.name + ", " + money(p.price) + (word ? ", " + word.toLowerCase() : "")) + "\">";
      if (listView) return head + img + "<span class=\"row-what\"><b>" + esc(p.serial) + "</b><span>" + esc(p.name || "") + "</span></span>" +
        "<span class=\"row-price\">" + (word ? "<em>" + word + "</em>" : esc(money(p.price))) + "</span></button>";
      return head + img +
        "<span class=\"tag\"><span>" + esc(p.serial.split(".").slice(1).join(".")) + "</span><b>" + esc(Number(p.price).toLocaleString("en-US")) + "</b></span></button>";
    }).join("");
    $("grid").hidden = !!customMode && !shown.length;
    $("sp-title").hidden = !(customMode && shown.length);
    const empty = $("grid-empty");
    empty.hidden = shown.length > 0 || !!customMode;
    empty.innerHTML = S.pieces.size ? "No pieces match. Clear the search to see everything."
      : "No pieces on this phone yet. Open the starting file from the workspace: <button type=\"button\" class=\"link\" id=\"empty-open\">Open a file</button>";
    if (!S.pieces.size) $("empty-open").onclick = () => { go("more"); $("open-file").click(); };
  }

  function renderCustom() {
    const inCart = cart.filter(isExtra);
    const card = $("custom-card");
    if (!card.dataset.ready) {
      card.innerHTML = "<p class=\"sp-title\">Not in the list? Type it in</p>" +
        "<label class=\"field\"><span>Description</span><input id=\"cc-desc\" type=\"text\" autocomplete=\"off\" autocapitalize=\"sentences\" placeholder=\"" + esc(CC.placeholder || "What was sold") + "\"></label>" +
        "<label class=\"field\"><span>Price</span><input id=\"cc-price\" type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"1\" placeholder=\"" + esc(CUR) + "\"></label>" +
        "<div class=\"cc-photo\"><button type=\"button\" class=\"btn\" id=\"cc-photo-btn\">Add photo <em>optional</em></button>" +
        "<input id=\"cc-photo\" type=\"file\" accept=\"image/*\" hidden><img id=\"cc-photo-preview\" alt=\"Photo for this item\" hidden>" +
        "<button type=\"button\" class=\"x\" id=\"cc-photo-clear\" aria-label=\"Remove photo\" hidden>&times;</button></div>" +
        "<p class=\"hint\" id=\"cc-hint\" hidden></p>" +
        "<button type=\"button\" class=\"btn primary\" id=\"cc-add\">Add to sale</button>" +
        "<ul class=\"lines\" id=\"cc-lines\"></ul>";
      card.dataset.ready = "1";
      $("cc-add").onclick = addCustom;
      $("cc-photo-btn").onclick = () => $("cc-photo").click();
      $("cc-photo").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f) return;
        shrinkPhoto(f).then((url) => { pendingPhoto = url; showPendingPhoto(); }).catch(() => toast("That photo could not be read. Try again."));
      });
      $("cc-photo-clear").onclick = () => { pendingPhoto = null; showPendingPhoto(); };
      $("cc-price").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } });
      $("cc-lines").addEventListener("click", (e) => {
        const x = e.target.closest("[data-remove]");
        if (!x) return;
        cart = cart.filter((s) => s !== x.dataset.remove);
        delete extras[x.dataset.remove];
        render();
      });
    }
    showPendingPhoto();
    $("cc-lines").innerHTML = inCart.map((s) =>
      "<li>" + ccThumb(extras[s]) + "<div class=\"what\"><small>In this sale</small><span>" + esc(extras[s].name) +
      "</span></div><strong>" + esc(money(extras[s].price)) + "</strong><button type=\"button\" class=\"x\" data-remove=\"" + esc(s) + "\" aria-label=\"Remove\">&times;</button></li>").join("");
  }
  function addCustom() {
    const desc = $("cc-desc").value.trim();
    const price = Number($("cc-price").value);
    const hint = $("cc-hint");
    if (!desc) { hint.textContent = "Add a short description."; hint.hidden = false; $("cc-desc").focus(); return; }
    if (!($("cc-price").value.trim() && price > 0)) { hint.textContent = "Add the price."; hint.hidden = false; $("cc-price").focus(); return; }
    hint.hidden = true;
    const key = "custom:" + (++extraSeq);
    extras[key] = { serial: key, name: desc, price: H.cents(price), type: CC.code, photo: pendingPhoto || null };
    cart = cart.concat(key);
    pendingPhoto = null;
    $("cc-desc").value = "";
    $("cc-price").value = "";
    render();
    toast("Added " + desc + ", " + money(extras[key].price) + ".");
  }

  // Optional photo for a catch-all line: shrunk on the phone (longest side 720 px, JPEG) so storage stays small.
  let pendingPhoto = null;
  function shrinkPhoto(file, maxSide, quality) {
    maxSide = maxSide || 720; quality = quality || 0.72;
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("unreadable")); };
      img.src = url;
    });
  }
  function showPendingPhoto() {
    const img = $("cc-photo-preview");
    if (!img) return;
    img.hidden = !pendingPhoto;
    if (pendingPhoto) img.src = pendingPhoto; else img.removeAttribute("src");
    $("cc-photo-clear").hidden = !pendingPhoto;
    $("cc-photo-btn").innerHTML = pendingPhoto ? "Retake photo" : "Add photo <em>optional</em>";
  }
  const ccThumb = (x) => (x && x.photo ? "<img src=\"" + esc(x.photo) + "\" alt=\"\">" : "<span class=\"wp-thumb\" aria-hidden=\"true\">" + esc(CC.code) + "</span>");

  // Category chips: All first, then the order saved on this phone (press and hold a chip to move it).
  // Default order: types as in the catalogue, the catch-all category last.
  let moving = null;
  let held = false;
  function chipList(shown) {
    const used = new Set((shown || gridPieces()).map((p) => p.type));
    const base = types().filter((t) => used.has(t.code) && !(CC && t.code === CC.code)).map((t) => ({ code: t.code, name: t.name })).concat(CC ? [{ code: CC.code, name: CC.name }] : []);
    const order = (settings().chipOrder || []).map((c) => ((CC && (CC.legacy_codes || []).includes(c)) ? CC.code : c));
    const pos = (c) => { const i = order.indexOf(c.code); return i < 0 ? order.length + base.indexOf(c) : i; };
    return base.slice().sort((a, b) => pos(a) - pos(b));
  }
  let holdTimer = null;
  $("chips").addEventListener("pointerdown", (e) => {
    const c = e.target.closest("[data-type]");
    if (!c || c.dataset.type === "all") return;
    held = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      held = true;
      moving = c.dataset.type;
      if (navigator.vibrate) navigator.vibrate(15);
      render();
      const el = document.querySelector(".chip.moving");
      if (el) el.scrollIntoView({ inline: "nearest", block: "nearest" });
    }, 500);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => $("chips").addEventListener(ev, () => clearTimeout(holdTimer)));
  $("chips").addEventListener("scroll", () => clearTimeout(holdTimer), { passive: true });
  $("chips").addEventListener("contextmenu", (e) => e.preventDefault());
  $("chips").addEventListener("click", (e) => {
    const c = e.target.closest("[data-type]");
    if (!c) return;
    if (held) { held = false; return; }  // the click that ends a press and hold
    if (moving) { moving = c.dataset.type === "all" ? moving : c.dataset.type; render(); return; }
    filter = c.dataset.type;
    render();
  });
  $("chip-move").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-move]");
    if (!b || !moving) return;
    if (b.dataset.move === "done") {
      if (!(await guard(() => H.setSettings({ chipOrder: chipList().map((c) => c.code) })))) return;
      moving = null;
      render();
      return;
    }
    const list = chipList().map((c) => c.code);
    const at = list.indexOf(moving);
    const to = at + Number(b.dataset.move);
    if (to < 0 || to >= list.length) return;
    list.splice(at, 1);
    list.splice(to, 0, moving);
    S.meta.settings = Object.assign({}, settings(), { chipOrder: list });   // shown now, saved on Done
    render();
    const el = document.querySelector(".chip.moving");
    if (el) el.scrollIntoView({ inline: "nearest", block: "nearest" });
  });
  $("search").addEventListener("input", (e) => { query = e.target.value; render(); });
  $("view-toggle").addEventListener("click", async () => {
    const next = settings().sellView === "list" ? "grid" : "list";
    if (!(await guard(() => H.setSettings({ sellView: next })))) return;
    render();
  });
  $("grid").addEventListener("click", (e) => {
    const t = e.target.closest("[data-serial]");
    if (!t) return;
    if (infoHeld) { infoHeld = false; return; }   // the click that ends a hold
    const serial = t.dataset.serial;
    const soldOn = soldOnSale(serial);
    if (soldOn) { toast(serial + " sold on " + soldOn + ". Hold it for details; void it in Sales to sell it again."); return; }
    const adding = !cart.includes(serial);
    cart = adding ? cart.concat(serial) : cart.filter((s) => s !== serial);
    render();
    if (adding && S.pieces.get(serial).type === "ST" && CC) toast("Set added. Selling just one piece of it? Tap the set again to remove it, then use " + CC.name + ".");
  });
  $("event-bar").addEventListener("click", () => { go("more"); $("set-event").focus(); });

  // ---------- buyer screen ----------
  let contactMode = "phone";
  let payment = null;
  let saving = false;
  let prices = {};      // serial -> discounted price, only for pieces with a discount
  let editing = null;   // serial whose price editor is open
  const listPrice = (s) => Number(piece(s).price);
  const priceOf = (s) => (s in prices ? prices[s] : listPrice(s));
  const cartTotal = () => cart.reduce((sum, s) => sum + priceOf(s), 0);
  const cartSaving = () => cart.reduce((sum, s) => sum + listPrice(s) - priceOf(s), 0);
  const priceHtml = (sold, list) => (list > sold ? "<s>" + esc(money(list)) + "</s>" : "") + "<strong>" + (GIFT && sold === 0 ? "Gift" : esc(money(sold))) + "</strong>";

  function renderBuyer() {
    $("buyer-lines").innerHTML = cart.map((s) => {
      const p = piece(s);
      if (isExtra(s)) {
        return "<li>" + ccThumb(p) + "<div class=\"what\"><small>" + esc(CC.name) + "</small><span>" + esc(p.name) +
          "</span></div><strong>" + esc(money(p.price)) + "</strong><button type=\"button\" class=\"x\" data-remove=\"" + esc(s) + "\" aria-label=\"Remove " + esc(p.name) + "\">&times;</button></li>";
      }
      const src = H.fileUrl(p.photo);
      const row = "<li>" + (src ? "<img src=\"" + esc(src) + "\" alt=\"\">" : "<span class=\"wp-thumb\" aria-hidden=\"true\">" + esc(p.type) + "</span>") + "<div class=\"what\"><small>" + esc(p.serial) + "</small><span>" + esc(p.name) +
        "</span></div><button type=\"button\" class=\"price" + (editing === s ? " on" : "") + "\" data-edit=\"" + esc(s) + "\" aria-label=\"Change price of " + esc(s) + "\">" +
        priceHtml(priceOf(s), listPrice(s)) + "<small>" + (GIFT && prices[s] === 0 ? "Gifted" : s in prices ? "Discount" : "Discount?") + "</small></button>" +
        "<button type=\"button\" class=\"x\" data-remove=\"" + esc(s) + "\" aria-label=\"Remove " + esc(s) + "\">&times;</button></li>";
      const editor = editing !== s ? "" :
        "<li class=\"disc\"><label>Price for " + esc(s) + " <span>(full " + esc(money(listPrice(s))) + ")</span>" +
        "<input id=\"disc-input\" type=\"number\" inputmode=\"decimal\" min=\"0\" max=\"" + listPrice(s) + "\" step=\"1\" value=\"" + priceOf(s) + "\"></label>" +
        "<div class=\"disc-btns\"><button type=\"button\" data-pct=\"10\">10% off</button><button type=\"button\" data-pct=\"20\">20% off</button>" +
        "<button type=\"button\" data-pct=\"0\">Full price</button>" + (GIFT ? "<button type=\"button\" data-pct=\"100\">Gift</button>" : "") + "<button type=\"button\" class=\"done\" data-done=\"1\">Done</button></div></li>";
      return row + editor;
    }).join("");
    updateTotal();
    const allGift = GIFT && cart.length && cartTotal() === 0;
    if (allGift) payment = GIFT; else if (payment === GIFT) payment = null;
    $("pay").innerHTML = allGift ? "<p class=\"gift-pay\">A gift: no payment. The buyer is kept as a gift recipient.</p>" : D.app.payment_methods.map((m) =>
      "<button type=\"button\" data-pay=\"" + esc(m) + "\" class=\"" + (payment === m ? "on" : "") + "\">" + esc(m) + "</button>"
    ).join("");
    document.querySelectorAll("#screen-buyer .seg-btn").forEach((b) => b.classList.toggle("on", b.dataset.contact === contactMode));
  }

  function updateTotal() {
    const off = cartSaving();
    $("buyer-total").innerHTML = (off > 0 ? "<small>" + esc(money(off)) + " off</small> " : "") + esc(money(cartTotal()));
  }
  function setPrice(s, v) {
    const list = listPrice(s);
    if (!(v >= 0) || v >= list) delete prices[s]; else prices[s] = H.cents(v);
  }
  $("buyer-lines").addEventListener("click", (e) => {
    const x = e.target.closest("[data-remove]");
    if (x) {
      delete prices[x.dataset.remove];
      delete extras[x.dataset.remove];
      if (editing === x.dataset.remove) editing = null;
      cart = cart.filter((s) => s !== x.dataset.remove);
      if (!cart.length) go("pick"); else render();
      return;
    }
    const ed = e.target.closest("[data-edit]");
    if (ed) {
      editing = editing === ed.dataset.edit ? null : ed.dataset.edit;
      render();
      if (editing) { const i = $("disc-input"); i.focus(); i.select(); }
      return;
    }
    const pct = e.target.closest("[data-pct]");
    if (pct && editing) {
      setPrice(editing, Math.round(listPrice(editing) * (100 - Number(pct.dataset.pct)) / 100));
      editing = null;
      render();
      return;
    }
    if (e.target.closest("[data-done]")) { editing = null; render(); }
  });
  $("buyer-lines").addEventListener("input", (e) => {
    if (e.target.id !== "disc-input" || !editing) return;
    const raw = e.target.value.trim();
    setPrice(editing, raw === "" ? NaN : Number(raw));
    updateTotal();
    renderBar();
  });
  $("buyer-lines").addEventListener("keydown", (e) => {
    if (e.target.id === "disc-input" && e.key === "Enter") { e.preventDefault(); editing = null; render(); }
  });
  $("pay").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pay]");
    if (b) { payment = b.dataset.pay; $("buyer-hint").hidden = true; render(); }
  });
  document.querySelectorAll("#screen-buyer .seg-btn").forEach((b) => b.addEventListener("click", () => {
    contactMode = b.dataset.contact;
    const input = $("buyer-contact");
    input.type = contactMode === "email" ? "email" : "tel";
    input.inputMode = contactMode === "email" ? "email" : "tel";
    input.placeholder = contactMode === "email" ? "Email address" : "Phone number";
    render();
    input.focus();
  }));

  // ---------- customer lookup: typing a name offers known customers; a tap fills name, contact and Instagram ----------
  function setContactMode(mode) {
    contactMode = mode;
    const input = $("buyer-contact");
    input.type = mode === "email" ? "email" : "tel";
    input.inputMode = mode === "email" ? "email" : "tel";
    input.placeholder = mode === "email" ? "Email address" : "Phone number";
    document.querySelectorAll("#screen-buyer .seg-btn").forEach((x) => x.classList.toggle("on", x.dataset.contact === mode));
  }
  function lastBought(c) {
    let last = "";
    S.sales.forEach((s) => { if (!s.voided && s.customer_id === c.id && s.date > last) last = s.date; });
    return last;
  }
  function renderSuggest() {
    const q = $("buyer-name").value.trim().toLowerCase();
    const box = $("name-suggest");
    if (q.length < 2) { box.hidden = true; box.innerHTML = ""; return; }
    const hits = Array.from(S.customers.values()).filter((c) => !c.merged_into && c.name && c.name.toLowerCase().includes(q))
      .sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name)).slice(0, 5);
    if (!hits.length || (hits.length === 1 && hits[0].name.toLowerCase() === q && filledFrom === hits[0].id)) { box.hidden = true; box.innerHTML = ""; return; }
    box.innerHTML = hits.map((c) => {
      const lb = lastBought(c);
      return "<button type=\"button\" data-cust=\"" + esc(c.id) + "\"><b>" + esc(star(c.name, c.id)) + "</b><small>" + esc([c.phone, c.email, c.instagram ? "@" + c.instagram : "", lb ? "last bought " + human(lb) : ""].filter(Boolean).join(" · ")) + "</small></button>";
    }).join("");
    box.hidden = false;
  }
  let filledFrom = null;
  $("buyer-name").addEventListener("input", () => { filledFrom = null; renderSuggest(); });
  $("buyer-name").addEventListener("blur", () => setTimeout(() => { $("name-suggest").hidden = true; }, 250));
  $("buyer-name").addEventListener("focus", renderSuggest);
  $("name-suggest").addEventListener("pointerdown", (e) => e.preventDefault());   // keep the keyboard steady while tapping
  $("name-suggest").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cust]");
    if (!b) return;
    const c = S.customers.get(b.dataset.cust);
    filledFrom = c.id;
    $("buyer-name").value = c.name || "";
    if (c.phone) { setContactMode("phone"); $("buyer-contact").value = c.phone; }
    else if (c.email) { setContactMode("email"); $("buyer-contact").value = c.email; }
    $("buyer-ig").value = c.instagram || "";
    $("name-suggest").hidden = true;
    toast("Filled from " + c.id + ". Check the details with the buyer.");
  });

  async function saveSale() {
    if (saving) return;
    if (!cart.length) { go("pick"); return; }
    if (GIFT && cartTotal() === 0) payment = GIFT; else if (payment === GIFT) payment = null;
    if (!payment) { $("buyer-hint").textContent = "Choose how they paid."; $("buyer-hint").hidden = false; return; }
    saving = true;
    const contact = $("buyer-contact").value.trim();
    const st = settings();
    const sale = await guard(() => H.saveSale({
      lines: cart.map((s) => ({ serial: isExtra(s) ? null : s, description: piece(s).name, price: priceOf(s), list_price: listPrice(s), photoDataUrl: isExtra(s) ? piece(s).photo : null })),
      buyer: { name: $("buyer-name").value.trim(), phone: contact && !isEmail(contact) ? contact : "", email: isEmail(contact) ? contact : "", instagram: cleanIg($("buyer-ig").value) },
      payment, location: st.location || D.bootstrap.default_location, event: st.event || "",
    }));
    saving = false;
    if (!sale) return;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    cart = [];
    prices = {};
    extras = {};
    pendingPhoto = null;
    if (CC && filter === CC.code) filter = "all";
    editing = null;
    payment = null;
    $("buyer-name").value = "";
    filledFrom = null;
    $("name-suggest").hidden = true;
    $("buyer-contact").value = "";
    $("buyer-ig").value = "";
    $("buyer-hint").hidden = true;
    currentSale = sale.id;
    go("receipt");
  }

  // ---------- receipt ----------
  let currentSale = null;
  const findSale = (id) => S.sales.get(id);

  function receiptText(s, bold) {
    const b = (t) => (bold ? "*" + t + "*" : t);
    const lines = [b(D.business.name), "Receipt " + s.id, human(s.date) + ", " + s.time].concat(bOf(s).name ? ["For " + bOf(s).name] : [], [""]);
    let saved = 0;
    liveLines(s).forEach((l) => {
      const gift = isGiftLine(l);
      const was = !gift && Number(l.list_price) > Number(l.price) ? Number(l.list_price) : 0;
      if (was) saved += was - Number(l.price);
      lines.push(l.serial + "  " + l.description, gift ? "A gift" : money(l.price) + (was ? " (was " + money(was) + ")" : ""), "");
    });
    lines.push(b("Total: " + money(s.total)));
    if (saved > 0) lines.push("You saved " + money(saved));
    lines.push(GIFT && s.payment === GIFT ? "A gift" : "Paid by " + s.payment, "");
    if (D.app.handmade_line && liveLines(s).some((l) => !isSpecial(l.serial))) lines.push(D.app.handmade_line, "");
    lines.push(D.business.contact_name, D.business.contact_phone, D.business.contact_email);
    if (D.business.instagram) lines.push("", "Follow us: " + igUrl(cleanIg(D.business.instagram)));
    if (D.business.owner_instagram) lines.push(D.business.contact_name.split(" ")[0] + ": " + igUrl(cleanIg(D.business.owner_instagram)));
    lines.push("", D.app.thank_you || "Thank you.");
    return lines.join("\n");
  }

  function waNumber(phone) {
    if (!phone) return "";
    const digits = phone.replace(/\D/g, "");
    const cc = String(D.app.phone_country_code || "");
    if (digits.length === 7 && cc) return cc + digits;
    if (cc.length === 4 && cc[0] === "1" && digits.length === 10 && digits.startsWith(cc.slice(1))) return "1" + digits;
    return digits;
  }

  // Email: the share sheet sends the receipt image as an attachment with the receipt text (pick Mail);
  // the buyer's address is copied first so it can be pasted into To. Without a share sheet: a plain email, image copied to paste.
  async function sendEmail(id) {
    const s = findSale(id);
    if (!s) return;
    const file = pngReady(id) ? receiptPng.file : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file], text: "x" })) {
      if (bOf(s).email) { try { navigator.clipboard.writeText(bOf(s).email).catch(() => {}); } catch (e) { /* address is on the receipt screen too */ } }
      try {
        await navigator.share({ files: [file], title: D.business.name + " receipt " + s.id, text: receiptText(s, false) });
      } catch (e) {
        if (e.name !== "AbortError") toast("Share failed: " + e.message);
        return;
      }
      if (!(await guard(() => H.markSent(id, "email")))) return;
      pendingSent = { id, channel: "email" };
      render();
      toast(bOf(s).email ? "If you chose Mail: " + bOf(s).email + " was copied, paste it into To." : "Sent with the receipt image attached.");
      return;
    }
    send(id, "email-text");
  }
  function send(id, channel) {
    const s = findSale(id);
    if (!s) return;
    if (channel === "email") { sendEmail(id); return; }
    if (channel === "image") { saveImage(id); return; }
    let url;
    if (channel === "whatsapp") {
      const num = waNumber(bOf(s).phone);
      url = "whatsapp://send?" + (num ? "phone=" + num + "&" : "") + "text=" + encodeURIComponent(receiptText(s, true));
    } else {
      const to = bOf(s).email || "";
      url = "mailto:" + encodeURIComponent(to).replace("%40", "@") + "?subject=" + encodeURIComponent(D.business.name + " receipt " + s.id) +
        "&body=" + encodeURIComponent(receiptText(s, false).replace(/\n/g, "\r\n"));
    }
    const copied = copyImage(id);
    window.location.href = url;
    H.markSent(id, channel === "email-text" ? "email" : channel).then(render).catch(() => {});
    pendingSent = { id, channel: channel === "email-text" ? "email" : channel };
    if (copied) toast("Receipt image copied. In the chat, press and hold the message box and tap Paste to send it too.");
  }

  // ---------- receipt image: the receipt card drawn as a PNG (logo, text) ----------
  // Drawn when the receipt screen opens, so a tap can share or copy it straight away (iPhones only allow it then).
  let receiptPng = null;   // { id, key, file }
  // What the receipt image shows; when any of it changes (a customer corrected, a line voided) the image is drawn again.
  const pngKey = (s) => JSON.stringify([s.rev, bOf(s), s.lines.map((l) => [l.price, l.voided])]);
  const pngReady = (id) => { const s = findSale(id); return !!(receiptPng && s && receiptPng.id === id && receiptPng.key === pngKey(s)); };
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function loadImg(src) {
    return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  }
  async function drawReceipt(s) {
    const W = 1080, PAD = 72, CARD = 48, FS = 34, LH = 50;
    const sans = cssVar("--sans") || "sans-serif";
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    ctx.font = FS + "px " + sans;
    const maxW = W - 2 * (PAD + CARD);
    const wrap = (line) => {
      if (!line) return [""];
      const out = []; let cur = "";
      line.split(" ").forEach((w) => { const t = cur ? cur + " " + w : w; if (ctx.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; });
      out.push(cur); return out;
    };
    const lines = receiptText(s, false).split("\n").flatMap(wrap);
    const mark = document.documentElement.classList.contains("has-mark") ? await loadImg("brand-mark.png") : null;
    const markH = mark ? 150 : 0, markW = mark ? Math.round(mark.width * markH / mark.height) : 0;
    const H2 = PAD * 2 + CARD * 2 + (mark ? markH + 40 : 0) + lines.length * LH;
    c.width = W; c.height = H2;
    ctx.fillStyle = cssVar("--bg") || "#f3ece0"; ctx.fillRect(0, 0, W, H2);
    ctx.fillStyle = cssVar("--card") || "#fff"; ctx.strokeStyle = cssVar("--line") || "#ddd"; ctx.lineWidth = 3;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(PAD, PAD, W - 2 * PAD, H2 - 2 * PAD, 32); else ctx.rect(PAD, PAD, W - 2 * PAD, H2 - 2 * PAD);
    ctx.fill(); ctx.stroke();
    let y = PAD + CARD;
    if (mark) {
      const t = document.createElement("canvas"); t.width = markW; t.height = markH;
      const tc = t.getContext("2d");
      tc.drawImage(mark, 0, 0, markW, markH);
      tc.globalCompositeOperation = "source-in"; tc.fillStyle = cssVar("--accent") || "#9f5135"; tc.fillRect(0, 0, markW, markH);
      ctx.drawImage(t, (W - markW) / 2, y);
      y += markH + 40;
    }
    ctx.fillStyle = cssVar("--ink") || "#333"; ctx.font = FS + "px " + sans; ctx.textBaseline = "top";
    lines.forEach((l, i) => { ctx.font = (i === 0 ? "600 " : "") + FS + "px " + sans; ctx.fillText(l, PAD + CARD, y); y += LH; });
    return new Promise((res) => c.toBlob(res, "image/png"));
  }
  async function prepareReceiptPng(s) {
    receiptPng = null;
    const blob = await drawReceipt(s);
    if (blob) receiptPng = { id: s.id, key: pngKey(s), file: new File([blob], D.business.short_name.toLowerCase() + "-receipt-" + s.id + ".png", { type: "image/png" }) };
  }
  // Copies the receipt image so it can be pasted into the chat that WhatsApp or email opens next.
  function copyImage(id) {
    if (!pngReady(id)) return false;
    try {
      if (!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write)) return false;
      navigator.clipboard.write([new ClipboardItem({ "image/png": receiptPng.file })]).catch(() => {});
      return true;
    } catch (e) { return false; }
  }
  // Save or share the image through the share sheet (Save Image puts it in Photos).
  async function saveImage(id) {
    const s = findSale(id);
    if (!s) return;
    if (!pngReady(id)) { toast("Preparing the receipt image. Tap again in a moment."); prepareReceiptPng(s); return; }
    const file = receiptPng.file;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (e) {
        if (e.name !== "AbortError") toast("Share failed: " + e.message);
        return;
      }
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    if (!s.receipt.sent) await guard(() => H.markSent(id, "image"));
    render();
  }

  function renderReceipt() {
    const s = findSale(currentSale);
    if (!s) { go("pick"); return; }
    $("receipt-id").textContent = s.id + "  ·  " + money(s.total) + "  ·  " + cap(s.payment);
    $("receipt-text").textContent = receiptText(s, false);
    const hasPhone = !!bOf(s).phone;
    $("send-wa").className = "btn" + (bOf(s).email && !hasPhone ? "" : " primary");
    $("send-email").className = "btn" + (bOf(s).email && !hasPhone ? " primary" : "");
    $("send-wa").textContent = s.receipt.sent && s.receipt.channel === "whatsapp" ? "Sent by WhatsApp. Send again" : "Send by WhatsApp" + (hasPhone ? "" : " (pick contact)");
    $("send-email").textContent = s.receipt.sent && s.receipt.channel === "email" ? "Sent by email. Send again" : "Send by email";
    $("send-image").textContent = "Save or share receipt image";
    if (!pngReady(s.id)) prepareReceiptPng(s);
    $("send-skip").textContent = s.receipt.sent ? "New sale" : "Skip receipt, new sale";
    $("undo-sale").hidden = s.receipt.sent;
  }

  $("send-wa").addEventListener("click", () => send(currentSale, "whatsapp"));
  $("send-email").addEventListener("click", () => send(currentSale, "email"));
  $("send-image").addEventListener("click", () => saveImage(currentSale));
  $("send-skip").addEventListener("click", () => { currentSale = null; go("pick"); });
  $("undo-sale").addEventListener("click", async () => {
    const s = findSale(currentSale);
    if (!s) return;
    if (!(await guard(() => H.undoSale(s.id).then(() => true)))) return;
    extras = {};
    prices = {};
    cart = [];
    for (const l of s.lines) {
      if (!H.isCustomSerial(l.serial)) {
        cart.push(l.serial);
        if (Number(l.list_price) > Number(l.price)) prices[l.serial] = Number(l.price);
        continue;
      }
      const key = "custom:" + (++extraSeq);
      let photo = null;
      const f = l.photo && S.files.get(l.photo);
      if (f) photo = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(f.blob); });
      extras[key] = { serial: key, name: l.description, price: Number(l.price), type: CC.code, photo };
      cart.push(key);
    }
    editing = null;
    payment = s.payment;
    $("buyer-name").value = bOf(s).name || "";
    $("buyer-contact").value = bOf(s).phone || bOf(s).email || "";
    $("buyer-ig").value = bOf(s).instagram || "";
    currentSale = null;
    go("buyer");
    toast("Sale undone. Pieces are back in the cart.");
  });

  // ---------- sales: CSV in the older format (still useful for a quick look) ----------
  const CSV_COLS = ["receipt_id", "date", "time", "serial", "description", "price_" + CUR.toLowerCase(), "list_price_" + CUR.toLowerCase(), "location", "event",
    "customer_name", "customer_contact", "customer_instagram", "payment_method", "receipt_channel", "receipt_sent", "photo"];
  const csvCell = (v) => { const s = String(v == null ? "" : v); return /[",\r\n]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s; };
  function buildCsv() {
    const rows = [CSV_COLS.join(",")];
    live().forEach((s) => liveLines(s).forEach((l) => {
      rows.push([s.id, s.date, s.time, l.serial, l.description, l.price, l.list_price == null ? l.price : l.list_price, locName(s.location), s.event, bOf(s).name, bOf(s).phone || bOf(s).email, bOf(s).instagram || "", s.payment,
        s.receipt.channel, s.receipt.sent ? "Y" : "N", l.photo ? l.serial + ".jpg" : ""].map(csvCell).join(","));
    }));
    return rows.join("\r\n") + "\r\n";
  }
  async function exportCsv() {
    if (!live().length) { toast("No sales to export yet."); return; }
    const now = new Date();
    const name = D.business.short_name.toLowerCase() + "-sales-" + isoDate(now) + "-" + hhmm(now).replace(":", "") + ".csv";
    const file = new File([buildCsv()], name, { type: "text/csv" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); } catch (e) { if (e.name !== "AbortError") toast("Share failed: " + e.message); }
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast("Downloaded " + name);
  }

  // ---------- backup and files from the workspace ----------
  let preparedBackup = null;   // { id, rev, file } ready to share on the next tap
  let pendingFile = null;      // a read restore file waiting for confirmation
  async function backupTap() {
    if (!preparedBackup || preparedBackup.rev !== H.rev) {
      $("backup-btn").disabled = true;
      $("backup-btn").textContent = "Preparing backup...";
      preparedBackup = await H.buildBackup();
      $("backup-btn").disabled = false;
      render();
      toast("Backup ready (" + Math.max(1, Math.round(preparedBackup.file.size / 1e5) / 10) + " MB). Tap Save backup file.");
      return;
    }
    const b = preparedBackup;
    if (navigator.canShare && navigator.canShare({ files: [b.file] })) {
      try { await navigator.share({ files: [b.file], title: b.file.name }); } catch (e) { if (e.name !== "AbortError") toast("Share failed: " + e.message); return; }
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b.file); a.download = b.file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    if (!(await guard(() => H.markBackedUp(b)))) return;
    preparedBackup = null;
    render();
    toast("Backed up. Keep the file safe and send it to whoever keeps your records.");
  }
  const closeBtn = "<button type=\"button\" class=\"x result-close\" data-close-result=\"1\" aria-label=\"Dismiss\">&times;</button>";
  $("file-result").addEventListener("click", (e) => { if (e.target.closest("[data-close-result]")) $("file-result").hidden = true; });
  async function openFile(file) {
    const box = $("file-result");
    box.hidden = false;
    box.className = "file-result";
    box.innerHTML = "<p>Reading " + esc(file.name) + "...</p>";
    let p;
    try { p = await H.readFile(file); } catch (e) { p = { error: ["The file could not be read (" + e.message + ")."] }; }
    if (p.error) {
      box.className = "file-result bad";
      box.innerHTML = closeBtn + "<p><strong>Nothing was changed.</strong> " + esc(file.name) + " was not taken in:</p><ul>" + p.error.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>";
      return;
    }
    if (p.already) {
      box.innerHTML = closeBtn + "<p><strong>Already taken in</strong> on " + esc(human(p.already.applied_at.slice(0, 10))) + ". Nothing changed.</p>";
      return;
    }
    if (p.kind === "restore") {
      pendingFile = p;
      box.className = "file-result warn";
      box.innerHTML = closeBtn + "<p><strong>Restore replaces everything on this phone</strong> with the backup made " + esc(human(p.summary.made.slice(0, 10))) + ": " +
        p.summary.sales + " sales, " + p.summary.pieces + " pieces, " + p.summary.customers + " customers. Anything done on this phone since that backup is lost.</p>" +
        "<button type=\"button\" class=\"btn danger\" id=\"restore-yes\">Replace everything</button><button type=\"button\" class=\"link\" id=\"restore-no\">Cancel</button>";
      $("restore-yes").onclick = async () => {
        const r = await guard(() => H.apply(pendingFile));
        pendingFile = null;
        if (!r) return;
        box.className = "file-result";
        box.innerHTML = closeBtn + "<p><strong>Restored:</strong> " + r.sales + " sales, " + r.pieces + " pieces.</p>";
        render();
      };
      $("restore-no").onclick = () => { pendingFile = null; box.hidden = true; };
      return;
    }
    const r = await guard(() => H.apply(p));
    if (!r) return;
    const parts = Object.entries(r.counts).filter(([c]) => c !== "files").map(([c, n]) => n + " " + c.replace("_", " "));
    box.innerHTML = closeBtn + "<p><strong>" + (p.kind === "seed" ? "Starting file taken in." : "Update taken in.") + "</strong> " + esc(parts.join(", ") || "No changes") + ".</p>" +
      (r.newPieces.length ? "<p>New pieces (write these on their tags):</p><ul>" + r.newPieces.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : "") +
      (r.skipped.length ? "<p class=\"note-p\">Kept as they are on this phone: " + r.skipped.length + " records.</p>" : "");
    render();
  }

  // ---------- sales screen ----------
  // ---------- range: which sales the totals, details and list show ----------
  let range = "all";             // all, today, yesterday, week, month, lastmonth, custom, or market:<event name>
  let rangeFrom = "", rangeTo = "";
  function markets() {
    const by = new Map();
    live().forEach((s) => {
      const ev = (s.event || "").trim();
      if (!ev) return;
      const x = by.get(ev) || { event: ev, first: s.date, last: s.date, n: 0 };
      if (s.date < x.first) x.first = s.date;
      if (s.date > x.last) x.last = s.date;
      x.n++;
      by.set(ev, x);
    });
    return Array.from(by.values()).sort((a, b) => (a.last < b.last ? 1 : -1));
  }
  function daysLabel(a, b) {
    if (a === b) return human(a);
    const [ya, ma, da] = a.split("-").map(Number), [yb, mb, db] = b.split("-").map(Number);
    return ya === yb && ma === mb ? da + " to " + db + " " + MONTHS[mb - 1] + " " + yb : human(a) + " to " + human(b);
  }
  function rangeTest() {
    const t = today();
    const month = t.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const last = isoDate(new Date(y, m - 2, 1)).slice(0, 7);
    if (range.startsWith("market:")) { const ev = range.slice(7); return (s) => (s.event || "").trim() === ev; }
    return {
      all: () => true, today: (s) => s.date === t, yesterday: (s) => s.date === shiftDay(t, -1),
      week: (s) => s.date >= shiftDay(t, -6) && s.date <= t, month: (s) => s.date.slice(0, 7) === month, lastmonth: (s) => s.date.slice(0, 7) === last,
      custom: (s) => (!rangeFrom || s.date >= rangeFrom) && (!rangeTo || s.date <= rangeTo),
    }[range] || (() => true);
  }
  function rangeLabel() {
    if (range.startsWith("market:")) { const mk = markets().find((x) => x.event === range.slice(7)); return range.slice(7) + (mk ? " (" + daysLabel(mk.first, mk.last) + ")" : ""); }
    if (range === "custom") return rangeFrom || rangeTo ? (rangeFrom ? human(rangeFrom) : "Start") + " to " + (rangeTo ? human(rangeTo) : "today") : "Chosen dates";
    return { all: "All time", today: "Today", yesterday: "Yesterday", week: "Last 7 days", month: "This month", lastmonth: "Last month" }[range];
  }
  function renderRange() {
    const st = settings();
    const mk = markets();
    if (range.startsWith("market:") && !mk.some((x) => "market:" + x.event === range)) range = "all";
    const test = rangeTest();
    const inRange = live().filter(test);
    const paid = inRange.filter((s) => !(GIFT && s.payment === GIFT));
    const sum = (arr) => arr.reduce((tt, s) => tt + Number(s.total), 0);
    // Gifts in the range (tracker 57): lines given at 0 at the till, and pieces settled as Gifted (stock checks); worth their tag price.
    const gifts = [];
    if (GIFT) {
      inRange.forEach((s) => liveLines(s).forEach((l) => { if (isGiftLine(l)) gifts.push(Number(l.list_price != null ? l.list_price : (S.pieces.get(l.serial) || {}).price || 0)); }));
      if (!range.startsWith("market:")) S.movements.forEach((m) => { if (m.kind === "gifted" && !m.voided && test({ date: m.date, event: "" })) gifts.push(Number((S.pieces.get(m.serial) || {}).price || 0)); });
    }
    const opt = (v, label) => "<option value=\"" + esc(v) + "\"" + (v === range ? " selected" : "") + ">" + esc(label) + "</option>";
    $("sales-heading").className = "big";
    $("sales-heading").innerHTML =
      "<label class=\"range-pick\"><span>Show</span><select id=\"range-select\" aria-label=\"Which sales to show\">" +
      "<optgroup label=\"Dates\">" + opt("all", "All time") + opt("today", "Today") + opt("yesterday", "Yesterday") + opt("week", "Last 7 days") + opt("month", "This month") + opt("lastmonth", "Last month") + opt("custom", "Choose dates...") + "</optgroup>" +
      (mk.length ? "<optgroup label=\"Markets\">" + mk.map((x) => opt("market:" + x.event, x.event + " · " + daysLabel(x.first, x.last) + (x.event === st.event ? " (now)" : ""))).join("") + "</optgroup>" : "") +
      "</select></label>" +
      (range === "custom" ? "<div class=\"range-dates\"><label>From<input type=\"date\" id=\"range-from\" value=\"" + esc(rangeFrom) + "\"></label><label>To<input type=\"date\" id=\"range-to\" value=\"" + esc(rangeTo) + "\"></label></div>" : "") +
      "<div class=\"range-title\">" + esc(rangeLabel()) + ": " + paid.length + " sale" + (paid.length === 1 ? "" : "s") + ", " + esc(money(sum(inRange))) + "</div>" +
      "<div class=\"totals\">" + D.app.payment_methods.map((m) => { const by = inRange.filter((s) => s.payment === m); return "<div>" + esc(cap(m)) + " (" + by.length + ")<b>" + esc(money(sum(by))) + "</b></div>"; }).join("") +
        (gifts.length ? "<div class=\"gifts\">Gifts (" + gifts.length + ")<b>" + esc(money(gifts.reduce((a, b) => a + b, 0))) + "</b><small>tag price, given at 0</small></div>" : "") + "</div>";
    // the detail: every piece sold and every buyer in the range
    const lines = [];
    inRange.forEach((s) => liveLines(s).forEach((l) => lines.push({ s, l })));
    const buyers = new Map();
    inRange.forEach((s) => {
      const k = s.customer_id || "name:" + (buyerName(s) || "No name");
      const b = buyers.get(k) || { name: star(buyerName(s), s.customer_id) || "No name", n: 0, total: 0, contact: bOf(s).phone || bOf(s).email || "" };
      b.n += liveLines(s).length; b.total += Number(s.total);
      buyers.set(k, b);
    });
    const avg = paid.length ? sum(paid) / paid.length : 0;
    $("range-profit").innerHTML = profitBox(test);
    $("range-detail").innerHTML = (inRange.length ?
      "<p class=\"range-avg\">" + lines.length + " piece" + (lines.length === 1 ? "" : "s") + " · " + buyers.size + " buyer" + (buyers.size === 1 ? "" : "s") + " · average sale " + esc(money(Math.round(avg))) + "</p>" +
      "<details class=\"range-box\"><summary>Pieces sold (" + lines.length + ")</summary><ul>" + lines.map(({ s, l }) =>
        "<li data-info=\"" + esc(S.pieces.has(l.serial) ? l.serial : "") + "\"><b>" + esc(l.serial) + "</b> " + esc(l.description) + " · " + (isGiftLine(l) ? "Gift (tag " + esc(money(l.list_price != null ? l.list_price : 0)) + ")" : esc(money(l.price)) + (Number(l.list_price) > Number(l.price) ? " (was " + esc(money(l.list_price)) + ")" : "")) +
        "<small>" + esc(human(s.date)) + " · " + esc(star(buyerName(s), s.customer_id) || "No name") + " · " + esc(cap(s.payment)) + "</small></li>").join("") + "</ul></details>" +
      "<details class=\"range-box\"><summary>Buyers (" + buyers.size + ")</summary><ul>" + Array.from(buyers.values()).sort((a, b) => b.total - a.total).map((b) =>
        "<li><b>" + esc(b.name) + "</b> · " + b.n + " piece" + (b.n === 1 ? "" : "s") + ", " + esc(money(b.total)) + (b.contact ? "<small>" + esc(b.contact) + "</small>" : "") + "</li>").join("") + "</ul></details>"
      : "");
    return test;
  }
  $("sales-heading").addEventListener("change", (e) => {
    if (e.target.id === "range-select") { range = e.target.value; render(); }
    if (e.target.id === "range-from") { rangeFrom = e.target.value; render(); }
    if (e.target.id === "range-to") { rangeTo = e.target.value; render(); }
  });
  $("range-detail").addEventListener("click", (e) => { const li = e.target.closest("[data-info]"); if (li && li.dataset.info) showInfo(li.dataset.info); });

  let receiptsOpen = false;
  // More (v1.9): backup, files, costs, market settings and app information, lifted off the Sales page.
  function renderMore() {
    const n = notBackedUp();
    const o = othersSince();
    const b = lastBackup();
    const days = b ? Math.floor((Date.now() - new Date(b.at).getTime()) / 864e5) : null;
    const due = (n > 0 || o > 0) && (!b || days >= 7 || sales().some((s) => s.rev > b.rev && s.date === today()));
    const card = $("export-card");
    card.className = "export-card" + (due ? " due" : "");
    const ready = preparedBackup && preparedBackup.rev === H.rev;
    card.innerHTML =
      "<p><strong>" + (b ? "Last backup " + human(b.at.slice(0, 10)) + ", " + b.at.slice(11, 16) + (n || o ? ". " + [n ? n + " sale" + (n === 1 ? "" : "s") : "", o ? o + " other change" + (o === 1 ? "" : "s") : ""].filter(Boolean).join(" and ") + " since" : ". Nothing new since") : "No backup yet") + "</strong></p>" +
      "<button type=\"button\" class=\"btn primary\" id=\"backup-btn\">" + (ready ? "Save backup file" : "Back up") + "</button>" +
      "<small>Back up after every market day and send the file to whoever keeps your records. It holds everything on this phone and can bring it all back on a new one.</small>" +
      "<button type=\"button\" class=\"btn\" id=\"open-btn\">Open a file from the workspace</button>" +
      "<small><button type=\"button\" class=\"link\" id=\"csv-btn\" style=\"display:inline;margin:0;min-height:0\">Export sales CSV</button> &middot; <span id=\"offline-ready\"></span></small>";
    $("backup-btn").onclick = backupTap;
    $("open-btn").onclick = () => $("open-file").click();
    $("csv-btn").onclick = exportCsv;
    $("costs-link").hidden = !(featOn("costs") || featOn("time_log"));
    // The link names only what is switched on (white label): Costs, Time, or Costs and time.
    $("costs-link").innerHTML = (featOn("costs") && featOn("time_log") ? "Costs and time<small>log a cost or your hours; this month's costs by category</small>"
      : featOn("costs") ? "Costs<small>log a cost; this month " + money(sumOf(liveCosts().filter((c) => c.date.slice(0, 7) === today().slice(0, 7)), "amount")) + "</small>" : "Time<small>log your hours</small>");
    $("more-costs-heading").hidden = $("costs-link").hidden;
    $("more-costs-heading").textContent = featOn("costs") && featOn("time_log") ? "Costs and time" : featOn("costs") ? "Costs" : "Time";
    checkOffline();
    const st = settings();
    $("set-event").value = st.event || "";
    const markets = locs().filter((l) => l.kind === "market");
    $("set-location").innerHTML = markets.map((l) => "<option value=\"" + esc(l.code) + "\"" + (l.code === (st.location || D.bootstrap.default_location) ? " selected" : "") + ">" + esc(l.name) + "</option>").join("");
    $("about").innerHTML = "<span class=\"logo-mark\" aria-hidden=\"true\"></span><br>" + esc(D.app.app_name || "") + (D.app.version ? " v" + esc(D.app.version) : "") + " &middot; build __VERSION__ &middot; " +
      S.pieces.size + " pieces, " + S.customers.size + " customers &middot; data rev " + H.rev + "<br>" + esc(D.provider_credit);
  }

  // Sales (v1.9): only selling. Range, totals, profit, receipts, pieces sold, buyers; customers one tap away.
  function renderSales() {
    // Totals, details and the list follow the range picked at the top (all time by default).
    const test = renderRange();
    const list = sales().filter(test).reverse();
    let lastDate = "";
    const receiptsHtml = list.map((s) => {
      let head = "";
      if (s.date !== lastDate) { lastDate = s.date; head = "<p class=\"sale-meta\" style=\"margin:18px 0 0;font-weight:600\">" + esc(human(s.date, true)) + "</p>"; }
      const label = s.receipt.sent ? "Receipt sent" + (s.receipt.channel ? " by " + (s.receipt.channel === "whatsapp" ? "WhatsApp" : s.receipt.channel) : "") : "Receipt not sent";
      const status = s.voided ? "<span class=\"pill void\">Voided</span>"
        : "<button type=\"button\" class=\"pill " + (s.receipt.sent ? "sent" : "unsent") + "\" data-act=\"receipt-status\" data-id=\"" + esc(s.id) + "\" aria-label=\"" + esc(label) + ". Tap to change\">" + esc(label) + " &#9662;</button>";
      const btns = s.voided ? "" :
        "<button type=\"button\" class=\"mini\" data-act=\"resend\" data-id=\"" + esc(s.id) + "\">" + (s.receipt.sent ? "Resend receipt" : "Send receipt") + "</button>" +
        "<button type=\"button\" class=\"mini danger\" data-act=\"void\" data-id=\"" + esc(s.id) + "\">Void sale</button>";
      const many = !s.voided && liveLines(s).length > 1;
      const pieces = "<ul class=\"sale-items\">" + s.lines.map((l) =>
        "<li class=\"" + (l.voided ? "void" : "") + "\"><span>" + esc(l.serial) + (S.pieces.has(l.serial) ? "" : " " + esc(l.description)) + " &middot; " + esc(money(l.price)) + (Number(l.list_price) > Number(l.price) ? " (was " + esc(money(l.list_price)) + ")" : "") + (l.voided ? " &middot; voided" : "") + "</span>" +
        (many && !l.voided ? "<button type=\"button\" class=\"mini danger\" data-act=\"void-piece\" data-id=\"" + esc(s.id) + "\" data-line=\"" + esc(l.id) + "\" data-serial=\"" + esc(l.serial) + "\">Void piece</button>" : "") +
        "</li>").join("") + "</ul>";
      const who = bOf(s).name || (s.customer_id && S.customers.get(s.customer_id) && S.customers.get(s.customer_id).name) || "No name";
      const contact = bOf(s).phone || bOf(s).email;
      return head + "<div class=\"sale" + (s.voided ? " void" : "") + "\"><div class=\"sale-head\"><b>" + esc(s.id) + "</b><b>" + esc(money(s.total)) + "</b></div>" +
        "<div class=\"sale-meta\">" + esc(s.time) + " &middot; " + esc(cap(s.payment)) + " &middot; " + esc(who) + (contact ? " &middot; " + esc(contact) : "") + (bOf(s).instagram ? " &middot; @" + esc(bOf(s).instagram) : "") + "</div>" +
        (s.event ? "<div class=\"sale-meta\">" + esc(s.event) + "</div>" : "") + pieces +
        "<div class=\"sale-status\">" + status + btns + "</div></div>";
    }).join("");
    // Receipts sit in their own box (tracker 32), closed by default like Pieces sold and Buyers; it stays open once opened.
    $("sales-list").innerHTML = list.length ?
      "<details class=\"range-box receipts-box\" id=\"receipts-box\"" + (receiptsOpen ? " open" : "") + "><summary>Receipts (" + list.length + ")</summary><div class=\"receipts-inner\">" + receiptsHtml + "</div></details>"
      : "<p class=\"empty\">" + (S.sales.size ? "No sales in " + esc(rangeLabel()) + "." : "No sales yet. Tap pieces on the first screen to start one.") + "</p>";
    if ($("receipts-box")) $("receipts-box").addEventListener("toggle", (e) => { receiptsOpen = e.target.open; });

  }
  // Sold pieces and the archive, at the foot of the Stock page (v1.9; was on the Sales page).
  function renderArchiveCard() {
    $("stock-archive").hidden = stockMode !== "home";
    const sold = soldOnToday();
    const toArchive = sold.filter((x) => !isArchived(x));
    const inArchive = offShelf();
    $("archive-card").innerHTML =
      "<p>" + (toArchive.length ? toArchive.length + " sold piece" + (toArchive.length === 1 ? " is" : "s are") + " still on the grid." : "No sold pieces on the grid.") + "</p>" +
      (toArchive.length ? "<button type=\"button\" class=\"btn\" id=\"archive-btn\">Archive sold pieces</button>" : "") +
      "<button type=\"button\" class=\"link\" data-go=\"archive\">Open archive (" + inArchive.length + ")</button>";
    if (toArchive.length) $("archive-btn").onclick = async () => {
      if (!(await guard(() => H.setSettings({ archived: (settings().archived || []).concat(toArchive) })))) return;
      render();
      toast("Archived " + toArchive.length + " sold piece" + (toArchive.length === 1 ? "" : "s") + ".");
    };

  }
  // Pieces sold on this phone today that are still shown on the grid (the archive hides them).
  function soldOnToday() {
    const t = today();
    return Array.from(S.pieces.keys()).filter((serial) => { const m = H.soldInfo(serial); return m && m.source && m.source.type === "sale" && m.date === t; });
  }

  $("open-file").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) openFile(f); });
  $("sales-list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const s = findSale(b.dataset.id);
    if (b.dataset.act === "void") {
      if (!confirm("Void " + s.id + " (" + money(s.total) + ")? Its pieces become available again.")) return;
      if (!(await guard(() => H.voidSale(s.id)))) return;
      render();
      toast(s.id + " voided.");
    } else if (b.dataset.act === "void-piece") {
      const line = s.lines.find((l) => l.id === b.dataset.line && !l.voided);
      if (!line || !confirm("Void " + line.serial + " (" + money(line.price) + ") on " + s.id + "? The rest of the sale stays. The piece becomes available again.")) return;
      if (!(await guard(() => H.voidLine(s.id, line.id)))) return;
      render();
      toast(line.serial + " voided. " + s.id + " is now " + money(findSale(s.id).total) + ".");
    } else if (b.dataset.act === "resend") {
      openSendMenu(s.id);
    } else if (b.dataset.act === "receipt-status") {
      openStatusMenu(s.id);
    }
  });
  // ---------- archive: every piece no longer on sale, with what happened to it ----------
  // Pieces off the shelf: sold (here or in a shop), gifted, damaged, split, retired, or placed in a shop.
  function offShelf() {
    const t = today();
    return Array.from(S.pieces.values()).filter((p) => {
      if (H.available(p.serial)) return false;
      const m = H.soldInfo(p.serial);
      const soldToday = m && m.source && m.source.type === "sale" && m.date === t;
      return !soldToday || isArchived(p.serial);   // today's sales stay on the grid until archived
    }).map((p) => ({ p, out: outcome(p.serial) })).sort((a, b) => (a.out.date < b.out.date ? 1 : a.out.date > b.out.date ? -1 : 0));
  }
  const KIND_WORD = { made: "Made", to_store: "Placed", sold: "Sold", returned: "Returned", gifted: "Gifted", damaged: "Damaged" };
  function saleOf(m) { return m && m.source && m.source.type === "sale" ? S.sales.get(m.source.line.split("#")[0]) : null; }
  // On screens (not on receipts), anyone who has received a gift has an * after their name (v1.13, tracker 70).
  const star = (name, cid) => (name && cid && H.giftedTo(cid) ? name + "*" : name);
  function buyerName(s) { const c = s.customer_id && S.customers.get(s.customer_id); return (s.buyer && bOf(s).name) || (c && c.name) || ""; }
  // One line saying where a piece is or what happened to it, plus the date for sorting.
  function outcome(serial) {
    const p = S.pieces.get(serial);
    const m = H.latest(serial);
    if (!m) return { date: p.date_created, text: p.status === "active" ? "At the Studio" : cap(p.status) };
    const when = m.date_precision === "month" ? MONTHS[Number(m.date.slice(5, 7)) - 1] + " " + m.date.slice(0, 4) : human(m.date);
    let text;
    if (m.kind === "sold") {
      const s = saleOf(m);
      if (s && GIFT && Number(m.price) === 0) text = "Gifted " + when + (buyerName(s) ? " to " + star(buyerName(s), s.customer_id) : "") + (s.event ? " · " + s.event : "");
      else if (s) text = "Sold " + when + (buyerName(s) ? " to " + star(buyerName(s), s.customer_id) : "") + ", " + money(m.price) + (s.event ? " · " + s.event : "");
      else if (m.source && m.source.type === "store_report") { const sr = S.store_reports.get(m.source.id); text = "Sold at " + locName(m.location) + ", " + when + " report" + (sr && sr.report_date ? " (dated " + human(sr.report_date) + ")" : "") + ", " + money(m.price); }
      else text = "Sold " + when + " at " + locName(m.location) + (m.price != null ? ", " + money(m.price) : "");
    } else if (m.kind === "to_store") text = "At " + locName(m.location) + " since " + when;
    else text = (KIND_WORD[m.kind] || cap(m.kind)) + " " + when + " · " + locName(m.location);
    if (p.status === "split") text = "Set split · " + text;
    return { date: m.date, text };
  }
  function renderArchive() {
    const rows = offShelf();
    const t = today();
    $("archive-list").innerHTML = rows.length ? rows.map(({ p, out }) => {
      const src = H.fileUrl(p.photo);
      const m = H.soldInfo(p.serial);
      const canShow = isArchived(p.serial) && m && m.source && m.source.type === "sale" && m.date === t;
      return "<li data-info=\"" + esc(p.serial) + "\">" + (src ? "<img src=\"" + esc(src) + "\" alt=\"\">" : "<span class=\"wp-thumb\" aria-hidden=\"true\">" + esc(p.type) + "</span>") +
        "<div class=\"what\"><small>" + esc(p.serial) + "</small><span>" + esc(out.text) + "</span></div>" +
        (canShow ? "<button type=\"button\" class=\"mini\" data-restore=\"" + esc(p.serial) + "\">Show on grid</button>" : "") + "</li>";
    }).join("") : "<li class=\"empty\">No pieces sold or placed yet.</li>";
  }
  // Details sheet: everything the phone knows about a piece (opened by holding a tile or tapping an archive row).
  function showInfo(serial) {
    const p = S.pieces.get(serial);
    if (!p) return;
    const src = H.fileUrl(p.photo);
    const out = outcome(serial);
    const rows = [];
    const row = (k, v) => { if (v !== null && v !== undefined && v !== "") rows.push("<dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd>"); };
    const m = H.latest(serial);
    const s = saleOf(m && m.kind === "sold" ? m : null);
    if (s) {
      const c = s.customer_id && S.customers.get(s.customer_id);
      const line = s.lines.find((l) => l.serial === serial && !l.voided) || {};
      row("Receipt", s.id + " · " + human(s.date) + ", " + s.time);
      row("Price", isGiftLine(line) ? "Gift (tag price " + money(line.list_price != null ? line.list_price : p.price) + ")" : money(line.price) + (Number(line.list_price) > Number(line.price) ? " (was " + money(line.list_price) + ")" : ""));
      row(isGiftLine(line) ? "Given to" : "Buyer", star(buyerName(s), s.customer_id) || "No name taken");
      row("Phone", bOf(s).phone || (c && c.phone));
      row("Email", bOf(s).email || (c && c.email));
      row("Instagram", (bOf(s).instagram || (c && c.instagram)) ? "@" + (bOf(s).instagram || c.instagram) : "");
      row("Customer", c ? c.id : "");
      row("Paid by", cap(s.payment));
      row("Where", locName(s.location) + (s.event ? " · " + s.event : ""));
      row("Receipt sent", s.receipt.sent ? "Yes" + (s.receipt.channel ? ", by " + (s.receipt.channel === "whatsapp" ? "WhatsApp" : s.receipt.channel) : "") : "No");
      row("Notes", s.notes === "Moved from app v1.1 storage" ? "" : s.notes);
    } else if (m && m.kind === "sold" && m.source && m.source.type === "store_report") {
      const r = S.store_reports.get(m.source.id);
      row("Store report", m.source.id + " (revision " + m.source.report_rev + "), line " + m.source.line);
      row("Price", money(m.price));
      row("Report notes", r && r.notes);
    }
    row("List price", money(p.price));
    row("Made", human(p.date_created));
    row("Materials", p.materials);
    row("Collection", p.collection);
    row("Set pieces", p.components);
    row("Notes", p.notes);
    const at = H.whereIs(serial);
    if (at) row("Now at", locName(at));
    const hist = H.movementsOf(serial).map((x) => "<li class=\"" + (x.voided ? "void" : "") + "\">" + esc(x.date_precision === "month" ? x.date.slice(0, 7) : human(x.date)) + " · " +
      esc(KIND_WORD[x.kind] || x.kind) + " · " + esc(locName(x.location)) + (x.price != null ? " · " + esc(money(x.price)) : "") + (x.voided ? " · voided" : "") + "</li>").join("");
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      (src ? "<img class=\"info-photo\" src=\"" + esc(src) + "\" alt=\"\">" : "") +
      "<p class=\"info-serial\">" + esc(p.serial) + "</p><h3>" + esc(p.name) + "</h3><p class=\"info-out\">" + esc(out.text) + "</p>" +
      "<dl class=\"info-dl\">" + rows.join("") + "</dl>" +
      (s && s.customer_id && S.customers.has(s.customer_id) ? "<button type=\"button\" class=\"btn\" id=\"open-cust\">Open customer " + esc(s.customer_id) + "</button>" : "") +
      "<button type=\"button\" class=\"btn\" id=\"edit-piece\">Edit details</button>" +
      (src ? "<button type=\"button\" class=\"btn\" id=\"share-stamped\" disabled>Preparing photo with stamp...</button>" : "") +
      (hist ? "<p class=\"info-h\">History</p><ul class=\"info-hist\">" + hist + "</ul>" : "");
    $("info").hidden = false;
    $("edit-piece").onclick = () => editPiece(serial);
    if ($("open-cust")) $("open-cust").onclick = () => showCustomer(s.customer_id);
    if (src) stampedFile(p).then((f) => {
      const b = $("share-stamped");
      if (!b || $("info").hidden) return;
      b.disabled = false; b.textContent = "Share photo with stamp";
      b.onclick = () => shareFile(f, "Photo of " + p.serial);
    });
  }
  // Receipt status by hand: for a send that failed, or a receipt that went another way (Instagram, in person).
  function openStatusMenu(id) {
    const s = findSale(id);
    const cur = s.receipt.sent ? (s.receipt.channel || "other") : "none";
    const opt = (v, label) => "<button type=\"button\" class=\"btn" + (v === cur ? " primary" : "") + "\" data-status=\"" + v + "\">" + esc(label) + "</button>";
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      "<p class=\"info-serial\">" + esc(s.id) + " · " + esc(money(s.total)) + "</p><h3>Receipt status</h3>" +
      "<p class=\"note-p\">The app marks a receipt sent when WhatsApp or email opens; it cannot see if the message actually went. Set what really happened.</p>" +
      "<div class=\"send-menu\">" + opt("none", "Not sent") + opt("whatsapp", "Sent by WhatsApp") + opt("email", "Sent by email") + opt("other", "Sent another way (Instagram, in person)") + "</div>";
    $("info").hidden = false;
    $("info-card").querySelectorAll("[data-status]").forEach((b) => {
      b.onclick = async () => {
        const v = b.dataset.status;
        if (!(await guard(() => H.setReceipt(id, v !== "none", ["whatsapp", "email"].includes(v) ? v : null)))) return;
        $("info").hidden = true; render();
        toast(id + ": " + (v === "none" ? "receipt not sent" : "receipt sent") + ".");
      };
    });
  }
  // After WhatsApp or email opens, the app asks once on return whether the receipt went through.
  let pendingSent = null;   // { id, channel }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !pendingSent) return;
    const p = pendingSent; pendingSent = null;
    setTimeout(() => toast("Did the receipt go through by " + (p.channel === "whatsapp" ? "WhatsApp" : "email") + "?", "It didn't send", async () => {
      if (!(await guard(() => H.setReceipt(p.id, false)))) return; render(); toast(p.id + ": marked not sent. Try again or send it another way.");
    }), 300);
  });

  // One menu with every way to send a receipt (Sales screen, Send or Resend receipt).
  function openSendMenu(id) {
    const s = findSale(id);
    if (!s) return;
    currentSale = id;
    const ready = pngReady(id);
    const opt = (ch, label, hint) => "<button type=\"button\" class=\"btn\" data-send=\"" + ch + "\"" + (ready ? "" : " disabled") + ">" + esc(label) + (hint ? "<small>" + esc(hint) + "</small>" : "") + "</button>";
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      "<p class=\"info-serial\">" + esc(s.id) + " · " + esc(money(s.total)) + "</p><h3>Send the receipt" + (buyerName(s) ? " to " + esc(buyerName(s)) : "") + "</h3>" +
      (ready ? "" : "<p class=\"note-p\">Preparing the receipt image...</p>") +
      "<div class=\"send-menu\">" +
      opt("whatsapp", "WhatsApp", bOf(s).phone ? "Opens " + bOf(s).phone + "; the image is copied, paste it in the chat" : "Pick the chat; the image is copied, paste it") +
      opt("email", "Email with the image", bOf(s).email ? "Pick Mail; " + bOf(s).email + " is copied for To" : "Pick Mail and type the address") +
      opt("image", "Save or share the image", "Save Image puts it in Photos") + "</div>";
    $("info").hidden = false;
    if (!ready) prepareReceiptPng(s).then(() => { if (!$("info").hidden && currentSale === id) openSendMenu(id); });
  }
  $("info").addEventListener("click", (e) => {
    const b = e.target.closest("[data-send]");
    if (!b || b.disabled) return;
    $("info").hidden = true;
    send(currentSale, b.dataset.send);
  });
  $("info").addEventListener("click", (e) => { if (e.target.id === "info" || e.target.closest("[data-close]")) $("info").hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("info").hidden = true; });
  // Hold for one second on a tile or an archive row to see its details.
  let infoTimer = null, infoHeld = false, infoStart = null;
  function bindHold(el, sel) {
    el.addEventListener("pointerdown", (e) => {
      const t = e.target.closest(sel);
      if (!t) return;
      infoHeld = false;
      infoStart = [e.clientX, e.clientY];
      clearTimeout(infoTimer);
      infoTimer = setTimeout(() => { infoHeld = true; if (navigator.vibrate) navigator.vibrate(15); showInfo(t.dataset.serial || t.dataset.info); }, 1000);
    });
    el.addEventListener("pointermove", (e) => { if (infoStart && Math.hypot(e.clientX - infoStart[0], e.clientY - infoStart[1]) > 10) clearTimeout(infoTimer); });
    ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => el.addEventListener(ev, () => clearTimeout(infoTimer)));
    el.addEventListener("contextmenu", (e) => { if (e.target.closest(sel)) e.preventDefault(); });
  }
  bindHold($("grid"), "[data-serial]");
  bindHold($("archive-list"), "[data-info]");
  $("archive-list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-restore]");
    if (!b) {
      const row = e.target.closest("[data-info]");
      if (row && !infoHeld) showInfo(row.dataset.info);
      infoHeld = false;
      return;
    }
    if (!(await guard(() => H.setSettings({ archived: (settings().archived || []).filter((x) => x !== b.dataset.restore) })))) return;
    render();
    toast(b.dataset.restore + " is back on the grid, marked sold.");
  });

  $("set-event").addEventListener("change", (e) => { guard(() => H.setSettings({ event: e.target.value.trim(), eventSetOn: today() })).then(render); });
  $("set-location").addEventListener("change", (e) => { guard(() => H.setSettings({ location: e.target.value })).then(render); });

  // ---------- status and offline readiness ----------
  async function checkOffline() {
    let ready = false;
    try {
      if ("caches" in window && navigator.serviceWorker && navigator.serviceWorker.controller) {
        for (const k of await caches.keys()) if (k.startsWith("receipt-app-") && (await (await caches.open(k)).match("index.html"))) ready = true;
      }
    } catch (e) { ready = false; }
    const el = $("offline-ready");
    if (el) el.textContent = ready ? "Offline copy ready" : "Offline copy not ready yet: open the app once with signal";
  }
  function renderStatus() {
    const n = notBackedUp() + othersSince();
    const on = navigator.onLine;
    const st = $("status");
    st.className = "status" + (on ? "" : " offline");
    $("quick-time").hidden = !featOn("time_log");
    st.innerHTML = "<span class=\"dot\" aria-hidden=\"true\"></span>" + (on ? "Online" : "Offline");
    st.title = on ? "Online" : "Offline";
    st.setAttribute("aria-label", (on ? "Online" : "Offline") + ". " + n + " changes not backed up. Opens More.");
    const badge = $("more-badge");
    badge.hidden = !n;
    badge.textContent = n;
    const b = lastBackup();
    badge.classList.toggle("due", !!n && (!b || (Date.now() - new Date(b.at).getTime()) / 864e5 >= 7 || sales().some((s) => s.rev > b.rev && s.date === today())));
  }
  $("status").addEventListener("click", () => go("more"));
  window.addEventListener("online", renderStatus);
  window.addEventListener("offline", renderStatus);

  // ---------- bottom bar ----------
  function renderBar() {
    const bar = $("bar");
    if (screen === "pick" && cart.length) {
      bar.hidden = false;
      $("bar-info").innerHTML = "<strong>" + esc(money(cartTotal())) + "</strong>" + cart.length + " piece" + (cart.length === 1 ? "" : "s");
      $("bar-btn").textContent = "Next";
      $("bar-btn").disabled = false;
    } else if (screen === "buyer") {
      bar.hidden = false;
      $("bar-info").innerHTML = "<strong>" + esc(money(cartTotal())) + "</strong>" + (payment ? payWord(payment) : "Choose payment");
      $("bar-btn").textContent = "Save sale";
      $("bar-btn").disabled = !cart.length;
    } else {
      bar.hidden = true;
    }
  }
  $("bar-btn").addEventListener("click", () => { if (screen === "pick") go("buyer"); else if (screen === "buyer") saveSale(); });
  $("save-top").addEventListener("click", saveSale);

  $("ig-note").textContent = D.app.buyer_instagram_hint || "";
  $("buyer-ig").addEventListener("input", (e) => {
    const v = e.target.value;
    if (/^@|instagram\.com/i.test(v)) e.target.value = cleanIg(v);
  });
  $("brand").setAttribute("aria-label", D.business.name);
  if (!document.documentElement.classList.contains("has-wordmark")) $("brand").textContent = D.business.name;

  // ---------- customers (v1.6): list, details with purchases, edit ----------
  let custQuery = "";
  function custStats(c) {
    let n = 0, total = 0, last = "";
    S.sales.forEach((s) => { if (!s.voided && s.customer_id === c.id) { n++; total += Number(s.total); if (s.date > last) last = s.date; } });
    return { n, total, last };
  }
  function renderCustomers() {
    const q = custQuery.trim().toLowerCase();
    const list = Array.from(S.customers.values()).filter((c) => !c.merged_into)
      .map((c) => ({ c, st: custStats(c) }))
      .filter(({ c }) => !q || [c.name, c.phone, c.email, c.instagram, c.id].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((a, b) => (a.st.last < b.st.last ? 1 : a.st.last > b.st.last ? -1 : (a.c.name || "").localeCompare(b.c.name || "")));
    $("cust-list").innerHTML = list.length ? list.map(({ c, st }) => "<li data-cust-open=\"" + esc(c.id) + "\"><span class=\"what\"><small>" + esc(c.id) + (st.last ? " · last bought " + esc(human(st.last)) : "") + (H.isLead(c.id) ? " · <b class=\"lead\">Lead</b>" : "") + "</small><span>" + esc(star(c.name, c.id) || "No name") + "</span>" +
      "<small>" + esc([c.phone, c.email, c.instagram ? "@" + c.instagram : ""].filter(Boolean).join(" · ") || "No contact") + "</small></span><strong>" + esc(money(st.total)) + "<small>" + st.n + " sale" + (st.n === 1 ? "" : "s") + "</small></strong></li>").join("")
      : "<li class=\"empty\">" + (q ? "No customer matches." : "No customers yet.") + "</li>";
    $("cust-note").hidden = !list.some(({ c }) => H.giftedTo(c.id));
  }
  $("cust-search").addEventListener("input", (e) => { custQuery = e.target.value; renderCustomers(); });
  $("cust-list").addEventListener("click", (e) => { const li = e.target.closest("[data-cust-open]"); if (li) showCustomer(li.dataset.custOpen); });
  // Add a customer by hand (v1.13, tracker 69): saved as a lead until they buy something or are given a gift.
  $("cust-add").addEventListener("click", () => {
    const f = (key, label, type, mode, ph) => "<label class=\"field\"><span>" + label + "</span><input id=\"ca-" + key + "\" type=\"" + type + "\"" + (mode ? " inputmode=\"" + mode + "\"" : "") + (ph ? " placeholder=\"" + ph + "\"" : "") + " autocomplete=\"off\"></label>";
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      "<h3>Add a customer</h3>" + f("name", "Name", "text") + f("phone", "Phone <em>optional</em>", "tel", "tel") + f("email", "Email <em>optional</em>", "email", "email") + f("instagram", "Instagram <em>optional</em>", "text", "", "@name") +
      "<label class=\"field\"><span>Notes <em>optional</em></span><textarea id=\"ca-notes\" rows=\"2\" placeholder=\"For example met at the market, likes green stones\"></textarea></label>" +
      "<p class=\"note-p\">Shown as a Lead until they buy something or are given a gift.</p><p class=\"hint\" id=\"ca-hint\" hidden></p>" +
      "<button type=\"button\" class=\"btn primary\" id=\"ca-save\">Save customer</button>";
    $("info").hidden = false;
    $("ca-name").focus();
    $("ca-save").onclick = async () => {
      const hint = $("ca-hint");
      const input = { name: $("ca-name").value, phone: $("ca-phone").value, email: $("ca-email").value.trim().toLowerCase(), instagram: cleanIg($("ca-instagram").value), notes: $("ca-notes").value };
      if (input.email && !isEmail(input.email)) { hint.textContent = "That email address needs an @."; hint.hidden = false; return; }
      let c;
      try { c = await H.addCustomer(input); } catch (e) { hint.textContent = e.message + "."; hint.hidden = false; return; }
      toast(c.name + " added as a lead.");
      render(); showCustomer(c.id);
    };
  });
  function showCustomer(id) {
    const c = S.customers.get(id);
    if (!c) return;
    const st = custStats(c);
    const rows = [];
    const row = (k, v) => { if (v) rows.push("<dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd>"); };
    row("Phone", c.phone); row("Email", c.email); row("Instagram", c.instagram ? "@" + c.instagram : ""); row("First seen", human(c.first_seen));
    row("Bought", H.isLead(c.id) ? "Nothing yet (a lead)" : st.n + " sale" + (st.n === 1 ? "" : "s") + ", " + money(st.total)); row("Tags", (c.tags || []).join(", ")); row("Notes", c.notes);
    if (H.giftedTo(c.id)) row("Gifts", "Has received a gift (the * after the name)");
    const sales = Array.from(S.sales.values()).filter((s) => s.customer_id === id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const lines = sales.map((s) => s.lines.map((l) => "<li" + (S.pieces.has(l.serial) ? " data-piece-open=\"" + esc(l.serial) + "\"" : "") + " class=\"" + (l.voided || s.voided ? "void" : "") + "\">" + esc(human(s.date)) + " · " + esc(l.serial) + " " + esc(l.description) + " · " + esc(money(l.price)) + (l.voided || s.voided ? " · voided" : "") + "</li>").join("")).join("");
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      "<p class=\"info-serial\">" + esc(c.id) + "</p><h3>" + esc(star(c.name, c.id) || "No name") + "</h3>" +
      "<dl class=\"info-dl\">" + rows.join("") + "</dl>" +
      "<button type=\"button\" class=\"btn\" id=\"cust-edit\">Edit details</button>" +
      (lines ? "<p class=\"info-h\">Purchases</p><ul class=\"info-hist\">" + lines + "</ul>" : "");
    $("info").hidden = false;
    $("cust-edit").onclick = () => editCustomer(id);
    $("info-card").querySelectorAll("[data-piece-open]").forEach((li) => { li.onclick = () => showInfo(li.dataset.pieceOpen); });
  }
  function editCustomer(id) {
    const c = S.customers.get(id);
    const f = (key, label, type, mode) => "<label class=\"field\"><span>" + label + "</span><input id=\"ce-" + key + "\" type=\"" + type + "\"" + (mode ? " inputmode=\"" + mode + "\"" : "") + " autocomplete=\"off\" value=\"" + esc(c[key] || "") + "\"></label>";
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      "<p class=\"info-serial\">" + esc(c.id) + "</p><h3>Edit customer</h3>" +
      f("name", "Name", "text") + f("phone", "Phone", "tel", "tel") + f("email", "Email", "email", "email") + f("instagram", "Instagram", "text") +
      "<label class=\"field\"><span>Notes</span><textarea id=\"ce-notes\" rows=\"3\">" + esc(c.notes || "") + "</textarea></label>" +
      "<p class=\"note-p\">Receipts and resends use these details from now on. What was typed at each sale stays on that sale.</p>" +
      "<button type=\"button\" class=\"btn primary\" id=\"ce-save\">Save</button><button type=\"button\" class=\"link\" id=\"ce-cancel\">Cancel</button>";
    $("ce-cancel").onclick = () => showCustomer(id);
    $("ce-save").onclick = async () => {
      const patch = { name: $("ce-name").value.trim(), phone: $("ce-phone").value.trim(), email: $("ce-email").value.trim().toLowerCase(), instagram: cleanIg($("ce-instagram").value), notes: $("ce-notes").value.trim() };
      if (patch.email && !isEmail(patch.email)) { toast("That email address needs an @."); return; }
      const r = await guard(() => H.updateCustomer(id, patch));
      if (!r) return;
      toast("Saved " + (r.name || r.id) + ".");
      render(); showCustomer(id);
    };
  }

  // ---------- editing a piece (v1.6) ----------
  function editPiece(serial) {
    const p = S.pieces.get(serial);
    let newPhoto = null;
    const f = (key, label, type, extra) => "<label class=\"field\"><span>" + label + "</span><input id=\"pe-" + key + "\" type=\"" + type + "\"" + (extra || "") + " value=\"" + esc(p[key] == null ? "" : p[key]) + "\"></label>";
    const draw = () => {
      const src = newPhoto || H.fileUrl(p.photo);
      $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
        "<p class=\"info-serial\">" + esc(p.serial) + "</p><h3>Edit piece</h3>" +
        f("name", "Description", "text") + f("price", "Price", "number", " inputmode=\"decimal\" min=\"0\" step=\"1\"") + f("materials", "Materials", "text") + f("collection", "Collection", "text") +
        (p.type === "ST" ? f("components", "Set pieces", "text") : "") +
        "<label class=\"field\"><span>Notes</span><textarea id=\"pe-notes\" rows=\"2\">" + esc(p.notes || "") + "</textarea></label>" +
        "<label class=\"field\"><span>Status</span><select id=\"pe-status\"><option value=\"active\"" + (p.status === "active" ? " selected" : "") + ">In stock</option><option value=\"retired\"" + (p.status === "retired" ? " selected" : "") + ">Retired (off the grid)</option>" + (p.status === "split" ? "<option value=\"split\" selected>Set split</option>" : "") + "</select></label>" +
        "<div class=\"cc-photo\">" + (src ? "<img src=\"" + esc(src) + "\" alt=\"\">" : "") + "<button type=\"button\" class=\"btn\" id=\"pe-photo-btn\">" + (newPhoto ? "Retake photo" : "Replace photo") + "</button><input id=\"pe-photo\" type=\"file\" accept=\"image/*\" hidden></div>" +
        "<p class=\"hint\" id=\"pe-hint\" hidden></p>" +
        "<button type=\"button\" class=\"btn primary\" id=\"pe-save\">Save</button><button type=\"button\" class=\"link\" id=\"pe-cancel\">Cancel</button>" +
        "<p class=\"note-p\">Sales already made keep the description and price they were sold at.</p>";
      $("pe-cancel").onclick = () => showInfo(serial);
      $("pe-photo-btn").onclick = () => $("pe-photo").click();
      $("pe-photo").onchange = (e) => {
        const file = e.target.files && e.target.files[0]; e.target.value = "";
        if (!file) return;
        const keep = Object.fromEntries(["name", "price", "materials", "collection", "notes", "status", "components"].map((k) => [k, $("pe-" + k) ? $("pe-" + k).value : null]));
        shrinkPhoto(file, 1200, 0.82).then((u) => { newPhoto = u; draw(); Object.entries(keep).forEach(([k, v]) => { if (v !== null && $("pe-" + k)) $("pe-" + k).value = v; }); }).catch(() => toast("That photo could not be read."));
      };
      $("pe-price").oninput = () => {
        const h = $("pe-hint");
        const changed = Number($("pe-price").value) !== Number(p.price);
        h.hidden = !(changed && p.photo_stamped && !newPhoto);
        h.textContent = "This photo has its old price stamped on it. Replace the photo so the stamp shows the new price.";
      };
      $("pe-save").onclick = async () => {
        const price = Number($("pe-price").value);
        if (!$("pe-name").value.trim()) { $("pe-hint").textContent = "The description cannot be empty."; $("pe-hint").hidden = false; return; }
        if (!($("pe-price").value.trim() && price >= 0)) { $("pe-hint").textContent = "Add the price."; $("pe-hint").hidden = false; return; }
        const patch = { name: $("pe-name").value.trim(), price, materials: $("pe-materials").value.trim(), collection: $("pe-collection").value.trim(), notes: $("pe-notes").value.trim(), status: $("pe-status").value };
        if ($("pe-components")) patch.components = $("pe-components").value.trim();
        const r = await guard(() => H.updatePiece(serial, patch, newPhoto));
        if (!r) return;
        toast("Saved " + serial + ".");
        render(); showInfo(serial);
      };
    };
    draw();
  }

  // ---------- sharing a file (share sheet, or a download where there is none) ----------
  async function shareFile(file, title) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return true; } catch (e) { if (e.name !== "AbortError") toast("Share failed: " + e.message); return false; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return true;
  }

  // ---------- the stamp: serial and price in the corner, as _tools/stamp_photos.py draws it ----------
  // Landscape photos are set on a 3:4 portrait frame filled with a blurred, enlarged copy of themselves.
  const stamped = new Map();   // serial + price -> File
  async function stampedFile(p) {
    const key = p.serial + "|" + p.price + "|" + p.photo;
    if (stamped.has(key)) return stamped.get(key);
    const img = await loadImg(H.fileUrl(p.photo));
    if (!img) return null;
    let w = img.naturalWidth, h = img.naturalHeight;
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    if (p.photo_stamped) {           // older catalogue photos already carry their stamp
      c.width = w; c.height = h; ctx.drawImage(img, 0, 0);
    } else if (w > h) {
      const W = w, H2 = Math.round(w * 4 / 3), k = H2 / h;
      c.width = W; c.height = H2;
      try { ctx.filter = "blur(" + Math.max(8, Math.round(W / 40)) + "px)"; } catch (e) { /* older phones: no blur */ }
      ctx.drawImage(img, (W - w * k) / 2, 0, w * k, H2);
      ctx.filter = "none";
      ctx.fillStyle = "rgba(243, 236, 224, 0.35)"; ctx.fillRect(0, 0, W, H2);
      ctx.drawImage(img, 0, (H2 - h) / 2);
      w = W; h = H2;
    } else {
      c.width = w; c.height = h; ctx.drawImage(img, 0, 0);
    }
    if (!p.photo_stamped) {
      const size = Math.max(24, Math.floor(w / 18)), pad = Math.floor(size / 2);
      ctx.font = size + "px 'Helvetica Neue', Helvetica, Arial, sans-serif";
      const widest = ctx.measureText(D.serial_prefix + ".ER.9999  ·  " + CUR + " 99999").width;
      const boxH = size + 2 * pad, x = pad, y = h - pad - boxH;
      ctx.fillStyle = "rgb(30, 30, 30)";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, widest + 2 * pad, boxH, pad / 2); else ctx.rect(x, y, widest + 2 * pad, boxH);
      ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
      ctx.fillText(p.serial + "  ·  " + CUR + " " + Number(p.price).toLocaleString("en-US"), x + pad, y + boxH / 2);
    }
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
    const f = blob ? new File([blob], p.serial + ".jpg", { type: "image/jpeg" }) : null;
    if (f) stamped.set(key, f);
    return f;
  }

  // ---------- a card of text lines drawn as a PNG (delivery sheets) ----------
  async function drawLines(lines, boldRows) {
    const W = 1080, PAD = 72, CARD = 48, FS = 30, LH = 46;
    const sans = cssVar("--sans") || "sans-serif";
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    const mark = document.documentElement.classList.contains("has-mark") ? await loadImg("brand-mark.png") : null;
    const markH = mark ? 120 : 0, markW = mark ? Math.round(mark.width * markH / mark.height) : 0;
    const H2 = PAD * 2 + CARD * 2 + (mark ? markH + 30 : 0) + lines.length * LH;
    c.width = W; c.height = H2;
    ctx.fillStyle = cssVar("--bg") || "#f3ece0"; ctx.fillRect(0, 0, W, H2);
    ctx.fillStyle = cssVar("--card") || "#fff"; ctx.strokeStyle = cssVar("--line") || "#ddd"; ctx.lineWidth = 3;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(PAD, PAD, W - 2 * PAD, H2 - 2 * PAD, 32); else ctx.rect(PAD, PAD, W - 2 * PAD, H2 - 2 * PAD);
    ctx.fill(); ctx.stroke();
    let y = PAD + CARD;
    if (mark) {
      const t = document.createElement("canvas"); t.width = markW; t.height = markH;
      const tc = t.getContext("2d"); tc.drawImage(mark, 0, 0, markW, markH);
      tc.globalCompositeOperation = "source-in"; tc.fillStyle = cssVar("--accent") || "#9f5135"; tc.fillRect(0, 0, markW, markH);
      ctx.drawImage(t, (W - markW) / 2, y); y += markH + 30;
    }
    ctx.textBaseline = "top";
    lines.forEach((l, i) => {
      const [left, right] = Array.isArray(l) ? l : [l, ""];
      ctx.fillStyle = cssVar("--ink") || "#333";
      ctx.font = (boldRows.includes(i) ? "600 " : "") + FS + "px " + sans;
      let text = left;
      const maxW = W - 2 * (PAD + CARD) - (right ? ctx.measureText(right).width + 24 : 0);
      while (ctx.measureText(text).width > maxW && text.length > 4) text = text.slice(0, -2);
      if (text !== left) text = text.slice(0, -1) + "…";
      ctx.fillText(text, PAD + CARD, y);
      if (right) { ctx.textAlign = "right"; ctx.fillText(right, W - PAD - CARD, y); ctx.textAlign = "left"; }
      y += LH;
    });
    return new Promise((res) => c.toBlob(res, "image/png"));
  }

  // ---------- stock screen: add pieces, take them out, bring them back, check, deliveries ----------
  let stockMode = "home";
  let stockSel = new Set();
  let stockPhoto = null;
  let stockResult = null;    // what to show after a save
  let sheetPng = null;       // { id, file } for the delivery sheet on screen
  const locs = () => (S.locations.size ? byBootOrder(Array.from(S.locations.values()), D.bootstrap.locations) : D.bootstrap.locations).filter((l) => l.active !== false);
  const pieceTypes = () => types().filter((t) => t.active !== false && !(CC && (CC.legacy_codes || []).includes(t.code)));
  function pieceRow(p, checked, extra) {
    const src = H.fileUrl(p.photo);
    return "<li><label class=\"pick-row\"><input type=\"checkbox\" data-sel=\"" + esc(p.serial) + "\"" + (checked ? " checked" : "") + ">" +
      (src ? "<img src=\"" + esc(src) + "\" alt=\"\">" : "<span class=\"wp-thumb\">" + esc(p.type) + "</span>") +
      "<span class=\"what\"><small>" + esc(p.serial) + "</small><span>" + esc(p.name) + " · " + esc(money(p.price)) + "</span>" + (extra ? "<small>" + esc(extra) + "</small>" : "") + "</span></label></li>";
  }
  function groupedRows(list, sel) {
    const order = typeOrder();
    const byType = new Map();
    list.slice().sort((a, b) => (order[a.type] ?? 99) - (order[b.type] ?? 99) || serialNum(a.serial) - serialNum(b.serial)).forEach((p) => {
      if (!byType.has(p.type)) byType.set(p.type, []);
      byType.get(p.type).push(p);
    });
    return Array.from(byType.entries()).map(([t, ps]) => {
      const name = (types().find((x) => x.code === t) || {}).name || t;
      const all = ps.every((p) => sel.has(p.serial));
      return "<li class=\"pick-group\"><b>" + esc(name) + " (" + ps.length + ")</b><button type=\"button\" class=\"link\" data-selall=\"" + esc(t) + "\">" + (all ? "Clear" : "Select all") + "</button></li>" +
        ps.map((p) => pieceRow(p, sel.has(p.serial))).join("");
    }).join("");
  }
  function locOptions(filter, selected) {
    return locs().filter(filter).map((l) => "<option value=\"" + esc(l.code) + "\"" + (l.code === selected ? " selected" : "") + ">" + esc(l.name) + "</option>").join("");
  }
  function renderStock() {
    const body = $("stock-body");
    renderArchiveCard();
    const back = "<button type=\"button\" class=\"back\" data-stock=\"home\">Back to stock</button>";
    if (stockMode === "home") {
      const counts = locs().map((l) => [l, H.piecesAt(l.code).length]).filter(([, n]) => n);
      const dels = Array.from(S.deliveries.values()).sort((a, b) => (a.id < b.id ? 1 : -1));
      const opens = dels.filter((d) => d.status === "open" && !d.voided);
      const dr = loadDraft();
      body.innerHTML =
        opens.map((d) => "<button type=\"button\" class=\"btn primary open-del\" data-sheet=\"" + esc(d.id) + "\">Continue open " + (H.locKind(d.location) === "market" ? "market list" : "delivery") + ": " + esc(locName(d.location)) + "<small>" + d.serials.length + " piece" + (d.serials.length === 1 ? "" : "s") + " · close it when it is handed over</small></button>").join("") +
        (dr ? "<div class=\"draft-card\"><button type=\"button\" class=\"btn\" data-stock=\"out\">Continue taking pieces out: " + dr.sel.length + " ticked for " + esc(locName(dr.dest)) + "<small>not saved yet</small></button><button type=\"button\" class=\"link\" id=\"draft-discard\">Discard</button></div>" : "") +
        "<div class=\"stock-actions\">" +
        "<button type=\"button\" class=\"btn primary\" data-stock=\"add\">Add a new piece</button>" +
        "<button type=\"button\" class=\"btn\" data-stock=\"out\">Take pieces out<small>to a market or a shop, with its sheet</small></button>" +
        "<button type=\"button\" class=\"btn\" data-stock=\"back\">Bring pieces back<small>to the Studio</small></button>" +
        "<button type=\"button\" class=\"btn\" data-stock=\"check\">Stock check<small>tick what you can see</small></button>" +
        "<button type=\"button\" class=\"btn\" data-stock=\"places\">Shops and markets<small>add, edit or view details</small></button></div>" +
        "<h3 class=\"sub\">Where the pieces are</h3><ul class=\"lines where\">" + (counts.length ? counts.map(([l, n]) => { const miss = H.piecesAt(l.code).filter((p) => H.missingSince(p.serial)).length;
          return "<li data-shop=\"" + esc(l.code) + "\"><span class=\"what\"><span>" + esc(l.name) + "</span>" + (miss ? "<small class=\"miss-note\">" + miss + " missing</small>" : "") + "</span><strong>" + n + "</strong><span class=\"go\" aria-hidden=\"true\">&rsaquo;</span></li>"; }).join("") : "<li class=\"empty\">No pieces yet.</li>") + "</ul>" +
        "<h3 class=\"sub\">Deliveries and market lists</h3><ul class=\"lines dels\">" + (dels.length ? dels.map((d) => "<li data-sheet=\"" + esc(d.id) + "\" class=\"" + (d.voided ? "void" : "") + "\"><span class=\"what\"><small>" + esc(d.id) + (d.voided ? " · voided" : d.status === "open" ? " · open" : "") + "</small><span>" + esc(locName(d.location)) + " · " + d.serials.length + " piece" + (d.serials.length === 1 ? "" : "s") + " · " + esc(human(d.date)) + "</span></span></li>").join("") : "<li class=\"empty\">None yet.</li>") + "</ul>";
      if ($("draft-discard")) $("draft-discard").onclick = () => { clearDraft(); renderStock(); };
      return;
    }
    if (stockMode === "add") {
      if (stockResult && stockResult.serial) {
        const p = S.pieces.get(stockResult.serial);
        body.innerHTML = back + "<div class=\"done-card\"><p><strong>" + esc(p.serial) + " saved.</strong> Write <b>" + esc(p.serial + " · " + money(p.price)) + "</b> on its tag.</p>" +
          "<img class=\"stamp-preview\" id=\"stamp-preview\" alt=\"Photo with its stamp\">" +
          "<button type=\"button\" class=\"btn\" id=\"add-share\" disabled>Preparing photo with stamp...</button>" +
          "<button type=\"button\" class=\"btn primary\" data-stock=\"add-again\">Add another</button></div>";
        stampedFile(p).then((f) => {
          if (!f || !$("add-share")) return;
          $("stamp-preview").src = URL.createObjectURL(f);
          $("add-share").disabled = false; $("add-share").textContent = "Share photo with stamp";
          $("add-share").onclick = () => shareFile(f, p.serial);
        });
        return;
      }
      const last = settings().lastAddType || "ER";
      body.innerHTML = back + "<h3 class=\"sub\">Add a new piece</h3>" +
        "<label class=\"field\"><span>Type</span><select id=\"add-type\">" + pieceTypes().map((t) => "<option value=\"" + esc(t.code) + "\"" + (t.code === last ? " selected" : "") + ">" + esc(t.name) + "</option>").join("") + "</select></label>" +
        "<label class=\"field\"><span>Description</span><input id=\"add-name\" type=\"text\" autocapitalize=\"sentences\" placeholder=\"Colours plus type, for example Gold and green bead drop earrings\"></label>" +
        "<label class=\"field\"><span>Price</span><input id=\"add-price\" type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"1\" placeholder=\"" + esc(CUR) + "\"></label>" +
        "<label class=\"field\"><span>Materials <em>optional</em></span><input id=\"add-materials\" type=\"text\" placeholder=\"For example gold wire; shell\"></label>" +
        "<label class=\"field\"><span>Collection <em>optional</em></span><input id=\"add-collection\" type=\"text\"></label>" +
        "<div class=\"cc-photo\"><button type=\"button\" class=\"btn\" id=\"add-photo-btn\">" + (stockPhoto ? "Retake photo" : "Add photo") + "</button><input id=\"add-photo\" type=\"file\" accept=\"image/*\" hidden>" +
        (stockPhoto ? "<img src=\"" + esc(stockPhoto) + "\" alt=\"Photo\">" : "") + "</div>" +
        "<p class=\"hint\" id=\"add-hint\" hidden></p><button type=\"button\" class=\"btn primary\" id=\"add-save\">Save piece</button>" +
        "<p class=\"note-p\">The phone gives it the next serial and draws the stamp on its photo. Photo, description and price are needed.</p>";
      $("add-photo-btn").onclick = () => $("add-photo").click();
      $("add-photo").onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return; shrinkPhoto(f, 1200, 0.82).then((u) => { stockPhoto = u; keepAddFields(() => renderStock()); }).catch(() => toast("That photo could not be read.")); };
      $("add-save").onclick = saveNewPiece;
      return;
    }
    if (stockMode === "out") {
      const dest = stockResult && stockResult.dest || (locs().find((l) => l.kind === "market") || {}).code;
      const isMarket = H.locKind(dest) === "market";
      const studio = H.piecesAt("STUDIO");
      const value = studio.filter((p) => stockSel.has(p.serial)).reduce((t, p) => t + Number(p.price || 0), 0);
      const openHere = H.openDeliveryAt(dest);
      saveDraft(dest, stockResult && stockResult.event);
      body.innerHTML = back + "<h3 class=\"sub\">Take pieces out</h3>" +
        "<label class=\"field\"><span>To</span><select id=\"out-dest\"><optgroup label=\"Markets\">" + locOptions((l) => l.kind === "market", dest) + "</optgroup><optgroup label=\"Shops\">" + locOptions((l) => l.kind === "store", dest) + "</optgroup><option value=\"__new\">+ Add a new shop or market...</option></select></label>" +
        (isMarket ? "<label class=\"field\"><span>Event name</span><input id=\"out-event\" type=\"text\" autocapitalize=\"words\" value=\"" + esc((stockResult && stockResult.event) || (settings().location === dest ? settings().event || "" : "")) + "\" placeholder=\"For example Harvest pop-up\"></label>" : "") +
        (openHere ? "<p class=\"hint\">" + esc(locName(dest)) + " has an open " + (isMarket ? "market list" : "delivery") + " (" + esc(openHere.id) + ", " + openHere.serials.length + " pieces): these are added to it.</p>" : "") +
        "<p class=\"note-p\">Tick the pieces going. Only pieces at the Studio are listed. Ticks are kept if you leave this screen.</p>" +
        "<ul class=\"lines picks\">" + (studio.length ? groupedRows(studio, stockSel) : "<li class=\"empty\">No pieces at the Studio.</li>") + "</ul>" +
        "<div class=\"stock-bar\"><span><strong>" + stockSel.size + "</strong> piece" + (stockSel.size === 1 ? "" : "s") + " · " + esc(money(value)) + "</span><button type=\"button\" class=\"btn primary\" id=\"out-save\"" + (stockSel.size ? "" : " disabled") + ">" + (openHere ? "Add to it" : isMarket ? "Save market list" : "Save delivery") + "</button></div>";
      $("out-dest").onchange = (e) => {
        if (e.target.value === "__new") { placeReturn = { mode: "out", sel: new Set(stockSel) }; stockMode = "place"; stockResult = null; renderStock(); return; }
        stockResult = { dest: e.target.value, event: $("out-event") ? $("out-event").value : "" }; renderStock();
      };
      if ($("out-event")) $("out-event").oninput = (e) => { stockResult = { dest, event: e.target.value }; saveDraft(dest, e.target.value); };
      $("out-save").onclick = () => saveOut(dest, isMarket);
      return;
    }
    if (stockMode === "back") {
      const places = locs().filter((l) => l.code !== "STUDIO" && H.piecesAt(l.code).length);
      const from = stockResult && stockResult.from && places.some((l) => l.code === stockResult.from) ? stockResult.from : defaultBackFrom();
      const list = from ? H.piecesAt(from) : [];
      body.innerHTML = back + "<h3 class=\"sub\">Bring pieces back to the Studio</h3>" +
        (places.length ? "<label class=\"field\"><span>From</span><select id=\"back-from\">" + locOptions((l) => places.includes(l), from) + "</select></label>" +
          "<p class=\"note-p\">Everything still there is ticked. Untick anything staying.</p><ul class=\"lines picks\">" + groupedRows(list, stockSel) + "</ul>" +
          "<div class=\"stock-bar\"><span><strong>" + stockSel.size + "</strong> of " + list.length + "</span><button type=\"button\" class=\"btn primary\" id=\"back-save\"" + (stockSel.size ? "" : " disabled") + ">Bring back</button></div>"
          : "<p class=\"empty\">Every piece is at the Studio.</p>");
      if ($("back-from")) $("back-from").onchange = (e) => { stockResult = { from: e.target.value }; stockSel = new Set(H.piecesAt(e.target.value).map((p) => p.serial)); renderStock(); };
      if ($("back-save")) $("back-save").onclick = async () => {
        const n = stockSel.size;
        if (!(await guard(() => H.movePieces(Array.from(stockSel), "returned", "STUDIO", "Back from " + locName(from))))) return;
        stockSel = new Set(); stockMode = "home"; stockResult = null; render();
        toast(n + " piece" + (n === 1 ? "" : "s") + " back at the Studio.");
      };
      return;
    }
    if (stockMode === "check") {
      if (stockResult && stockResult.check) { renderCheckResult(body, back); return; }
      const at = stockResult && stockResult.at || "STUDIO";
      const list = H.piecesAt(at);
      const extra = (stockResult && stockResult.extra) || [];
      body.innerHTML = back + "<h3 class=\"sub\">Stock check</h3>" +
        "<label class=\"field\"><span>Where</span><select id=\"check-at\">" + locOptions(() => true, at) + "</select></label>" +
        "<p class=\"note-p\">Tick every piece you can see. Anything not ticked is listed as missing so you can say what happened." + (H.locKind(at) === "store" && featOn("store_reports") ? " Pieces already on a sales report count as sold and are not listed." : "") + "</p>" +
        "<ul class=\"lines picks\">" + (list.length ? groupedRows(list, stockSel) : "<li class=\"empty\">No pieces expected here.</li>") + "</ul>" +
        "<label class=\"field\"><span>Seen here but not expected <em>optional</em></span><input id=\"check-extra\" type=\"text\" autocapitalize=\"characters\" placeholder=\"Serial, for example ER.12\"></label>" +
        (extra.length ? "<p class=\"note-p\">Also seen: " + extra.map(esc).join(", ") + "</p>" : "") +
        "<div class=\"stock-bar\"><span><strong>" + stockSel.size + "</strong> of " + list.length + " seen</span><button type=\"button\" class=\"btn primary\" id=\"check-save\">Save check</button></div>";
      $("check-at").onchange = (e) => { stockResult = { at: e.target.value }; stockSel = new Set(); renderStock(); };
      $("check-extra").onchange = (e) => {
        let v = e.target.value.trim().toUpperCase();
        if (v && !v.startsWith(D.serial_prefix + ".")) v = D.serial_prefix + "." + v;
        if (!S.pieces.has(v)) { toast("No piece " + v + "."); return; }
        if (list.some((p) => p.serial === v)) { stockSel.add(v); } else if (!extra.includes(v)) extra.push(v);
        stockResult = { at, extra }; renderStock();
      };
      $("check-save").onclick = async () => {
        const found = list.filter((p) => stockSel.has(p.serial)).map((p) => p.serial);
        const missing = list.filter((p) => !stockSel.has(p.serial)).map((p) => p.serial);
        const sc = await guard(() => H.saveStockCheck({ location: at, found, missing, unexpected: extra }));
        if (!sc) return;
        stockSel = new Set(); stockResult = { check: sc.id, settled: [] }; render();
      };
      return;
    }
    if (stockMode === "place") {
      body.innerHTML = back + "<h3 class=\"sub\">Add a new shop or market</h3>" +
        "<label class=\"field\"><span>Name</span><input id=\"place-name\" type=\"text\" autocapitalize=\"words\" placeholder=\"For example Seagrape Gallery\"></label>" +
        "<div class=\"field\"><span>Kind</span><div class=\"seg\" role=\"group\" aria-label=\"Kind of place\"><button type=\"button\" class=\"seg-btn on\" data-kind=\"store\">Shop</button><button type=\"button\" class=\"seg-btn\" data-kind=\"market\">Market</button></div></div>" +
        "<div class=\"two-up\"><label class=\"field\"><span>Commission % <em>optional</em></span><input id=\"place-pct\" type=\"number\" inputmode=\"decimal\" min=\"0\" max=\"100\" step=\"0.5\" placeholder=\"15\"></label>" +
        "<label class=\"field\"><span>Rent a month <em>optional</em></span><input id=\"place-rent\" type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"1\" placeholder=\"" + esc(CUR) + "\"></label></div>" +
        "<label class=\"field\"><span>Other terms <em>optional</em></span><input id=\"place-terms\" type=\"text\" placeholder=\"For example plus card fees\"></label>" +
        "<label class=\"field\"><span>Contact <em>optional</em></span><input id=\"place-contact\" type=\"text\" autocapitalize=\"words\" value=\"" + esc(({}).contact || "") + "\" placeholder=\"For example Maria, 868 555 0100\"></label>" +
        "<label class=\"field\"><span>Notes <em>optional</em></span><textarea id=\"place-notes\" rows=\"3\" placeholder=\"For example stock check on the first Monday\">" + esc(({}).notes || "") + "</textarea></label>" +
        "<p class=\"hint\" id=\"place-hint\" hidden></p><button type=\"button\" class=\"btn primary\" id=\"place-save\">Save place</button>" +
        "<p class=\"note-p\">Shops get delivery notes; markets get market lists and appear in the market choice on the Sales screen.</p>";
      body.querySelectorAll("[data-kind]").forEach((b) => { b.onclick = () => { body.querySelectorAll("[data-kind]").forEach((x) => x.classList.toggle("on", x === b)); body.querySelector(".two-up").hidden = b.dataset.kind !== "store"; }; });
      $("place-save").onclick = async () => {
        const name = $("place-name").value.trim();
        const kind = body.querySelector("[data-kind].on").dataset.kind;
        if (!name) { $("place-hint").textContent = "Add the name."; $("place-hint").hidden = false; return; }
        let l;
        try { l = await H.addLocation({ name, kind, terms: $("place-terms").value.trim(), commission_pct: kind === "store" ? $("place-pct").value : "", rent: kind === "store" ? $("place-rent").value : "", contact: $("place-contact").value, notes: $("place-notes").value }); } catch (e) { $("place-hint").textContent = e.message + "."; $("place-hint").hidden = false; return; }
        toast(l.name + " added (" + (kind === "store" ? "shop" : "market") + ", code " + l.code + ").");
        if (placeReturn && placeReturn.mode === "out") { stockMode = "out"; stockSel = placeReturn.sel; stockResult = { dest: l.code }; } else { stockMode = "home"; stockResult = null; }
        placeReturn = null; renderStock();
      };
      return;
    }
    if (stockMode === "places") {
      const all = byBootOrder(Array.from(S.locations.values()), D.bootstrap.locations).sort((a, b) => (a.active === false) - (b.active === false));
      body.innerHTML = back + "<h3 class=\"sub\">Shops and markets</h3>" +
        "<button type=\"button\" class=\"link\" data-stock=\"place\">+ Add a new shop or market</button><ul class=\"lines places\">" +
        all.map((l) => "<li data-shop=\"" + esc(l.code) + "\" class=\"" + (l.active === false ? "off" : "") + "\"><span class=\"what\"><small>" + esc(l.code) + " · " + (l.kind === "market" ? "market" : l.kind === "store" ? "shop" : esc(l.kind)) + (l.active === false ? " · not in use" : "") + "</small><span>" + esc(l.name) + "</span>" + (l.terms || l.contact ? "<small>" + esc([l.terms, l.contact].filter(Boolean).join(" · ")) + "</small>" : "") + (l.notes ? "<small class=\"place-notes\">" + esc(l.notes) + "</small>" : "") + "</span><span class=\"go\">" + H.piecesAt(l.code).length + " &rsaquo;</span></li>").join("") + "</ul>";
      return;
    }
    if (stockMode.startsWith("place:")) {
      const l = S.locations.get(stockMode.slice(6));
      if (!l) { stockMode = "places"; renderStock(); return; }
      const n = H.piecesAt(l.code).length;
      const sug = termSuggestion(l);
      body.innerHTML = "<button type=\"button\" class=\"back\" data-shop=\"" + esc(l.code) + "\">Back to " + esc(l.name) + "</button><h3 class=\"sub\">Edit " + esc(l.name) + "</h3>" +
        "<label class=\"field\"><span>Name</span><input id=\"place-name\" type=\"text\" autocapitalize=\"words\" value=\"" + esc(l.name) + "\"></label>" +
        (l.kind === "store" ? "<div class=\"two-up\"><label class=\"field\"><span>Commission % <em>optional</em></span><input id=\"place-pct\" type=\"number\" inputmode=\"decimal\" min=\"0\" max=\"100\" step=\"0.5\" placeholder=\"15\" value=\"" + esc(sug.pct == null ? "" : String(sug.pct)) + "\"></label>" +
        "<label class=\"field\"><span>Rent a month <em>optional</em></span><input id=\"place-rent\" type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"1\" placeholder=\"" + esc(CUR) + "\" value=\"" + esc(sug.rent == null ? "" : String(sug.rent)) + "\"></label></div>" +
          (sug.filled ? "<p class=\"note-p\">Filled in from the terms written before. Check them, then Save changes.</p>" : "") : "") +
        "<label class=\"field\"><span>" + (l.kind === "store" ? "Other terms" : "Terms") + " <em>optional</em></span><input id=\"place-terms\" type=\"text\" value=\"" + esc(sug.terms) + "\" placeholder=\"For example plus card fees\"></label>" +
        "<label class=\"field\"><span>Contact <em>optional</em></span><input id=\"place-contact\" type=\"text\" autocapitalize=\"words\" value=\"" + esc(l.contact || "") + "\" placeholder=\"For example Maria, 868 555 0100\"></label>" +
        "<label class=\"field\"><span>Notes <em>optional</em></span><textarea id=\"place-notes\" rows=\"3\" placeholder=\"For example stock check on the first Monday\">" + esc(l.notes || "") + "</textarea></label>" +
        "<label class=\"check-row\"><input type=\"checkbox\" id=\"place-active\"" + (l.active === false ? "" : " checked") + "> In use <small>(off: hidden when taking pieces out and from the market choice)</small></label>" +
        "<p class=\"note-p\">" + (l.kind === "market" ? "Market" : "Shop") + ", code " + esc(l.code) + ". The code stays the same, so past sales, deliveries and sheets show the new name. " + (n ? n + " piece" + (n === 1 ? " is" : "s are") + " there now." : "") + "</p>" +
        "<p class=\"hint\" id=\"place-hint\" hidden></p><button type=\"button\" class=\"btn primary\" id=\"place-update\">Save changes</button>";
      $("place-update").onclick = async () => {
        const name = $("place-name").value.trim();
        if (!name) { $("place-hint").textContent = "Add the name."; $("place-hint").hidden = false; return; }
        let u;
        try { u = await H.updateLocation(l.code, Object.assign({ name, terms: $("place-terms").value, contact: $("place-contact").value, notes: $("place-notes").value, active: $("place-active").checked }, $("place-pct") ? { commission_pct: $("place-pct").value, rent: $("place-rent").value } : {})); } catch (e) { $("place-hint").textContent = e.message + "."; $("place-hint").hidden = false; return; }
        toast(u.name + " saved.");
        stockMode = "shop:" + l.code; renderStock();
      };
      return;
    }
    if (stockMode.startsWith("sheet:")) { renderSheet(body, back, stockMode.slice(6)); return; }
    if (stockMode.startsWith("shop:")) { renderShop(body, back, stockMode.slice(5)); return; }
    if (stockMode.startsWith("report:")) { renderReport(body); return; }
  }
  // ---------- a page per shop or market (v1.12, tracker 54): what is there, what is missing, its reports, and every action for it ----------

  const monthLabel = (m) => MONTHS[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
  // For a shop saved before v1.13: commission and rent read out of the old terms text, and what is left of it, to fill the edit form.
  function termSuggestion(l) {
    const out = { pct: l.commission_pct ?? null, rent: l.rent ?? null, terms: l.terms || "", filled: false };
    if (l.kind !== "store") return out;
    let t = out.terms;
    if (out.pct == null) { const m = t.match(/(\d+(?:\.\d+)?)\s*%\s*(?:sales\s*)?(?:commission)?/i); if (m) { out.pct = Number(m[1]); t = t.replace(m[0], ""); out.filled = true; } }
    if (out.rent == null) { const m = t.match(/(?:[A-Z]{3}\s*)?(\d[\d,]*(?:\.\d+)?)\s*(?:a month|monthly|per month)?\s*rent(?:\s*(?:a month|monthly|per month))?/i); if (m) { out.rent = Number(m[1].replace(/,/g, "")); t = t.replace(m[0], ""); out.filled = true; } }
    if (out.filled) out.terms = t.replace(/\s{2,}/g, " ").replace(/^[\s,;:+]+|[\s,;:+]+$/g, "").trim();
    return out;
  }
  // A shop's terms in words: commission and rent from their own fields (v1.13, tracker 65), then any other terms typed.
  function termsText(l) {
    return [l.commission_pct != null ? l.commission_pct + "% commission" : "", l.rent != null ? money(l.rent) + " rent a month" : "", l.terms || ""].filter(Boolean).join(", ");
  }
  const ISO_MONTH = (d) => isoDate(d).slice(0, 7);
  function tileHtml(p, cls, attr) {
    const src = H.fileUrl(p.photo);
    return "<button type=\"button\" class=\"shop-tile" + (cls ? " " + cls : "") + "\" " + attr + " aria-label=\"" + esc(p.serial + " " + p.name) + "\">" +
      (src ? "<img src=\"" + esc(src) + "\" alt=\"\">" : "<span class=\"wp-thumb\" aria-hidden=\"true\">" + esc(p.type) + "</span>") +
      "<span class=\"tile-serial\">" + esc(p.serial.replace(D.serial_prefix + ".", "")) + "</span></button>";
  }
  // Buttons that say what happened to a piece not seen (stock check result and the Missing list on a shop's page).
  function settleButtons(s, code, store) {
    const b = (k, label) => "<button type=\"button\" class=\"mini\" data-settle=\"" + k + "\" data-s=\"" + esc(s) + "\">" + label + "</button>";
    return "<span class=\"btn-row\">" + (store && featOn("store_reports") ? b("sold", "Sold") : "") + b("missing", "Missing") + b("gifted", "Gifted") + b("damaged", "Damaged") +
      (code !== "STUDIO" ? b("returned", "At Studio") : "") + "</span>";
  }
  function renderShop(body, back, code) {
    const l = S.locations.get(code) || D.bootstrap.locations.find((x) => x.code === code);
    if (!l) { stockMode = "places"; renderStock(); return; }
    const isStore = l.kind === "store";
    const list = H.piecesAt(code);
    const value = list.reduce((t, p) => t + Number(p.price || 0), 0);
    const pct = H.commissionOf(code);
    const missing = list.filter((p) => H.missingSince(p.serial));
    const dels = Array.from(S.deliveries.values()).filter((d) => d.location === code).sort((a, b) => (a.id < b.id ? 1 : -1));
    const checks = Array.from(S.stock_checks.values()).filter((c) => c.location === code).sort((a, b) => (b.rev || 0) - (a.rev || 0));
    const reps = Array.from(S.store_reports.values()).filter((r) => r.store === code).sort((a, b) => (a.month < b.month ? 1 : -1));
    const stat = (k, v) => "<div><span>" + esc(k) + "</span><b>" + esc(v) + "</b></div>";
    const groups = byType(list.map((p) => p.serial));
    body.innerHTML = back + "<div class=\"shop-head\"><p class=\"info-serial\">" + esc(code) + " · " + (isStore ? "shop" : l.kind === "market" ? "market" : esc(l.kind)) + "</p><h3>" + esc(l.name) + "</h3>" +
      (termsText(l) || l.contact ? "<p class=\"note-p\">" + esc([termsText(l), l.contact].filter(Boolean).join(" · ")) + "</p>" : "") + (l.notes ? "<p class=\"note-p place-notes\">" + esc(l.notes) + "</p>" : "") + "</div>" +
      "<div class=\"shop-stats\">" + stat("Pieces there", String(list.length)) + stat("Retail value", money(value)) +
      (isStore && pct != null ? stat("After " + pct + "%", money(Math.round(value * (100 - pct)) / 100)) : missing.length ? stat("Missing", String(missing.length)) : "") + "</div>" +
      (isStore && featOn("store_reports") ? "<button type=\"button\" class=\"btn primary wide\" data-report=\"" + esc(code) + "\">Record a sales report<small>tick the pieces on the shop's sheet</small></button>" : "") +
      "<div class=\"shop-actions\"><button type=\"button\" class=\"btn\" data-shopgo=\"check\">Stock check</button>" +
      (code !== "STUDIO" ? "<button type=\"button\" class=\"btn\" data-shopgo=\"out\">Take more</button><button type=\"button\" class=\"btn\" data-shopgo=\"back\"" + (list.length ? "" : " disabled") + ">Bring back</button>" : "") +
      (S.locations.has(code) ? "<button type=\"button\" class=\"btn\" data-place=\"" + esc(code) + "\">Edit details</button>" : "") + "</div>" +
      (missing.length ? "<h3 class=\"sub\">Missing (" + missing.length + ")</h3><p class=\"note-p\">Not seen at the last stock check. Say what happened, or tap Found it.</p><ul class=\"lines\">" +
        missing.map((p) => { const sc = H.missingSince(p.serial); return "<li class=\"miss-row\"><span class=\"what\"><small>" + esc(p.serial) + " · not seen " + esc(human(sc.date)) + "</small><span>" + esc(p.name) + "</span></span>" +
          settleButtons(p.serial, code, isStore).replace(/<button[^>]*data-settle="missing"[^>]*>Missing<\/button>/, "<button type=\"button\" class=\"mini\" data-settle=\"here\" data-s=\"" + esc(p.serial) + "\">Found it</button>") + "</li>"; }).join("") + "</ul>" : "") +
      "<h3 class=\"sub\">There now (" + list.length + ")</h3>" + (list.length ? groups.map((g) => "<p class=\"tile-group\">" + esc(g.label) + "</p><div class=\"shop-grid\">" +
        g.serials.map((s) => { const p = S.pieces.get(s); return tileHtml(p, H.missingSince(s) ? "miss" : "", "data-info=\"" + esc(s) + "\""); }).join("") + "</div>").join("") : "<p class=\"empty\">No pieces here now.</p>") +
      (reps.length ? "<h3 class=\"sub\">Sales reports</h3><ul class=\"lines dels\">" + reps.map((r) => { const n = r.lines.length;
        return "<li data-report=\"" + esc(code) + "\" data-month=\"" + esc(r.month) + "\"><span class=\"what\"><small>" + esc(r.id) + (r.report_rev > 1 ? " · revision " + r.report_rev : "") + (r.report_date ? " · dated " + esc(human(r.report_date)) : "") + "</small><span>" + esc(monthLabel(r.month)) + " · " + n + " line" + (n === 1 ? "" : "s") +
          (r.gross != null ? " · " + esc(money(r.gross)) : "") + (r.net != null ? ", payout " + esc(money(r.net)) : "") + "</span></span><span class=\"go\">Edit</span></li>"; }).join("") + "</ul>" : "") +
      (dels.length ? "<h3 class=\"sub\">Deliveries" + (isStore ? "" : " and market lists") + "</h3><ul class=\"lines dels\">" + dels.map((d) => "<li data-sheet=\"" + esc(d.id) + "\" class=\"" + (d.voided ? "void" : "") + "\"><span class=\"what\"><small>" + esc(d.id) + (d.voided ? " · voided" : d.status === "open" ? " · open" : "") + "</small><span>" + d.serials.length + " piece" + (d.serials.length === 1 ? "" : "s") + " · " + esc(human(d.date)) + "</span></span></li>").join("") + "</ul>" : "") +
      (checks.length ? "<h3 class=\"sub\">Stock checks</h3><ul class=\"lines\">" + checks.map((c) => "<li><span class=\"what\"><small>" + esc(c.id) + "</small><span>" + esc(human(c.date)) + " · " + c.found.length + " seen, " + c.missing.length + " not seen</span></span></li>").join("") + "</ul>" : "");
  }

  // ---------- a shop's sales report entered on the phone (v1.12, tracker 55) ----------
  let repDraft = null;   // { store, month, sel: { serial: price }, extra: [{ description, price }], gross, notes, photo }
  // The month a report is most likely for: last month, unless the pieces there all arrived after it.
  function defaultReportMonth(code) {
    const d = new Date();
    const prev = ISO_MONTH(new Date(d.getFullYear(), d.getMonth() - 1, 1));
    const arrived = H.piecesAt(code).map((p) => (H.latest(p.serial) || {}).date).filter(Boolean).sort();
    return arrived.length && arrived[0] > H.monthEndOf(prev) ? ISO_MONTH(d) : prev;
  }
  function draftFor(code, month) {
    const r = S.store_reports.get("SR." + code + "." + month);
    const draft = { store: code, month, sel: {}, extra: [], gross: "", notes: r ? r.notes || "" : "", photo: null, rev: r ? r.report_rev : 0, report_date: r && r.report_date ? r.report_date : today() };
    if (r) {
      r.lines.forEach((x) => { if (x.serial) draft.sel[x.serial] = x.price; else draft.extra.push({ description: x.description || "", price: x.price }); });
      const sum = r.lines.reduce((t, x) => t + Number(x.price || 0), 0);
      if (r.gross != null && Math.abs(r.gross - sum) >= 0.005) draft.gross = String(r.gross);
      draft.notes = (draft.notes || "").replace(/ ?Shop's total [^.]*\.(?= |$)/, "").replace(/ ?Rent and commission come to [^;]*; [^.]*\.$/, "").trim();
    }
    return draft;
  }
  function reportTotals(dr) {
    const sum = Object.values(dr.sel).reduce((t, v) => t + Number(v || 0), 0) + dr.extra.reduce((t, x) => t + Number(x.price || 0), 0);
    const gross = dr.gross !== "" && !isNaN(Number(dr.gross)) ? Number(dr.gross) : sum;
    const pct = H.commissionOf(dr.store), rent = H.rentOf(dr.store);
    const cur = S.store_reports.get("SR." + dr.store + "." + dr.month);
    const months = cur ? cur.covers.length : 1;
    const com = pct == null ? null : Math.round(gross * pct) / 100;
    const rentDue = rent == null ? null : rent * months;
    const owed = com == null && rentDue == null ? null : Math.round(((com || 0) + (rentDue || 0)) * 100) / 100;
    const ded = owed == null ? null : Math.min(owed, gross);
    return { sum, gross, pct, com, rentDue, owed, ded, net: ded == null ? null : Math.round((gross - ded) * 100) / 100 };
  }
  function reportTotalsHtml(dr) {
    const x = reportTotals(dr);
    return "<div class=\"rep-totals\"><div><span>Gross</span><b>" + esc(money(x.gross)) + "</b></div>" +
      (x.ded != null ? (x.com != null ? "<div><span>Commission " + x.pct + "%</span><b>" + esc(money(x.com)) + "</b></div>" : "") +
        (x.rentDue != null ? "<div><span>Rent</span><b>" + esc(money(x.rentDue)) + "</b></div>" : "") +
        "<div class=\"net\"><span>Payout</span><b>" + esc(money(x.net)) + "</b></div>" +
        (x.owed > x.gross ? "<p class=\"hint\">Rent and commission are more than the sales: " + esc(money(Math.round((x.owed - x.gross) * 100) / 100)) + " is owed to the shop.</p>" : "")
        : "<div><span>No commission or rent set for this shop (Edit details)</span><b></b></div>") +
      (dr.gross !== "" && Math.abs(x.gross - x.sum) >= 0.005 ? "<p class=\"hint\">The pieces add up to " + esc(money(x.sum)) + ". The difference is noted on the report.</p>" : "") + "</div>";
  }
  function renderReport(body) {
    const dr = repDraft;
    const l = S.locations.get(dr.store) || {};
    const onReport = Object.keys(dr.sel);
    const there = H.piecesAt(dr.store).map((p) => p.serial);
    const all = Array.from(new Set(there.concat(onReport)));
    const n = onReport.length + dr.extra.length;
    body.innerHTML = "<button type=\"button\" class=\"back\" data-shop=\"" + esc(dr.store) + "\">Back to " + esc(l.name || dr.store) + "</button>" +
      "<h3 class=\"sub\">Sales report: " + esc(l.name || dr.store) + "</h3>" +
      "<div class=\"two-up\"><label class=\"field\"><span>Month it covers</span><input type=\"month\" id=\"rep-month\" value=\"" + esc(dr.month) + "\" max=\"" + esc(ISO_MONTH(new Date())) + "\"></label>" +
      "<label class=\"field\"><span>Date on the sheet</span><input type=\"date\" id=\"rep-date\" value=\"" + esc(dr.report_date || today()) + "\" max=\"" + today() + "\"></label></div>" +
      "<p class=\"note-p\">The month is what the shop's figures count towards; the date is the day on the sheet, or the day it came in.</p>" +
      (dr.rev ? "<p class=\"hint\">" + esc(monthLabel(dr.month)) + " is already recorded. Saving makes revision " + (dr.rev + 1) + ": the pieces you untick go back to the shop.</p>" : "") +
      "<p class=\"note-p\">Tap each piece the shop says it sold. Prices start at the tag price; change one if the shop sold it for less.</p>" +
      (all.length ? byType(all).map((g) => "<p class=\"tile-group\">" + esc(g.label) + "</p><div class=\"shop-grid\">" +
        g.serials.map((s) => tileHtml(S.pieces.get(s), s in dr.sel ? "on" : "", "data-rsel=\"" + esc(s) + "\"")).join("") + "</div>").join("") : "<p class=\"empty\">No pieces at this shop. Log a delivery first, or add lines with no serial below.</p>") +
      (n ? "<h3 class=\"sub\">On the report (" + n + ")</h3>" : "") + "<ul class=\"lines rep-lines\">" +
      onReport.map((s) => "<li><span class=\"what\"><small>" + esc(s) + "</small><span>" + esc((S.pieces.get(s) || {}).name || s) + "</span></span><input type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"1\" data-rprice=\"" + esc(s) + "\" value=\"" + esc(String(dr.sel[s])) + "\" aria-label=\"Price for " + esc(s) + "\"></li>").join("") +
      dr.extra.map((x, i) => "<li><input type=\"text\" class=\"rep-desc\" data-xdesc=\"" + i + "\" value=\"" + esc(x.description) + "\" placeholder=\"As written on the sheet\" aria-label=\"Description\"><input type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"1\" data-xprice=\"" + i + "\" value=\"" + esc(x.price == null ? "" : String(x.price)) + "\" aria-label=\"Price\"><button type=\"button\" class=\"x\" data-xdel=\"" + i + "\" aria-label=\"Remove line\">&times;</button></li>").join("") + "</ul>" +
      "<button type=\"button\" class=\"link\" id=\"rep-extra\">+ A line with no serial (the shop's own wording)</button>" +
      "<label class=\"field\"><span>Shop's own total <em>optional</em></span><input type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"0.01\" id=\"rep-gross\" value=\"" + esc(dr.gross) + "\" placeholder=\"Leave empty to use the pieces' prices\"></label>" +
      "<div id=\"rep-totals\">" + reportTotalsHtml(dr) + "</div>" +
      "<label class=\"field\"><span>Notes <em>optional</em></span><textarea id=\"rep-notes\" rows=\"2\">" + esc(dr.notes) + "</textarea></label>" +
      "<div class=\"cc-photo\"><button type=\"button\" class=\"btn\" id=\"rep-photo-btn\">" + (dr.photo ? "Retake photo of the sheet" : "Add photo of the sheet") + "</button><input id=\"rep-photo\" type=\"file\" accept=\"image/*\" hidden>" +
      (dr.photo ? "<img src=\"" + esc(dr.photo) + "\" alt=\"The sheet\">" : "") + "</div>" +
      "<div class=\"stock-bar\"><span><strong>" + n + "</strong> sold · " + esc(money(reportTotals(dr).gross)) + "</span><button type=\"button\" class=\"btn primary\" id=\"rep-save\">Save report</button></div>";
    const totals = () => { $("rep-totals").innerHTML = reportTotalsHtml(dr); };
    body.querySelectorAll("[data-rprice]").forEach((i) => { i.oninput = () => { dr.sel[i.dataset.rprice] = i.value === "" ? null : Number(i.value); totals(); }; });
    body.querySelectorAll("[data-xprice]").forEach((i) => { i.oninput = () => { dr.extra[Number(i.dataset.xprice)].price = i.value === "" ? null : Number(i.value); totals(); }; });
    body.querySelectorAll("[data-xdesc]").forEach((i) => { i.oninput = () => { dr.extra[Number(i.dataset.xdesc)].description = i.value; }; });
    $("rep-gross").oninput = (e) => { dr.gross = e.target.value; totals(); };
    $("rep-notes").oninput = (e) => { dr.notes = e.target.value; };
    $("rep-date").onchange = (e) => { if (e.target.value) dr.report_date = e.target.value; };
    $("rep-month").onchange = (e) => {
      const m = e.target.value;
      if (!/^\d{4}-\d{2}$/.test(m)) return;
      const next = S.store_reports.has("SR." + dr.store + "." + m) ? draftFor(dr.store, m) : Object.assign({}, dr, { month: m, rev: 0, report_date: dr.rev ? today() : dr.report_date });
      if (dr.rev && !S.store_reports.has("SR." + dr.store + "." + m)) { next.sel = {}; next.extra = []; next.gross = ""; next.notes = ""; }
      repDraft = next; renderStock();
    };
    $("rep-extra").onclick = () => { dr.extra.push({ description: "", price: null }); renderStock(); const ins = body.querySelectorAll("[data-xdesc]"); if (ins.length) ins[ins.length - 1].focus(); };
    $("rep-photo-btn").onclick = () => $("rep-photo").click();
    $("rep-photo").onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return; shrinkPhoto(f, 1600, 0.8).then((u) => { dr.photo = u; renderStock(); }).catch(() => toast("That photo could not be read.")); };
    $("rep-save").onclick = saveReport;
  }
  async function saveReport() {
    const dr = repDraft;
    const lines = Object.entries(dr.sel).map(([serial, price]) => ({ serial, price }))
      .concat(dr.extra.filter((x) => (x.description || "").trim() || x.price != null).map((x) => ({ serial: null, description: x.description, price: x.price })));
    if (lines.some((x) => !x.serial && !(x.description || "").trim())) { alert("A line with no serial needs the shop's wording."); return; }
    if (!lines.length && !dr.rev) { alert("Tap the pieces the shop sold first."); return; }
    let r;
    try { r = await H.saveStoreReport({ store: dr.store, month: dr.month, lines, gross: dr.gross === "" ? null : Number(dr.gross), notes: dr.notes, sheetDataUrl: dr.photo, report_date: dr.report_date }); }
    catch (e) { alert("The report was not saved: " + (e && e.message ? e.message : e) + "."); return; }
    repDraft = null; stockMode = "shop:" + dr.store; render(); window.scrollTo(0, 0);
    toast(monthLabel(r.month) + " report saved: " + r.lines.filter((x) => x.serial).length + " piece" + (r.lines.filter((x) => x.serial).length === 1 ? "" : "s") + " marked sold" + (r.report_rev > 1 ? " (revision " + r.report_rev + ")" : "") + ".");
  }
  let placeReturn = null;   // where to go back to after adding a place
  // Ticked pieces not yet saved survive leaving the screen, a call or the app closing (v1.8, tracker 35): kept in this browser only.
  const DRAFT_KEY = D.business.short_name.toLowerCase() + "-stock-draft";
  function saveDraft(dest, event) {
    try { if (stockSel.size) localStorage.setItem(DRAFT_KEY, JSON.stringify({ dest, event: event || "", sel: Array.from(stockSel) })); else localStorage.removeItem(DRAFT_KEY); } catch (e) { /* storage full: the ticks are only lost if the app closes */ }
  }
  function loadDraft() {
    let dr = null;
    try { dr = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (e) { dr = null; }
    if (!dr || !Array.isArray(dr.sel)) return null;
    const atStudio = new Set(H.piecesAt("STUDIO").map((p) => p.serial));
    dr.sel = dr.sel.filter((s) => atStudio.has(s));
    return dr.sel.length ? dr : null;
  }
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* nothing kept */ } }
  // Bring back defaults to the market set on the Sales screen when pieces are there, else the first place holding pieces.
  function defaultBackFrom() {
    const cur = settings().location;
    if (cur && cur !== "STUDIO" && H.piecesAt(cur).length) return cur;
    const pl = locs().find((l) => l.code !== "STUDIO" && H.piecesAt(l.code).length);
    return pl ? pl.code : null;
  }
  function keepAddFields(fn) {
    const ids = ["add-type", "add-name", "add-price", "add-materials", "add-collection"];
    const vals = Object.fromEntries(ids.map((i) => [i, $(i) ? $(i).value : ""]));
    fn();
    ids.forEach((i) => { if ($(i)) $(i).value = vals[i]; });
  }
  async function saveNewPiece() {
    const type = $("add-type").value, name = $("add-name").value.trim(), price = Number($("add-price").value);
    const hint = $("add-hint");
    const need = !stockPhoto ? "Add a photo." : !name ? "Add a description." : !($("add-price").value.trim() && price > 0) ? "Add the price." : "";
    if (need) { hint.textContent = need; hint.hidden = false; return; }
    const p = await guard(() => H.addPiece({ type, name, price, materials: $("add-materials").value.trim(), collection: $("add-collection").value.trim(), photoDataUrl: stockPhoto }));
    if (!p) return;
    if (settings().lastAddType !== type) await guard(() => H.setSettings({ lastAddType: type }));
    stockPhoto = null; stockResult = { serial: p.serial }; render();
  }
  async function saveOut(dest, isMarket) {
    const event = $("out-event") ? $("out-event").value.trim() : "";
    if (isMarket && !event) { toast("Add the event name first."); $("out-event").focus(); return; }
    const d = await guard(() => H.makeDelivery({ location: dest, serials: Array.from(stockSel), notes: isMarket ? event : null }));
    if (!d) return;
    if (isMarket) await guard(() => H.setSettings({ location: dest, event, eventSetOn: today() }));
    showAll = false;
    clearDraft();
    stockSel = new Set(); stockResult = null; stockMode = "sheet:" + d.id; render();
  }
  // Pieces of a delivery grouped by category in catalogue order, each group headed by its count (tracker 33, layout from tracker 34):
  // [{ code, label: "2 Earrings", serials: [...] }].
  function byType(serials) {
    const order = typeOrder();
    const by = new Map();
    serials.forEach((s) => {
      const t = (S.pieces.get(s) || {}).type || String(s).split(".")[1] || "?";
      if (!by.has(t)) by.set(t, []);
      by.get(t).push(s);
    });
    const plural = (name, n) => (n === 1 || /s$/i.test(name) ? name : name + "s");
    return Array.from(by.entries()).sort((a, b) => (order[a[0]] ?? 99) - (order[b[0]] ?? 99))
      .map(([t, list]) => ({ code: t, label: list.length + " " + plural((types().find((y) => y.code === t) || {}).name || t, list.length), serials: list.sort((x, y) => serialNum(x) - serialNum(y)) }));
  }
  function sheetLines(d) {
    const l = S.locations.get(d.location) || {};
    const isMarket = l.kind === "market";
    const total = d.serials.reduce((t, s) => t + Number((S.pieces.get(s) || {}).price || 0), 0);
    const lines = [D.business.name, isMarket ? "Market list" : "Delivery note", d.id, human(d.date), "To: " + (l.name || d.location) + (d.notes && isMarket ? " · " + d.notes : "")];
    if (termsText(l)) lines.push("Terms: " + termsText(l));
    const bold = [0, 1];
    // each category: a blank line, its count as a heading (no amount), then its pieces
    byType(d.serials).forEach((g) => {
      lines.push("");
      bold.push(lines.length); lines.push(g.label);
      g.serials.forEach((s) => { const p = S.pieces.get(s) || { name: s, price: 0 }; lines.push([s + "  " + p.name, money(p.price)]); });
    });
    lines.push("");
    bold.push(lines.length); lines.push(["Pieces: " + d.serials.length, "Retail value: " + money(total)]);
    const all = lines.concat(isMarket ? [] : ["", "Delivered by: ______________________", "Received by: _______________________", "Date: _____________"],
      ["", D.business.contact_name + " · " + D.business.contact_phone]);
    return { lines: all, bold, total, isMarket };
  }
  function renderSheet(body, back, id) {
    const d = S.deliveries.get(id);
    if (!d) { stockMode = "home"; renderStock(); return; }
    const { total, isMarket } = sheetLines(d);
    const open = d.status === "open" && !d.voided;
    const kind = isMarket ? "market list" : "delivery";
    const state = d.voided ? "<span class=\"pill void\">Voided</span>" : open ? "<span class=\"pill unsent\">Open</span>" : "<span class=\"pill sent\">Closed</span>";
    body.innerHTML = back + "<div class=\"sheet-view" + (d.voided ? " void" : "") + "\"><p class=\"info-serial\">" + esc(d.id) + " " + state + "</p>" +
      "<h3>" + (isMarket ? "Market list" : "Delivery note") + ": " + esc(locName(d.location)) + "</h3><p class=\"note-p\">" + esc(human(d.date)) + (d.notes ? " · " + esc(d.notes) : "") + "</p>" +
      (open ? "<p class=\"note-p\">Open: add or remove pieces, then close it when it is handed over. Leaving this screen keeps it open.</p>" : "") +
      "<ul class=\"lines\">" + (d.serials.length ? byType(d.serials).map((g) => "<li class=\"pick-group\"><b>" + esc(g.label) + "</b></li>" + g.serials.map((s) => { const p = S.pieces.get(s) || { name: s, price: 0 };
        return "<li data-info=\"" + esc(s) + "\"><span class=\"what\"><small>" + esc(s) + "</small><span>" + esc(p.name) + "</span></span><strong>" + esc(money(p.price)) + "</strong>" +
          (open ? "<button type=\"button\" class=\"mini danger\" data-unpick=\"" + esc(s) + "\" aria-label=\"Remove " + esc(s) + "\">Remove</button>" : "") + "</li>"; }).join("")).join("") : "<li class=\"empty\">No pieces left on it.</li>") + "</ul>" +
      "<p><strong>" + d.serials.length + " piece" + (d.serials.length === 1 ? "" : "s") + " · retail value " + esc(money(total)) + "</strong></p>" +
      (open ? "<button type=\"button\" class=\"btn\" id=\"sheet-add\">Add more pieces</button>" : "") +
      "<button type=\"button\" class=\"btn" + (open ? "" : " primary") + "\" id=\"sheet-share\" disabled>Preparing the sheet...</button>" +
      (open ? "<button type=\"button\" class=\"btn primary\" id=\"sheet-close\">Close this " + kind + "</button>" : "") +
      (!open && !d.voided ? "<button type=\"button\" class=\"link\" id=\"sheet-reopen\">Reopen it</button>" : "") +
      (d.voided ? "" : "<button type=\"button\" class=\"link danger\" id=\"sheet-void\">Void this " + kind + "</button>") +
      "<button type=\"button\" class=\"link danger\" id=\"sheet-delete\">Delete from this phone</button></div>";
    const key = JSON.stringify([d.id, d.voided, d.notes, termsText(S.locations.get(d.location) || {}), locName(d.location), d.serials.map((s) => { const p = S.pieces.get(s) || {}; return [s, p.name, p.price]; })]);
    const ready = (f) => { const b = $("sheet-share"); if (!b) return; b.disabled = false; b.textContent = "Share the sheet (image)"; b.onclick = () => shareFile(f, d.id); };
    if (sheetPng && sheetPng.key === key) ready(sheetPng.file);
    else { const { lines: ls, bold } = sheetLines(d); drawLines(ls, bold).then((blob) => { if (!blob) return; sheetPng = { key, file: new File([blob], d.id + ".png", { type: "image/png" }) }; ready(sheetPng.file); }); }
    if ($("sheet-add")) $("sheet-add").onclick = () => { stockSel = new Set(); stockResult = { dest: d.location, event: d.notes || "" }; stockMode = "out"; render(); window.scrollTo(0, 0); };
    if ($("sheet-close")) $("sheet-close").onclick = async () => { if (!(await guard(() => H.closeDelivery(d.id)))) return; render(); toast(d.id + " closed."); };
    if ($("sheet-reopen")) $("sheet-reopen").onclick = async () => { const c = H.newCtx(); H.put(c, "deliveries", Object.assign({}, d, { status: "open", closed_at: null })); await guard(() => H.commit(c)); render(); toast(d.id + " is open again."); };
    if ($("sheet-void")) $("sheet-void").onclick = async () => {
      if (!confirm("Void " + d.id + "? Its " + d.serials.length + " pieces go back to where they were before. The note stays, marked voided.")) return;
      if (!(await guard(() => H.voidDelivery(d.id)))) return; render(); toast(d.id + " voided.");
    };
    $("sheet-delete").onclick = async () => {
      const why = H.whyNotDelete(d.id);
      if (why) { alert("This " + kind + " cannot be deleted: " + why + ". Void it instead."); return; }
      if (!confirm("Delete " + d.id + " from this phone completely?" + (d.voided || !d.serials.length ? "" : " Its " + d.serials.length + " pieces go back to where they were before.") + " This cannot be undone.")) return;
      try { await H.deleteDelivery(d.id); } catch (e) { alert(e.message); return; }
      stockMode = "home"; render(); toast(d.id + " deleted.");
    };
  }
  function renderCheckResult(body, back) {
    const sc = S.stock_checks.get(stockResult.check);
    const settled = stockResult.settled;
    const said = stockResult.said || {};
    const row = (s, btns) => { const p = S.pieces.get(s) || { name: s }; return "<li class=\"" + (settled.includes(s) ? "" : "miss-row") + "\"><span class=\"what\"><small>" + esc(s) + "</small><span>" + esc(p.name) + "</span></span>" + (settled.includes(s) ? "<span class=\"pill " + (said[s] === "Missing" ? "unsent" : "sent") + "\">" + esc(said[s] || "Done") + "</span>" : btns) + "</li>"; };
    const isStore = H.locKind(sc.location) === "store";
    body.innerHTML = back + "<div class=\"done-card\"><p><strong>Stock check saved</strong> (" + esc(sc.id) + ", " + esc(locName(sc.location)) + "): " + sc.found.length + " seen, " + sc.missing.length + " missing, " + sc.unexpected.length + " not expected.</p></div>" +
      (sc.missing.length ? "<h3 class=\"sub\">Not seen: what happened?</h3>" + (isStore && featOn("store_reports") ? "<p class=\"note-p\">Sold adds it to the shop's " + esc(monthLabel(sc.date.slice(0, 7))) + " report. Missing keeps it at the shop, flagged, until it turns up or is settled.</p>" : "<p class=\"note-p\">Missing keeps it here, flagged, until it turns up or is settled.</p>") + "<ul class=\"lines\">" +
        sc.missing.map((s) => row(s, settleButtons(s, sc.location, isStore))).join("") + "</ul>" : "") +
      (sc.unexpected.length ? "<h3 class=\"sub\">Seen here but not expected</h3><ul class=\"lines\">" + sc.unexpected.map((s) => row(s, "<button type=\"button\" class=\"mini\" data-settle=\"here\" data-s=\"" + esc(s) + "\">Record it here</button>")).join("") + "</ul>" : "") +
      "<button type=\"button\" class=\"btn wide\" " + (sc.location !== "STUDIO" ? "data-shop=\"" + esc(sc.location) + "\">Done: back to " + esc(locName(sc.location)) : "data-stock=\"home\">Done") + "</button>";
  }
  $("stock-body").addEventListener("click", async (e) => {
    const nav = e.target.closest("[data-stock]");
    if (nav) {
      const m = nav.dataset.stock;
      stockSel = new Set(); stockResult = null; stockPhoto = m === "add-again" ? null : stockPhoto;
      stockMode = m === "add-again" ? "add" : m;
      if (m === "back") { const from = defaultBackFrom(); if (from) stockSel = new Set(H.piecesAt(from).map((p) => p.serial)); }
      if (m === "out") { const dr = loadDraft(); if (dr) { stockSel = new Set(dr.sel); stockResult = { dest: dr.dest, event: dr.event }; } }
      render(); window.scrollTo(0, 0); return;
    }
    const pl = e.target.closest("[data-place]");
    if (pl) { stockMode = "place:" + pl.dataset.place; render(); window.scrollTo(0, 0); return; }
    const sh = e.target.closest("[data-sheet]");
    if (sh) { stockMode = "sheet:" + sh.dataset.sheet; render(); window.scrollTo(0, 0); return; }
    const all = e.target.closest("[data-selall]");
    if (all) {
      const ps = Array.from(document.querySelectorAll("#stock-body [data-sel]")).filter((i) => (S.pieces.get(i.dataset.sel) || {}).type === all.dataset.selall).map((i) => i.dataset.sel);
      const on = ps.every((s) => stockSel.has(s));
      ps.forEach((s) => (on ? stockSel.delete(s) : stockSel.add(s)));
      const y = window.scrollY; renderStock(); window.scrollTo(0, y); return;
    }
    const st = e.target.closest("[data-settle]");
    if (st) {
      const s = st.dataset.s, k = st.dataset.settle;
      const onShop = stockMode.startsWith("shop:");
      const sc = onShop ? H.missingSince(s) : S.stock_checks.get(stockResult.check);
      if (!sc) return;
      const loc = sc.location;
      let ok = true;
      if (k === "missing") ok = true;   // nothing to save: the check already says it was not seen, so it stays flagged
      else if (k === "sold") {
        try { await H.addToReport(loc, sc.date.slice(0, 7), s); } catch (err) { alert(s + " could not go on the report: " + (err && err.message ? err.message : err) + "."); return; }
      } else if (k === "here") ok = await guard(() => H.movePieces([s], loc === "STUDIO" ? "returned" : "to_store", loc, "Found at " + locName(loc) + (onShop ? " after stock check " : " in stock check ") + sc.id));
      else ok = await guard(() => H.movePieces([s], k, k === "returned" ? "STUDIO" : loc, "From stock check " + sc.id));
      if (!ok) return;
      const word = { sold: "Sold, on the " + monthLabel(sc.date.slice(0, 7)) + " report", missing: "Missing", gifted: "Gifted", damaged: "Damaged", returned: "At Studio", here: "Recorded here" }[k];
      if (onShop) { const y = window.scrollY; renderStock(); window.scrollTo(0, y); toast(s + ": " + (k === "here" ? "found, no longer missing" : word.toLowerCase()) + "."); return; }
      stockResult.settled.push(s); stockResult.said = Object.assign(stockResult.said || {}, { [s]: word }); renderStock(); return;
    }
    const shopNav = e.target.closest("[data-shop]");
    if (shopNav) { stockMode = "shop:" + shopNav.dataset.shop; stockSel = new Set(); stockResult = null; render(); window.scrollTo(0, 0); return; }
    const repNav = e.target.closest("[data-report]");
    if (repNav) { const code = repNav.dataset.report; repDraft = draftFor(code, repNav.dataset.month || defaultReportMonth(code)); stockMode = "report:" + code; render(); window.scrollTo(0, 0); return; }
    const sg = e.target.closest("[data-shopgo]");
    if (sg && stockMode.startsWith("shop:")) {
      const code = stockMode.slice(5), g = sg.dataset.shopgo;
      stockSel = new Set();
      if (g === "check") { stockMode = "check"; stockResult = { at: code }; }
      if (g === "out") { stockMode = "out"; stockResult = { dest: code, event: H.locKind(code) === "market" && settings().location === code ? settings().event || "" : "" }; }
      if (g === "back") { stockMode = "back"; stockResult = { from: code }; stockSel = new Set(H.piecesAt(code).map((p) => p.serial)); }
      render(); window.scrollTo(0, 0); return;
    }
    const rs = e.target.closest("[data-rsel]");
    if (rs && repDraft) { const s = rs.dataset.rsel; if (s in repDraft.sel) delete repDraft.sel[s]; else repDraft.sel[s] = Number((S.pieces.get(s) || {}).price || 0); const y = window.scrollY; renderStock(); window.scrollTo(0, y); return; }
    const xd = e.target.closest("[data-xdel]");
    if (xd && repDraft) { repDraft.extra.splice(Number(xd.dataset.xdel), 1); renderStock(); return; }
    const un = e.target.closest("[data-unpick]");
    if (un && stockMode.startsWith("sheet:")) {
      const id = stockMode.slice(6);
      if (!(await guard(() => H.removeFromDelivery(id, un.dataset.unpick)))) return; renderStock(); toast(un.dataset.unpick + " taken off; it is back where it was.");
      return;
    }
    const info = e.target.closest("[data-info]");
    if (info && (stockMode.startsWith("sheet:") || stockMode.startsWith("shop:"))) showInfo(info.dataset.info);
  });
  $("stock-body").addEventListener("change", (e) => {
    const c = e.target.closest("[data-sel]");
    if (!c) return;
    if (c.checked) stockSel.add(c.dataset.sel); else stockSel.delete(c.dataset.sel);
    const y = window.scrollY; renderStock(); window.scrollTo(0, y);
  });
  $("grid-note").addEventListener("click", (e) => { const b = e.target.closest("[data-gridmode]"); if (b) { showAll = b.dataset.gridmode === "all"; render(); } });

  // ---------- costs and time (v1.7): white label features, each switched on in config receipt_app.features ----------
  const FEAT = D.app.features || {};
  const featOn = (f) => !!(FEAT[f] && FEAT[f].enabled);
  const TLC = FEAT.time_log || {};
  const COC = FEAT.costs || {};
  const costCats = () => (S.cost_categories.size ? byBootOrder(Array.from(S.cost_categories.values()), D.bootstrap.cost_categories || []) : (D.bootstrap.cost_categories || []));
  const catOf = (code) => costCats().find((c) => c.code === code) || { code, name: code };
  const liveCosts = () => Array.from(S.costs.values()).filter((c) => !c.voided);
  const liveTime = () => Array.from(S.time_entries.values()).filter((t) => !t.voided);
  const hrs = (n) => String(Math.round(n * 100) / 100) + " h";
  const byNewest = (a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.created_at < b.created_at ? 1 : -1));
  const sumOf = (list, f) => list.reduce((t, x) => t + Number(x[f] || 0), 0);
  // The market in progress (event used today or yesterday): hours at a market and costs for it carry its event name,
  // so a market picked on the Sales screen shows its own costs and hours.
  function currentEvent() {
    const st = settings();
    if (!st.event) return null;
    let lastUse = st.eventSetOn || "";
    S.sales.forEach((s) => { if ((s.event || "").trim() === st.event && s.date > lastUse) lastUse = s.date; });
    return lastUse >= shiftDay(today(), -1) ? st.event : null;
  }

  // Log time: two taps from the header on any screen (the activity is remembered; an hours button saves).
  let timeDay = "today", timeAct = null;
  function openTimeSheet() {
    const acts = TLC.activities || [];
    if (!acts.includes(timeAct)) timeAct = acts.includes(settings().lastActivity) ? settings().lastActivity : acts[0];
    const date = timeDay === "today" ? today() : timeDay === "yesterday" ? shiftDay(today(), -1) : timeDay;
    const week = sumOf(liveTime().filter((t) => t.date >= shiftDay(today(), -6) && t.date <= today()), "hours");
    const recent = liveTime().sort(byNewest).slice(0, 3);
    const dayBtn = (v, label) => "<button type=\"button\" class=\"seg-btn" + (timeDay === v || (v === "other" && !["today", "yesterday"].includes(timeDay)) ? " on" : "") + "\" data-tday=\"" + v + "\">" + label + "</button>";
    $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button>" +
      "<h3>Log time</h3>" +
      "<div class=\"seg\" role=\"group\" aria-label=\"Day\">" + dayBtn("today", "Today") + dayBtn("yesterday", "Yesterday") + dayBtn("other", "Other day") + "</div>" +
      (["today", "yesterday"].includes(timeDay) ? "" : "<label class=\"field\" style=\"margin-top:4px\"><span>Day</span><input type=\"date\" id=\"time-date\" value=\"" + esc(date) + "\" max=\"" + today() + "\"></label>") +
      "<div class=\"chips wrap\" role=\"group\" aria-label=\"Activity\">" + acts.map((a) => "<button type=\"button\" class=\"chip" + (a === timeAct ? " on" : "") + "\" data-tact=\"" + esc(a) + "\">" + esc(a) + "</button>").join("") + "</div>" +
      "<p class=\"note-p\">Tap the hours to save" + (timeDay === "today" ? "" : " for " + esc(human(date, true))) + ".</p>" +
      "<div class=\"hours\">" + (TLC.quick_hours || [1, 2, 4]).map((h) => "<button type=\"button\" data-hours=\"" + h + "\">" + esc(String(h)) + " h</button>").join("") + "</div>" +
      "<div class=\"time-other\"><input id=\"time-other\" type=\"number\" inputmode=\"decimal\" min=\"0.25\" max=\"24\" step=\"0.25\" placeholder=\"Other, for example 1.5\" aria-label=\"Other number of hours\"><button type=\"button\" class=\"btn primary small\" id=\"time-other-save\">Save</button></div>" +
      "<p class=\"note-p\">Last 7 days: <b>" + esc(hrs(week)) + "</b></p>" +
      (recent.length ? "<ul class=\"lines\">" + recent.map((t) => "<li><span class=\"what\"><small>" + esc(human(t.date, true)) + "</small><span>" + esc(t.activity) + (t.event ? " · " + esc(t.event) : "") + "</span></span><strong>" + esc(hrs(t.hours)) + "</strong></li>").join("") + "</ul>" : "");
    $("info").hidden = false;
    const card = $("info-card");
    card.querySelectorAll("[data-tday]").forEach((b) => { b.onclick = () => { timeDay = b.dataset.tday === "other" ? shiftDay(today(), -2) : b.dataset.tday; openTimeSheet(); }; });
    if ($("time-date")) $("time-date").onchange = (e) => { if (e.target.value) { timeDay = e.target.value > today() ? today() : e.target.value; openTimeSheet(); } };
    card.querySelectorAll("[data-tact]").forEach((b) => { b.onclick = () => { timeAct = b.dataset.tact; card.querySelectorAll("[data-tact]").forEach((x) => x.classList.toggle("on", x === b)); }; });
    card.querySelectorAll("[data-hours]").forEach((b) => { b.onclick = () => logTime(Number(b.dataset.hours), date); });
    $("time-other-save").onclick = () => {
      const v = Number($("time-other").value);
      if (!(v > 0 && v <= 24)) { toast("Type the hours, from 0.25 to 24."); return; }
      logTime(v, date);
    };
  }
  let timeSaving = false;
  async function logTime(hours, date) {
    if (timeSaving) return;   // a double tap saves once
    timeSaving = true;
    try {
      const act = timeAct;
      const t = await guard(() => H.addTime({ date, hours, activity: act, event: act === TLC.market_activity ? currentEvent() : null }));
      if (!t) return;
      if (settings().lastActivity !== act) await guard(() => H.setSettings({ lastActivity: act }));
      timeDay = "today";
      $("info").hidden = true; render();
      toast(hrs(hours) + " " + act + " logged" + (date === today() ? "" : " for " + human(date)) + ".", "Undo", async () => { if (!(await guard(() => H.voidTime(t.id)))) return; render(); toast("Time entry undone."); });
    } finally { timeSaving = false; }
  }
  $("quick-time").hidden = !featOn("time_log");
  $("quick-time").addEventListener("click", () => { timeDay = "today"; openTimeSheet(); });

  // Costs screen: log a cost (amount, category, description; the rest optional), hours, this month by category, recent entries.
  let costCat = null, costDraft = null, costPhoto = null, costAll = false, costEdit = null;
  let costRange = "month", costFrom = "", costTo = "";   // the period the totals and the list show (v1.13, tracker 68)
  const COST_FIELDS = ["cost-amount", "cost-desc", "cost-qty", "cost-unit", "cost-date", "cost-paid", "cost-contact", "cost-place", "cost-notes"];
  // Suppliers already used, newest first, each with the latest contact given for it (tracker 66).
  function suppliers() {
    const by = new Map();
    Array.from(S.costs.values()).sort(byNewest).forEach((c) => {
      const n = (c.paid_to || "").trim();
      if (!n) return;
      const k = n.toLowerCase();
      if (!by.has(k)) by.set(k, { name: n, contact: c.supplier_contact || "" });
      else if (!by.get(k).contact && c.supplier_contact) by.get(k).contact = c.supplier_contact;
    });
    return Array.from(by.values());
  }
  function costPeriodTest() {
    const t = today(), month = t.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const last = isoDate(new Date(y, m - 2, 1)).slice(0, 7), three = isoDate(new Date(y, m - 3, 1));
    return { month: (c) => c.date.slice(0, 7) === month, lastmonth: (c) => c.date.slice(0, 7) === last, three: (c) => c.date >= three,
      year: (c) => c.date.slice(0, 4) === t.slice(0, 4), all: () => true,
      custom: (c) => (!costFrom || c.date >= costFrom) && (!costTo || c.date <= costTo) }[costRange] || (() => true);
  }
  function costPeriodLabel() {
    if (costRange === "custom") return costFrom || costTo ? (costFrom ? human(costFrom) : "Start") + " to " + (costTo ? human(costTo) : "today") : "Chosen dates";
    return { month: "This month", lastmonth: "Last month", three: "Last 3 months", year: "This year", all: "All time" }[costRange];
  }
  function costForm() {
    const cats = costCats().filter((c) => c.active !== false);
    if (!cats.some((c) => c.code === costCat)) costCat = cats.some((c) => c.code === settings().lastCostCat) ? settings().lastCostCat : (cats[0] || {}).code;
    const d = costDraft || {};
    const cat = catOf(costCat);
    const isMat = costCat === COC.materials_category;
    const opt = (v, label, sel) => "<option value=\"" + esc(v) + "\"" + (v === sel ? " selected" : "") + ">" + esc(label) + "</option>";
    const editing = costEdit && S.costs.get(costEdit);
    return "<h2>" + (editing ? "Edit cost " + esc(editing.id) : "Log a cost") + "</h2>" +
      "<label class=\"field cost-amount\"><span>Amount</span><input id=\"cost-amount\" type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"0.01\" placeholder=\"" + esc(CUR) + "\" value=\"" + esc(d.amount == null ? "" : d.amount) + "\"></label>" +
      "<div class=\"field\"><span>Category</span><div class=\"chips wrap\" id=\"cost-cats\" role=\"group\" aria-label=\"Category\">" + cats.map((c) => "<button type=\"button\" class=\"chip" + (c.code === costCat ? " on" : "") + "\" data-cat=\"" + esc(c.code) + "\">" + esc(c.name) + "</button>").join("") + "</div>" +
      "<small class=\"note\" id=\"cost-cat-note\">" + esc(cat.notes || "") + "</small></div>" +
      "<label class=\"field\"><span>What it was <em id=\"cost-desc-opt\">" + (costCat === "other" ? "" : "optional") + "</em></span><input id=\"cost-desc\" type=\"text\" autocapitalize=\"sentences\" placeholder=\"For example gold wire\" value=\"" + esc(d.description || "") + "\"></label>" +
      "<div class=\"field\" id=\"cost-mat\"" + (isMat ? "" : " hidden") + "><span>Quantity <em>optional</em></span><div class=\"time-other\" style=\"margin-top:0\"><input id=\"cost-qty\" type=\"number\" inputmode=\"decimal\" min=\"0\" step=\"any\" placeholder=\"2\" value=\"" + esc(d.qty == null ? "" : d.qty) + "\" aria-label=\"Quantity\"><input id=\"cost-unit\" type=\"text\" list=\"cost-units\" placeholder=\"rolls\" value=\"" + esc(d.unit || "") + "\" aria-label=\"Unit\"></div>" +
      "<datalist id=\"cost-units\">" + (COC.units || []).map((u) => "<option value=\"" + esc(u) + "\">").join("") + "</datalist></div>" +
      "<label class=\"field\"><span>Supplier or paid to <em>optional</em></span><input id=\"cost-paid\" type=\"text\" autocapitalize=\"words\" list=\"cost-suppliers\" value=\"" + esc(d.paid_to || "") + "\"></label>" +
      "<datalist id=\"cost-suppliers\">" + suppliers().map((x) => "<option value=\"" + esc(x.name) + "\">").join("") + "</datalist>" +
      "<label class=\"field\"><span>Supplier contact <em>optional</em></span><input id=\"cost-contact\" type=\"text\" placeholder=\"Phone, email or Instagram\" value=\"" + esc(d.supplier_contact || "") + "\"></label>" +
      "<label class=\"field\"><span>Notes <em>optional</em></span><input id=\"cost-notes\" type=\"text\" autocapitalize=\"sentences\" value=\"" + esc(d.notes || "") + "\"></label>" +
      "<details class=\"cost-more\"" + (d.location || (d.date && d.date !== today()) || editing ? " open" : "") + "><summary>More: day, place, receipt photo</summary>" +
      "<label class=\"field\"><span>Day</span><input id=\"cost-date\" type=\"date\" value=\"" + esc(d.date || today()) + "\" max=\"" + today() + "\"></label>" +
      "<label class=\"field\"><span>For a place <em>optional</em></span><select id=\"cost-place\">" + opt("", "General (no place)", d.location || "") + locs().map((l) => opt(l.code, l.name, d.location || "")).join("") + "</select></label>" +
      "<div class=\"cc-photo\"><button type=\"button\" class=\"btn\" id=\"cost-photo-btn\">" + (costPhoto || (editing && editing.receipt) ? "Retake receipt photo" : "Add receipt photo") + "</button><input id=\"cost-photo\" type=\"file\" accept=\"image/*\" hidden>" +
      (costPhoto ? "<img src=\"" + esc(costPhoto) + "\" alt=\"Receipt\">" : "") + "</div></details>" +
      "<p class=\"hint\" id=\"cost-hint\" hidden></p><button type=\"button\" class=\"btn primary\" id=\"cost-save\">" + (editing ? "Save changes" : "Save cost") + "</button>" +
      (editing ? "<button type=\"button\" class=\"btn\" id=\"cost-cancel\">Cancel</button>" : "");
  }
  function costRow(c) {
    const what = [c.description, c.qty != null ? c.qty + (c.unit ? " " + c.unit : "") : ""].filter(Boolean).join(", ") || catOf(c.category).name;
    const more = [c.paid_to ? c.paid_to + (c.supplier_contact ? " (" + c.supplier_contact + ")" : "") : "", c.location ? locName(c.location) : "", c.event].filter(Boolean).join(" · ");
    return "<li class=\"" + (c.voided ? "void" : "") + "\"><span class=\"what\"><small>" + esc(human(c.date)) + " · " + esc(catOf(c.category).name) + (c.voided ? " · voided" : "") + "</small><span>" + esc(what) + "</span>" +
      (more ? "<small>" + esc(more) + "</small>" : "") + (c.notes ? "<small>" + esc(c.notes) + "</small>" : "") +
      "<span class=\"btn-row\">" + (c.voided ? "" : "<button type=\"button\" class=\"mini\" data-cost-edit=\"" + esc(c.id) + "\">Edit</button>") + "<button type=\"button\" class=\"mini\" data-cost-again=\"" + esc(c.id) + "\">Log again</button>" +
      (c.receipt ? "<button type=\"button\" class=\"mini\" data-cost-receipt=\"" + esc(c.id) + "\">Receipt</button>" : "") +
      (c.voided ? "" : "<button type=\"button\" class=\"mini danger\" data-cost-void=\"" + esc(c.id) + "\">Void</button>") + "</span></span><strong>" + esc(money(c.amount)) + "</strong></li>";
  }
  function renderCosts() {
    const body = $("costs-body");
    const month = today().slice(0, 7);
    let html = "";
    if (featOn("costs")) html += costForm();
    if (featOn("time_log")) {
      const mt = liveTime().filter((t) => t.date.slice(0, 7) === month);
      const byAct = new Map();
      mt.forEach((t) => byAct.set(t.activity, (byAct.get(t.activity) || 0) + t.hours));
      const recent = Array.from(S.time_entries.values()).sort(byNewest).slice(0, 8);
      html += "<h2>Time</h2><button type=\"button\" class=\"btn primary\" id=\"open-time\">Log time</button>" +
        "<p class=\"note-p\">Also from <b>+ Time</b> at the top of every screen. This month: <b>" + esc(hrs(sumOf(mt, "hours"))) + "</b>" +
        (byAct.size ? " (" + Array.from(byAct.entries()).map(([a, h]) => esc(a) + " " + esc(hrs(h))).join(", ") + ")" : "") + ".</p>" +
        (recent.length ? "<ul class=\"lines cost-list\">" + recent.map((t) => "<li class=\"" + (t.voided ? "void" : "") + "\"><span class=\"what\"><small>" + esc(human(t.date, true)) + (t.voided ? " · voided" : "") + "</small><span>" + esc(t.activity) + (t.event ? " · " + esc(t.event) : "") + "</span>" +
          (t.voided ? "" : "<span class=\"btn-row\"><button type=\"button\" class=\"mini danger\" data-time-void=\"" + esc(t.id) + "\">Void</button></span>") + "</span><strong>" + esc(hrs(t.hours)) + "</strong></li>").join("") + "</ul>" : "");
    }
    if (featOn("costs")) {
      const inPeriod = costPeriodTest();
      const mc = liveCosts().filter(inPeriod);
      const byCat = new Map();
      mc.forEach((c) => byCat.set(c.category, (byCat.get(c.category) || 0) + Number(c.amount)));
      const all = Array.from(S.costs.values()).filter(inPeriod).sort(byNewest);
      const shown = costAll ? all : all.slice(0, 15);
      const po = (v, label) => "<option value=\"" + v + "\"" + (v === costRange ? " selected" : "") + ">" + label + "</option>";
      html += "<label class=\"range-pick\"><span>Show</span><select id=\"cost-range\" aria-label=\"Which costs to show\">" + po("month", "This month") + po("lastmonth", "Last month") + po("three", "Last 3 months") + po("year", "This year") + po("all", "All time") + po("custom", "Choose dates...") + "</select></label>" +
        (costRange === "custom" ? "<div class=\"range-dates\"><label>From<input type=\"date\" id=\"cost-from\" value=\"" + esc(costFrom) + "\"></label><label>To<input type=\"date\" id=\"cost-to\" value=\"" + esc(costTo) + "\"></label></div>" : "") +
        "<h2>Costs, " + esc(costPeriodLabel().toLowerCase()) + ": " + esc(money(sumOf(mc, "amount"))) + "</h2>" +
        (byCat.size ? "<ul class=\"lines cat-totals\">" + costCats().filter((c) => byCat.has(c.code)).map((c) => "<li><span class=\"what\"><span>" + esc(c.name) + "</span></span><strong>" + esc(money(byCat.get(c.code))) + "</strong></li>").join("") + "</ul>" : "<p class=\"empty\">No costs in this period.</p>") +
        "<h2>The costs (" + all.length + ")</h2>" + (all.length ? "<ul class=\"lines cost-list\">" + shown.map(costRow).join("") + "</ul>" + (all.length > shown.length ? "<button type=\"button\" class=\"link\" id=\"cost-all\">Show all " + all.length + "</button>" : "") : "<p class=\"empty\">None in this period.</p>") +
        "<p class=\"note-p\">For the profit of a month or a market, pick it under Show on the Sales screen.</p>";
    }
    body.innerHTML = html;
    if ($("open-time")) $("open-time").onclick = () => { timeDay = "today"; openTimeSheet(); };
    if ($("cost-all")) $("cost-all").onclick = () => { costAll = true; renderCosts(); };
    if (!featOn("costs")) return;
    $("cost-photo-btn").onclick = () => $("cost-photo").click();
    $("cost-photo").onchange = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return; shrinkPhoto(f, 1200, 0.78).then((u) => { costPhoto = u; keepCostFields(() => renderCosts()); $("costs-body").querySelector(".cost-more").open = true; }).catch(() => toast("That photo could not be read.")); };
    $("cost-save").onclick = saveCost;
    if ($("cost-cancel")) $("cost-cancel").onclick = () => { costEdit = null; costDraft = null; costPhoto = null; renderCosts(); };
    $("cost-paid").addEventListener("change", (e) => {   // a known supplier fills its contact when the contact is empty
      const x = suppliers().find((v) => v.name.toLowerCase() === e.target.value.trim().toLowerCase());
      if (x && x.contact && !$("cost-contact").value.trim()) $("cost-contact").value = x.contact;
    });
  }
  function keepCostFields(fn) {
    const vals = Object.fromEntries(COST_FIELDS.map((i) => [i, $(i) ? $(i).value : ""]));
    fn();
    COST_FIELDS.forEach((i) => { if ($(i)) $(i).value = vals[i]; });
  }
  let costSaving = false;
  async function saveCost() {
    if (costSaving) return;
    const hint = $("cost-hint");
    const amount = Number($("cost-amount").value);
    const desc = $("cost-desc").value.trim();
    const need = !($("cost-amount").value.trim() && amount > 0) ? "Type the amount." : !costCat ? "Pick a category." : costCat === "other" && !desc ? "Say what it was (needed for Other)." : "";
    if (need) { hint.textContent = need; hint.hidden = false; return; }
    const place = $("cost-place").value;
    const isMat = costCat === COC.materials_category;
    const ev = currentEvent();
    costSaving = true;
    try {
      const fields = { date: $("cost-date").value || today(), category: costCat, description: desc, amount: H.cents(amount),
        qty: isMat && $("cost-qty").value.trim() ? Number($("cost-qty").value) : null, unit: isMat ? $("cost-unit").value : null,
        location: place, paid_to: $("cost-paid").value, supplier_contact: $("cost-contact").value, notes: $("cost-notes").value, receiptDataUrl: costPhoto };
      if (costEdit) {
        const id = costEdit;
        const done = await guard(() => H.updateCost(id, fields));
        if (!done) return;
        costEdit = null; costDraft = null; costPhoto = null;
        render(); toast(id + " saved: " + money(done.amount) + " " + catOf(done.category).name + ".");
        return;
      }
      const c = await guard(() => H.addCost(Object.assign(fields, { event: ev && place && place === settings().location ? ev : null })));
      if (!c) return;
      if (settings().lastCostCat !== costCat) await guard(() => H.setSettings({ lastCostCat: costCat }));
      costDraft = null; costPhoto = null;
      render(); window.scrollTo(0, 0);
      toast(money(c.amount) + " " + catOf(c.category).name + " logged" + (c.date === today() ? "" : " for " + human(c.date)) + ".", "Undo", async () => { if (!(await guard(() => H.voidCost(c.id)))) return; render(); toast(c.id + " undone."); });
    } finally { costSaving = false; }
  }
  $("costs-body").addEventListener("change", (e) => {   // the period picker keeps whatever is typed in the form
    if (e.target.id === "cost-range") { costRange = e.target.value; costAll = false; keepCostFields(renderCosts); }
    if (e.target.id === "cost-from") { costFrom = e.target.value; keepCostFields(renderCosts); }
    if (e.target.id === "cost-to") { costTo = e.target.value; keepCostFields(renderCosts); }
  });
  $("costs-body").addEventListener("click", async (e) => {
    const cat = e.target.closest("[data-cat]");
    if (cat) {
      costCat = cat.dataset.cat;
      document.querySelectorAll("#cost-cats [data-cat]").forEach((b) => b.classList.toggle("on", b === cat));
      $("cost-cat-note").textContent = catOf(costCat).notes || "";
      $("cost-mat").hidden = costCat !== COC.materials_category;
      $("cost-desc-opt").textContent = costCat === "other" ? "" : "optional";
      return;
    }
    const again = e.target.closest("[data-cost-again]");
    if (again) {
      const c = S.costs.get(again.dataset.costAgain);
      costDraft = { amount: c.amount, description: c.description, qty: c.qty, unit: c.unit, paid_to: c.paid_to, supplier_contact: c.supplier_contact, location: c.location };
      costCat = c.category; costPhoto = null; costEdit = null;
      renderCosts(); window.scrollTo(0, 0);
      toast("Filled in from " + human(c.date) + ". Check the amount, then Save cost.");
      return;
    }
    const ed = e.target.closest("[data-cost-edit]");
    if (ed) {   // edit a cost in place (tracker 67): the same form, filled in, saved as a new revision of the same record
      const c = S.costs.get(ed.dataset.costEdit);
      costEdit = c.id; costCat = c.category; costPhoto = null;
      costDraft = { amount: c.amount, description: c.description, qty: c.qty, unit: c.unit, paid_to: c.paid_to, supplier_contact: c.supplier_contact, location: c.location, notes: c.notes, date: c.date };
      renderCosts(); window.scrollTo(0, 0);
      return;
    }
    const rc = e.target.closest("[data-cost-receipt]");
    if (rc) {
      const c = S.costs.get(rc.dataset.costReceipt);
      $("info-card").innerHTML = "<button type=\"button\" class=\"x info-close\" data-close=\"1\" aria-label=\"Close\">&times;</button><p class=\"info-serial\">" + esc(c.id) + " · " + esc(money(c.amount)) + "</p><h3>Receipt</h3><img src=\"" + esc(H.fileUrl(c.receipt)) + "\" alt=\"Receipt photo\" style=\"width:100%;border-radius:10px\">";
      $("info").hidden = false;
      return;
    }
    const v = e.target.closest("[data-cost-void]");
    if (v) {
      const c = S.costs.get(v.dataset.costVoid);
      if (!confirm("Void this cost (" + catOf(c.category).name + ", " + money(c.amount) + ")? It stays in the list, crossed out, and leaves the totals.")) return;
      if (!(await guard(() => H.voidCost(c.id)))) return; render(); toast("Cost voided.");
      return;
    }
    const tv = e.target.closest("[data-time-void]");
    if (tv) {
      const t = S.time_entries.get(tv.dataset.timeVoid);
      if (!confirm("Void " + hrs(t.hours) + " " + t.activity + " on " + human(t.date) + "?")) return;
      if (!(await guard(() => H.voidTime(t.id)))) return; render(); toast("Time entry voided.");
    }
  });

  // Profit for the range picked on the Sales screen: money in (sales here, shop payouts from store reports), costs, hours.
  function profitBox(test) {
    if (!featOn("profit")) return "";
    const salesIn = sumOf(live().filter(test), "total");
    const monthEnd = (m) => { const [y, mo] = m.split("-").map(Number); return m + "-" + pad(new Date(y, mo, 0).getDate()); };
    const reports = Array.from(S.store_reports.values()).filter((r) => r.net != null && test({ date: monthEnd(r.month), event: null }));
    const payouts = sumOf(reports, "net");
    const costs = featOn("costs") ? liveCosts().filter(test) : [];
    const costOut = sumOf(costs, "amount");
    const hours = featOn("time_log") ? sumOf(liveTime().filter(test), "hours") : 0;
    if (!salesIn && !payouts && !costs.length && !hours) return "";
    const profit = salesIn + payouts - costOut;
    const rate = Number(TLC.hourly_rate) || 0;
    const row = (label, v, cls) => "<div" + (cls ? " class=\"" + cls + "\"" : "") + "><span>" + esc(label) + "</span><b>" + esc(v) + "</b></div>";
    return "<div class=\"profit\" id=\"profit-box\"><h3>Profit</h3>" +
      row("Sales", money(salesIn)) + (reports.length ? row("Shop payouts (" + reports.length + " report" + (reports.length === 1 ? "" : "s") + ")", money(payouts)) : "") +
      (featOn("costs") ? row("Costs (" + costs.length + ")", "- " + money(costOut)) : "") +
      row("Profit", (profit < 0 ? "- " : "") + money(Math.abs(profit)), "big") +
      (hours ? row("Time", hrs(hours)) + row("Per hour", (profit < 0 ? "- " : "") + money(Math.round(Math.abs(profit) / hours))) : "") +
      (hours && rate ? row("Time at " + money(rate) + " an hour", "- " + money(H.cents(hours * rate))) + row("Profit after time", money(H.cents(profit - hours * rate)), "big") : "") +
      "<small>From what is on this phone: sales, shop payouts from store reports, costs and hours logged here." + (range.startsWith("market:") ? " For a market, only costs and hours logged during it." : "") + "</small></div>";
  }

  function render() {
    document.title = D.app.app_name || D.business.name;
    // The bottom bar: hidden only during checkout (buyer and receipt); a page reached from a tab keeps that tab lit.
    const tab = { customers: "sales", archive: "stock", costs: "more" }[screen] || screen;
    const flow = screen === "buyer" || screen === "receipt";
    $("tabs").hidden = flow;
    document.body.classList.toggle("has-tabs", !flow);
    document.querySelectorAll("#tabs [data-tab]").forEach((b) => { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false"); });
    if (screen === "pick") renderPick();
    if (screen === "buyer") renderBuyer();
    if (screen === "receipt") renderReceipt();
    if (screen === "sales") renderSales();
    if (screen === "more") renderMore();
    if (screen === "archive") renderArchive();
    if (screen === "stock") renderStock();
    if (screen === "customers") renderCustomers();
    if (screen === "costs") renderCosts();
    renderBar();
    renderStatus();
  }

  // ---------- demo mode (config receipt_app.demo): a public demo with made-up records ----------
  // On first open the phone is empty, so the bundled demo file (a restore) is taken in. Reset demo takes it in again,
  // replacing whatever the visitor did. Nothing leaves the browser.
  const DEMO = D.app.demo && D.app.demo.file ? D.app.demo : null;
  async function loadDemo() {
    const buf = await (await fetch(DEMO.file, { cache: "no-cache" })).arrayBuffer();
    const p = await H.readFile(new File([buf], DEMO.file, { type: "application/json" }));
    if (p.error) throw new Error(p.error.join("; "));
    await H.apply(p);
  }
  async function startDemo() {
    if (!DEMO) return;
    const note = document.createElement("div");
    note.className = "demo-note"; note.id = "demo-note";
    note.innerHTML = "<span>" + esc(DEMO.note || "Demo with made-up data.") + "</span><button type=\"button\" class=\"link\" id=\"demo-reset\">Reset demo</button>";
    document.querySelector("header.top").after(note);
    $("demo-reset").onclick = async () => {
      if (!confirm("Put the demo back to how it started? Anything you did here is replaced.")) return;
      if (!(await guard(loadDemo))) return;
      cart = []; go("pick"); toast("Demo reset.");
    };
    if (!H.S.pieces.size) { try { await loadDemo(); } catch (e) { toast("The demo data could not be loaded (" + e.message + ")."); } }
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(() => setTimeout(checkOffline, 1500)).catch(() => checkOffline());
  }
  (async () => {
    try {
      await H.load();
      const moved = await H.migrateLegacy();
      if (moved) toast(moved + " sale" + (moved === 1 ? "" : "s") + " moved into the new storage.");
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch (e) {
      document.body.insertAdjacentHTML("afterbegin", "<p class=\"hint\" style=\"margin:16px\">The phone's storage could not be opened (" + esc(e.message) + "). Do not sell on this phone; get help first.</p>");
      return;
    }
    await startDemo();
    window.__ready = true;
    if (MOVED) go("more"); else render();
  })();
})();
