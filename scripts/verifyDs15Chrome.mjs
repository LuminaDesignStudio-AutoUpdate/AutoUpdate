import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9285;
const OUT = "/workspace/vector-editor/verification-notes/ds15";
fs.mkdirSync(OUT, { recursive: true });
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
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(120);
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
const clickTool = (label) => evalJs('const b = [...document.querySelectorAll(".tool-btn")].find((x) => (x.getAttribute("aria-label") || "").startsWith(' + JSON.stringify(label) + ')); b.click(); return b.getAttribute("aria-label");');
const canvasRect = () => evalJs("const r = document.querySelector('canvas.editor-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height };");
const layers = () => evalJs('return [...document.querySelectorAll(".layer-row")].map((r) => r.textContent.trim().replace(/\\s+/g, " ") + (r.classList.contains("selected") ? "*" : ""));');
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/" + name + ".png", Buffer.from(r.data, "base64"));
}
const FLOATJS = [
    "const p = document.querySelector('[data-testid=align-panel]');",
    "if (!p) return null;",
    "const g = p.closest('.dockable-panel');",
    "const sc = p.closest('.panel-content-scroll') || p;",
    "const seg = p.querySelector('.align-target-seg');",
    "return { inDock: Boolean(g.closest('.inspector')), groupW: g.getBoundingClientRect().width, panel: [p.scrollWidth, p.clientWidth], scroll: [sc.scrollWidth, sc.clientWidth], group: [g.scrollWidth, g.clientWidth], seg: [seg.scrollWidth, seg.clientWidth], segText: [...seg.querySelectorAll('button')].map((b) => b.textContent + ':' + b.scrollWidth + '/' + b.clientWidth) };"
  ].join("\n");
const results = [];
function check(name, cond, detail) {
  results.push({ name, pass: Boolean(cond), detail });
  console.log((cond ? "PASS " : "FAIL ") + name + (detail !== undefined ? " :: " + JSON.stringify(detail) : ""));
}
const newDoc = async () => { await evalJs("const b = [...document.querySelectorAll('button.top-btn')].find((x) => /New/.test(x.textContent)); if (b) b.click(); return Boolean(b);"); await sleep(300); await clickTool("Select"); await key("a", "KeyA", 65, 2); await key("Delete", "Delete", 46); await sleep(200); };

