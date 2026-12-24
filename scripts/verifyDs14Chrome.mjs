import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9274;
const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1440,900",
  "--remote-debugging-port=" + PORT,
  "file:///workspace/vector-editor/release/draftline-m1.html"
], { stdio: ["ignore", "pipe", "pipe"] });

async function waitForTarget() {
  for (let i = 0; i < 40; i++) {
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
async function dblclick(x, y) {
  await click(x, y, 1);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 2 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 2 });
  await sleep(160);
}
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(120);
}
async function typeText(s) {
  for (const ch of s) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
    await sleep(25);
  }
  await sleep(120);
}
async function rightClick(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", clickCount: 1 });
  await sleep(220);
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
const clickButtonText = (txt) => evalJs(`const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(txt)}); if (!b) return null; if (b.disabled) return "disabled"; b.click(); return "ok";`);
const clickTool = (label) => evalJs(`const b = [...document.querySelectorAll(".tool-btn")].find((x) => (x.getAttribute("aria-label") || "").startsWith(${JSON.stringify(label)})); b.click(); return b.getAttribute("aria-label");`);
const canvasRect = () => evalJs("const r = document.querySelector('canvas.editor-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height };");
const layers = () => evalJs(`return [...document.querySelectorAll(".layer-row")].map((r) => r.textContent.trim().replace(/\\s+/g, " ") + (r.classList.contains("selected") ? "*" : ""));`);
const status = () => evalJs(`return document.querySelector(".status-hint")?.getAttribute("title") ?? document.querySelector(".status-hint")?.textContent;`);
const menuInfo = () => evalJs(`
  const m = document.querySelector('[data-testid="canvas-context-menu"]');
  if (!m) return null;
  const r = m.getBoundingClientRect();
  return { rect: { l: r.left, t: r.top, r: r.right, b: r.bottom }, vw: innerWidth, vh: innerHeight,
    items: [...m.querySelectorAll(':scope > button, :scope > .ctx-sub-wrap > button, :scope > .ctx-heading')].map((b) => b.textContent.trim()) };`);
const menuClick = (id) => evalJs(`const b = document.querySelector('[data-menu-id="${id}"]'); if (!b) return false; b.click(); return true;`);
// Pixel scanners in canvas device pixels
const scan = () => evalJs(`
  const c = document.querySelector("canvas.editor-canvas");
  const dpr = c.width / c.getBoundingClientRect().width;
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const W = c.width, H = c.height;
  const sel = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, n: 0 };
  const art = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, n: 0 };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const r = d[i], g = d[i+1], b = d[i+2];
    // selection purple #c084fc / handle stroke #a855f7
    if ((Math.abs(r-192)<14 && Math.abs(g-132)<14 && Math.abs(b-252)<14) || (Math.abs(r-168)<10 && Math.abs(g-85)<10 && Math.abs(b-247)<10)) {
      sel.n++; sel.minX=Math.min(sel.minX,x); sel.maxX=Math.max(sel.maxX,x); sel.minY=Math.min(sel.minY,y); sel.maxY=Math.max(sel.maxY,y);
    }
    // artwork: non-white, non-selection, on artboard
    const isArt = b > 150 && r < 140 && g < 180 && b > r + 50; if (isArt) { art.n++; art.minX=Math.min(art.minX,x); art.maxX=Math.max(art.maxX,x); art.minY=Math.min(art.minY,y); art.maxY=Math.max(art.maxY,y); }
  }
  return { dpr, sel, art };`);
const artMask = () => evalJs(`
  const c = document.querySelector("canvas.editor-canvas");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const W = c.width, H = c.height;
  const cols = new Array(W).fill(0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const r = d[i], g = d[i+1], b = d[i+2];
    if (b > 150 && r < 120 && g < 170 && b > r + 60) cols[x]++;
  }
  return cols;`);
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync("/workspace/vector-editor/verification-notes/ds14/" + name + ".png", Buffer.from(r.data, "base64"));
}
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: Boolean(cond), detail });
  console.log((cond ? "PASS " : "FAIL ") + name + (detail !== undefined ? " :: " + JSON.stringify(detail) : ""));
}
const newDoc = async () => { await evalJs("const b = [...document.querySelectorAll('button.top-btn')].find((x) => /New/.test(x.textContent)); if (b) b.click(); return Boolean(b);"); await sleep(300); await clickTool("Select"); await key("a", "KeyA", 65, 2); await key("Delete", "Delete", 46); await sleep(200); };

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
      pageErrors.push(msg.params?.exceptionDetails?.exception?.description || JSON.stringify(msg.params?.exceptionDetails));
    } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
      consoleErrors.push(msg.params.entry.text);
    }
  };
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(1200);

  // ---------- Note 1 ----------
  const topButtons = await evalJs(`return [...document.querySelectorAll("button.top-btn")].map((b) => b.textContent.trim());`);
  check("Note1: top bar has Import and Export, no 'Import SVG'/'Export SVG'", topButtons.includes("Import") && topButtons.includes("Export") && !topButtons.some((t) => /Import SVG|Export SVG/.test(t)), topButtons);

  const cr = await canvasRect();
  console.log("canvas", JSON.stringify(cr));

  // ---------- Note 2: context menu + mirror ----------
  await newDoc();
  await clickTool("Type");
  const tx = cr.left + cr.w * 0.3, ty = cr.top + cr.h * 0.45;
  await click(tx, ty);
  await typeText("F");
  await evalJs(`
    const inp = [...document.querySelectorAll("label.num-field")].find((l) => /Size/.test(l.textContent))?.querySelector("input");
    if (!inp) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(inp, "260");
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    return inp.value;`).then((v) => console.log("font size set", v));
  await sleep(200);
  await key("Escape", "Escape", 27);
  await clickTool("Select");
  await key("o", "KeyO", 79, 2 | 8);
  await sleep(250);
  console.log("layers after outlines", await layers());
  // find F artwork bbox
  let s0 = await scan();
  console.log("scan", JSON.stringify(s0));
  const dpr = s0.dpr;
  const fcx = cr.left + (s0.art.minX + s0.art.maxX) / 2 / dpr;
  const fcy = cr.top + (s0.art.minY + s0.art.maxY) / 2 / dpr;
  await click(fcx, fcy);
  await sleep(150);
  console.log("layers selected", await layers(), await status());
  const colsBefore = await artMask();
  await shot("f_before_flip");
  await rightClick(fcx, fcy);
  const m1 = await menuInfo();
  check("Note2: right-click on selected shape opens custom context menu", m1 && m1.items.some((t) => /Mirror Horizontal/.test(t)), m1);
  check("Note2: menu clamped inside 1280x800 viewport", m1 && m1.rect.l >= 0 && m1.rect.t >= 0 && m1.rect.r <= m1.vw && m1.rect.b <= m1.vh, m1 && m1.rect);
  await shot("context_menu");
  await key("Escape", "Escape", 27);
  check("Note2: Escape closes menu", (await menuInfo()) === null);
  await rightClick(fcx, fcy);
  await click(cr.left + 20, cr.top + cr.h - 20);
  check("Note2: click outside closes menu", (await menuInfo()) === null);

  // Mirror Horizontal
  await click(fcx, fcy);
  await rightClick(fcx, fcy);
  check("Note2: menu reopens", (await menuInfo()) !== null);
  await menuClick("flipH");
  await sleep(250);
  check("Note2: action click closes menu", (await menuInfo()) === null);
  console.log("status", await status());
  const colsAfter = await artMask();
  await shot("f_after_flipH");
  // Compare column profile mirrored about artwork bbox
  const prof = (cols) => { let mn = -1, mx = -1; cols.forEach((v, i) => { if (v > 0) { if (mn < 0) mn = i; mx = i; } }); return { mn, mx, p: cols.slice(mn, mx + 1) }; };
  const pb = prof(colsBefore), pa = prof(colsAfter);
  const mirrored = pb.p.slice().reverse();
  let diffMirror = 0, diffSame = 0, total = 0;
  for (let i = 0; i < pb.p.length; i++) { diffMirror += Math.abs(mirrored[i] - (pa.p[i] ?? 0)); diffSame += Math.abs(pb.p[i] - (pa.p[i] ?? 0)); total += pb.p[i]; }
  check("Note2: Mirror Horizontal flips F geometry (column profile matches mirrored original)", diffMirror < total * 0.03 && diffSame > total * 0.1, { diffMirror, diffSame, total, before: [pb.mn, pb.mx], after: [pa.mn, pa.mx] });
  // undo
  await key("z", "KeyZ", 90, 2);
  await sleep(200);
  const colsUndo = prof(await artMask());
  let dUndo = 0; for (let i = 0; i < pb.p.length; i++) dUndo += Math.abs(pb.p[i] - (colsUndo.p[i] ?? 0));
  check("Note2: single undo restores pre-mirror geometry", dUndo < total * 0.02, { dUndo });

  // Mirror Copy Horizontal
  const layersBeforeCopy = await layers();
  await click(fcx, fcy);
  await rightClick(fcx, fcy);
  await menuClick("flipCopyH");
  await sleep(250);
  const layersAfterCopy = await layers();
  console.log("status", await status());
  await shot("f_mirror_copy");
  const selCount = layersAfterCopy.filter((l) => l.endsWith("*")).length;
  check("Note2: Mirror Copy Horizontal adds a mirrored duplicate and selects it", layersAfterCopy.length === layersBeforeCopy.length + 1 && selCount === 1 && layersAfterCopy.some((l) => /Copy/.test(l) && l.endsWith("*")), { layersBeforeCopy, layersAfterCopy });

  // Right-click empty canvas menu
  await rightClick(cr.left + cr.w - 30, cr.top + cr.h - 30);
  const m2 = await menuInfo();
  check("Note2: right-click empty canvas shows Select All / Zoom to Fit / Grid / Outline", m2 && m2.items.some((t) => /Select All/.test(t)) && m2.items.some((t) => /Zoom to Fit/.test(t)), m2 && m2.items);
  // edge clamp: right-click near bottom-right corner
  await key("Escape", "Escape", 27);
  await click(fcx, fcy);
  await rightClick(cr.left + cr.w - 4, cr.top + cr.h - 4);
  // that click is outside canvas? check
  const m3 = await menuInfo();
  if (m3) check("Note2: menu opened near bottom-right corner stays inside viewport", m3.rect.r <= m3.vw && m3.rect.b <= m3.vh && m3.rect.l >= 0 && m3.rect.t >= 0, m3.rect);
  await key("Escape", "Escape", 27);

  // ---------- Note 3: compound path bounds ----------
  await newDoc();
  await clickTool("Type");
  await click(cr.left + cr.w * 0.2, cr.top + cr.h * 0.45);
  await typeText("DRAFTLINE");
  await key("Escape", "Escape", 27);
  await clickTool("Select");
  await key("o", "KeyO", 79, 2 | 8);
  await sleep(250);
  console.log("layers outlined", await layers());
  await key("a", "KeyA", 65, 2);
  await key("8", "Digit8", 56, 2);
  await sleep(300);
  console.log("layers compound", await layers(), await status());
  await clickTool("Select");
  const sc = await scan();
  await shot("compound_selection");
  const selW = sc.sel.maxX - sc.sel.minX, artW = sc.art.maxX - sc.art.minX;
  check("Note3: compound DRAFTLINE selection box spans full word width (D to E)", sc.sel.n > 0 && sc.sel.minX <= sc.art.minX + 2 && sc.sel.maxX >= sc.art.maxX - 2 && selW - artW <= 16 * dpr, { sel: sc.sel, art: sc.art });

  // Gradient across full width: apply linear gradient via G tool drag? Instead use Gradient panel if possible.
  await clickTool("Gradient");
  await sleep(300);
  const gradInfo = await evalJs(`return [...document.querySelectorAll("button")].map((b) => b.textContent.trim()).filter((t) => /gradient|linear/i.test(t));`);
  console.log("gradient buttons", gradInfo);
  await shot("compound_gradient_tool");

  // Gradient on compound: drag with the Gradient tool (G) across the word
  await clickTool("Select");
  {
    const sc0 = await scan();
    const gy = cr.top + (sc0.art.minY + sc0.art.maxY) / 2 / sc0.dpr;
    await clickTool("Gradient");
    await drag(cr.left + sc0.art.minX / sc0.dpr + 4, gy, cr.left + sc0.art.maxX / sc0.dpr - 12, gy);
    await sleep(250);
    console.log("status", await status());
  }
  if (false) {
  await evalJs(`const w = [...document.querySelectorAll("button")].find((b) => /Window/.test(b.textContent)); w.click(); return 1;`);
  await sleep(200);
  await evalJs(`const it = [...document.querySelectorAll(".window-menu-item")].find((b) => /^\s*Gradient/.test(b.textContent)); if (it && it.getAttribute("aria-checked") !== "true") it.click(); return it ? it.textContent : null;`).then((v) => console.log("window gradient item", v));
  await sleep(200);
  await key("Escape", "Escape", 27);
  await evalJs(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); return 1;`);
  await sleep(150);
  console.log("layers before gradient", await layers());
  console.log("linear btn", await evalJs(`const b = document.querySelector('button[title="Apply Linear Gradient"]'); if (!b) return null; const d = b.disabled; b.click(); return { disabled: d };`));
  }
  await sleep(300);
  const gradCols = await evalJs(`
    const c = document.querySelector("canvas.editor-canvas");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    const cols = [];
    for (let x = 0; x < W; x++) {
      let rr = 0, bb = 0, n = 0;
      for (let y = 0; y < H; y++) {
        const i = (y * W + x) * 4;
        const r = d[i], g = d[i+1], b = d[i+2];
        // gradient pixels: bluish/purple, not white, not selection box? include letter fill
        if (!(r > 240 && g > 240 && b > 240) && b > 120 && b > g + 40 && !(Math.abs(r-192)<14 && Math.abs(g-132)<14 && Math.abs(b-252)<14)) { rr += r; bb += b; n++; }
      }
      cols.push(n > 2 ? { x, r: rr / n, b: bb / n, n } : null);
    }
    return cols.filter(Boolean);`);
  await shot("compound_gradient");
  // hue metric: red channel increases from blue (#3b82f6-ish / gradient start) toward purple end
  const gc = gradCols;
  const first = gc.slice(0, Math.max(1, Math.floor(gc.length * 0.06)));
  const last = gc.slice(-Math.max(1, Math.floor(gc.length * 0.06)));
  const avg = (a, k) => a.reduce((s, c) => s + c[k], 0) / a.length;
  const rStart = avg(first, "r"), rEnd = avg(last, "r");
  // rightmost letter E should differ clearly from leftmost D if gradient spans whole word
  // also check monotonic-ish: sample at 25%, 50%, 75%
  const at = (f) => gc[Math.min(gc.length - 1, Math.floor(gc.length * f))].r;
  check("Note3: linear gradient spans full compound DRAFTLINE width (D start color -> E end color)", gc.length > 50 && rEnd - rStart > 40, { cols: gc.length, rStart, rEnd, q25: at(0.25), q50: at(0.5), q75: at(0.75), x0: gc[0]?.x, x1: gc[gc.length-1]?.x });

  // Click on last letter E selects compound (hit test subpaths)
  await clickTool("Select");
  await key("Escape", "Escape", 27);
  await click(cr.left + 5, cr.top + cr.h - 5);
  const eX = gc.length ? cr.left + gc[gc.length - 1].x - 3 : 0;
  // find a filled pixel on E via scan of art
  const artScan = await scan();
  // Click the vertical stem of E (left side of the E glyph, away from the gradient end handle)
  const eStem = await evalJs(`
    const c = document.querySelector("canvas.editor-canvas");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const W = c.width;
    const y = Math.round(${artScan.art.minY} + (${artScan.art.maxY} - ${artScan.art.minY}) * 0.25);
    for (let x = ${artScan.art.maxX} - 1; x > ${artScan.art.maxX} - 200; x--) {
      const i = (y * W + x) * 4;
      if (d[i+2] > 120 && d[i] > 90 && d[i+2] > d[i+1] + 30) return { x, y };
    }
    return null;`);
  console.log("E stem", eStem, "art", artScan.art);
  await click(cr.left + eStem.x + 3, cr.top + eStem.y);
  await sleep(150);
  const layE = await layers();
  check("Note3: clicking the last letter (E) selects the compound path", layE.some((l) => /Compound Path/.test(l) && l.endsWith("*")), layE);

  // ---------- Note 4: geometry marquee ----------
  await newDoc();
  await clickTool("Line");
  const lx1 = cr.left + 250, ly1 = cr.top + 200, lx2 = cr.left + 650, ly2 = cr.top + 520;
  await drag(lx1, ly1, lx2, ly2);
  await clickTool("Select");
  await click(cr.left + 20, cr.top + cr.h - 20);
  await sleep(150);
  console.log("layers line", await layers());
  // empty corner of bbox: top-right area above the diagonal
  await drag(lx2 - 120, ly1 + 30, lx2 - 40, ly1 + 110);
  await sleep(150);
  let lm = await layers();
  await shot("marquee_empty_corner");
  check("Note4: marquee in empty bbox corner of diagonal line does NOT select it", !lm.some((l) => l.endsWith("*")), lm);
  // marquee crossing the diagonal
  await drag(cr.left + 420, cr.top + 330, cr.left + 480, cr.top + 390);
  await sleep(150);
  lm = await layers();
  check("Note4: marquee crossing the diagonal line selects it", lm.some((l) => l.endsWith("*")), lm);

  // filled rectangle: small marquee inside fill selects
  await newDoc();
  await clickTool("Rectangle");
  await drag(cr.left + 250, cr.top + 200, cr.left + 600, cr.top + 500);
  await clickTool("Select");
  await click(cr.left + 20, cr.top + cr.h - 20);
  await drag(cr.left + 400, cr.top + 330, cr.left + 440, cr.top + 360);
  await sleep(150);
  lm = await layers();
  check("Note4: small marquee inside a solid filled rectangle selects it", lm.some((l) => l.endsWith("*")), lm);

  // ---------- Note 5: arrange shortcuts ----------
  await newDoc();
  await clickTool("Rectangle");
  await drag(cr.left + 200, cr.top + 150, cr.left + 320, cr.top + 270);
  await clickTool("Rectangle");
  await drag(cr.left + 360, cr.top + 150, cr.left + 480, cr.top + 270);
  await clickTool("Rectangle");
  await drag(cr.left + 520, cr.top + 150, cr.left + 640, cr.top + 270);
  await clickTool("Select");
  await sleep(150);
  const order = async () => (await layers()).map((l) => l.replace(/[↑↓]/g, "").trim());
  console.log("initial order (top first)", await order());
  // layers panel lists top-most first presumably
  const clickLayer = (idx) => evalJs(`const rows = [...document.querySelectorAll(".layer-row")]; rows[${idx}].dispatchEvent(new MouseEvent("click", { bubbles: true })); return rows[${idx}].textContent;`);
  const selectBottom = async () => { const o = await layers(); await clickLayer(o.length - 1); await sleep(150); };
  await selectBottom();
  let before = await order();
  const selName = (await layers()).find((l) => l.endsWith("*"));
  await key("]", "BracketRight", 221, 2);
  await sleep(150);
  let after = await order();
  console.log("status", await status());
  const idxOf = (arr) => arr.findIndex((l) => l.endsWith("*"));
  check("Note5: Ctrl+] brings selected object forward one step", idxOf(after) === idxOf(before) - 1, { before, after, selName });
  await key("[", "BracketLeft", 219, 2);
  await sleep(150);
  let back1 = await order();
  check("Note5: Ctrl+[ sends selected object backward one step", JSON.stringify(back1.map(x=>x.replace("*",""))) === JSON.stringify(before.map(x=>x.replace("*",""))), { back1 });
  await key("}", "BracketRight", 221, 2 | 8);
  await sleep(150);
  let front = await order();
  console.log("status", await status());
  check("Note5: Ctrl+Shift+] brings selected object to front", idxOf(front) === 0, { front });
  await key("{", "BracketLeft", 219, 2 | 8);
  await sleep(150);
  let backAll = await order();
  console.log("status", await status());
  check("Note5: Ctrl+Shift+[ sends selected object to back", idxOf(backAll) === backAll.length - 1, { backAll });
  await key("z", "KeyZ", 90, 2);
  await sleep(150);
  let undone = await order();
  check("Note5: undo reverts arrange", idxOf(undone) === 0, { undone });

  // multi-selection: select bottom two via shift? use marquee across all but top? Simpler: select first and second rows with shift-click in layers
  const o0 = await layers();
  await clickLayer(o0.length - 1); await sleep(100);
  await evalJs(`const rows = [...document.querySelectorAll(".layer-row")]; rows[rows.length - 2].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); return 1;`);
  await sleep(150);
  const multiSel = (await layers()).filter((l) => l.endsWith("*")).length;
  await key("}", "BracketRight", 221, 2 | 8);
  await sleep(150);
  const multiFront = await layers();
  check("Note5: Ctrl+Shift+] brings a multi-selection to front together", multiSel === 2 && multiFront[0].endsWith("*") && multiFront[1].endsWith("*"), { multiSel, multiFront });

  // context menu arrange shortcut labels
  await click(cr.left + 260, cr.top + 210);
  await rightClick(cr.left + 260, cr.top + 210);
  const submenu = await evalJs(`
    const wrap = [...document.querySelectorAll(".ctx-sub-wrap")].find((w) => /Arrange/.test(w.textContent));
    if (!wrap) return null;
    wrap.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    wrap.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    await new Promise((r) => setTimeout(r, 200));
    const sub = wrap.querySelector(".ctx-submenu");
    return sub ? [...sub.querySelectorAll("button")].map((b) => b.textContent.trim()) : "no submenu";`);
  await shot("arrange_submenu");
  check("Note5: context menu Arrange items show shortcuts", Array.isArray(submenu) && submenu.some((t) => t.includes("Ctrl+Shift+]")) && submenu.some((t) => t.includes("Ctrl+]")) && submenu.some((t) => t.includes("Ctrl+[")) && submenu.some((t) => t.includes("Ctrl+Shift+[")), submenu);
  await key("Escape", "Escape", 27);
  await key("?", "Slash", 191, 8);
  await sleep(250);
  const modalText = await evalJs(`return document.body.innerText;`);
  check("Note5: shortcuts modal lists arrange shortcuts", /Bring Forward/.test(modalText) && /Send to Back/.test(modalText) && /Bring to Front/.test(modalText) && /Send Backward/.test(modalText));
  await shot("shortcuts_modal");

  console.log("SUMMARY", results.filter((r) => r.pass).length + "/" + results.length);
  console.log("consoleErrors", consoleErrors, "pageErrors", pageErrors);
} catch (err) {
  console.error("SCRIPT ERROR", err);
} finally {
  chrome.kill();
  process.exit(0);
}
