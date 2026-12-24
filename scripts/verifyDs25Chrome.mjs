import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9417;
const OUT = "/workspace/vector-editor/verification-notes/ds25";
fs.mkdirSync(OUT, { recursive: true });

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1280,800",
  "--remote-debugging-port=" + PORT,
  "file:///workspace/vector-editor/release/lumina.html"
], { stdio: ["ignore", "pipe", "pipe"] });

async function waitForTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch("http://127.0.0.1:" + PORT + "/json/list");
      const targets = await res.json();
      const page = targets.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for Chrome target");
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
  const res = await send("Runtime.evaluate", {
    expression: "(async () => { " + expr + " })()",
    awaitPromise: true,
    returnByValue: true
  });
  if (res.exceptionDetails) throw new Error("Eval exception: " + JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mouse(type, x, y, extra = {}) { await send("Input.dispatchMouseEvent", { type, x, y, ...extra }); }
async function click(x, y, button = "left", modifiers = 0) {
  await mouse("mouseMoved", x, y, { modifiers });
  await mouse("mousePressed", x, y, { button, clickCount: 1, modifiers });
  await sleep(40);
  await mouse("mouseReleased", x, y, { button, clickCount: 1, modifiers });
  await sleep(110);
}
async function drag(x1, y1, x2, y2, modifiers = 0) {
  await mouse("mouseMoved", x1, y1, { modifiers });
  await mouse("mousePressed", x1, y1, { button: "left", clickCount: 1, modifiers });
  await sleep(50);
  await mouse("mouseMoved", (x1 + x2) / 2, (y1 + y2) / 2, { button: "left", buttons: 1, modifiers });
  await sleep(50);
  await mouse("mouseMoved", x2, y2, { button: "left", buttons: 1, modifiers });
  await sleep(50);
  await mouse("mouseReleased", x2, y2, { button: "left", clickCount: 1, modifiers });
  await sleep(150);
}
async function keyCombo(key, code, { ctrl = false, alt = false, shift = false } = {}) {
  const modifiers = (ctrl ? 2 : 0) | (alt ? 1 : 0) | (shift ? 8 : 0);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });
  await sleep(40);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
  await sleep(120);
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/" + name, Buffer.from(r.data, "base64"));
}

const checks = [];
function check(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass) });
  console.log((pass ? "PASS" : "FAIL") + " | " + name + (detail ? " — " + detail : ""));
}

async function openTab(name) {
  const pos = await evalJs(`
    const tabs = [...document.querySelectorAll("[data-tab-chip]")];
    const target = tabs.find(t => t.textContent?.toLowerCase().includes("${name.toLowerCase()}"));
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 };
  `);
  if (!pos) return false;
  await click(pos.x, pos.y);
  await sleep(120);
  return true;
}

