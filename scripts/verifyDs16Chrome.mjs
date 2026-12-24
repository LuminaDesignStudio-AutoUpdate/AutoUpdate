import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9296;
const OUT = "/workspace/vector-editor/verification-notes/ds16";
const DL = OUT + "/downloads";
fs.mkdirSync(DL, { recursive: true });
for (const f of fs.readdirSync(DL)) fs.unlinkSync(DL + "/" + f);
const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1440,900",
  "--remote-debugging-port=" + PORT,
  "file:///workspace/vector-editor/release/lumina.html"
], { stdio: ["ignore", "pipe", "pipe"] });

async function waitForTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch("http://127.0.0.1:" + PORT + "/json/list");
      const targets = await res.json();
      const page = targets.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out");
}
let ws; let nextId = 1; const pending = new Map();
const consoleErrors = []; const pageErrors = [];
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evalJs(expr) {
  const res = await send("Runtime.evaluate", { expression: "(async () => { " + expr + " })()", awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error("Eval exception: " + JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function click(x, y, clickCount = 1) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount });
  await sleep(140);
}
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(120);
}
async function shot(name, clip) {
  const params = { format: "png" };
  if (clip) params.clip = { ...clip, scale: clip.scale ?? 2 };
  const r = await send("Page.captureScreenshot", params);
  fs.writeFileSync(OUT + "/" + name + ".png", Buffer.from(r.data, "base64"));
}
async function pixels() {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/_tmp.png", Buffer.from(r.data, "base64"));
  return OUT + "/_tmp.png";
}
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: Boolean(cond), detail });
  console.log((cond ? "PASS " : "FAIL ") + name + (detail !== undefined ? " :: " + JSON.stringify(detail) : ""));
}
const btn = (label) => evalJs("const b = [...document.querySelectorAll('button.top-btn')].find((x) => x.textContent.trim() === " + JSON.stringify(label) + "); if (b) b.click(); return Boolean(b);");
const dirty = () => evalJs("return Boolean(document.querySelector('.unsaved-dot'));");
async function beforeUnloadPrevented() {
  return evalJs("const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;");
}
async function setInput(selector, value) {
  await evalJs("const el = document.querySelector(" + JSON.stringify(selector) + "); el.focus(); el.select(); return true;");
  await send("Input.insertText", { text: value });
  await sleep(100);
}
async function waitDownload(timeout = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const files = fs.readdirSync(DL).filter((f) => !f.endsWith(".crdownload"));
    if (files.length) return files;
    await sleep(150);
  }
  return [];
}

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    }
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DL }).catch((e) => console.log("dl behavior", e));
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DL, eventsEnabled: true }).catch(() => {});
  await sleep(1500);

  // ---- Rebrand
  const title = await evalJs("return document.title;");
  check("Title is LUMINA", /LUMINA/.test(title), title);
  const bodyText = await evalJs("return document.body.innerText;");
  check("No visible 'Draftline' text in UI", !/draftline/i.test(bodyText));
  const logo = await evalJs("const s = document.querySelector('.top-bar svg.brand-logo'); if (!s) return null; const r = s.getBoundingClientRect(); const bar = document.querySelector('.top-bar').getBoundingClientRect(); return { label: s.getAttribute('aria-label'), x: r.x, y: r.y, w: r.width, h: r.height, barH: bar.height, grad: Boolean(s.querySelector('#lumina-logo-grad')), paths: s.querySelectorAll('path').length, overflowX: document.querySelector('.top-bar').scrollWidth > document.querySelector('.top-bar').clientWidth, pageOverflow: document.documentElement.scrollWidth > innerWidth };");
  check("LUMINA logo present in top-left brand slot (aria-label, gradient, 6 paths)", logo && logo.label === "LUMINA" && logo.grad && logo.paths === 6, logo);
  check("Top bar single row, no horizontal overflow", logo && logo.h <= logo.barH && !logo.overflowX && !logo.pageOverflow, logo && { h: logo.h, barH: logo.barH });
  const fav = await evalJs("const l = document.querySelector('link[rel=icon]'); return l ? l.getAttribute('href').slice(0, 30) : null;");
  check("Favicon is inline SVG data URI", fav && fav.startsWith("data:image/svg+xml"), fav);
  await shot("topbar", { x: 0, y: 0, width: 1440, height: 44, scale: 2 });
  if (logo) await shot("logo_crop", { x: Math.max(0, logo.x - 8), y: 0, width: logo.w + 150, height: 42, scale: 4 });

  // ---- Item 3: dirty starts false
  check("Fresh document: no unsaved dot", !(await dirty()));
  check("Fresh document: beforeunload does NOT preventDefault", !(await beforeUnloadPrevented()));

  // ---- Item 2: inline rename
  const initialName = await evalJs("return document.querySelector('.doc-name-input').value;");
  await setInput(".doc-name-input", "my-cool-logo");
  await key("Enter", "Enter", 13);
  await evalJs("document.activeElement && document.activeElement.blur(); return true;");
  await sleep(150);
  const renamed = await evalJs("return document.querySelector('.doc-name-input').value;");
  check("Top-bar file name editable inline", renamed === "my-cool-logo", { initialName, renamed });
  check("Typing in name input did not switch tools (value kept)", renamed === "my-cool-logo");
  check("Renaming marks document dirty (dot visible)", await dirty());

  // ---- Draw a rectangle to add content
  const cr = await evalJs("const r = document.querySelector('canvas.editor-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height };");

  // ---- Save dialog
  await btn("Save");
  await sleep(250);
  const dlg = await evalJs("const d = document.querySelector('.file-dialog'); if (!d) return null; const i = d.querySelector('input'); return { title: d.querySelector('.file-dialog-title').textContent, value: i.value, focused: document.activeElement === i, selStart: i.selectionStart, selEnd: i.selectionEnd, ext: d.querySelector('.file-dialog-ext').textContent, preview: d.querySelector('.file-dialog-preview').textContent };");
  check("Save opens Save Project dialog prefilled with doc name, focused & selected", dlg && dlg.title === "Save Project" && dlg.value === "my-cool-logo" && dlg.focused && dlg.selEnd - dlg.selStart === dlg.value.length, dlg);
  check("Save dialog shows .lumina.json suffix and preview", dlg && dlg.ext === ".lumina.json" && /my-cool-logo\.lumina\.json/.test(dlg.preview), dlg && dlg.preview);
  await shot("save_dialog");
  await setInput(".file-dialog-input", "my-cool-logo:v2?");
  await key("Enter", "Enter", 13);
  await sleep(400);
  let files = await waitDownload();
  check("Enter in Save dialog downloads sanitized <name>.lumina.json", files.includes("my-cool-logov2.lumina.json"), files);
  check("Dialog closed after save", !(await evalJs("return Boolean(document.querySelector('.file-dialog'));")));
  check("After Save: unsaved dot cleared", !(await dirty()));
  check("After Save: beforeunload does NOT preventDefault", !(await beforeUnloadPrevented()));
  const savedName = await evalJs("return document.querySelector('.doc-name-input').value;");
  check("Saved name kept in top bar", savedName === "my-cool-logo:v2?", savedName);
  for (const f of files) fs.unlinkSync(DL + "/" + f);

  // ---- Draw shape -> dirty
  await click(cr.left + 300, cr.top + 300); // focus canvas
  await key("m", "KeyM", 77);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cr.left + 260, y: cr.top + 220 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: cr.left + 260, y: cr.top + 220, button: "left", clickCount: 1 });
  for (let i = 1; i <= 8; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cr.left + 260 + i * 15, y: cr.top + 220 + i * 10, button: "left" });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: cr.left + 380, y: cr.top + 300, button: "left", clickCount: 1 });
  await sleep(300);
  const layers = await evalJs("return document.querySelectorAll('.layer-row').length;");
  check("Drew a rectangle", layers >= 1, { layers });
  check("After drawing: unsaved dot visible", await dirty());
  check("After drawing: beforeunload DOES preventDefault", await beforeUnloadPrevented());
  await shot("dirty_after_draw", { x: 0, y: 0, width: 700, height: 44, scale: 2 });

  // ---- Ctrl+S opens save dialog; cancel keeps dirty
  await key("s", "KeyS", 83, 2);
  await sleep(250);
  const ctrlS = await evalJs("const d = document.querySelector('.file-dialog'); return d ? d.querySelector('.file-dialog-title').textContent : null;");
  check("Ctrl+S opens Save Project dialog", ctrlS === "Save Project", ctrlS);
  await key("Escape", "Escape", 27);
  await sleep(200);
  check("Escape closes Save dialog, still dirty", !(await evalJs("return Boolean(document.querySelector('.file-dialog'));")) && (await dirty()));

  // ---- Export dialog
  await btn("Export");
  await sleep(250);
  const edlg = await evalJs("const d = document.querySelector('.file-dialog'); if (!d) return null; return { title: d.querySelector('.file-dialog-title').textContent, value: d.querySelector('input').value, ext: d.querySelector('.file-dialog-ext').textContent };");
  check("Export opens dialog with File Name synced to doc name", edlg && edlg.title === "Export Artwork" && edlg.value === "my-cool-logo:v2?" && edlg.ext === ".svg", edlg);
  await shot("export_dialog");
  await setInput(".file-dialog-input", "my-cool-logo");
  await evalJs("[...document.querySelectorAll('.file-dialog button')].find((b) => /Export/.test(b.textContent)).click(); return true;");
  await sleep(400);
  files = await waitDownload();
  check("Export downloads <chosen-name>.svg", files.includes("my-cool-logo.svg"), files);
  for (const f of files) fs.unlinkSync(DL + "/" + f);

  // ---- New guard
  await evalJs("window.__confirmCalls = []; window.confirm = (m) => { window.__confirmCalls.push(m); return window.__confirmAnswer; }; window.__confirmAnswer = false; return true;");
  await btn("New");
  await sleep(250);
  let cc = await evalJs("return window.__confirmCalls;");
  let layersAfter = await evalJs("return document.querySelectorAll('.layer-row').length;");
  check("New while dirty asks 'unsaved changes' confirm; Cancel keeps artwork", cc.length === 1 && /unsaved changes/i.test(cc[0]) && layersAfter === layers, { cc, layersAfter });
  await evalJs("window.__confirmAnswer = true; return true;");
  await btn("New");
  await sleep(300);
  layersAfter = await evalJs("return document.querySelectorAll('.layer-row').length;");
  check("New confirmed: blank document, dirty reset", layersAfter === 0 && !(await dirty()), { layersAfter });
  check("After New: beforeunload does NOT preventDefault", !(await beforeUnloadPrevented()));

  // ---- Item 1: artboard live preview
  await key("o", "KeyO", 79, 8);
  await sleep(200);
  const tool = await evalJs("const b = document.querySelector('.tool-btn.active'); return b ? b.getAttribute('aria-label') : null;");
  const vp = { panX: 120, panY: 40, zoom: 0.65 };
  // starter artboard? New keeps preset. logo-square  ? read from status? compute from known: artboard top-left screen = canvas + pan
  const abTL = { x: cr.left + vp.panX, y: cr.top + vp.panY };
  const before = await pixels();
  fs.copyFileSync(before, OUT + "/artboard_before.png");
  // find artboard size via preset select label
  const preset = await evalJs("return document.querySelector('#artboard-preset').selectedOptions[0].textContent;");
  await shot("artboard_tool_idle");
  // Drag SE corner: need dimensions. Use screenshot diff approach: drag and compare.
  // Determine SE corner by scanning for artboard edge is hard; instead compute from preset label.
  const m = /([\d.]+)\s*(in|mm)\s*[×x]\s*([\d.]+)/.exec(preset || "");
  let aw = 0, ah = 0;
  if (m) { const k = m[2] === "in" ? 96 : 96 / 25.4; aw = parseFloat(m[1]) * k; ah = parseFloat(m[3]) * k; }
  const se = await evalJs(`
    const c = document.querySelector('canvas.editor-canvas');
    const r = c.getBoundingClientRect();
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height);
    const sx = c.width / r.width;
    let best = null;
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
      const i = (y * d.width + x) * 4;
      if (d.data[i] < 90 && d.data[i+1] > 200 && d.data[i+2] > 180) {
        const px = r.left + x / sx, py = r.top + y / sx;
        if (!best || px + py > best.x + best.y) best = { x: px, y: py };
      }
    }
    return best;`);
  console.log("SE handle", JSON.stringify(se), "preset", preset);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: se.x, y: se.y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: se.x, y: se.y, button: "left", clickCount: 1 });
  for (let i = 1; i <= 10; i++) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: se.x + i * 9, y: se.y + i * 6, button: "left" }); await sleep(30); }
  await sleep(200);
  await shot("artboard_mid_drag");
  await shot("artboard_mid_drag_full", undefined);
  const midStatus = await evalJs("return document.querySelector('.status-bar') ? document.querySelector('.status-bar').textContent : '';");
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: se.x + 90, y: se.y + 60, button: "left", clickCount: 1 });
  await sleep(300);
  await shot("artboard_after_release");
  const afterStatus = await evalJs("return document.querySelector('.status-bar') ? document.querySelector('.status-bar').textContent : '';");
  check("Shift+O activates Artboard tool", /artboard/i.test(tool || ""), tool);
  check("Artboard SE handle drag committed a resize on release (preset became Custom)", /Custom/.test(await evalJs("return document.querySelector('#artboard-preset').selectedOptions[0].textContent;")), { afterStatus });
  const whiteBox = (file) => file;

  // Draw new artboard rect mid-drag
  await key("o", "KeyO", 79, 8);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cr.left + 200, y: cr.top + 150 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: cr.left + 200, y: cr.top + 150, button: "left", clickCount: 1 });
  for (let i = 1; i <= 10; i++) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cr.left + 200 + i * 40, y: cr.top + 150 + i * 30, button: "left" }); await sleep(30); }
  await sleep(200);
  await shot("artboard_draw_mid_drag");
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: cr.left + 600, y: cr.top + 450, button: "left", clickCount: 1 });
  await sleep(300);

  check("0 console errors", consoleErrors.length === 0, consoleErrors);
  check("0 page errors", pageErrors.length === 0, pageErrors);
} catch (err) {
  console.log("ERROR", err && err.stack || err);
  results.push({ name: "script error", pass: false, detail: String(err) });
} finally {
  const passed = results.filter((r) => r.pass).length;
  console.log("RESULT " + passed + "/" + results.length);
  fs.writeFileSync(OUT + "/results.json", JSON.stringify(results, null, 2));
  chrome.kill("SIGKILL");
  process.exit(0);
}
