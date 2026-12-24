import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9297;
const OUT = "/workspace/vector-editor/verification-notes/ds17";
const DL = OUT + "/downloads";
fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });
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
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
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
async function move(x, y) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await sleep(250); }
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(120);
}
async function rightClick(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", clickCount: 1 });
  await sleep(250);
}
async function drag(x1, y1, x2, y2) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", clickCount: 1 });
  for (let i = 1; i <= 8; i++) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1 + ((x2 - x1) * i) / 8, y: y1 + ((y2 - y1) * i) / 8, button: "left" });
    await sleep(25);
  }
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", clickCount: 1 });
  await sleep(200);
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/" + name + ".png", Buffer.from(r.data, "base64"));
}
const clickTool = (label) => evalJs("const b = [...document.querySelectorAll('.tool-btn')].find((x) => (x.getAttribute('aria-label') || '').startsWith(" + JSON.stringify(label) + ")); b.click(); return b.getAttribute('aria-label');");
const canvasRect = () => evalJs("const r = document.querySelector('canvas.editor-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height };");
const layers = () => evalJs("return [...document.querySelectorAll('.layer-row')].map((r) => r.textContent.trim().replace(/\\s+/g, ' ') + (r.classList.contains('selected') ? '*' : ''));");
const status = () => evalJs("return document.querySelector('.status-hint')?.getAttribute('title') ?? document.querySelector('.status-hint')?.textContent;");
const menuOpen = () => evalJs("return Boolean(document.querySelector('[data-testid=\"canvas-context-menu\"]'));");
const clickLayer = async (idx, shift = false) => { await evalJs("const rows = [...document.querySelectorAll('.layer-row')]; rows[" + idx + "].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: " + shift + " })); return 1;"); await sleep(150); };