async function getStatusText() {
  return evalJs(`
    return (document.querySelector(".status-pill")?.textContent || document.querySelector(".status-msg")?.textContent || document.querySelector(".topbar-status")?.textContent || document.body.innerText.slice(0, 300)).trim();
  `);
}
async function dblclick(x, y) {
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
  await mouse("mousePressed", x, y, { button: "left", clickCount: 2 });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 2 });
  await sleep(200);
}
async function typeText(text) {
  await send("Input.insertText", { text });
  await sleep(120);
}
const groupName = () => evalJs("return document.querySelector(\"[data-testid='layer-group-name']\")?.textContent?.trim() ?? null;");
const status = () => evalJs("return document.querySelector('.status-hint')?.getAttribute('title')?.trim() ?? '';");

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === "Page.javascriptDialogOpening") {
      // Unsaved-work beforeunload guard would otherwise pause Page.reload forever.
      ws.send(JSON.stringify({ id: nextId++, method: "Page.handleJavaScriptDialog", params: { accept: true } }));
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params.exceptionDetails?.text || "exception");
    } else if (msg.method === "Console.messageAdded" && msg.params.message?.level === "error") {
      consoleErrors.push(msg.params.message.text);
    }
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Console.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
  await evalJs("localStorage.clear();");
  await evalJs("window.onbeforeunload = null;");
  await send("Page.reload", { ignoreCache: true });
  await sleep(1000);

  await openTab("Layers");
  await sleep(150);

  const before = await groupName();
  check("a1. Starter group folder shows 'LUMINA Logo'", before === "LUMINA Logo", String(before));
  const pos = await evalJs(`
    const el = document.querySelector("[data-testid='layer-group-name']");
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, title: el.getAttribute("title") };
  `);
  check("a2. Group name tooltip says double-click to rename", /double-click to rename/.test(pos.title || ""), pos.title);
  await dblclick(pos.x, pos.y);
  const inputOpen = await evalJs(`
    const i = document.querySelector("[data-testid='layer-group-rename-input']");
    return i ? { value: i.value, focused: document.activeElement === i } : null;
  `);
  check("a3. Double-click opens inline rename input prefilled with current name", inputOpen && inputOpen.value === "LUMINA Logo" && inputOpen.focused, JSON.stringify(inputOpen));
  await keyCombo("a", "KeyA", { ctrl: true });
  await typeText("Brand Mark");
  await keyCombo("Enter", "Enter");
  await sleep(200);
  const after = await groupName();
  const inputGone = await evalJs("return !document.querySelector(\"[data-testid='layer-group-rename-input']\");");
  check("a4. Typing 'Brand Mark' + Enter commits the group rename", after === "Brand Mark" && inputGone, String(after));
  await shot("group-renamed.png");

  await evalJs("document.activeElement && document.activeElement.blur && document.activeElement.blur();");
  await keyCombo("z", "KeyZ", { ctrl: true });
  await sleep(150);
  const undone = await groupName();
  check("a5. Ctrl+Z restores 'LUMINA Logo'", undone === "LUMINA Logo", String(undone));
  await keyCombo("z", "KeyZ", { ctrl: true, shift: true });
  await sleep(150);
  const redone = await groupName();
  check("a6. Ctrl+Shift+Z (Redo) restores 'Brand Mark'", redone === "Brand Mark", String(redone));

  const pos2 = await evalJs(`
    const el = document.querySelector("[data-testid='layer-group-name']");
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  `);
  await dblclick(pos2.x, pos2.y);
  await keyCombo("a", "KeyA", { ctrl: true });
  await typeText("Should Not Stick");
  await keyCombo("Escape", "Escape");
  await sleep(200);
  const escName = await groupName();
  check("a7. Escape cancels a group rename", escName === "Brand Mark", String(escName));

  await sleep(1200);
  const recoveryHasName = await evalJs(`
    for (let i = 0; i < localStorage.length; i++) {
      const v = localStorage.getItem(localStorage.key(i)) || "";
      if (v.includes('"groupNames"') && v.includes("Brand Mark")) return localStorage.key(i);
    }
    return null;
  `);
  check("a8. Custom group name is written into the auto-recovery draft (persisted)", Boolean(recoveryHasName), String(recoveryHasName));

  const gpos = await evalJs(`
    const el = document.querySelector(".layer-group-row .layer-count-pill");
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  `);
  await click(gpos.x, gpos.y);
  await sleep(150);
  const selBefore = await evalJs("return document.querySelectorAll(\"[data-testid='layer-path-row'].selected\").length;");
  await keyCombo("3", "Digit3", { ctrl: true });
  await sleep(200);
  const hiddenState = await evalJs(`return {
    hiddenRows: document.querySelectorAll("[data-testid='layer-path-row'].is-hidden").length,
    eyesOff: document.querySelectorAll("[data-testid='layer-path-row'] .layer-eye-col.off").length,
    selected: document.querySelectorAll("[data-testid='layer-path-row'].selected").length,
    groupHidden: !!document.querySelector(".layer-group-row.is-hidden")
  };`);
  const stHide = await status();
  check("b1. Ctrl+3 hides the selected objects and deselects them (Layers eye shows hidden)",
    selBefore > 0 && hiddenState.hiddenRows === selBefore && hiddenState.eyesOff === selBefore && hiddenState.selected === 0 && hiddenState.groupHidden,
    JSON.stringify({ selBefore, ...hiddenState, status: stHide }));
  check("b2. Status message reports hide with Ctrl+Alt+3 hint", /Hid \d+ objects? \(Ctrl\+Alt\+3 to show all\)/.test(stHide), stHide);
  await shot("hidden.png");

  await keyCombo("z", "KeyZ", { ctrl: true });
  await sleep(150);
  const undoHide = await evalJs("return document.querySelectorAll(\"[data-testid='layer-path-row'].is-hidden\").length;");
  check("b3. Ctrl+Z undoes the hide", undoHide === 0, "hiddenRows=" + undoHide);
  await keyCombo("z", "KeyZ", { ctrl: true, shift: true });
  await sleep(150);
  const redoHide = await evalJs("return document.querySelectorAll(\"[data-testid='layer-path-row'].is-hidden\").length;");
  check("b4. Redo re-applies the hide", redoHide === selBefore, "hiddenRows=" + redoHide);

  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "#", code: "Digit3", windowsVirtualKeyCode: 51, modifiers: 3 });
  await sleep(60);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "#", code: "Digit3", windowsVirtualKeyCode: 51, modifiers: 3 });
  await sleep(200);
  const shownState = await evalJs(`return {
    hiddenRows: document.querySelectorAll("[data-testid='layer-path-row'].is-hidden").length,
    groupHidden: !!document.querySelector(".layer-group-row.is-hidden")
  };`);
  const stShow = await status();
  check("b5. Ctrl+Alt+3 unhides all objects (matched via e.code when e.key is a symbol)",
    shownState.hiddenRows === 0 && !shownState.groupHidden && /Unhid \d+ objects?/.test(stShow),
    JSON.stringify({ ...shownState, status: stShow }));
  await shot("unhidden.png");

  await click(gpos.x, gpos.y);
  await keyCombo("3", "Digit3", { ctrl: true });
  await sleep(150);
  const h2 = await evalJs("return document.querySelectorAll(\"[data-testid='layer-path-row'].is-hidden\").length;");
  await keyCombo("3", "Digit3", { ctrl: true, alt: true });
  await sleep(150);
  const s2 = await evalJs("return document.querySelectorAll(\"[data-testid='layer-path-row'].is-hidden\").length;");
  check("b6. Ctrl+3 hides again, Ctrl+Alt+3 (key '3') shows all again", h2 === selBefore && s2 === 0, "hidden " + h2 + " -> " + s2);

  // e) Right-dock drag-to-reorder
  await keyCombo("Escape", "Escape");
  await evalJs("localStorage.clear();");
  await evalJs("window.onbeforeunload = null;");
  await send("Page.reload", { ignoreCache: true });
  await sleep(1000);
  const dockOrder = () => evalJs("return [...document.querySelectorAll('aside.inspector .dockable-panel.docked')].map(g => g.getAttribute('data-group-id'));");
