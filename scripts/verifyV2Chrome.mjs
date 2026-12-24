import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9236;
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

    // 1. Top-left Draftline logo untouched
    const brandName = document.querySelector(".brand-name")?.textContent?.trim();
    const brandSvg = document.querySelector(".brand svg");
    out.logoUntouched = { brandName, hasBrandSvg: Boolean(brandSvg) };

    // 2. Clean-room non-overlapping Fill & Stroke widget with widened Stroke frame + teal glow
    const fillBox = document.querySelector(".swatch-box.fill-box");
    const strokeBox = document.querySelector(".swatch-box.stroke-box");
    const fillRect = fillBox.getBoundingClientRect();
    const strokeRect = strokeBox.getBoundingClientRect();
    const overlapX = Math.max(0, Math.min(fillRect.right, strokeRect.right) - Math.max(fillRect.left, strokeRect.left));
    const overlapY = Math.max(0, Math.min(fillRect.bottom, strokeRect.bottom) - Math.max(fillRect.top, strokeRect.top));
    const strokeCS = getComputedStyle(strokeBox);
    const labels = [...document.querySelectorAll(".swatch-micro-label")].map((el) => el.textContent.trim());
    out.swatchWidget = {
      nonOverlapping: overlapX * overlapY === 0,
      strokeBorderWidth: strokeCS.borderTopWidth,
      hasTealGlow: strokeCS.boxShadow.includes("46, 242, 214"),
      labels
    };

    // 3. Direct on-canvas inline Type editing (no floating textarea, Lorem ipsum pre-selected)
    const typeBtn = document.querySelector('button[aria-label^="Type (T)"]');
    typeBtn.click();
    await wait(80);
    out.fontButtons = {
      hasPlusTtf: Boolean(document.querySelector(".font-upload-btn")),
      hasLinkFolder: Boolean(document.querySelector(".font-folder-btn"))
    };

    const canvas = document.querySelector("canvas.editor-canvas");
    const cRect = canvas.getBoundingClientRect();
    const clickX = cRect.left + cRect.width * 0.35;
    const clickY = cRect.top + cRect.height * 0.35;

    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: clickX, clientY: clickY, pointerId: 1, button: 0, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: clickX, clientY: clickY, pointerId: 1, button: 0, bubbles: true }));
    await wait(120);

    const floatingBox = document.querySelector(".inline-text-editor");
    const catcher = document.querySelector(".inline-text-catcher");
    const catcherCS = catcher ? getComputedStyle(catcher) : null;
    out.inlineType = {
      noFloatingBox: floatingBox === null,
      catcherExists: Boolean(catcher),
      catcherOpacity: catcherCS?.opacity,
      initialValue: catcher?.value,
      preSelected: catcher ? (catcher.selectionStart === 0 && catcher.selectionEnd === catcher.value.length) : false
    };

    // Simulate typing replacement directly via native value setter + input event (as browser typing does on selected text)
    if (catcher) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(catcher, "CUSTOM");
      catcher.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(60);
      out.inlineType.afterReplace = catcher.value;
      // Press Escape to finish editing
      catcher.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await wait(60);
      out.inlineType.closedOnEsc = document.querySelector(".inline-text-catcher") === null;
    }

    // 4. Auto-Hover Type on Path + Start Offset + Flip + Convert to Outlines
    const ellipseBtn = document.querySelector('button[aria-label^="Ellipse (L)"]');
    ellipseBtn.click();
    await wait(60);
    const eStartX = cRect.left + cRect.width * 0.45;
    const eStartY = cRect.top + cRect.height * 0.42;
    const eEndX = eStartX + 180;
    const eEndY = eStartY + 180;
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: eStartX, clientY: eStartY, pointerId: 2, button: 0, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: eEndX, clientY: eEndY, pointerId: 2, buttons: 1, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: eEndX, clientY: eEndY, pointerId: 2, button: 0, bubbles: true }));
    await wait(100);

    // Switch back to Type tool and hover top edge of the ellipse
    typeBtn.click();
    await wait(60);
    const edgeX = (eStartX + eEndX) / 2;
    const edgeY = eStartY;
    canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: edgeX, clientY: edgeY, pointerId: 3, bubbles: true }));
    await wait(80);
    const hoverCursorActive = canvas.classList.contains("cursor-type-on-path");

    // Click on ellipse edge to create Type on Path
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: edgeX, clientY: edgeY, pointerId: 3, button: 0, bubbles: true }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: edgeX, clientY: edgeY, pointerId: 3, button: 0, bubbles: true }));
    await wait(120);

    const topPanel = document.querySelector(".type-on-path-controls");
    const offsetSlider = document.querySelector('input[aria-label="Type on Path start offset"]');
    const flipBtn = topPanel ? topPanel.querySelector("button") : null;
    if (offsetSlider) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(offsetSlider, "20");
      offsetSlider.dispatchEvent(new Event("input", { bubbles: true }));
      offsetSlider.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(60);
    }
    if (flipBtn) {
      flipBtn.click();
      await wait(60);
    }
    const flipLabelAfter = flipBtn?.textContent?.trim();

    // Exit inline editing then Convert to Outlines
    const catcher2 = document.querySelector(".inline-text-catcher");
    if (catcher2) {
      catcher2.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await wait(60);
    }
    const layersBefore = document.querySelectorAll(".layer-row").length;
    const outlineBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Convert to Outlines"));
    outlineBtn?.click();
    await wait(100);
    const layersAfter = document.querySelectorAll(".layer-row").length;

    out.typeOnPath = {
      hoverCursorActive,
      hasControls: Boolean(topPanel && offsetSlider && flipBtn),
      flipLabelAfter,
      layersBefore,
      layersAfter,
      convertedToOutlines: layersAfter > layersBefore
    };

    // 5. Panel DOM mutations during live drag must be 0
    const selectBtn = document.querySelector('button[aria-label^="Select (V)"]');
    selectBtn.click();
    await wait(60);
    let panelMutations = 0;
    const dX = eStartX + 40;
    const dY = eStartY + 40;
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: dX, clientY: dY, pointerId: 4, button: 0, bubbles: true }));
    await wait(50);

    const obs = new MutationObserver((recs) => { panelMutations += recs.length; });
    const inspectorEl = document.querySelector(".inspector");
    const railEl = document.querySelector(".tool-rail");
    obs.observe(inspectorEl, { subtree: true, childList: true, attributes: true, characterData: true });
    obs.observe(railEl, { subtree: true, childList: true, attributes: true, characterData: true });
    for (let i = 1; i <= 8; i++) {
      canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: dX + i * 5, clientY: dY + i * 3, pointerId: 4, buttons: 1, bubbles: true }));
      await wait(16);
    }
    obs.disconnect();
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: dX + 40, clientY: dY + 24, pointerId: 4, button: 0, bubbles: true }));
    await wait(80);
    out.liveDragPanelMutations = panelMutations;

    return out;
  `);

  // Capture screenshot for visual verification
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync("/tmp/draftline-v2-verify.png", Buffer.from(shot.data, "base64"));

  console.log("VERIFICATION REPORT:");
  console.log(JSON.stringify({ report, consoleErrors, pageErrors }, null, 2));

  const ok =
    report.logoUntouched.brandName === "Draftline" &&
    report.swatchWidget.nonOverlapping &&
    report.swatchWidget.hasTealGlow &&
    report.inlineType.noFloatingBox &&
    report.inlineType.initialValue === "Lorem ipsum" &&
    report.inlineType.preSelected &&
    report.inlineType.afterReplace === "CUSTOM" &&
    report.inlineType.closedOnEsc &&
    report.typeOnPath.hoverCursorActive &&
    report.typeOnPath.hasControls &&
    report.typeOnPath.convertedToOutlines &&
    report.fontButtons.hasPlusTtf &&
    report.fontButtons.hasLinkFolder &&
    report.liveDragPanelMutations === 0 &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0;

  console.log("ALL_CHECKS_PASSED:", ok);
  if (!ok) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  chrome.kill("SIGKILL");
}