// Capture saved project JSON via download interception
async function saveDoc() {
  await evalJs('window.__saved = null; if (!window.__hooked) { window.__hooked = true; const orig = URL.createObjectURL; URL.createObjectURL = function(b) { if (b && b.type && b.type.includes("json") && !window.__skipJson) { b.text().then((t) => { window.__saved = t; }); } return orig.call(URL, b); }; const oc = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function() { if (this.download) return; return oc.call(this); }; } return true;');
  await evalJs("const b = [...document.querySelectorAll('button.top-btn')].find((x) => x.textContent.trim() === 'Save'); b.click(); return true;");
  for (let i = 0; i < 30; i++) {
    const t = await evalJs("return window.__saved;");
    if (t) return JSON.parse(t);
    await sleep(100);
  }
  throw new Error("save capture failed");
}
function boundsOf(p) {
  const xs = [], ys = [];
  const add = (a) => { xs.push(a.x); ys.push(a.y); };
  p.anchors.forEach(add);
  (p.subpaths || []).forEach((sp) => sp.forEach(add));
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys), name: p.name, id: p.id };
}
async function rects() {
  const d = await saveDoc();
  return d.paths.filter((p) => p.kind === "rect").map(boundsOf).sort((a, b) => a.minX - b.minX);
}
const alignBtn = (op) => evalJs('const b = document.querySelector(\'[data-align-op="' + op + '"]\'); if (!b) return "missing"; if (b.disabled) return "disabled"; b.click(); return "ok";');
const distBtn = (op) => evalJs('const b = document.querySelector(\'[data-distribute-op="' + op + '"]\'); if (!b) return "missing"; if (b.disabled) return "disabled"; b.click(); return "ok";');
const setTarget = (t) => evalJs('const b = document.querySelector(\'[data-align-target="' + t + '"]\'); b.click(); return b.getAttribute("aria-checked");');
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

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

  // Window menu lists Align
  await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Window')); b.click(); return true;");
  await sleep(250);
  const menuItems = await evalJs("return [...document.querySelectorAll('.window-dropdown .window-menu-item')].map((x) => x.textContent.trim());");
  check("Window menu lists Align", menuItems.some((t) => /Align(Tab)?$/.test(t)), menuItems);
  await shot("window_menu");
  const alignOpen = await evalJs("return Boolean(document.querySelector('[data-testid=\"align-panel\"]'));");
  if (!alignOpen) {
    await evalJs("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Window')); if (document.querySelector('.window-dropdown')) b.click(); return true;");
    await sleep(200);
    const pos = await evalJs("const t = document.querySelector('[data-tab-chip=\"align\"]'); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };");
    console.log("align tab pos", pos);
    if (pos) await click(pos.x, pos.y);
  }
  await key("Escape", "Escape", 27);
  const panelState = await evalJs(`
    const p = document.querySelector('[data-testid="align-panel"]');
    if (!p) return null;
    p.scrollIntoView();
    const grp = p.closest('.dockable-panel') || p.parentElement;
    const sc = p.closest('.panel-content-scroll') || p;
    const insp = document.querySelector('.inspector');
    return {
      panelScroll: [p.scrollWidth, p.clientWidth],
      scrollArea: [sc.scrollWidth, sc.clientWidth],
      group: [grp.scrollWidth, grp.clientWidth],
      inspector: insp ? [insp.scrollWidth, insp.clientWidth] : null,
      docOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      buttons: [...p.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') + (b.disabled ? '(disabled)' : '')),
      groupTitle: grp.textContent.slice(0, 40)
    };`);
  check("Align panel opens", panelState !== null, panelState);
  check("Align panel: no horizontal overflow", panelState && panelState.panelScroll[0] <= panelState.panelScroll[1] && panelState.scrollArea[0] <= panelState.scrollArea[1] && panelState.group[0] <= panelState.group[1] && (!panelState.inspector || panelState.inspector[0] <= panelState.inspector[1]) && panelState.docOverflow, panelState);
  await shot("align_panel");

  // Floating + minimum width overflow check
  const cr = await canvasRect();
  console.log("canvas", cr, "layers", await layers());

  // Draw 3 staggered rectangles
  const drawThree = async () => {
    await newDoc();
    const specs = [[150, 120, 230, 180], [300, 230, 350, 320], [430, 170, 540, 210]];
    for (const [x1, y1, x2, y2] of specs) {
      await clickTool("Rectangle");
      await drag(cr.left + x1, cr.top + y1, cr.left + x2, cr.top + y2);
    }
    await clickTool("Select");
    await sleep(150);
  };
  await drawThree();
  let r0 = await rects();
  check("3 rectangles created", r0.length === 3, r0);
  await key("a", "KeyA", 65, 2); await sleep(150);
  console.log("layers after select all", await layers());

  // Align Top
  let st = await alignBtn("top");
  await sleep(200);
  let r1 = await rects();
  check("Align Top: all share same minY", st === "ok" && near(r1[0].minY, r1[1].minY) && near(r1[1].minY, r1[2].minY) && near(r1[0].minY, Math.min(...r0.map((r) => r.minY))), { st, before: r0.map((r) => r.minY), after: r1.map((r) => r.minY) });
  await shot("align_top");

  // Undo
  await key("z", "KeyZ", 90, 2); await sleep(200);
  let ru = await rects();
  check("Ctrl+Z undoes Align Top", ru.every((r, i) => near(r.minY, r0[i].minY) && near(r.minX, r0[i].minX)), ru.map((r) => r.minY));

  // Even horizontal spacing
  await key("a", "KeyA", 65, 2); await sleep(150);
  st = await distBtn("spaceH"); await sleep(200);
  let r2 = await rects();
  const g1 = r2[1].minX - r2[0].maxX, g2 = r2[2].minX - r2[1].maxX;
  check("Even Horizontal Spacing: equal gaps, outer rects fixed", st === "ok" && near(g1, g2, 0.01) && near(r2[0].minX, r0[0].minX) && near(r2[2].maxX, r0[2].maxX), { st, gaps: [g1, g2], r2 });
  await shot("distribute_spaceH");
  await key("z", "KeyZ", 90, 2); await sleep(200);

  // Distribute centers
  await key("a", "KeyA", 65, 2); await sleep(150);
  st = await distBtn("centerH"); await sleep(200);
  let r3 = await rects();
  const cx = r3.map((r) => (r.minX + r.maxX) / 2);
  check("Distribute Horizontal Centers: equal center spacing", st === "ok" && near(cx[1] - cx[0], cx[2] - cx[1]), cx);
  await key("z", "KeyZ", 90, 2); await sleep(200);

  // Single shape align to artboard center (selection mode)
  await drawThree();
  const all = await rects();
  // select only first rect via its layer row
  const clickRow = (idx, shift) => evalJs('const rows = [...document.querySelectorAll(".layer-row")]; rows[' + idx + '].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: ' + Boolean(shift) + ' })); return rows[' + idx + '].textContent + " selected=" + rows[' + idx + '].classList.contains("selected");');
  await click(cr.left + 20, cr.top + cr.h - 20); await sleep(100);
  console.log("row2", await clickRow(2, false)); await sleep(150);
  console.log("single selection layers", await layers());
  await setTarget("selection");
  st = await alignBtn("centerH"); await sleep(150);
  const st2 = await alignBtn("centerV"); await sleep(200);
  const doc1 = await saveDoc();
  const single = doc1.paths.filter((p) => p.kind === "rect").map(boundsOf).find((b) => b.id === all[0].id);
  const AW = doc1.artboard.width, AH = doc1.artboard.height;
  check("Single object, Selection mode: Center H + Center V centers on artboard", st === "ok" && st2 === "ok" && near((single.minX + single.maxX) / 2, AW / 2) && near((single.minY + single.maxY) / 2, AH / 2), { single, AW, AH });
  await shot("single_center_artboard");
  await key("z", "KeyZ", 90, 2); await sleep(150);
  await key("z", "KeyZ", 90, 2); await sleep(150);
  const docu = await saveDoc();
  const su = docu.paths.map(boundsOf).find((b) => b.id === all[0].id);
  check("Ctrl+Z twice restores single object position", near(su.minX, all[0].minX) && near(su.minY, all[0].minY), { su, orig: all[0] });

  // Key object: select in order rect0, rect1, rect2 (last = key)
  await drawThree();
  const k0 = await rects();
  await click(cr.left + 20, cr.top + cr.h - 20); await sleep(100);
  console.log("row", await clickRow(2, false)); await sleep(120);
  console.log("row", await clickRow(1, true)); await sleep(120);
  console.log("row", await clickRow(0, true)); await sleep(120);
  console.log("key selection layers", await layers());
  await setTarget("keyObject"); await sleep(150);
  const keyLabel = await evalJs("return document.querySelector('[data-testid=\"align-key-row\"]')?.textContent;");
  st = await alignBtn("left"); await sleep(200);
  const k1 = await rects();
  const keyAfter = k1.find((r) => r.id === k0[2].id), keyBefore = k0[2];
  check("Key Object mode: key (last selected) stays fixed, others align left to it", st === "ok" && near(keyAfter.minX, keyBefore.minX) && near(keyAfter.minY, keyBefore.minY) && k1.filter((r) => r.id !== k0[2].id).every((r) => near(r.minX, keyBefore.minX)), { st, keyLabel, before: k0, after: k1 });
  await shot("key_object_align");
  await key("z", "KeyZ", 90, 2); await sleep(200);
  const k2 = await rects();
  check("Ctrl+Z undoes Key Object align", k2.every((r) => { const o = k0.find((x) => x.id === r.id); return near(r.minX, o.minX) && near(r.minY, o.minY); }), k2);

  // Artboard align right on 3
  await key("a", "KeyA", 65, 2); await sleep(150);
  await setTarget("artboard"); await sleep(100);
  st = await alignBtn("right"); await sleep(200);
  const k3 = await rects();
  check("Artboard mode: Align Right puts every right edge on artboard right", st === "ok" && k3.every((r) => near(r.maxX, AW)), k3.map((r) => r.maxX));
  await setTarget("selection");

  // Float the Align panel: overflow check at minimum width
  await evalJs("const g = document.querySelector('[data-testid=align-panel]')?.closest('.dockable-panel'); const b = g?.querySelector('button[aria-label^=Float]'); b?.click(); return Boolean(b);");
  await sleep(300);
  const floatState = await evalJs(FLOATJS);
  check("Floating Align panel at minimum width: no horizontal overflow, labels fully visible", floatState && floatState.panel[0] <= floatState.panel[1] && floatState.scroll[0] <= floatState.scroll[1] && floatState.group[0] <= floatState.group[1] && floatState.seg[0] <= floatState.seg[1] && floatState.segText.every((t) => { const [a, b] = t.split(':')[1].split('/').map(Number); return a <= b; }), floatState);
  await shot("align_panel_floating");

  // Backward compatibility: older saved workspace layout without "align"
  const oldLayout = {"version": 1, "activePresetId": null, "presets": [{"id": "old1", "name": "Old Preset", "updatedAt": 1, "layout": {"groups": [{"id": "grp-properties", "tabs": ["properties"], "activeTab": "properties", "docked": true, "collapsed": false, "x": 90, "y": 64, "width": 268, "height": null, "zIndex": 20}, {"id": "grp-layers", "tabs": ["layers"], "activeTab": "layers", "docked": true, "collapsed": false, "x": 658, "y": 340, "width": 268, "height": null, "zIndex": 25}]}}], "layout": {"groups": [{"id": "grp-properties", "tabs": ["properties", "pathfinder"], "activeTab": "properties", "docked": true, "collapsed": false, "x": 90, "y": 64, "width": 268, "height": null, "zIndex": 20}, {"id": "grp-layers", "tabs": ["layers", "gradient"], "activeTab": "layers", "docked": true, "collapsed": false, "x": 658, "y": 340, "width": 268, "height": null, "zIndex": 25}]}};
  await evalJs("localStorage.setItem('draftline.workspace.v2', " + JSON.stringify(JSON.stringify(oldLayout)) + "); return true;");
  await send("Page.reload"); await sleep(1500);
  const afterReload = await evalJs("return { groups: [...document.querySelectorAll('.dockable-panel')].length, tabs: [...document.querySelectorAll('.panel-tab-chip')].map((x) => x.textContent.trim()) };");
  await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Window')); b.click(); return true;");
  await sleep(250);
  const menu2 = await evalJs("return [...document.querySelectorAll('.window-dropdown .window-menu-item')].map((x) => x.textContent.trim());");
  await evalJs("const b = [...document.querySelectorAll('.window-dropdown .window-menu-item')].find((x) => /Align(Tab)?$/.test(x.textContent.trim())); b.click(); return true;");
  await sleep(300);
  const opened = await evalJs("return Boolean(document.querySelector('[data-testid=\"align-panel\"]'));");
  check("Old workspace layout without Align loads fine; Align opens from Window menu", afterReload.groups === 2 && menu2.some((t) => /Align(Tab)?$/.test(t)) && opened, { afterReload, menu2, opened });
  // Load old preset
  await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Window')); b.click(); return true;"); await sleep(250);
  await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Window')); if (!document.querySelector('.window-dropdown')) b.click(); return true;"); await sleep(250);
  const presetClicked = await evalJs("const b = [...document.querySelectorAll('.preset-load-btn')].find((x) => x.textContent.includes('Old Preset')); if (!b) return false; b.click(); return true;");
  await sleep(300);
  await evalJs("const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Window')); b.click(); return true;"); await sleep(250);
  await evalJs("const b = [...document.querySelectorAll('.window-dropdown .window-menu-item')].find((x) => /Align(Tab)?$/.test(x.textContent.trim())); b.click(); return true;"); await sleep(300);
  const opened2 = await evalJs("return Boolean(document.querySelector('[data-testid=\"align-panel\"]'));");
  check("Old preset without Align restores; Align still openable", presetClicked && opened2, { presetClicked, opened2 });
  await evalJs("localStorage.removeItem('draftline.workspace.v2'); return true;");

  check("0 console errors", consoleErrors.length === 0, consoleErrors);
  check("0 page errors", pageErrors.length === 0, pageErrors);
  const passed = results.filter((r) => r.pass).length;
  console.log("RESULT " + passed + "/" + results.length);
  fs.writeFileSync(OUT + "/results.json", JSON.stringify(results, null, 2));
} catch (e) {
  console.error("ERROR", e);
} finally {
  chrome.kill();
  process.exit(0);
}