const groupBox = (id) => evalJs("const g = document.querySelector('aside.inspector .dockable-panel.docked[data-group-id=\"" + id + "\"]'); if (!g) return null; const r = g.getBoundingClientRect(); const h = g.querySelector('.panel-header').getBoundingClientRect(); let grab = null; for (let yy = h.top + 3; yy < h.bottom - 2 && !grab; yy += 3) { for (let xx = h.right - 3; xx > h.left + 2; xx -= 3) { const el = document.elementFromPoint(xx, yy); if (el && g.contains(el) && el.closest('.panel-header') && !el.closest('[data-tab-chip]') && !el.closest('button')) { grab = { x: xx, y: yy }; break; } } } if (!grab) grab = { x: h.left + h.width / 2, y: h.top + h.height / 2 }; return { top: r.top, bottom: r.bottom, height: r.height, hx: grab.x, hy: grab.y, hy0: h.top + h.height / 2, left: r.left, right: r.right };");
  async function dragWithProbe(x1, y1, x2, y2, probeExpr) {
    await mouse("mouseMoved", x1, y1);
    await mouse("mousePressed", x1, y1, { button: "left", clickCount: 1 });
    await sleep(50);
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      await mouse("mouseMoved", x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, { button: "left", buttons: 1 });
      await sleep(40);
    }
    const probe = probeExpr ? await evalJs(probeExpr) : null;
    await mouse("mouseReleased", x2, y2, { button: "left", clickCount: 1 });
    await sleep(250);
    return probe;
  }
  const order0 = await dockOrder();
  check("e0. Default right dock has 3 docked groups", order0.length === 3, JSON.stringify(order0));
  const src = order0[order0.length - 1];
  const dst = order0[0];
  const sb = await groupBox(src);
  const db = await groupBox(dst);
  const probeAbove = await dragWithProbe(sb.hx, sb.hy, db.hx, db.top + 3,
    "return { above: document.querySelectorAll('.panel-dock-drop-above').length, below: document.querySelectorAll('.panel-dock-drop-below').length };");
  check("e1. Dragging over the top 28% of a docked group shows the cyan drop line above it", probeAbove && probeAbove.above === 1, JSON.stringify(probeAbove));
  const order1 = await dockOrder();
  const floating1 = await evalJs("return document.querySelectorAll('.dockable-panel.floating').length;");
  check("e2. Releasing moves the dragged docked group above the target (still docked)",
    order1[0] === src && order1.length === 3 && floating1 === 0 && order1.slice(1).join() === order0.slice(0, -1).join(),
    JSON.stringify({ before: order0, after: order1, floating: floating1 }));
  await shot("dock-reordered.png");

  await evalJs("window.onbeforeunload = null;");
  await send("Page.reload", { ignoreCache: true });
  await sleep(1000);
  const orderReload = await dockOrder();
  check("e3. Dock order persists after reload (localStorage)", JSON.stringify(orderReload) === JSON.stringify(order1), JSON.stringify(orderReload));

  // Move the top group below the bottom group via bottom 28% zone
  const topId = orderReload[0];
  const botId = orderReload[orderReload.length - 1];
  const tb = await groupBox(topId);
  const bb = await groupBox(botId);
  const probeBelow = await dragWithProbe(tb.hx, tb.hy, bb.hx, bb.bottom - bb.height * 0.08,
    "return { above: document.querySelectorAll('.panel-dock-drop-above').length, below: document.querySelectorAll('.panel-dock-drop-below').length };");
  const order2 = await dockOrder();
  check("e4. Dragging over the bottom 28% shows the drop line below and inserts the group below",
    probeBelow && probeBelow.below === 1 && order2[order2.length - 1] === topId && order2.length === 3,
    JSON.stringify({ probeBelow, order2 }));

  // Vertical drag inside the rail with no target change must not undock
  const mid = order2[1];
  const mb = await groupBox(mid);
  await dragWithProbe(mb.hx, mb.hy, mb.hx + 6, mb.top + mb.height * 0.5 + 2, null);
  const floatingAfterVertical = await evalJs("return document.querySelectorAll('.dockable-panel.floating').length;");
  check("e5. Small vertical drag of a docked group inside the rail does not undock it", floatingAfterVertical === 0 && (await dockOrder()).length === 3, "floating=" + floatingAfterVertical);

  // Merge into tabs still works via middle zone of header
  const cur = await dockOrder();
  const mSrc = cur[cur.length - 1];
  const mDst = cur[0];
  const msb = await groupBox(mSrc);
  const mdb = await groupBox(mDst);
  const tabsBefore = await evalJs("return document.querySelectorAll('aside.inspector .dockable-panel.docked[data-group-id=\"" + mDst + "\"] [data-tab-chip]').length;");
  const probeMid = await dragWithProbe(msb.hx, msb.hy, mdb.left + (mdb.right - mdb.left) * 0.5, mdb.hy0 ?? mdb.hy,
    "return { lines: document.querySelectorAll('.panel-dock-drop-line').length, merge: document.querySelectorAll('.panel-drop-target').length };");
  const orderAfterMerge = await dockOrder();
  const tabsAfter = await evalJs("return document.querySelectorAll('aside.inspector .dockable-panel.docked[data-group-id=\"" + mDst + "\"] [data-tab-chip]').length;");
  check("e6. Dropping on the middle of a header still merges into tabs",
    orderAfterMerge.length === 2 && tabsAfter > tabsBefore && probeMid && probeMid.lines === 0,
    JSON.stringify({ probeMid, before: cur, after: orderAfterMerge, tabsBefore, tabsAfter }));
  await shot("dock-merged.png");

  await keyCombo("?", "Slash", { shift: true });
  await sleep(250);
  const modal = await evalJs(`
    const txt = document.body.innerText;
    return { hide: txt.includes("Hide Selection"), showAll: txt.includes("Show / Unhide All") };
  `);
  check("c. Keyboard Shortcuts modal lists Ctrl+3 Hide Selection and Ctrl+Alt+3 Show / Unhide All", modal.hide && modal.showAll, JSON.stringify(modal));
  await shot("shortcuts.png");
  await keyCombo("Escape", "Escape");

  check("d. Zero console/page errors", consoleErrors.length === 0 && pageErrors.length === 0, "console=" + consoleErrors.length + ", page=" + pageErrors.length + " " + JSON.stringify([...consoleErrors, ...pageErrors]));
  const passed = checks.filter(c => c.pass).length;
  console.log("\nSUMMARY: " + passed + "/" + checks.length + " checks passed");
  if (passed !== checks.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  process.exit(process.exitCode || 0);
}
