// Screenshots of the demo for the README, at phone size, from the built app (made-up data only).
// Usage (from the repository root, after python3 _tools/build_receipt_app.py): node demo/screenshots.mjs
// Writes docs/screenshots/*.png. Needs Google Chrome and Node 22 or newer.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dist = path.join(ROOT, "Dashboard/src/receipt-mvp/dist");
const shots = path.join(ROOT, "docs/screenshots");
if (!fs.existsSync(path.join(dist, "demo.maker.json"))) { console.error("fail: build the demo first (python3 _tools/build_receipt_app.py)"); process.exit(1); }
fs.mkdirSync(shots, { recursive: true });
const PORT = 8793, DBG = 9393;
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
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "maker-shots-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
process.on("exit", () => { try { chrome.kill(); } catch {} try { fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5 }); } catch {} });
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
const ev = async (expr) => { const x = await cdp("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); return x.result.result && x.result.result.value; };
const shot = async (name) => { await sleep(500); const x = await cdp("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(shots, name + ".png"), Buffer.from(x.result.data, "base64")); console.log("docs/screenshots/" + name + ".png"); };

await cdp("Page.enable"); await cdp("Runtime.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp("Page.navigate", { url: `http://localhost:${PORT}/` });
for (let i = 0; i < 100; i++) { if (await ev(`return !!window.__ready && Hub.S.pieces.size > 0`)) break; await sleep(150); }
await ev(`await Promise.all([...document.querySelectorAll('#grid img')].map(i => i.decode().catch(() => {}))); return 1`);
await shot("1-sell");
await ev(`[...document.querySelectorAll('#grid .tile')].slice(0, 2).forEach(t => t.click()); return 1`);
await shot("2-cart");
await ev(`document.getElementById('bar-btn').click(); await new Promise(r => setTimeout(r, 300));
  document.getElementById('buyer-name').value = 'Aaliyah M.'; document.getElementById('buyer-contact').value = '868 555 0101'; return 1`);
await shot("3-buyer");
await ev(`location.reload(); return 1`); await sleep(2500);
await ev(`document.querySelector('#tabs [data-go=sales]').click(); return 1`);
await shot("4-sales-and-profit");
await ev(`document.querySelector('#tabs [data-go=stock]').click(); return 1`);
await shot("5-stock");
await ev(`document.querySelector('[data-shop=SEAGRAPE]').click(); return 1`);
await shot("6-shop-page");
server.close();
process.exit(0);