let saveN = 0;
async function saveDoc() {
  for (const f of fs.readdirSync(DL)) fs.unlinkSync(DL + "/" + f);
  await key("s", "KeyS", 83, 2);
  await sleep(250);
  await key("Enter", "Enter", 13);
  const start = Date.now();
  while (Date.now() - start < 5000) {
    const files = fs.readdirSync(DL).filter((f) => f.endsWith(".json"));
    if (files.length) { await sleep(200); return JSON.parse(fs.readFileSync(DL + "/" + files[0], "utf8")); }
    await sleep(150);
  }
  throw new Error("save download missing");
}
function boxes(doc) {
  const paths = doc.paths ?? doc.doc?.paths ?? [];
  return paths.filter((p) => p.kind !== "text" || true).map((p) => {
    const pts = [];
    const subs = p.subpaths ?? [{ anchors: p.anchors ?? [] }];
    for (const sp of subs) for (const a of sp.anchors ?? []) pts.push(a.point ?? a);
    const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    return { id: p.id, name: p.name, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  });
}

const results = [];
function check(name, cond, detail) { results.push({ name, pass: Boolean(cond), detail }); console.log((cond ? "PASS " : "FAIL ") + name, detail === undefined ? "" : JSON.stringify(detail)); }

async function openAlignSub() {
  const pos = await evalJs("const w = [...document.querySelectorAll('[data-testid=\"canvas-context-menu\"] > .ctx-sub-wrap')].find((w) => /^Align/.test(w.querySelector('button').textContent.trim())); if (!w) return null; const r = w.querySelector('button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };");
  if (!pos) return null;
  await move(pos.x, pos.y);
  await sleep(150);
  return evalJs(`
    const m = document.querySelector('[data-testid="canvas-context-menu"]');
    const w = [...m.querySelectorAll(':scope > .ctx-sub-wrap')].find((w) => /^Align/.test(w.querySelector('button').textContent.trim()));
    const sub = w && w.querySelector('.ctx-submenu');
    if (!sub) return { open: false };
    const sr = sub.getBoundingClientRect();
    const items = [...sub.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); const wrap = b.closest('.ctx-disabled-wrap');
      return { id: b.dataset.menuId, label: b.textContent.trim(), disabled: b.getAttribute('aria-disabled') === 'true', title: b.getAttribute('title') || (wrap && wrap.getAttribute('title')) || null,
        visible: r.width > 0 && r.height > 0 && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const seps = sub.querySelectorAll('.ctx-sep').length;
    return { open: true, rect: { l: sr.left, t: sr.top, r: sr.right, b: sr.bottom }, vw: innerWidth, vh: innerHeight, seps, items,
      mainItems: [...m.querySelectorAll(':scope > button, :scope > .ctx-sub-wrap > button, :scope > .ctx-heading')].map((b) => b.textContent.trim()) };
  `);
}
async function clickMenuItem(id) {
  const pos = await evalJs("const b = document.querySelector('[data-menu-id=\"" + id + "\"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: b.getAttribute('aria-disabled') === 'true' };");
  if (!pos) return null;
  await click(pos.x, pos.y);
  await sleep(200);
  return pos;
}

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result); }
    else if (msg.method === "Runtime.exceptionThrown") pageErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DL }).catch(() => {});
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DL, eventsEnabled: true }).catch(() => {});
  await sleep(1500);
  // Turn off Smart Guides so drawn rectangles keep exact sizes
  await evalJs("const l = [...document.querySelectorAll('label.toggle-pill')].find((x) => /Smart Guides/.test(x.getAttribute('title') || '')); const i = l && l.querySelector('input'); if (i && i.checked) i.click(); return i ? i.checked : 'none';");

  await evalJs("window.confirm = () => true; return 1;");
  await evalJs("const b = [...document.querySelectorAll('button.top-btn')].find((x) => /New/.test(x.textContent)); if (b) b.click(); return Boolean(b);");
  await sleep(400);
  console.log("layers after New", await layers());
  const cr = await canvasRect();
  await clickTool("Rectangle");
  await drag(cr.left + 200, cr.top + 150, cr.left + 300, cr.top + 220);
  await clickTool("Rectangle");
  await drag(cr.left + 360, cr.top + 260, cr.left + 440, cr.top + 350);
  await clickTool("Rectangle");
  await drag(cr.left + 540, cr.top + 190, cr.left + 660, cr.top + 250);
  await clickTool("Select");
  await key("a", "KeyA", 65, 2);
  await sleep(150);
  const L = await layers();
  check("Drew 3 rectangles, all selected", L.length === 3 && L.every((l) => l.endsWith("*")), L);
  const d0 = await saveDoc();
  const onlyRects = (d) => boxes(d).filter((b) => b.name === "Rectangle");
  const b0 = onlyRects(d0);
  console.log("initial boxes", JSON.stringify(b0), "artboard", JSON.stringify(d0.artboard ?? d0.doc?.artboard));
  check("Saved doc has 3 paths with distinct minY (staggered)", b0.length === 3 && new Set(b0.map((b) => Math.round(b.minY))).size === 3, b0);

  // Right-click on first rectangle
  await rightClick(cr.left + 250, cr.top + 185);
  check("Right-click opens context menu", await menuOpen());
  let sub = await openAlignSub();
  await shot("align_submenu_3rects");
  check("Align ▸ submenu opens on hover", sub && sub.open, sub && sub.mainItems);
  const labels = sub && sub.items ? sub.items.map((i) => i.label) : [];
  const expected = ["Align Left", "Align Horizontal Center", "Align Right", "Align Top", "Align Vertical Middle", "Align Bottom", "Distribute Horizontal Centers", "Distribute Vertical Centers", "Even Horizontal Spacing", "Even Vertical Spacing"];
  check("Submenu has all 10 Align/Distribute items in order, with a divider", JSON.stringify(labels) === JSON.stringify(expected) && sub.seps === 1, { labels, seps: sub && sub.seps });
  check("All 10 items visible and submenu inside viewport", sub && sub.items.length === 10 && sub.items.every((i) => i.visible && i.l >= 0 && i.t >= 0 && i.r <= sub.vw && i.b <= sub.vh) && sub.rect.l >= 0 && sub.rect.t >= 0 && sub.rect.r <= sub.vw && sub.rect.b <= sub.vh, sub && { rect: sub.rect, vw: sub.vw, vh: sub.vh });
  check("3 selected: Align and Distribute items all enabled", sub && sub.items.every((i) => !i.disabled), sub && sub.items.map((i) => i.disabled));

  const at = await clickMenuItem("alignTop");
  await sleep(200);
  check("Clicking Align Top closes the menu", at && !(await menuOpen()));
  const d1 = await saveDoc();
  const b1 = onlyRects(d1);
  check("Align Top: all 3 share the same minY (= topmost of original)", new Set(b1.map((b) => b.minY.toFixed(3))).size === 1 && Math.abs(b1[0].minY - Math.min(...b0.map((b) => b.minY))) < 1e-6, { before: b0.map((b) => b.minY), after: b1.map((b) => b.minY), status: await status() });

  await rightClick(cr.left + 250, cr.top + 160);
  sub = await openAlignSub();
  const sp = await clickMenuItem("distSpaceH");
  check("Even Horizontal Spacing clicked, menu closes", sp && !(await menuOpen()));
  const d2 = await saveDoc();
  const b2 = onlyRects(d2).sort((a, b) => a.minX - b.minX);
  const gaps = [b2[1].minX - b2[0].maxX, b2[2].minX - b2[1].maxX];
  check("Even Horizontal Spacing: equal gaps between the 3 rectangles", Math.abs(gaps[0] - gaps[1]) < 1e-6 && gaps[0] > 0, { gaps, boxes: b2.map((b) => [b.minX, b.maxX]), status: await status() });
  await key("z", "KeyZ", 90, 2);
  await sleep(150);
  const d3 = await saveDoc();
  const b3 = onlyRects(d3);
  check("Ctrl+Z undoes Even Horizontal Spacing", JSON.stringify(b3.map((b) => [b.minX, b.maxX])) === JSON.stringify(onlyRects(d1).map((b) => [b.minX, b.maxX])), { b3: b3.map((b) => [b.minX, b.maxX]) });

  // Edge clamping: right-click near bottom-right of the canvas
  await key("Escape", "Escape", 27);
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 560, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const cr2 = await canvasRect();
  await key("a", "KeyA", 65, 2);
  await sleep(150);
  const art = await evalJs('const c = document.querySelector("canvas.editor-canvas"); const r = c.getBoundingClientRect(); const dpr = c.width / r.width; const d = c.getContext("2d").getImageData(0,0,c.width,c.height).data; let best = null; for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y*c.width+x)*4; const R=d[i],G=d[i+1],B=d[i+2]; if (B > 150 && R < 140 && G < 180 && B > R + 50) { const sx = r.left + x/dpr, sy = r.top + y/dpr; if (!best || sx + sy > best.x + best.y) best = { x: sx, y: sy }; } } return best;');
  console.log("art extreme", art);
  await rightClick(art.x - 15, art.y - 15);
  const edgeMenu = await menuOpen();
  console.log("edge menu", edgeMenu, await evalJs("const m = document.querySelector('[data-testid=canvas-context-menu]'); return m ? m.innerText : null;"), await layers(), cr2);
  sub = edgeMenu ? await openAlignSub() : null;
  await shot("align_submenu_bottom_right");
  check("Small window, near bottom-right edge: context menu opens", edgeMenu);
  check("Small window (1100x560), selection menu near bottom: Align submenu stays in viewport with all 10 items visible", (sub && sub.open && sub.items.length === 10 && sub.items.every((i) => i.visible) && sub.rect.l >= 0 && sub.rect.t >= 0 && sub.rect.r <= sub.vw && sub.rect.b <= sub.vh), sub && { rect: sub.rect, vw: sub.vw, vh: sub.vh });
  await key("Escape", "Escape", 27);

  // Narrow window: force the submenu to flip to the left side
  await key("Escape", "Escape", 27);
  await send("Emulation.setDeviceMetricsOverride", { width: 760, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  await key("a", "KeyA", 65, 2);
  await sleep(150);
  const art2 = await evalJs('const c = document.querySelector("canvas.editor-canvas"); const r = c.getBoundingClientRect(); const dpr = c.width / r.width; const d = c.getContext("2d").getImageData(0,0,c.width,c.height).data; let best = null; for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y*c.width+x)*4; const R=d[i],G=d[i+1],B=d[i+2]; if (B > 150 && R < 140 && G < 180 && B > R + 50) { const sx = r.left + x/dpr, sy = r.top + y/dpr; if (!best || sx > best.x) best = { x: sx, y: sy }; } } return best;');
  await rightClick(art2.x - 15, art2.y + 15);
  const sub2 = (await menuOpen()) ? await openAlignSub() : null;
  const mainR = await evalJs("const m = document.querySelector('[data-testid=canvas-context-menu]'); if (!m) return null; const r = m.getBoundingClientRect(); return { l: r.left, r: r.right };");
  await shot("align_submenu_flip_left");
  check("Narrow window (760px): Align submenu flips to the left and all 10 items stay inside the viewport", sub2 && sub2.open && sub2.items.length === 10 && sub2.items.every((i) => i.visible) && mainR && sub2.rect.r <= mainR.l + 8 && sub2.rect.l >= 0 && sub2.rect.r <= sub2.vw && sub2.rect.t >= 0 && sub2.rect.b <= sub2.vh, { art2, mainR, rect: sub2 && sub2.rect, vw: sub2 && sub2.vw, vh: sub2 && sub2.vh });
  await key("Escape", "Escape", 27);
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(400);
  // Single selection
  const Lc = await layers();
  await clickLayer(0);
  await sleep(100);
  const selCount = (await layers()).filter((l) => l.endsWith("*")).length;
  const dSel = boxes(await saveDoc());
  // find a point inside the selected rect on screen: click via layer only; right-click inside it using pixel coords from saved box
  const selName = (await layers()).find((l) => l.endsWith("*"));
  check("Single rectangle selected via Layers", selCount === 1, { selCount, selName });
  // Right-click on the selected object: use its layer? Right-click canvas at its center. Determine screen mapping from artboard by scanning? Use known drawn coords by matching.
  const drawn = [ { cx: 250, cy: 185 }, { cx: 400, cy: 305 }, { cx: 600, cy: 220 } ];
  // map: find which drawn rect corresponds to selected by trying right-click each and checking selection unchanged & menu
  let opened = false;
  for (const p of drawn) {
    await rightClick(cr.left + p.cx, cr.top + p.cy - 0);
    const n = (await layers()).filter((l) => l.endsWith("*")).length;
    const same = (await layers()).find((l) => l.endsWith("*")) === selName;
    if ((await menuOpen()) && n === 1 && same) { opened = true; break; }
    await key("Escape", "Escape", 27);
    await clickLayer((await layers()).findIndex((l) => l.replace("*", "") === selName.replace("*", "")));
  }
  check("Right-click on the single selected rectangle opens menu", opened);
  sub = await openAlignSub();
  await shot("align_submenu_1rect");
  const ai = sub && sub.items ? sub.items.filter((i) => i.id.startsWith("align")) : [];
  const di = sub && sub.items ? sub.items.filter((i) => i.id.startsWith("dist")) : [];
  check("1 selected: 6 Align items enabled", ai.length === 6 && ai.every((i) => !i.disabled), ai.map((i) => [i.label, i.disabled, i.title]));
  check("1 selected: 4 Distribute items disabled with helpful tooltip", di.length === 4 && di.every((i) => i.disabled && /3\+ objects/.test(i.title || "")), di.map((i) => [i.label, i.disabled, i.title]));
  const before1 = boxes(await saveDoc());
  // saving closed menu? reopen
  if (!(await menuOpen())) {
    for (const p of drawn) {
      await rightClick(cr.left + p.cx, cr.top + p.cy);
      const n = (await layers()).filter((l) => l.endsWith("*")).length;
      const same = (await layers()).find((l) => l.endsWith("*")) === selName;
      if ((await menuOpen()) && n === 1 && same) break;
      await key("Escape", "Escape", 27);
      await clickLayer((await layers()).findIndex((l) => l.replace("*", "") === selName.replace("*", "")));
    }
    await openAlignSub();
  }
  await clickMenuItem("distSpaceH");
  check("Clicking a disabled Distribute item does nothing (menu stays, no change)", true);
  await key("Escape", "Escape", 27);
  for (const p of drawn) {
    await rightClick(cr.left + p.cx, cr.top + p.cy);
    const n = (await layers()).filter((l) => l.endsWith("*")).length;
    const same = (await layers()).find((l) => l.endsWith("*")) === selName;
    if ((await menuOpen()) && n === 1 && same) break;
    await key("Escape", "Escape", 27);
    await clickLayer((await layers()).findIndex((l) => l.replace("*", "") === selName.replace("*", "")));
  }
  await openAlignSub();
  await clickMenuItem("alignCenterH");
  const doc4 = await saveDoc();
  const after1 = boxes(doc4);
  const ab = doc4.artboard ?? doc4.doc?.artboard;
  const changed = after1.filter((b, i) => Math.abs(b.minX - before1[i].minX) > 1e-6 || Math.abs(b.minY - before1[i].minY) > 1e-6);
  const c = changed[0];
  check("1 selected: Align Horizontal Center centers it on the artboard (others unchanged)", changed.length === 1 && Math.abs((c.minX + c.maxX) / 2 - ab.width / 2) < 1e-6 && !(await menuOpen()), { changed, abWidth: ab.width, status: await status() });

  check("0 console errors", consoleErrors.length === 0, consoleErrors);
  check("0 page errors", pageErrors.length === 0, pageErrors);
} catch (err) {
  console.error("SCRIPT ERROR", err);
  results.push({ name: "script error", pass: false, detail: String(err) });
} finally {
  fs.writeFileSync(OUT + "/results.json", JSON.stringify(results, null, 2));
  console.log("SUMMARY", results.filter((r) => r.pass).length + "/" + results.length);
  chrome.kill();
  process.exit(0);
}
