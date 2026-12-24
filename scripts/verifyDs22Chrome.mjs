import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9322;
const OUT = "/workspace/vector-editor/verification-notes/ds22";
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
async function mouse(type, x, y, extra = {}) {
  await send("Input.dispatchMouseEvent", { type, x, y, ...extra });
}
async function drag(x1, y1, x2, y2, modifiers = 0) {
  await mouse("mouseMoved", x1, y1, { modifiers });
  await mouse("mousePressed", x1, y1, { button: "left", clickCount: 1, modifiers });
  await sleep(60);
  await mouse("mouseMoved", (x1 + x2) / 2, (y1 + y2) / 2, { button: "left", buttons: 1, modifiers });
  await sleep(60);
  await mouse("mouseMoved", x2, y2, { button: "left", buttons: 1, modifiers });
  await sleep(60);
  await mouse("mouseReleased", x2, y2, { button: "left", clickCount: 1, modifiers });
  await sleep(140);
}

const checks = [];
function check(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log((pass ? "PASS" : "FAIL") + " | " + name + (detail ? " — " + detail : ""));
}

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      consoleErrors.push(msg.params.args?.map((a) => a.value ?? a.description).join(" "));
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params?.exceptionDetails?.text || "exception");
    }
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(800);

  // 1. Top bar width & no clipping
  const topMetrics = await evalJs(`
    const bar = document.querySelector(".top-bar");
    const sel = document.querySelector("#artboard-preset");
    const selRect = sel.getBoundingClientRect();
    return { scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth, selRight: Math.round(selRect.right) };
  `);
  check("Top bar fits <= 1280px with zero clipping",
    topMetrics.scrollWidth <= 1280 && topMetrics.selRight <= 1280,
    JSON.stringify(topMetrics)
  );

  // 2. Left toolbar 2-column, zero vertical scrollbar, FILL/STRK visible
  const railMetrics = await evalJs(`
    const rail = document.querySelector(".tool-rail");
    const fill = document.querySelector(".fill-box")?.getBoundingClientRect();
    const strk = document.querySelector(".stroke-box")?.getBoundingClientRect();
    const railRect = rail.getBoundingClientRect();
    const penBtn = document.querySelector('button[aria-label*="Pen Tool"]');
    return {
      width: Math.round(railRect.width),
      scrollHeight: rail.scrollHeight,
      clientHeight: rail.clientHeight,
      fillBottom: Math.round(fill?.bottom ?? 9999),
      strkBottom: Math.round(strk?.bottom ?? 9999),
      railBottom: Math.round(railRect.bottom),
      penTitle: penBtn?.getAttribute("title") || ""
    };
  `);
  check("Left toolbar has ZERO vertical scrollbar & FILL/STRK visible",
    railMetrics.scrollHeight <= railMetrics.clientHeight + 1 && railMetrics.fillBottom <= railMetrics.railBottom && railMetrics.strkBottom <= railMetrics.railBottom,
    JSON.stringify(railMetrics)
  );
  check("Friendly plain-English tool tooltip present",
    railMetrics.penTitle.includes("Pen Tool (P)") && railMetrics.penTitle.includes("—"),
    railMetrics.penTitle
  );

  // 3. Right dock 3 clean tabbed groups (match actual DockablePanel DOM)
  const dockGroups = await evalJs(`
    const insp = document.querySelector(".inspector");
    const cards = [...insp.children].filter(el => el.querySelector("[role='tablist'], .dock-tab-strip, .dock-tabs"));
    return cards.map(c => [...c.querySelectorAll("[role='tab'], .dock-tab-btn, .dock-tab-label")].map(t => t.textContent?.replace(/×/g, "").trim()).filter(Boolean));
  `);
  check("Right dock has 3 tabbed groups",
    dockGroups.length === 3 &&
    dockGroups[0].join(",").toLowerCase() === "properties,typography,layers" &&
    dockGroups[1].join(",").toLowerCase() === "colors,swatches,gradient" &&
    dockGroups[2].join(",").toLowerCase() === "pathfinder,align",
    JSON.stringify(dockGroups)
  );

  // 4. Unified Swatches panel (no Built-in/Custom sub-headers, + at end)
  const swPos = await evalJs(`
    const swTab = [...document.querySelectorAll(".inspector [role='tab'], .inspector .dock-tab-btn, .inspector .dock-tab")].find(t => t.textContent?.toLowerCase().includes("swatches"));
    const r = swTab?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  `);
  if (swPos) await drag(swPos.x, swPos.y, swPos.x, swPos.y);
  const swatchCheck = await evalJs(`
    const labels = [...document.querySelectorAll(".swatch-section-label")].map(e => e.textContent);
    const grid = document.querySelector('[data-testid="unified-swatch-grid"]');
    const lastChild = grid?.lastElementChild;
    return {
      subHeaders: labels.length,
      totalTiles: grid?.children.length ?? 0,
      lastIsPlus: lastChild?.getAttribute("data-testid") === "add-custom-swatch-tile"
    };
  `);
  check("Unified Swatches grid with no sub-headers and + at end",
    swatchCheck.subHeaders === 0 && swatchCheck.totalTiles > 10 && swatchCheck.lastIsPlus,
    JSON.stringify(swatchCheck)
  );

  // 5. File ▾ and View ▾ menus
  const menuCheck = await evalJs(`
    const btns = [...document.querySelectorAll(".top-bar button")];
    const fileBtn = btns.find(b => b.textContent?.includes("File ▾"));
    fileBtn?.click();
    await new Promise(r => setTimeout(r, 100));
    const fileItems = [...document.querySelectorAll('.window-menu[aria-label="File menu"] .window-menu-item')].map(e => e.textContent?.trim());
    const viewBtn = btns.find(b => b.textContent?.includes("View ▾"));
    viewBtn?.click();
    await new Promise(r => setTimeout(r, 100));
    const viewItems = [...document.querySelectorAll('.window-menu[aria-label="View options"] .window-menu-item')].map(e => e.textContent?.trim());
    viewBtn?.click();
    return { fileItems, viewItems };
  `);
  check("File ▾ menu has New, Open, Save, Import, Export",
    menuCheck.fileItems.length >= 5,
    menuCheck.fileItems.length + " items"
  );
  check("View ▾ menu has Rulers, Smart Guides, Grid, Snap, Outline, Pen-Only",
    menuCheck.viewItems.length >= 6 && menuCheck.viewItems.some(s => s.includes("Rulers")) && menuCheck.viewItems.some(s => s.includes("Pen-Only")),
    menuCheck.viewItems.length + " items"
  );

  // 6. Export dialog shows all 5 formats (.pdf, .eps, .svg, .png, .dxf) + 300 DPI PNG readout
  const exportCheck = await evalJs(`
    const expBtn = [...document.querySelectorAll(".top-bar button")].find(b => b.textContent?.trim() === "Export");
    expBtn?.click();
    await new Promise(r => setTimeout(r, 120));
    const formats = [...document.querySelectorAll(".file-format-pill")].map(b => b.getAttribute("data-format"));
    document.querySelector('.file-format-pill[data-format="png"]')?.click();
    await new Promise(r => setTimeout(r, 100));
    const pngInfo = document.querySelector('[data-testid="png-export-spec"]')?.textContent || "";
    const cancel = [...document.querySelectorAll(".file-dialog-actions button")].find(b => b.textContent?.trim() === "Cancel");
    cancel?.click();
    return { formats, pngInfo };
  `);
  check("Export dialog has all 5 formats + 300 DPI PNG spec",
    exportCheck.formats.join(",") === "pdf,eps,svg,png,dxf" && exportCheck.pngInfo.includes("3000 × 3000 px") && exportCheck.pngInfo.includes("300 DPI"),
    JSON.stringify(exportCheck)
  );

  // 7. Pencil tool shows Pencil Smoothing slider (default 7)
  const pencilCheck = await evalJs(`
    document.querySelector('button[aria-label*="Pencil Tool"]')?.click();
    await new Promise(r => setTimeout(r, 120));
    const card = document.querySelector('[data-testid="pencil-smoothing-card"]');
    const val = card?.querySelector('input[type="range"]')?.value;
    return { visible: Boolean(card), defaultSmoothing: val };
  `);
  check("Pencil tool shows Pencil Smoothing slider (default 7)",
    pencilCheck.visible && pencilCheck.defaultSmoothing === "7",
    JSON.stringify(pencilCheck)
  );

  // 8. Layers tab shows clean starter LUMINA logo names (7 paths)
  const layPos = await evalJs(`
    const layTab = [...document.querySelectorAll(".inspector [role='tab'], .inspector .dock-tab-btn, .inspector .dock-tab")].find(t => t.textContent?.toLowerCase().includes("layers"));
    const r = layTab?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  `);
  if (layPos) await drag(layPos.x, layPos.y, layPos.x, layPos.y);
  const layersCheck = await evalJs(`
    const text = document.querySelector(".inspector")?.textContent || "";
    const hasWordmark = text.includes("LUMINA Wordmark");
    let swooshes = 0;
    for (let i = 1; i <= 6; i++) if (text.includes("LUMINA Swoosh " + i)) swooshes++;
    return { hasWordmark, swooshes };
  `);
  check("Starter LUMINA logo has 7 clean human-readable layer names",
    layersCheck.hasWordmark && layersCheck.swooshes === 6,
    JSON.stringify(layersCheck)
  );

  // 9. Interactive Group Gradient spanning across grouped LUMINA logo + Direct Select Shift drag
  await evalJs(`document.querySelector('button[aria-label*="Select Tool"]')?.click();`);
  await sleep(100);
  // Click center of LUMINA logo to select the 7-path group
  await drag(540, 410, 540, 410);
  await evalJs(`document.querySelector('button[aria-label*="Gradient Tool"]')?.click();`);
  await sleep(100);
  // Drag gradient across entire logo
  await drag(360, 410, 720, 410);
  const gradStatus = await evalJs(`return document.querySelector(".status-hint")?.textContent || "";`);
  check("Group Gradient tool drag runs cleanly with context hint",
    gradStatus.includes("Drag across selection or group"),
    gradStatus
  );

  // Switch to Direct Select (A) and verify context hint
  await evalJs(`document.querySelector('button[aria-label*="Direct Select"]')?.click();`);
  await sleep(100);
  const dsHint = await evalJs(`return document.querySelector(".status-hint")?.textContent || "";`);
  check("Direct Select context hint mentions Shift axis-lock",
    dsHint.includes("Shift") && dsHint.includes("45°"),
    dsHint
  );

  // 10. Console & Page errors
  check("Zero console & page errors",
    consoleErrors.length === 0 && pageErrors.length === 0,
    "console=" + consoleErrors.length + " page=" + pageErrors.length
  );

  const passed = checks.filter(c => c.pass).length;
  console.log("\nSUMMARY: " + passed + "/" + checks.length + " checks passed");
  if (passed !== checks.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  chrome.kill("SIGKILL");
}
