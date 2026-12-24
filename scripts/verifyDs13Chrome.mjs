import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9263;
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
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync("/workspace/vector-editor/ds13_" + name + ".png", Buffer.from(r.data, "base64"));
}
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: Boolean(cond), detail });
  console.log((cond ? "PASS " : "FAIL ") + name + (detail !== undefined ? " :: " + JSON.stringify(detail) : ""));
}

const editState = () => evalJs(`
  const ta = document.querySelector("textarea.inline-text-catcher");
  return {
    catcherFocused: document.activeElement === ta,
    ariaHidden: ta?.getAttribute("aria-hidden"),
    value: ta?.value,
    layers: [...document.querySelectorAll(".layer-row")].map((r) => r.textContent.trim() + (r.classList.contains("selected") ? "*" : "")),
    activeTool: document.querySelector(".tool-btn.active")?.getAttribute("aria-label")
  };`);
const canvasRect = () => evalJs("const r = document.querySelector('canvas.editor-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height };");
// Count pixels over ~1.2s (covers >2 blink phases) that change between frames => blinking caret pixels
const blinkDiff = () => evalJs(`
  const c = document.querySelector("canvas.editor-canvas");
  const frames = [];
  for (let i = 0; i < 9; i++) {
    frames.push(c.getContext("2d").getImageData(0, 0, c.width, c.height).data.slice());
    await new Promise((r) => setTimeout(r, 150));
  }
  let changed = 0;
  const base = frames[0];
  const seen = new Uint8Array(base.length / 4);
  for (let f = 1; f < frames.length; f++) {
    const d = frames[f];
    for (let i = 0; i < d.length; i += 4) {
      if (!seen[i / 4] && (Math.abs(d[i] - base[i]) + Math.abs(d[i+1] - base[i+1]) + Math.abs(d[i+2] - base[i+2])) > 40) { seen[i / 4] = 1; changed++; }
    }
  }
  return changed;`);
const cyanCount = () => evalJs(`
  const c = document.querySelector("canvas.editor-canvas");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - 46) < 28 && Math.abs(d[i+1] - 242) < 28 && Math.abs(d[i+2] - 214) < 28) n++;
  }
  return n;`);
