import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9324;
const OUT = "/workspace/vector-editor/verification-notes/ds24";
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
  await send("Page.reload", { ignoreCache: true });
  await sleep(900);

  // --- CHECK 1: Show Grid starts OFF, toggles via View menu and Ctrl+' ---
  const openViewAndRead = async (label) => evalJs(`
    const viewBtn = [...document.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith("View"));
    viewBtn.click();
    await new Promise(r => setTimeout(r, 80));
    const item = [...document.querySelectorAll("[role='menuitemcheckbox']")].find(b => b.textContent?.includes("${label}"));
    const checked = item?.getAttribute("aria-checked");
    const shortcut = item?.querySelector(".menu-shortcut")?.textContent?.trim() || "";
    const text = item?.textContent?.trim() || "";
    viewBtn.click();
    await new Promise(r => setTimeout(r, 60));
    return { checked, shortcut, text };
  `);

  const gridInit = await openViewAndRead("Show Grid");
  check("1a. Show Grid defaults to OFF on fresh launch", gridInit.checked === "false", JSON.stringify(gridInit));
  check("1b. View menu shows Ctrl+' shortcut for Show Grid", gridInit.shortcut === "Ctrl+'", gridInit.shortcut);

  await keyCombo("'", "Quote", { ctrl: true });
  const gridAfterShortcut = await openViewAndRead("Show Grid");
  check("1c. Ctrl+' toggles Show Grid ON", gridAfterShortcut.checked === "true", JSON.stringify(gridAfterShortcut));
  await shot("grid-on.png");

  // --- CHECK 2: Snap to Grid coordinate fix ---
  await evalJs(`
    const viewBtn = [...document.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith("View"));
    viewBtn.click();
    await new Promise(r => setTimeout(r, 80));
    const snapItem = [...document.querySelectorAll("[role='menuitemcheckbox']")].find(b => b.textContent?.includes("Snap to Grid"));
    if (snapItem?.getAttribute("aria-checked") !== "true") snapItem.click();
    viewBtn.click();
  `);
  await sleep(100);

  const canvasBox = await evalJs(`
    const r = document.querySelector("canvas").getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  `);
  await keyCombo("m", "KeyM");
  await drag(canvasBox.left + 137, canvasBox.top + 113, canvasBox.left + 219, canvasBox.top + 189);
  await keyCombo("v", "KeyV");
  await drag(canvasBox.left + 175, canvasBox.top + 150, canvasBox.left + 198, canvasBox.top + 171);

  const propsXY = await evalJs(`
    const labels = [...document.querySelectorAll(".num-field")];
    const getVal = (lbl) => {
      const el = labels.find(f => f.querySelector("span")?.textContent?.trim().startsWith(lbl));
      return parseFloat(el?.querySelector("input")?.value || "NaN");
    };
    return { x: getVal("X"), y: getVal("Y") };
  `);
  const isQuarterMultiple = (v) => Number.isFinite(v) && Math.abs(v * 4 - Math.round(v * 4)) < 0.02;
  check("2. Snap to Grid snaps moved shape edges to exact grid coordinates (0.25 in multiples)", isQuarterMultiple(propsXY.x) && isQuarterMultiple(propsXY.y), JSON.stringify(propsXY));

  // Turn Snap to Grid OFF for subsequent checks
  await evalJs(`
    const viewBtn = [...document.querySelectorAll("button")].find(b => b.textContent?.trim().startsWith("View"));
    viewBtn.click();
    await new Promise(r => setTimeout(r, 80));
    const snapItem = [...document.querySelectorAll("[role='menuitemcheckbox']")].find(b => b.textContent?.includes("Snap to Grid"));
    if (snapItem?.getAttribute("aria-checked") === "true") snapItem.click();
    viewBtn.click();
  `);
  await sleep(80);

  // --- CHECK 3: Align to Key Object click-to-promote ---
  // Draw two clear rectangles side-by-side at known screen positions
  await keyCombo("m", "KeyM");
  await drag(canvasBox.left + 260, canvasBox.top + 110, canvasBox.left + 330, canvasBox.top + 180);
  await keyCombo("m", "KeyM");
  await drag(canvasBox.left + 360, canvasBox.top + 110, canvasBox.left + 430, canvasBox.top + 180);
  await keyCombo("v", "KeyV");
  // Click first rect (center 295, 145), then Shift+click second rect (center 395, 145)
  await click(canvasBox.left + 295, canvasBox.top + 145, "left", 0);
  await click(canvasBox.left + 395, canvasBox.top + 145, "left", 8);
  await sleep(100);
  // Clean click (no shift, no drag) on the first already-selected rectangle -> promotes to Key Object!
  await click(canvasBox.left + 295, canvasBox.top + 145, "left", 0);
  await sleep(150);

  // Open Align panel to verify Align To switched to Key Object with a Key name
  await openTab("Align");
  const alignState = await evalJs(`
    const keyLabel = document.querySelector(".align-key-label")?.textContent || "";
    const activeTarget = [...document.querySelectorAll(".align-target-btn.active")].map(b => b.textContent?.trim()).join(",");
    return { keyLabel, activeTarget };
  `);
  check("3. Clicking an already-selected object in multi-selection promotes it to Key Object",
    alignState.keyLabel.includes("Key:") && alignState.keyLabel.includes("Rectangle"),
    JSON.stringify(alignState)
  );
  await shot("key-object.png");

  // --- CHECK 5: Ctrl+2 Lock Selection & Ctrl+Alt+2 Unlock All ---
  // Open Layers panel so we can verify lock icons directly
  await openTab("Layers");
  await sleep(120);
  await keyCombo("2", "Digit2", { ctrl: true });
  const lockedCountAfterCtrl2 = await evalJs(`
    return {
      locked: document.querySelectorAll("[data-testid='layer-path-row'].is-locked").length,
      selected: document.querySelectorAll("[data-testid='layer-path-row'].selected").length
    };
  `);
  check("5a. Ctrl+2 locks selected objects and deselects them",
    lockedCountAfterCtrl2.locked >= 2 && lockedCountAfterCtrl2.selected === 0,
    JSON.stringify(lockedCountAfterCtrl2)
  );

  await keyCombo("2", "Digit2", { ctrl: true, alt: true });
  const lockedCountAfterUnlock = await evalJs(`
    return document.querySelectorAll("[data-testid='layer-path-row'].is-locked").length;
  `);
  check("5b. Ctrl+Alt+2 unlocks all locked objects", lockedCountAfterUnlock === 0, `locked=${lockedCountAfterUnlock}`);

  // --- CHECK 4: Redesigned Layers Panel ---
  const layersInfo = await evalJs(`
    const panel = document.querySelector("[data-testid='layers-panel']");
    const groups = panel?.querySelectorAll("[data-testid='layer-group-folder']").length || 0;
    const rows = panel?.querySelectorAll("[data-testid='layer-path-row']").length || 0;
    const thumbs = panel?.querySelectorAll(".layer-thumb svg").length || 0;
    const eyes = panel?.querySelectorAll(".layer-eye-col").length || 0;
    const locks = panel?.querySelectorAll(".layer-lock-col").length || 0;
    const footerBtns = [...(panel?.querySelectorAll(".layers-footer-btn") || [])].map(b => b.textContent?.trim());
    const groupText = panel?.querySelector(".layer-group-row")?.textContent || "";
    return { groups, rows, thumbs, eyes, locks, footerBtns, groupText };
  `);
  check("4a. Redesigned Layers panel has Eye/Lock cols, collapsible LUMINA Logo folder, SVG thumbs, and footer bar",
    layersInfo.groups >= 1 && layersInfo.thumbs >= 2 && layersInfo.eyes >= 3 && layersInfo.locks >= 3 && layersInfo.footerBtns.length === 4 && layersInfo.groupText.includes("LUMINA Logo"),
    JSON.stringify(layersInfo)
  );
  await shot("layers-panel.png");

  // Test collapsing the group folder
  await evalJs(`document.querySelector("[data-testid='layer-group-chevron']")?.click();`);
  await sleep(100);
  const rowsAfterCollapse = await evalJs(`return document.querySelectorAll("[data-testid='layer-path-row']").length;`);
  check("4b. Collapsing LUMINA Logo group folder hides child rows cleanly", rowsAfterCollapse < layersInfo.rows, `before=${layersInfo.rows}, after=${rowsAfterCollapse}`);

  // --- CHECK 6: Quick Guide Management (drag from ruler, Ctrl+;, right-click Clear Guides, click+Delete) ---
  await drag(canvasBox.left + 350, canvasBox.top + 8, canvasBox.left + 350, canvasBox.top + 220);
  await sleep(120);
  await keyCombo(";", "Semicolon", { ctrl: true });
  const guideHidden = await openViewAndRead("Ruler Guides");
  check("6a. Ctrl+; hides ruler guides", guideHidden.checked === "false" && guideHidden.shortcut === "Ctrl+;", JSON.stringify(guideHidden));
  await keyCombo(";", "Semicolon", { ctrl: true });
  const guideShown = await openViewAndRead("Ruler Guides");
  check("6b. Ctrl+; shows ruler guides again", guideShown.checked === "true", JSON.stringify(guideShown));

  // Right-click directly on the guide at y = canvasBox.top + 220
  await evalJs(`
    const c = document.querySelector("canvas");
    const r = c.getBoundingClientRect();
    c.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 350, clientY: r.top + 220, button: 2 }));
  `);
  await sleep(120);
  const ctxText = await evalJs(`return document.querySelector("[data-testid='canvas-context-menu']")?.textContent || "";`);
  check("6c. Canvas right-click menu includes Delete This Guide, Hide Guides (Ctrl+;), and Clear All Guides",
    ctxText.includes("Delete This Guide") && ctxText.includes("Hide Guides") && ctxText.includes("Clear All Guides"),
    ctxText.slice(0, 180)
  );
  await keyCombo("Escape", "Escape");

  // Click guide and press Delete to remove it, then verify View -> Ruler Guides no longer shows (1)
  await click(canvasBox.left + 350, canvasBox.top + 220);
  await keyCombo("Delete", "Delete");
  const guideAfterDel = await openViewAndRead("Ruler Guides");
  check("6d. Clicking a guide and pressing Delete removes it", !guideAfterDel.text.includes("(1)"), JSON.stringify(guideAfterDel));

  // --- CHECK 7 & 8: Editable Starter Swatches & Swatch Libraries ---
  await openTab("Swatches");
  await sleep(150);
  const swBefore = await evalJs(`return document.querySelectorAll("[data-testid='swatch-tile-item']").length;`);
  await evalJs(`document.querySelector("[data-testid='swatch-tile-item'] .custom-swatch-del")?.click();`);
  await sleep(100);
  const swAfterDel = await evalJs(`return document.querySelectorAll("[data-testid='swatch-tile-item']").length;`);
  check("7a. Starter swatches are editable & deletable", swBefore === 16 && swAfterDel === 15, `before=${swBefore}, afterDel=${swAfterDel}`);

  await evalJs(`document.querySelector("[data-testid='reset-default-swatches-btn']")?.click();`);
  await sleep(100);
  const swAfterReset = await evalJs(`return document.querySelectorAll("[data-testid='swatch-tile-item']").length;`);
  check("7b. Reset Default Swatches restores all 16 starter swatches", swAfterReset === 16, `afterReset=${swAfterReset}`);

  await evalJs(`
    const sel = document.querySelector("[data-testid='swatch-library-select']");
    sel.value = "print-apparel";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  `);
  await sleep(120);
  const apparelCount = await evalJs(`return document.querySelectorAll("[data-testid='swatch-tile-item']").length;`);
  check("8a. Switching to Print & Apparel Inks library loads 18 clean-room ink swatches", apparelCount === 18, `count=${apparelCount}`);

  const importedCount = await evalJs(`
    const input = document.querySelector("[data-testid='import-swatch-library-input']");
    const dt = new DataTransfer();
    const csv = ["code,name,hex", "SHOP-01,Neon Mint,#2ef2d6", "SHOP-02,Electric Coral,#ff5a5f", "SHOP-03,Deep Ink,#111827"].join(String.fromCharCode(10));
    dt.items.add(new File([csv], "Shop-Inks.csv", { type: "text/csv" }));
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise(r => setTimeout(r, 150));
    const sel = document.querySelector("[data-testid='swatch-library-select']");
    return {
      selectedText: sel.options[sel.selectedIndex]?.textContent || "",
      tiles: document.querySelectorAll("[data-testid='swatch-tile-item']").length
    };
  `);
  check("8b. Button-only Import Library parses CSV and activates the new library", importedCount.selectedText.includes("Shop-Inks") && importedCount.tiles === 3, JSON.stringify(importedCount));
  await shot("swatches-library.png");

  check("0. Zero console/page errors", consoleErrors.length === 0 && pageErrors.length === 0, `console=${consoleErrors.length}, page=${pageErrors.length}`);

  const passed = checks.filter(c => c.pass).length;
  console.log(`\nSUMMARY: ${passed}/${checks.length} checks passed`);
  if (passed !== checks.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
}
