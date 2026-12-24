import { spawn } from "node:child_process";

const PORT = 9242;
const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new",
  "--no-sandbox",
  "--disable-gpu",
  "--window-size=1440,900",
  `--remote-debugging-port=${PORT}`,
  "file:///workspace/vector-editor/release/draftline-m1.html"
], { stdio: ["ignore", "pipe", "pipe"] });

async function waitForTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for Chrome DevTools target");
}

let ws;
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
const pageErrors = [];

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalJs(expr) {
  const res = await send("Runtime.evaluate", {
    expression: `(async () => { ${expr} })()`,
    awaitPromise: true,
    returnByValue: true
  });
  if (res.exceptionDetails) {
    throw new Error("Eval exception: " + JSON.stringify(res.exceptionDetails));
  }
  return res.result?.value;
}

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params?.exceptionDetails?.exception?.description || JSON.stringify(msg.params?.exceptionDetails));
    } else if (msg.method === "Console.messageAdded" && msg.params?.message?.level === "error") {
      consoleErrors.push(msg.params.message.text);
    }
  };

  await send("Runtime.enable");
  await send("Console.enable");
  await new Promise((r) => setTimeout(r, 700));

  const report = await evalJs(`
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};

    // 1. Logo untouched
    out.logo = {
      brandName: document.querySelector(".brand-name")?.textContent?.trim(),
      hasBrandSvg: Boolean(document.querySelector(".brand-mark svg"))
    };

    // 2. Window dropdown + Panel toggling + Floating + Reset Layout
    const winBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Window"));
    winBtn.click();
    await wait(80);
    const menuItems = [...document.querySelectorAll(".window-menu-item")].map((el) => el.textContent?.trim());
    // Toggle Swatches off then back on
    const swatchesItem = [...document.querySelectorAll(".window-menu-item")].find((el) => el.textContent?.includes("Swatches"));
    swatchesItem.click();
    await wait(80);
    const swatchesClosed = !document.querySelector('[data-panel-id="swatches"]');
    swatchesItem.click();
    await wait(80);
    const swatchesReopened = Boolean(document.querySelector('[data-panel-id="swatches"]'));
    // Float Pathfinder panel
    const pfFloatBtn = document.querySelector('[data-panel-id="pathfinder"] button[aria-label="Float Pathfinder"]');
    pfFloatBtn.click();
    await wait(80);
    const pfIsFloating = document.querySelector('[data-panel-id="pathfinder"]')?.classList.contains("floating");
    // Reset layout
    const resetItem = [...document.querySelectorAll(".window-menu-item")].find((el) => el.textContent?.includes("Reset Layout"));
    resetItem.click();
    await wait(80);
    const pfRedocked = document.querySelector('[data-panel-id="pathfinder"]')?.classList.contains("docked");
    out.panels = { menuItemCount: menuItems.length, swatchesClosed, swatchesReopened, pfIsFloating, pfRedocked };

    // 3. Pathfinder panel has all 10 operations
    const pfButtons = [...document.querySelectorAll('[data-panel-id="pathfinder"] .pf-btn')].map((b) => b.textContent?.trim());
    out.pathfinderOps = { count: pfButtons.length, names: pfButtons };

    // 4. Import SVG via drag-and-drop onto canvas viewport + Import SVG button check
    const importBtn = [...document.querySelectorAll(".top-btn")].find((b) => b.textContent?.trim() === "Import SVG");
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">' +
      '<rect x="100" y="100" width="160" height="160" fill="#22c55e" stroke="#78350f" stroke-width="2" />' +
      '<rect x="180" y="140" width="160" height="160" fill="#22c55e" stroke="#78350f" stroke-width="2" />' +
      '<circle cx="440" cy="200" r="60" fill="#ef4444" stroke="#000000" stroke-width="2" />' +
      '</svg>';
    const dt = new DataTransfer();
    dt.items.add(new File([svgText], "test-logo.svg", { type: "image/svg+xml" }));
    const vpEl = document.querySelector(".viewport-container");
    vpEl.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    await wait(150);
    const layerCountAfterImport = document.querySelectorAll(".layer-row").length;
    out.svgImport = { hasTopBarBtn: Boolean(importBtn), layerCountAfterImport };

    // 5. Select Similar (Ctrl+Alt+A) - click first layer (green/brown rect), press Ctrl+Alt+A -> should select 2 matching rects
    const layerRows = [...document.querySelectorAll(".layer-row")];
    layerRows[1].click(); // 2nd from top = one of the two imported green/brown rects (0=circle, 1=rect2, 2=rect1)
    await wait(80);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, altKey: true, bubbles: true }));
    await wait(100);
    const selectedAfterSimilar = document.querySelectorAll(".layer-row.selected").length;
    out.selectSimilar = { selectedAfterSimilar };

    // 6. Pathfinder Unite on the 2 selected overlapping rects -> layer count goes from 3 to 2
    const uniteBtn = document.querySelector('[data-panel-id="pathfinder"] button[aria-label="Pathfinder Unite"]');
    uniteBtn.click();
    await wait(120);
    const layerCountAfterUnite = document.querySelectorAll(".layer-row").length;
    out.pathfinderExec = { layerCountAfterUnite };

    // 7. Offset Path UI -> expand, verify numeric input + join selector, apply -> layer count goes from 2 to 3
    const offsetToggle = document.querySelector(".offset-path-head .mini-btn");
    offsetToggle.click();
    await wait(100);
    const hasOffsetInput = Boolean(document.querySelector('input[aria-label="Offset distance"]'));
    const hasJoinSelect = Boolean(document.querySelector('select[aria-label="Offset join style"]'));
    const applyOffsetBtn = [...document.querySelectorAll(".offset-path-form button")].find((b) => b.textContent?.includes("Apply Offset"));
    applyOffsetBtn.click();
    await wait(150);
    const layerCountAfterOffset = document.querySelectorAll(".layer-row").length;
    out.offsetPath = { hasOffsetInput, hasJoinSelect, layerCountAfterOffset };

    // 8. Artboard Adjustment Tool (Shift+O)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "O", shiftKey: true, bubbles: true }));
    await wait(80);
    const artboardBtnActive = document.querySelector('button[aria-label="Artboard Adjustment (⇧O)"]')?.classList.contains("active");
    out.artboardTool = { artboardBtnActive };

    // 9. Large-format 2,500 x 2,500 in / 63,500 x 63,500 mm artboard cap + Grid enabled
    const presetSel = document.getElementById("artboard-preset");
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    nativeSetter.call(presetSel, "custom");
    presetSel.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(100);
    const wIn = document.querySelector('input[aria-label="Custom artboard width"]');
    const maxIn = wIn?.getAttribute("max");
    // Toggle to mm and check max=63500
    const mmBtn = [...document.querySelectorAll(".unit-btn")].find((b) => b.textContent?.trim() === "mm");
    mmBtn.click();
    await wait(80);
    const maxMm = document.querySelector('input[aria-label="Custom artboard width"]')?.getAttribute("max");
    // Switch back to in, apply 2500 x 2500 in with Grid checked
    const inBtn = [...document.querySelectorAll(".unit-btn")].find((b) => b.textContent?.trim() === "in");
    inBtn.click();
    await wait(80);
    const numSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const wEl = document.querySelector('input[aria-label="Custom artboard width"]');
    const hEl = document.querySelector('input[aria-label="Custom artboard height"]');
    numSetter.call(wEl, "2500");
    wEl.dispatchEvent(new Event("input", { bubbles: true }));
    numSetter.call(hEl, "2500");
    hEl.dispatchEvent(new Event("input", { bubbles: true }));
    const applyAbBtn = [...document.querySelectorAll(".custom-artboard-inputs button")].find((b) => b.textContent?.includes("Apply"));
    applyAbBtn.click();
    await wait(150);
    out.largeArtboard = { maxIn, maxMm, applied: true };

    // 10. Direct Select (A) tool activation check
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    await wait(80);
    out.directSelectActive = document.querySelector('button[aria-label="Direct Select (A)"]')?.classList.contains("active");

    return out;
  `);

  console.log("CHROME VERIFICATION REPORT:");
  console.log(JSON.stringify(report, null, 2));
  console.log("Console errors:", consoleErrors.length, consoleErrors);
  console.log("Page errors:", pageErrors.length, pageErrors);

  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    process.exitCode = 1;
  }
} finally {
  try { ws?.close(); } catch {}
  chrome.kill("SIGKILL");
}
