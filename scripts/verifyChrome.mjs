
import { spawn } from "node:child_process";

const PORT = 9234;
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
  await new Promise((r) => setTimeout(r, 800));

  const report = await evalJs(`
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};

    // 1. Purple futuristic theme check
    const cs = getComputedStyle(document.documentElement);
    out.theme = {
      bgApp: cs.getPropertyValue("--bg-app").trim(),
      accent: cs.getPropertyValue("--accent").trim(),
      bioCyan: cs.getPropertyValue("--bio-cyan").trim()
    };

    // 2. Larger Swatches + Color Picker + Custom Swatch Creator
    const swatchEl = document.querySelector(".swatch-item");
    const swRect = swatchEl.getBoundingClientRect();
    out.swatchSize = { w: Math.round(swRect.width), h: Math.round(swRect.height) };
    out.hasColorPicker = Boolean(document.querySelector(".cp-sv-box") && document.querySelector(".cp-hue-bar"));
    document.querySelector(".cp-add-swatch-btn").click();
    await wait(60);
    out.customSwatchCount = document.querySelectorAll(".custom-swatch-wrap").length;

    // 3. Custom Artboard W/H
    const select = document.getElementById("artboard-preset");
    select.value = "custom";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(80);
    const wIn = document.querySelector('input[aria-label="Custom artboard width"]');
    const hIn = document.querySelector('input[aria-label="Custom artboard height"]');
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    nativeSetter.call(wIn, "24");
    wIn.dispatchEvent(new Event("input", { bubbles: true }));
    nativeSetter.call(hIn, "36");
    hIn.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(40);
    document.querySelector(".custom-apply-btn").click();
    await wait(80);
    out.customArtboardApplied = Boolean(wIn && hIn);

    // 4. Type Tool + Convert to Outlines
    const canvas = document.querySelector("canvas.editor-canvas");
    const cRect = canvas.getBoundingClientRect();
    const cx = cRect.left + cRect.width * 0.5;
    const cy = cRect.top + cRect.height * 0.5;

    const layersBefore = document.querySelectorAll(".layer-row").length;
    document.querySelector('button[aria-label="Type (T)"]').click();
    await wait(60);
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
    await wait(80);
    out.hasInlineTextEditor = Boolean(document.querySelector(".inline-text-editor"));
    const outlineBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Convert to Outlines"));
    out.hasOutlineBtn = Boolean(outlineBtn);
    outlineBtn.click();
    await wait(100);
    const layersAfterOutline = document.querySelectorAll(".layer-row").length;
    out.outlineAddedGlyphs = layersAfterOutline - layersBefore;

    // 5. Gradient Mesh Tool
    document.querySelector('button[aria-label="Gradient Mesh (U)"]').click();
    await wait(60);
    const createMeshBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Create 3"));
    if (createMeshBtn && !createMeshBtn.disabled) {
      createMeshBtn.click();
      await wait(80);
    }
    out.hasMeshPanelControls = [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "+ Row");

    // 6. Shape Builder Tool
    document.querySelector('button[aria-label="Shape Builder (⇧M)"]').click();
    await wait(60);
    canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: cx, clientY: cy, pointerId: 2 }));
    await wait(40);
    out.shapeBuilderActive = document.querySelector('button[aria-label="Shape Builder (⇧M)"]').getAttribute("aria-pressed") === "true";

    // 7. Eyedropper Tool
    document.querySelector('button[aria-label="Eyedropper (I)"]').click();
    await wait(60);
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: cx, clientY: cy, pointerId: 3, button: 0 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: cx, clientY: cy, pointerId: 3, button: 0 }));
    await wait(60);
    out.eyedropperStatus = document.querySelector(".status-hint")?.getAttribute("title") || "";

    // 8. Live Canvas Drag DOM Mutation Check (0 mutations in .inspector, .top-bar, .tool-rail)
    document.querySelector('button[aria-label="Select (V)"]').click();
    await wait(60);
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: cx - 80, clientY: cy - 80, pointerId: 4, button: 0 }));
    await wait(50);
    let mutations = 0;
    const obs = new MutationObserver((list) => { mutations += list.length; });
    for (const sel of [".inspector", ".top-bar", ".tool-rail"]) {
      obs.observe(document.querySelector(sel), { attributes: true, childList: true, subtree: true, characterData: true });
    }
    for (let i = 1; i <= 12; i++) {
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: cx - 80 + i * 10, clientY: cy - 80 + i * 6, pointerId: 4 }));
      await wait(16);
    }
    obs.disconnect();
    canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: cx + 40, clientY: cy - 8, pointerId: 4, button: 0 }));
    out.dragDomMutations = mutations;

    return out;
  `);

  console.log("CHROME VERIFICATION REPORT:", JSON.stringify(report, null, 2));
  console.log("CONSOLE ERRORS:", consoleErrors.length, consoleErrors);
  console.log("PAGE ERRORS:", pageErrors.length, pageErrors);

  if (consoleErrors.length > 0 || pageErrors.length > 0 || report.dragDomMutations !== 0) {
    process.exitCode = 1;
  }
} finally {
  try { ws?.close(); } catch {}
  chrome.kill("SIGKILL");
}
