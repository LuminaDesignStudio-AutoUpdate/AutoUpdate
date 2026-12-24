import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9246;
const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new",
  "--no-sandbox",
  "--disable-gpu",
  "--window-size=1440,900",
  `--remote-debugging-port=${PORT}`,
  "file:///workspace/vector-editor/release/draftline-m1.html"
], { stdio: ["ignore", "pipe", "pipe"] });

async function waitForTarget(matchUrl = "draftline-m1.html") {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === "page" && t.url.includes(matchUrl));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for Chrome DevTools target: " + matchUrl);
}

function createCdpClient(wsUrl) {
  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];
  const ws = new WebSocket(wsUrl);

  const ready = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(JSON.stringify(msg.params));
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      consoleErrors.push(JSON.stringify(msg.params.args));
    }
  };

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

  return { ws, ready, send, evalJs, consoleErrors, pageErrors };
}

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERTION FAILED: " + msg);
}

try {
  const wsUrl = await waitForTarget("draftline-m1.html");
  const cdp = createCdpClient(wsUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");

  // Wait for React mount
  await cdp.evalJs(`
    for (let i = 0; i < 40; i++) {
      if (document.querySelector(".editor-canvas") && document.querySelector(".top-bar")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    localStorage.clear();
  `);

  // Check brand logo untouched
  const brand = await cdp.evalJs(`
    const name = document.querySelector(".brand-name")?.textContent?.trim();
    const svg = Boolean(document.querySelector(".brand-mark svg"));
    return { name, svg };
  `);
  assert(brand.name === "Draftline" && brand.svg, "Top-left Draftline logo should be intact");
  console.log("PASS 0: Boot & Draftline logo intact");

  // -------------------------------------------------------------------------
  // ITEM 4a: Zero horizontal scrollbars across all 6 panels
  // -------------------------------------------------------------------------
  const overflowCheck = await cdp.evalJs(`
    // Expand any collapsed panel (Typography starts collapsed)
    for (const btn of document.querySelectorAll('.panel-ctrl-btn[aria-label^="Expand"]')) {
      btn.click();
    }
    await new Promise((r) => setTimeout(r, 80));
    const inspector = document.querySelector(".inspector");
    const panels = [...document.querySelectorAll(".dockable-panel")].map((el) => {
      const scroll = el.querySelector(".panel-content-scroll");
      return {
        id: el.getAttribute("data-panel-id"),
        panelOverflow: el.scrollWidth - el.clientWidth,
        bodyOverflow: scroll ? scroll.scrollWidth - scroll.clientWidth : 0
      };
    });
    return {
      inspectorOverflow: inspector ? inspector.scrollWidth - inspector.clientWidth : 0,
      panels
    };
  `);
  console.log("Overflow check:", JSON.stringify(overflowCheck));
  assert(overflowCheck.inspectorOverflow <= 1, "Inspector has horizontal overflow");
  for (const p of overflowCheck.panels) {
    assert(p.panelOverflow <= 1 && p.bodyOverflow <= 1, `Panel ${p.id} has horizontal overflow: ${JSON.stringify(p)}`);
  }
  console.log("PASS 4a: Zero horizontal scrollbars across all 6 tool windows");

  // -------------------------------------------------------------------------
  // ITEM 1: Convert "DRAFTLINE" to outlines & run Offset Path (preview + Apply)
  // -------------------------------------------------------------------------
  const offsetResult = await cdp.evalJs(`
    const canvas = document.querySelector(".editor-canvas");
    const rect = canvas.getBoundingClientRect();
    // Switch to Type tool (T)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));

    // Click on canvas to place text
    const cx = rect.left + rect.width * 0.45;
    const cy = rect.top + rect.height * 0.45;
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: cx, clientY: cy, button: 0, bubbles: true, pointerId: 1 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: cx, clientY: cy, button: 0, bubbles: true, pointerId: 1 }));
    await new Promise((r) => setTimeout(r, 80));

    // Set text content to "DRAFTLINE" via Typography textarea
    const ta = document.querySelector(".text-content-input");
    if (!ta) throw new Error("Typography textarea not found");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
    setter.call(ta, "DRAFTLINE");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));

    // Switch back to Select tool (V) and Convert to Outlines (Ctrl+Shift+O)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));

    const convertBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Convert to Outlines"));
    if (!convertBtn) throw new Error("Convert to Outlines button not found");
    convertBtn.click();
    await new Promise((r) => setTimeout(r, 100));

    const beforeLayers = document.querySelectorAll(".layer-row").length;

    // Open Offset Path section
    const offsetBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Offset…");
    if (!offsetBtn || offsetBtn.disabled) throw new Error("Offset button missing or disabled");
    const t0 = performance.now();
    offsetBtn.click();
    // Wait for debounced preview (~80ms)
    await new Promise((r) => setTimeout(r, 180));

    const applyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Apply Offset");
    if (!applyBtn) throw new Error("Apply Offset button not found");
    applyBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const elapsed = Math.round(performance.now() - t0);
    const afterLayers = document.querySelectorAll(".layer-row").length;
    return { beforeLayers, afterLayers, elapsed };
  `);
  console.log("Offset Path DRAFTLINE result:", JSON.stringify(offsetResult));
  assert(offsetResult.beforeLayers >= 8, "Expected outlined DRAFTLINE layers");
  assert(offsetResult.afterLayers > offsetResult.beforeLayers, "Expected offset paths added");
  console.log("PASS 1: Offset Path on outlined 'DRAFTLINE' succeeded with 0 crashes");

  // -------------------------------------------------------------------------
  // ITEM 2: Always-visible panel drag preview (position: fixed mid-drag)
  // -------------------------------------------------------------------------
  const dragResult = await cdp.evalJs(`
    const propPanel = document.querySelector('[data-panel-id="properties"]');
    const header = propPanel.querySelector(".panel-drag-handle");
    const r = header.getBoundingClientRect();
    const sx = r.left + 80;
    const sy = r.top + 14;

    header.dispatchEvent(new PointerEvent("pointerdown", { clientX: sx, clientY: sy, button: 0, bubbles: true, pointerId: 2 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: sx - 320, clientY: sy + 40, button: 0, bubbles: true, pointerId: 2 }));
    await new Promise((r) => setTimeout(r, 30));

    const midPosition = getComputedStyle(propPanel).position;
    const midDragging = propPanel.classList.contains("panel-dragging");
    const midRect = propPanel.getBoundingClientRect();

    window.dispatchEvent(new PointerEvent("pointerup", { clientX: sx - 320, clientY: sy + 40, button: 0, bubbles: true, pointerId: 2 }));
    await new Promise((r) => setTimeout(r, 60));

    const afterFloating = Boolean(document.querySelector('[data-panel-id="properties"]')?.classList.contains("floating"));
    return { midPosition, midDragging, midLeft: Math.round(midRect.left), afterFloating };
  `);
  console.log("Panel drag preview result:", JSON.stringify(dragResult));
  assert(dragResult.midPosition === "fixed", "Expected position: fixed mid-drag");
  assert(dragResult.midDragging === true, "Expected panel-dragging class mid-drag");
  assert(dragResult.afterFloating === true, "Expected panel to become floating on drop");
  console.log("PASS 2: Always-visible panel drag preview verified");

  // -------------------------------------------------------------------------
  // ITEM 4b: Resizable floating window (expands bigger, respects default min)
  // -------------------------------------------------------------------------
  const resizeResult = await cdp.evalJs(`
    const propPanel = document.querySelector('[data-panel-id="properties"]');
    const se = propPanel.querySelector(".panel-resize-handle.resize-se");
    if (!se) throw new Error("SE resize handle not found on floating panel");
    const startRect = propPanel.getBoundingClientRect();
    const sr = se.getBoundingClientRect();

    // Expand +80w, +60h
    se.dispatchEvent(new PointerEvent("pointerdown", { clientX: sr.left + 4, clientY: sr.top + 4, button: 0, bubbles: true, pointerId: 3 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: sr.left + 84, clientY: sr.top + 64, button: 0, bubbles: true, pointerId: 3 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: sr.left + 84, clientY: sr.top + 64, button: 0, bubbles: true, pointerId: 3 }));
    await new Promise((r) => setTimeout(r, 60));
    const expandedRect = propPanel.getBoundingClientRect();

    // Try shrinking -300w (must clamp to min 268)
    const sr2 = se.getBoundingClientRect();
    se.dispatchEvent(new PointerEvent("pointerdown", { clientX: sr2.left + 4, clientY: sr2.top + 4, button: 0, bubbles: true, pointerId: 4 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: sr2.left - 300, clientY: sr2.top - 300, button: 0, bubbles: true, pointerId: 4 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: sr2.left - 300, clientY: sr2.top - 300, button: 0, bubbles: true, pointerId: 4 }));
    await new Promise((r) => setTimeout(r, 60));
    const clampedRect = propPanel.getBoundingClientRect();

    return {
      startW: Math.round(startRect.width),
      expandedW: Math.round(expandedRect.width),
      clampedW: Math.round(clampedRect.width)
    };
  `);
  console.log("Floating resize result:", JSON.stringify(resizeResult));
  assert(resizeResult.expandedW >= resizeResult.startW + 70, "Floating panel should expand cleanly");
  assert(resizeResult.clampedW >= 268, "Floating panel must not shrink below 268px default min");
  console.log("PASS 4b: Floating panel resize & minimum floor verified");

  // -------------------------------------------------------------------------
  // ITEM 6: Tabbed tool window groups (merge, switch tab, tear out)
  // -------------------------------------------------------------------------
  const tabResult = await cdp.evalJs(`
    const propPanel = document.querySelector('[data-panel-id="properties"]');
    const pfPanel = document.querySelector('[data-panel-id="pathfinder"]');
    const srcHeader = propPanel.querySelector(".panel-drag-handle");
    const dstHeader = pfPanel.querySelector(".panel-drag-handle");
    const sr = srcHeader.getBoundingClientRect();
    const dr = dstHeader.getBoundingClientRect();

    // Drag floating Properties onto Pathfinder header
    srcHeader.dispatchEvent(new PointerEvent("pointerdown", { clientX: sr.left + 60, clientY: sr.top + 12, button: 0, bubbles: true, pointerId: 5 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: dr.left + 60, clientY: dr.top + 12, button: 0, bubbles: true, pointerId: 5 }));
    await new Promise((r) => setTimeout(r, 30));
    const dropHighlight = dstHeader.classList.contains("panel-drop-target");
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: dr.left + 60, clientY: dr.top + 12, button: 0, bubbles: true, pointerId: 5 }));
    await new Promise((r) => setTimeout(r, 80));

    const multi = document.querySelector(".dockable-panel.multi-tab");
    const tabChips = multi ? [...multi.querySelectorAll("[data-tab-chip]")].map((c) => c.getAttribute("data-tab-chip")) : [];

    // Switch to Pathfinder tab
    const pfChip = multi?.querySelector('[data-tab-chip="pathfinder"]');
    pfChip?.dispatchEvent(new PointerEvent("pointerdown", { clientX: 0, clientY: 0, button: 0, bubbles: true, pointerId: 6 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 0, clientY: 0, button: 0, bubbles: true, pointerId: 6 }));
    await new Promise((r) => setTimeout(r, 60));
    const activeAfterSwitch = multi?.getAttribute("data-panel-id");

    // Tear out Properties tab (>24px drag to left)
    const propChip = multi?.querySelector('[data-tab-chip="properties"]');
    const cr = propChip.getBoundingClientRect();
    propChip.dispatchEvent(new PointerEvent("pointerdown", { clientX: cr.left + 10, clientY: cr.top + 10, button: 0, bubbles: true, pointerId: 7 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: cr.left - 350, clientY: cr.top + 80, button: 0, bubbles: true, pointerId: 7 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: cr.left - 350, clientY: cr.top + 80, button: 0, bubbles: true, pointerId: 7 }));
    await new Promise((r) => setTimeout(r, 80));

    const multiAfterTear = document.querySelectorAll(".dockable-panel.multi-tab").length;
    const propFloatAfterTear = document.querySelector('[data-panel-id="properties"]')?.classList.contains("floating");
    return { dropHighlight, tabChips, activeAfterSwitch, multiAfterTear, propFloatAfterTear };
  `);
  console.log("Tabbed groups result:", JSON.stringify(tabResult));
  assert(tabResult.dropHighlight === true, "Expected teal drop highlight while hovering target header");
  assert(tabResult.tabChips.includes("properties") && tabResult.tabChips.includes("pathfinder"), "Expected merged tabs");
  assert(tabResult.activeAfterSwitch === "pathfinder", "Expected tab switch to pathfinder");
  assert(tabResult.multiAfterTear === 0 && tabResult.propFloatAfterTear === true, "Expected Properties tab torn out to floating window");
  console.log("PASS 6: Tabbed tool window merge, switch, and tear-out verified");

  // -------------------------------------------------------------------------
  // ITEM 3: Named Workspace Presets & Embedded HTML Export
  // -------------------------------------------------------------------------
  const embeddedHtml = await cdp.evalJs(`
    // Intercept Blob creation to capture embedded HTML
    window.__capturedHtml = null;
    const origCreateObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob && blob.type && blob.type.includes("text/html")) {
        blob.text().then((t) => { window.__capturedHtml = t; });
      }
      return origCreateObjectURL(blob);
    };
    // Disable showSaveFilePicker in headless test so it uses blob fallback
    try { delete window.showSaveFilePicker; } catch {}

    const winBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Window ▾"));
    winBtn.click();
    await new Promise((r) => setTimeout(r, 60));

    const savePresetBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Save Workspace Preset"));
    savePresetBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    const inp = document.querySelector(".window-preset-input");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(inp, "Logo Studio");
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));

    const confirmBtn = document.querySelector(".window-preset-form button");
    confirmBtn.click();
    await new Promise((r) => setTimeout(r, 60));

    const presetVisible = document.body.textContent.includes("Logo Studio");
    if (!presetVisible) throw new Error("Saved preset 'Logo Studio' not visible in Window menu");

    const embedBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Save HTML with Workspace Embedded"));
    embedBtn.click();
    await new Promise((r) => setTimeout(r, 200));
    return window.__capturedHtml;
  `);
  assert(typeof embeddedHtml === "string" && embeddedHtml.includes("draftline-embedded-workspaces") && embeddedHtml.includes("Logo Studio"), "Embedded HTML missing workspace payload");
  const tmpHtmlPath = "/tmp/draftline-embedded-verify.html";
  fs.writeFileSync(tmpHtmlPath, embeddedHtml, "utf8");
  console.log("PASS 3a: Saved 'Logo Studio' preset & generated embedded HTML (" + embeddedHtml.length + " bytes)");

  // -------------------------------------------------------------------------
  // ITEM 5: Directional resize cursors & outer-corner rotation zones
  // -------------------------------------------------------------------------
  const cursorResult = await cdp.evalJs(`
    // New clean document so we can draw 1 exact rectangle
    const newBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "New");
    newBtn.click();
    await new Promise((r) => setTimeout(r, 80));

    const canvas = document.querySelector(".editor-canvas");
    const rect = canvas.getBoundingClientRect();

    // Draw a rectangle with M tool
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    const x1 = rect.left + 320, y1 = rect.top + 220;
    const x2 = rect.left + 520, y2 = rect.top + 360;
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: x1, clientY: y1, button: 0, bubbles: true, pointerId: 10 }));
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: x2, clientY: y2, button: 0, bubbles: true, pointerId: 10 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: x2, clientY: y2, button: 0, bubbles: true, pointerId: 10 }));
    await new Promise((r) => setTimeout(r, 60));

    // Switch to Select tool (V)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));

    // Hover NW corner -> cursor-nwse
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: x1, clientY: y1, bubbles: true, pointerId: 11 }));
    const nwClass = canvas.classList.contains("cursor-nwse");

    // Hover N edge -> cursor-ns
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: (x1 + x2) / 2, clientY: y1, bubbles: true, pointerId: 11 }));
    const nClass = canvas.classList.contains("cursor-ns");

    // Hover E edge -> cursor-ew
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: x2, clientY: (y1 + y2) / 2, bubbles: true, pointerId: 11 }));
    const eClass = canvas.classList.contains("cursor-ew");

    // Hover 16px outside NW corner -> cursor-rotate
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: x1 - 14, clientY: y1 - 14, bubbles: true, pointerId: 11 }));
    const outerRotClass = canvas.classList.contains("cursor-rotate");

    // Drag from outer NW corner zone to rotate!
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: x1 - 14, clientY: y1 - 14, button: 0, bubbles: true, pointerId: 11 }));
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: x1 + 40, clientY: y1 - 40, button: 0, bubbles: true, pointerId: 11 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: x1 + 40, clientY: y1 - 40, button: 0, bubbles: true, pointerId: 11 }));
    await new Promise((r) => setTimeout(r, 60));

    return { nwClass, nClass, eClass, outerRotClass };
  `);
  console.log("Cursor & outer-corner rotate result:", JSON.stringify(cursorResult));
  assert(cursorResult.nwClass && cursorResult.nClass && cursorResult.eClass, "Directional resize cursors failed");
  assert(cursorResult.outerRotClass, "Outer-corner rotate cursor failed");
  console.log("PASS 5: Directional resize cursors & outer-corner rotation zone verified");

  // -------------------------------------------------------------------------
  // ITEM 7: Keyboard Shortcuts modal (? key + TopBar button + Esc)
  // -------------------------------------------------------------------------
  const shortcutsResult = await cdp.evalJs(`
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true, bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const openedByKey = Boolean(document.querySelector(".shortcuts-modal"));
    const groupCount = document.querySelectorAll(".shortcuts-group").length;
    const kbdCount = document.querySelectorAll(".kbd-cap").length;

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const closedByEsc = !document.querySelector(".shortcuts-modal");

    document.querySelector(".shortcuts-btn").click();
    await new Promise((r) => setTimeout(r, 60));
    const openedByBtn = Boolean(document.querySelector(".shortcuts-modal"));

    document.querySelector('.shortcuts-modal .close-btn').click();
    await new Promise((r) => setTimeout(r, 60));
    const closedByBtn = !document.querySelector(".shortcuts-modal");

    return { openedByKey, groupCount, kbdCount, closedByEsc, openedByBtn, closedByBtn };
  `);
  console.log("Shortcuts modal result:", JSON.stringify(shortcutsResult));
  assert(shortcutsResult.openedByKey && shortcutsResult.groupCount === 5 && shortcutsResult.kbdCount >= 30, "Shortcuts modal content failed");
  assert(shortcutsResult.closedByEsc && shortcutsResult.openedByBtn && shortcutsResult.closedByBtn, "Shortcuts modal open/close failed");
  console.log("PASS 7: Keyboard Shortcuts modal verified");

  // -------------------------------------------------------------------------
  // ITEM 3b: Boot the saved embedded HTML in a fresh navigation (cleared localStorage)
  // -------------------------------------------------------------------------
  await cdp.evalJs(`localStorage.clear();`);
  await cdp.send("Page.navigate", { url: "file://" + tmpHtmlPath });
  await new Promise((r) => setTimeout(r, 700));

  const embeddedBoot = await cdp.evalJs(`
    for (let i = 0; i < 40; i++) {
      if (document.querySelector(".top-bar")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const winBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Window ▾"));
    winBtn.click();
    await new Promise((r) => setTimeout(r, 80));
    const hasLogoStudio = document.body.textContent.includes("Logo Studio");
    const floatingCount = document.querySelectorAll(".dockable-panel.floating").length;
    return { hasLogoStudio, floatingCount };
  `);
  console.log("Embedded HTML fresh boot result:", JSON.stringify(embeddedBoot));
  assert(embeddedBoot.hasLogoStudio && embeddedBoot.floatingCount >= 1, "Embedded HTML did not restore saved workspace preset on fresh boot");
  console.log("PASS 3b: Embedded HTML boots cleanly and restores 'Logo Studio' preset & layout");

  assert(cdp.consoleErrors.length === 0, "Console errors: " + cdp.consoleErrors.join("; "));
  assert(cdp.pageErrors.length === 0, "Page errors: " + cdp.pageErrors.join("; "));
  console.log("ALL HEADLESS CHROME CHECKS PASSED (0 console errors, 0 page errors)!");

  try { fs.unlinkSync(tmpHtmlPath); } catch {}
  cdp.ws.close();
} finally {
  chrome.kill("SIGKILL");
}
