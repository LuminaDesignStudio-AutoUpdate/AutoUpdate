import { spawn } from "node:child_process";

const PORT = 9251;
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
async function click(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(120);
}
async function key(k, code, vk) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(120);
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  const fs = await import("node:fs");
  fs.writeFileSync("/workspace/ds12_" + name + ".png", Buffer.from(r.data, "base64"));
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
      pageErrors.push(msg.params?.exceptionDetails?.exception?.description || JSON.stringify(msg.params?.exceptionDetails));
    } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
      consoleErrors.push(msg.params.entry.text);
    }
  };
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  await sleep(900);

  const out = {};
  out.logo = await evalJs("return { brandName: document.querySelector('.brand-name')?.textContent?.trim(), hasBrandSvg: Boolean(document.querySelector('.brand-mark svg')) };");

  // Select the emblem ring via Layers
  const layers = await evalJs("return [...document.querySelectorAll('.layer-row')].map((r, i) => { const b = r.getBoundingClientRect(); return { i, text: r.textContent.trim(), x: b.left + b.width/2, y: b.top + b.height/2 }; });");
  out.layers = layers.map((l) => l.text);
  const ring = layers.find((l) => /Emblem Ring/.test(l.text)) ?? layers[layers.length - 1];
  out.ringRow = ring;
  await evalJs("[...document.querySelectorAll('.layer-row')].find(r=>/Emblem Ring/.test(r.textContent)).click(); return 1;");
  await sleep(120);
  out.selAfterLayer = await evalJs("return [...document.querySelectorAll('.layer-row')].map(e=>e.className);");
  out.selAfterRingClick = await evalJs("return [...document.querySelectorAll('.layer-row')].map(e=>e.className).concat([document.querySelector('.status-bar')?.textContent || '']);");

  // Ensure gradient panel visible
  let gp = await evalJs("const el = document.querySelector('.gradient-panel'); if (!el) return null; const r = el.getBoundingClientRect(); return { w: r.width, h: r.height };");
  if (true) {
    await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Expand Gradient'); if (b) b.click(); return Boolean(b);");
    await sleep(100);
    const item = await evalJs("return Boolean(document.querySelector('.gradient-panel'));");
    await sleep(150);
    out.openedGradientPanel = item;
  }
  console.log('SEL', JSON.stringify({layer: out.selAfterLayer, sel: out.selAfterRingClick, cr: out.cr, ring: out.ringRow}));
  console.log('DBG', await evalJs("return [...document.querySelectorAll('[data-panel-id]')].map(e=>e.dataset.panelId+':'+e.className).join(' | ') + ' || ' + [...document.querySelectorAll('.gradient-panel button')].map(b=>JSON.stringify(b.textContent)).join(',') + ' || sel=' + document.querySelectorAll('.layer-row.selected').length;"));
  const linear = await evalJs("const b = [...document.querySelectorAll('.gradient-panel button')].find((x) => x.textContent.trim() === 'Linear'); const r = b.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 };");
  await click(linear.x, linear.y);
  const stops = () => evalJs("return { thumbs: document.querySelectorAll('.gradient-panel .grad-stop-thumb').length, selectedIdx: [...document.querySelectorAll('.gradient-panel .grad-stop-thumb')].findIndex((t) => t.classList.contains('selected')), labels: [...document.querySelectorAll('.gradient-panel .grad-stop-thumb')].map((t) => t.getAttribute('aria-label')), addBtn: Boolean([...document.querySelectorAll('.gradient-panel button')].find((b) => b.textContent.trim() === '+ Add Stop')), stopColor: document.querySelector('.gradient-panel input[aria-label=\"Gradient stop color\"]')?.value };");
  out.afterLinear = await stops();

  await key("g", "KeyG", 71);
  out.gradientToolActive = await evalJs("return [...document.querySelectorAll('button')].some((b) => /Gradient/.test(b.getAttribute('aria-label') || '') && /\\(G\\)/.test(b.getAttribute('aria-label') || '') && b.classList.contains('active'));");

  // + Add Stop
  const addBtn = await evalJs("const b = [...document.querySelectorAll('.gradient-panel button')].find((x) => x.textContent.trim() === '+ Add Stop'); const r = b.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 };");
  await click(addBtn.x, addBtn.y);
  out.afterAddStopButton = await stops();

  // Canvas geometry: emblem ring bbox 264..696 world, viewport pan 120,40 zoom 0.65
  const canvasRect = await evalJs("const c = document.querySelector('canvas.editor-canvas'); const r = c.getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height };");
  out.canvasRect = canvasRect;
  const vp = { panX: 120, panY: 40, zoom: 0.65 };
  // Measured from the rendered annotator (direction diamonds) in the 1440x813 headless viewport.
  const sx = 470;
  const ex = 747;
  const by = 413;
  out.bar = { sx, ex, by };
  await shot("before_canvas_add");
  // click bar at 75%
  const cx = sx + (ex - sx) * 0.75;
  await click(cx, by);
  out.afterCanvasBarClick = await stops();
  await shot("after_canvas_add");

  // Extra: drag the selected 75% stop pin along the bar to ~62%
  {
    const pinY = by - 22;
    const x0 = sx + (ex - sx) * 0.748;
    const x1 = sx + (ex - sx) * 0.62;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: pinY });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: pinY, button: "left", clickCount: 1 });
    for (let i = 1; i <= 6; i++) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + (x1 - x0) * i / 6, y: pinY, button: "left" });
      await sleep(30);
    }
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x1, y: pinY, button: "left", clickCount: 1 });
    await sleep(150);
    out.afterStopPinDrag = await stops();
    // undo the drag
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", modifiers: 2, windowsVirtualKeyCode: 90 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", modifiers: 2, windowsVirtualKeyCode: 90 });
    await sleep(150);
    out.afterUndoDrag = await stops();
  }

  // Change new stop color via stop color input
  await evalJs("const inp = document.querySelector('.gradient-panel input[aria-label=\"Gradient stop color\"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, '#ff8800'); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); return inp.value;");
  await sleep(150);
  out.afterColorChange = await stops();

  // Swatch applies to selected stop? click a built-in swatch
  const sw = await evalJs("const s = [...document.querySelectorAll('.swatch-item:not(.none-swatch)')][3]; if (!s) return null; const r = s.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2, title: s.title };");
  if (sw) { await click(sw.x, sw.y); }
  out.swatchClicked = sw;
  out.afterSwatch = await stops();

  // Export SVG: capture blob
  await evalJs("window.__svg = null; const orig = URL.createObjectURL; URL.createObjectURL = function(b) { if (b && /svg/.test(b.type)) { b.text().then((t) => { window.__svg = t; }); } return orig.call(this, b); }; const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Export SVG'); btn.click(); return 1;");
  await sleep(500);
  out.svg = await evalJs("const t = window.__svg || ''; return { captured: Boolean(t), stopCount: (t.match(/<stop /g) || []).length, hasLinear: /<linearGradient/.test(t), stops: (t.match(/<stop [^>]*>/g) || []) };");

  // Delete selected stop with G active
  await evalJs("document.querySelector('canvas.editor-canvas').focus?.(); if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); return 1;");
  await key("Delete", "Delete", 46);
  out.afterDelete = await stops();

  // Extra: Delete again down to 2 stops, then Delete once more must NOT delete the shape
  await key("Delete", "Delete", 46);
  out.afterDeleteTo2 = await stops();
  await key("Delete", "Delete", 46);
  out.afterDeleteAt2 = await stops();
  out.layersAt2 = await evalJs("return document.querySelectorAll('.layer-row').length;");
  // Extra: drag the end direction diamond to confirm endpoint drag still works
  {
    const x0 = ex, y0 = by;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0 });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", clickCount: 1 });
    for (let i = 1; i <= 5; i++) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0 + 12 * i, button: "left" }); await sleep(30); }
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0, y: y0 + 60, button: "left", clickCount: 1 });
    await sleep(150);
    out.angleAfterEndpointDrag = await evalJs("return document.querySelector('.gradient-panel input[aria-label=QLGradient angleQL]')?.value;".replace(/QL/g, '"'));
    out.stopsAfterEndpointDrag = await stops();
    await shot("after_endpoint_drag");
  }
  out.layersAfterDelete = await evalJs("return document.querySelectorAll('.layer-row').length;");

  // Gradient panel horizontal overflow
  out.panelOverflow = await evalJs("const el = document.querySelector('.gradient-panel'); const host = el.closest('.panel-body') || el.parentElement; return { panelScroll: el.scrollWidth, panelClient: el.clientWidth, hostScroll: host.scrollWidth, hostClient: host.clientWidth };");
  await shot("final");

  console.log(JSON.stringify(out, null, 2));
  console.log("Console errors:", consoleErrors.length, consoleErrors);
  console.log("Page errors:", pageErrors.length, pageErrors);
} finally {
  try { ws?.close(); } catch {}
  chrome.kill("SIGKILL");
}