const clickButtonText = (txt) => evalJs(`const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(txt)}); if (!b) return null; if (b.disabled) return "disabled"; b.click(); return "ok";`);
const clickTool = (label) => evalJs(`const b = [...document.querySelectorAll(".tool-btn")].find((x) => (x.getAttribute("aria-label") || "").startsWith(${JSON.stringify(label)})); b.click(); return b.getAttribute("aria-label");`);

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
  await sleep(1200);
  const cr = await canvasRect();
  console.log("canvas", JSON.stringify(cr));
  const newDoc = () => evalJs("const b = [...document.querySelectorAll('button.top-btn')].find((x) => /New/.test(x.textContent)); if (b) b.click(); return Boolean(b);");
  console.log("newDoc", await newDoc());
  await sleep(300);

  // ---------------- FIX 1: caret clears ----------------
  await clickTool("Type");
  const tx = cr.left + cr.w * 0.3, ty = cr.top + cr.h * 0.45;
  await click(tx, ty);
  await typeText("DRAFTLINE");
  let st = await editState();
  const blinkEditing = await blinkDiff();
  await shot("fix1_editing");
  check("Fix1a: typing DRAFTLINE starts inline edit (catcher focused, text entered)", st.catcherFocused && st.value === "DRAFTLINE", { st, blinkEditing });
  check("Fix1b: blinking caret animates while editing", blinkEditing > 0, blinkEditing);

  // Switch to Select via tool rail (text stays selected)
  await clickTool("Select");
  await sleep(200);
  st = await editState();
  const blinkAfterTool = await blinkDiff();
  await shot("fix1_after_select_tool");
  check("Fix1c: switching to Select tool ends inline edit (catcher blurred, caret not blinking)", !st.catcherFocused && st.ariaHidden === "true" && blinkAfterTool === 0, { st, blinkAfterTool });

  // Double-click text with Select to edit again
  const textPos = await evalJs(`
    const c = document.querySelector("canvas.editor-canvas");
    return null;`);
  // locate text by scanning layer selection: click on the text object's visual center. Use layer row to select first.
  await evalJs("[...document.querySelectorAll('.layer-row')][0]?.click(); return 1;");
  await sleep(100);
  // Find dark text pixels on canvas to get a click point inside the glyphs
  const glyphPt = await evalJs(`
    const c = document.querySelector("canvas.editor-canvas");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const sx = c.width / c.getBoundingClientRect().width;
    const pts = [];
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) {
      const i = (y * c.width + x) * 4;
      if (d[i] < 60 && d[i+1] < 60 && d[i+2] < 60) pts.push([x / sx, y / sx]);
    }
    if (!pts.length) return null;
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    // choose the dark pixel closest to centroid
    pts.sort((a, b) => Math.hypot(a[0]-cx, a[1]-cy) - Math.hypot(b[0]-cx, b[1]-cy));
    const r = c.getBoundingClientRect();
    return { x: r.left + pts[0][0], y: r.top + pts[0][1], count: pts.length };`);
  console.log("glyphPt", JSON.stringify(glyphPt));
  await dblclick(glyphPt.x, glyphPt.y);
  st = await editState();
  const blinkDbl = await blinkDiff();
  await shot("fix1_dblclick_edit");
  check("Fix1d: double-click text with Select tool enters inline edit (still works)", st.catcherFocused && blinkDbl > 0, { st, blinkDbl });

  // Click empty canvas with Select -> deselect
  await click(cr.left + cr.w * 0.85, cr.top + cr.h * 0.85);
  await sleep(200);
  st = await editState();
  const blinkAfterEmpty = await blinkDiff();
  await shot("fix1_after_empty_click");
  check("Fix1e: clicking empty canvas deselects and clears caret", !st.catcherFocused && st.ariaHidden === "true" && blinkAfterEmpty === 0 && !st.layers.some((l) => l.endsWith("*")), { st, blinkAfterEmpty });

  // Edit again via double click, then select another object via Layers panel
  await dblclick(glyphPt.x, glyphPt.y);
  st = await editState();
  const blinkDbl2 = await blinkDiff();
  check("Fix1f: re-enter edit by double-click", st.catcherFocused && blinkDbl2 > 0, { st, blinkDbl2 });
  // create a rectangle elsewhere to have another layer
  await key("Escape", "Escape", 27);
  await clickTool("Rectangle");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cr.left + cr.w * 0.6, y: cr.top + cr.h * 0.65 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: cr.left + cr.w * 0.6, y: cr.top + cr.h * 0.65, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cr.left + cr.w * 0.72, y: cr.top + cr.h * 0.78, button: "left" });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: cr.left + cr.w * 0.72, y: cr.top + cr.h * 0.78, button: "left", clickCount: 1 });
  await sleep(200);
  await clickTool("Select");
  await dblclick(glyphPt.x, glyphPt.y);
  st = await editState();
  const blinkDbl3 = await blinkDiff();
  const layersNow = st.layers;
  // click the rectangle layer row
  const clickedOther = await evalJs(`const rows = [...document.querySelectorAll(".layer-row")]; const r = rows.find((x) => /rect/i.test(x.textContent)); if (!r) return rows.map(x=>x.textContent.trim()); r.click(); return "clicked " + r.textContent.trim();`);
  await sleep(250);
  st = await editState();
  const blinkLayers = await blinkDiff();
  check("Fix1g: selecting another object in Layers ends inline edit", blinkDbl3 > 0 && !st.catcherFocused && blinkLayers === 0, { clickedOther, layersNow, st, blinkLayers, blinkDbl3 });

  // ---------------- FIX 2 + 3: Offset preview & DRAFTLINE offset ----------------
  await newDoc();
  await sleep(300);
  await clickTool("Type");
  await click(cr.left + cr.w * 0.18, cr.top + cr.h * 0.5);
  await typeText("DRAFTLINE");
  await key("Escape", "Escape", 27);
  await sleep(150);
  st = await editState();
  check("Fix1h: Escape ends inline edit", !st.catcherFocused && st.ariaHidden === "true", st);
  await clickTool("Select");
  const conv = await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Convert to Outlines')); if (!b) return 'missing'; b.click(); return 'ok';");
  await sleep(250);
  // select all outlined glyphs
  await key("a", "KeyA", 65, 2);
  await sleep(150);
  st = await editState();
  console.log("convert", conv, JSON.stringify(st.layers));
  check("Outlined DRAFTLINE created", conv === "ok" && st.layers.length >= 9, st.layers);

  const openOff = await clickButtonText("Offset…");
  await sleep(400);
  const cyanOn = await cyanCount();
  await shot("fix2_preview_on");
  check("Fix2a: Offset Path preview renders cyan (#2ef2d6) outline when Preview is checked", openOff === "ok" && cyanOn > 50, { openOff, cyanOn });

  const togglePreview = (on) => evalJs(`const cb = document.querySelector('input[aria-label="Preview offset path"]'); if (!cb) return null; if (cb.checked !== ${on}) cb.click(); return cb.checked;`);
  await togglePreview(false);
  await sleep(300);
  const cyanOff = await cyanCount();
  await shot("fix2_preview_off");
  check("Fix2b: unchecking Preview hides the cyan outline", cyanOff === 0, cyanOff);
  await togglePreview(true);
  await sleep(350);
  const cyanOn2 = await cyanCount();
  check("Fix2c: re-checking Preview shows it again", cyanOn2 > 50, cyanOn2);

  const setDistance = (v) => evalJs(`const inp = document.querySelector('input[aria-label="Offset distance"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(inp, ${JSON.stringify(String(v))}); inp.dispatchEvent(new Event("input", { bubbles: true })); return inp.value;`);
  const previewSig = () => evalJs(`
    const c = document.querySelector("canvas.editor-canvas");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0, sx = 0, sy = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 46) < 28 && Math.abs(d[i+1] - 242) < 28 && Math.abs(d[i+2] - 214) < 28) { n++; const p = i / 4; sx += p % c.width; sy += Math.floor(p / c.width); }
    }
    return { n };`);
  const before = await previewSig();
  await setDistance(0.5);
  await sleep(400);
  const after = await previewSig();
  await shot("fix2_preview_distance_changed");
  check("Fix2d: changing offset distance updates the live preview", Math.abs(after.n - before.n) > 20, { before, after });
  // join change
  await evalJs("const s = document.querySelector('select[aria-label=\"Offset join style\"]'); s.value = 'round'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value;");
  await sleep(400);
  const afterRound = await previewSig();
  check("Fix2e: changing join style updates the live preview", afterRound.n !== after.n, { after, afterRound });
  await evalJs("const s = document.querySelector('select[aria-label=\"Offset join style\"]'); s.value = 'miter'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value;");
  await sleep(300);

  // Cancel clears preview
  await clickButtonText("Cancel");
  await sleep(300);
  const cyanCancel = await cyanCount();
  check("Fix2f: Cancel clears the preview", cyanCancel === 0, cyanCancel);

  // Apply positive offset
  await clickButtonText("Offset…");
  await sleep(300);
  await setDistance(0.12);
  await sleep(350);
  const layersBeforeApply = (await editState()).layers.length;
  await clickButtonText("Apply Offset");
  await sleep(400);
  const stApply = await editState();
  const cyanAfterApply = await cyanCount();
  check("Fix3a: Apply positive Offset Path on outlined DRAFTLINE adds offsets and clears preview", stApply.layers.length > layersBeforeApply && cyanAfterApply === 0, { layersBeforeApply, after: stApply.layers.length, cyanAfterApply });

  // Negative offset on the original glyphs: select originals via layers? Simpler: undo-free approach -> select all glyph layers by name without (Offset)
  await evalJs(`
    const rows = [...document.querySelectorAll(".layer-row")].filter((r) => !/Offset/.test(r.textContent));
    rows.forEach((r, i) => r.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: i > 0 })));
    return rows.length;`);
  await sleep(200);
  await clickButtonText("Offset…");
  await sleep(300);
  await setDistance(-0.03);
  await sleep(400);
  const cyanNeg = await cyanCount();
  await shot("fix3_negative_preview");
  const lb = (await editState()).layers.length;
  await clickButtonText("Apply Offset");
  await sleep(400);
  const la = (await editState()).layers.length;
  check("Fix3b: negative Offset Path applies on outlined DRAFTLINE", cyanNeg > 20 && la > lb, { cyanNeg, lb, la });

  // Zoom to fit? take screenshot of result; hide panels not needed. Deselect to view clean
  await click(cr.left + cr.w * 0.9, cr.top + cr.h * 0.92);
  await sleep(200);
  await shot("fix3_offset_draftline_result");

  check("No console errors", consoleErrors.length === 0, consoleErrors);
  check("No page errors", pageErrors.length === 0, pageErrors);
  const failed = results.filter((r) => !r.pass);
  console.log("SUMMARY", results.length - failed.length + "/" + results.length + " passed");
} catch (e) {
  console.log("SCRIPT ERROR", e?.stack || e);
} finally {
  chrome.kill();
  process.exit(0);
}
