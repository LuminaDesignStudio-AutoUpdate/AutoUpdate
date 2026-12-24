import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9298;
const OUT = "/workspace/vector-editor/verification-notes/ds18";
const DL = OUT + "/downloads";
fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

// Prepare a legacy "Untitled Artwork" JSON file named my-shirt-logo.lumina.json
const legacyJsonPath = OUT + "/my-shirt-logo.lumina.json";
const legacyDoc = {
  version: 1,
  name: "Untitled Artwork",
  artboard: {
    id: "ab1",
    name: "Artboard 1",
    presetId: "logo-square",
    width: 960,
    height: 960,
    dpi: 300,
    unit: "in",
    background: "#ffffff"
  },
  paths: [
    {
      id: "p1",
      name: "Emblem Ring",
      kind: "rect",
      anchors: [
        { id: "a1", x: 180, y: 180, inHandle: null, outHandle: null, mode: "corner" },
        { id: "a2", x: 460, y: 180, inHandle: null, outHandle: null, mode: "corner" },
        { id: "a3", x: 460, y: 460, inHandle: null, outHandle: null, mode: "corner" },
        { id: "a4", x: 180, y: 460, inHandle: null, outHandle: null, mode: "corner" }
      ],
      closed: true,
      style: { fill: "#0f172a", stroke: "#2563eb", strokeWidth: 8, strokeCap: "round", strokeJoin: "round", opacity: 1 },
      visible: true,
      locked: false
    },
    {
      id: "p2",
      name: "Center Mark",
      kind: "rect",
      anchors: [
        { id: "b1", x: 540, y: 180, inHandle: null, outHandle: null, mode: "corner" },
        { id: "b2", x: 780, y: 180, inHandle: null, outHandle: null, mode: "corner" },
        { id: "b3", x: 780, y: 460, inHandle: null, outHandle: null, mode: "corner" },
        { id: "b4", x: 540, y: 460, inHandle: null, outHandle: null, mode: "corner" }
      ],
      closed: true,
      style: { fill: "#38bdf8", stroke: "#ffffff", strokeWidth: 2, strokeCap: "butt", strokeJoin: "miter", opacity: 1 },
      visible: true,
      locked: false
    }
  ]
};
fs.writeFileSync(legacyJsonPath, JSON.stringify(legacyDoc, null, 2), "utf8");

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1280,820",
  "--remote-debugging-port=" + PORT,
  "file:///workspace/vector-editor/release/lumina.html"
], { stdio: ["ignore", "pipe", "pipe"] });

async function waitForTarget() {
  for (let i = 0; i < 60; i++) {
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

async function click(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(160);
}

async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(150);
}

const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass: Boolean(pass), detail });
  console.log((pass ? "PASS" : "FAIL") + " | " + name + (detail ? " — " + detail : ""));
}

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params.exceptionDetails?.text ?? "exception");
    }
  });

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DL });
  await sleep(600);

  // 1. Check larger logo & top bar layout at 1280px
  const layout = await evalJs(`
    const bar = document.querySelector(".top-bar").getBoundingClientRect();
    const logo = document.querySelector(".brand-logo").getBoundingClientRect();
    const btns = [...document.querySelectorAll(".top-bar .top-btn")].map((b) => {
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim(), top: Math.round(r.top), right: Math.round(r.right), height: Math.round(r.height) };
    });
    const artSel = document.querySelector(".artboard-select")?.getBoundingClientRect();
    const toggles = [...document.querySelectorAll(".top-toggle")].map((t) => Math.round(t.getBoundingClientRect().height));
    const maxRight = Math.max(...btns.map((b) => b.right), artSel ? Math.round(artSel.right) : 0);
    const singleRow = btns.every((b) => Math.abs(b.top - btns[0].top) <= 3 && b.height <= 30) && toggles.every((h) => h <= 30);
    return { barH: Math.round(bar.height), barW: Math.round(bar.width), logoH: Math.round(logo.height), logoW: Math.round(logo.width), maxRight, singleRow };
  `);
  check("Top-left LUMINA logo enlarged", layout.logoH >= 38 && layout.barH >= 50, JSON.stringify(layout));
  check("Top bar single-row & no overflow at 1280px", layout.singleRow && layout.maxRight <= layout.barW, JSON.stringify(layout));

  // Take cropped top-bar screenshot (top 72px) and full screenshot
  const fullShot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/full-ui.png", Buffer.from(fullShot.data, "base64"));
  const topBarShot = await send("Page.captureScreenshot", {
    format: "png",
    clip: { x: 0, y: 0, width: 1280, height: 72, scale: 1 }
  });
  fs.writeFileSync(OUT + "/topbar.png", Buffer.from(topBarShot.data, "base64"));

  // 2. Test opening legacy "Untitled Artwork" JSON named my-shirt-logo.lumina.json
  // Intercept dynamically created file input in Open button handler
  await evalJs(`
    window.__origCreateElement = document.createElement.bind(document);
    window.__lastFileInput = null;
    document.createElement = function(tag) {
      const el = window.__origCreateElement(tag);
      if (String(tag).toLowerCase() === "input") {
        window.__lastFileInput = el;
        el.click = () => {};
      }
      return el;
    };
  `);
  await evalJs(`
    const openBtn = [...document.querySelectorAll(".top-btn")].find((b) => b.textContent.trim() === "Open");
    openBtn.click();
  `);
  await sleep(150);
  const legacyRaw = fs.readFileSync(legacyJsonPath, "utf8");
  await evalJs(`
    const input = window.__lastFileInput;
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(legacyRaw)}], "my-shirt-logo.lumina.json", { type: "application/json" }));
    Object.defineProperty(input, "files", { value: dt.files });
    input.onchange();
  `);
  await sleep(300);
  const openedState = await evalJs(`
    const nameInput = document.querySelector(".doc-name-input");
    const dirtyDot = document.querySelector(".unsaved-dot");
    return { name: nameInput?.value, hasDirtyDot: Boolean(dirtyDot) };
  `);
  check("Open retains filename over legacy Untitled Artwork", openedState.name === "my-shirt-logo" && !openedState.hasDirtyDot, JSON.stringify(openedState));

  // Restore document.createElement
  await evalJs(`document.createElement = window.__origCreateElement;`);

  // 3. Test Save dialog defaults to .pdf and switches to .lumina.json, then saves .pdf
  await key("s", "KeyS", 83, 2); // Ctrl+S
  await sleep(250);
  const saveDlg1 = await evalJs(`
    const preview = document.querySelector(".file-dialog-preview")?.textContent?.trim();
    const pdfActive = document.querySelector('.file-format-pill[data-format="pdf"]')?.getAttribute("aria-checked");
    return { preview, pdfActive };
  `);
  check("Save dialog defaults to .pdf", saveDlg1.pdfActive === "true" && saveDlg1.preview?.includes("my-shirt-logo.pdf"), JSON.stringify(saveDlg1));

  await evalJs(`document.querySelector('.file-format-pill[data-format="lumina.json"]').click();`);
  await sleep(120);
  const saveDlgJson = await evalJs(`return document.querySelector(".file-dialog-preview")?.textContent?.trim();`);
  check("Save dialog switches cleanly to .lumina.json", saveDlgJson?.includes("my-shirt-logo.lumina.json"), saveDlgJson);

  await evalJs(`document.querySelector('.file-format-pill[data-format="pdf"]').click();`);
  await sleep(120);
  await key("Enter", "Enter", 13);
  await sleep(600);
  const dlFiles1 = fs.readdirSync(DL);
  const savedPdf = dlFiles1.find((f) => f.endsWith(".pdf"));
  let pdfHeaderOk = false;
  if (savedPdf) {
    const buf = fs.readFileSync(DL + "/" + savedPdf);
    pdfHeaderOk = buf.subarray(0, 8).toString("latin1") === "%PDF-1.4";
  }
  check("Save downloads valid .pdf file", Boolean(savedPdf && pdfHeaderOk), savedPdf || "none");

  // 4. Test Export dialog offers .pdf, .eps, .svg and downloads valid .eps
  await evalJs(`[...document.querySelectorAll(".top-btn")].find((b) => b.textContent.trim() === "Export").click();`);
  await sleep(250);
  const exportFmts = await evalJs(`
    return [...document.querySelectorAll(".file-format-pill")].map((b) => b.getAttribute("data-format"));
  `);
  check("Export dialog offers .pdf, .eps, .svg", JSON.stringify(exportFmts) === JSON.stringify(["pdf", "eps", "svg"]), JSON.stringify(exportFmts));

  await evalJs(`document.querySelector('.file-format-pill[data-format="eps"]').click();`);
  await sleep(120);
  await key("Enter", "Enter", 13);
  await sleep(500);
  const dlFiles2 = fs.readdirSync(DL);
  const savedEps = dlFiles2.find((f) => f.endsWith(".eps"));
  let epsHeaderOk = false;
  if (savedEps) {
    epsHeaderOk = fs.readFileSync(DL + "/" + savedEps, "utf8").startsWith("%!PS-Adobe-3.0 EPSF-3.0");
  }
  check("Export downloads valid .eps file", Boolean(savedEps && epsHeaderOk), savedEps || "none");

  // 5. Test Eyedropper (I) full appearance copy (Fill + Stroke + Stroke Weight) & Ctrl+Z undo
  // Select "Center Mark" (layer row 0, since layers list is top-to-bottom)
  await evalJs(`
    const rows = [...document.querySelectorAll(".layer-row")];
    const targetRow = rows.find((r) => r.textContent.includes("Center Mark"));
    targetRow.click();
  `);
  await sleep(200);
  const beforeEye = await evalJs(`
    const hexes = [...document.querySelectorAll(".color-controls .hex-text")].map((el) => el.textContent.trim());
    const widthVal = document.querySelector('.panel-body input[type="number"]')?.value;
    return { hexes, widthVal };
  `);
  // Switch to Eyedropper (I)
  await key("i", "KeyI", 73);
  await sleep(150);
  // Click on Emblem Ring (at artboard x=300, y=300; default viewport panX=120, panY=40, zoom=0.65 -> canvas offset x=120+300*0.65=315, y=40+300*0.65=235)
  const canvasBox = await evalJs(`
    const r = document.querySelector("canvas.editor-canvas").getBoundingClientRect();
    return { left: r.left, top: r.top };
  `);
  await click(canvasBox.left + 315, canvasBox.top + 235);
  await sleep(250);
  const afterEye = await evalJs(`
    const hexes = [...document.querySelectorAll(".color-controls .hex-text")].map((el) => el.textContent.trim());
    const widthVal = document.querySelector('.panel-body input[type="number"]')?.value;
    return { hexes, widthVal };
  `);
  check(
    "Eyedropper copies Fill + Stroke + Stroke Weight on normal click",
    afterEye.hexes[0] === "#0f172a" && afterEye.hexes[1] === "#2563eb" && Number(afterEye.widthVal) > Number(beforeEye.widthVal),
    JSON.stringify({ beforeEye, afterEye })
  );

  // Undo with Ctrl+Z
  await key("z", "KeyZ", 90, 2);
  await sleep(200);
  const afterUndo = await evalJs(`
    return [...document.querySelectorAll(".color-controls .hex-text")].map((el) => el.textContent.trim());
  `);
  check("Eyedropper appearance copy undoes cleanly with Ctrl+Z", afterUndo[0] === "#38bdf8" && afterUndo[1] === "#ffffff", JSON.stringify(afterUndo));

  // 6. Test + Custom Swatch Tile in Swatches Panel (create, persist, apply, delete)
  // First make sure Swatches panel is open (scroll or click)
  const swatchTileExists = await evalJs(`return Boolean(document.querySelector('[data-testid="add-custom-swatch-tile"]'));`);
  check("+ Custom Swatch tile present in Swatches panel", swatchTileExists);

  await evalJs(`document.querySelector('[data-testid="add-custom-swatch-tile"]').click();`);
  await sleep(150);
  const creatorOpen = await evalJs(`return Boolean(document.querySelector('[data-testid="custom-swatch-creator"]'));`);
  check("Clicking + tile opens inline New Custom Swatch creator", creatorOpen);

  // Fill hex #ff5500 and name "Brand Orange", click Add Swatch
  await evalJs(`
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const hexEl = document.querySelector(".custom-swatch-hex-input");
    const nameEl = document.querySelector(".custom-swatch-name-input");
    setVal(hexEl, "#ff5500");
    setVal(nameEl, "Brand Orange");
  `);
  await sleep(100);
  await evalJs(`document.querySelector('[data-testid="confirm-add-custom-swatch"]').click();`);
  await sleep(200);

  const afterAddSwatch = await evalJs(`
    const items = [...document.querySelectorAll('[data-testid="custom-swatch-item"]')];
    const stored = JSON.parse(localStorage.getItem("draftline-custom-swatches-v1") || "[]");
    return { domCount: items.length, stored };
  `);
  check(
    "Custom swatch created & persisted in localStorage",
    afterAddSwatch.domCount === 1 && afterAddSwatch.stored.some((s) => s.hex === "#ff5500" && s.name === "Brand Orange"),
    JSON.stringify(afterAddSwatch)
  );

  // Click the custom swatch to apply it to Center Mark
  await evalJs(`document.querySelector('[data-testid="custom-swatch-item"] .swatch-item').click();`);
  await sleep(150);
  const appliedHex = await evalJs(`return document.querySelector(".color-controls .hex-text")?.textContent?.trim();`);
  check("Clicking custom swatch applies color to selected shape", appliedHex === "#ff5500", appliedHex);

  // Delete the custom swatch via its × button
  await evalJs(`document.querySelector('[data-testid="custom-swatch-item"] .custom-swatch-del').click();`);
  await sleep(150);
  const afterDelSwatch = await evalJs(`
    const items = [...document.querySelectorAll('[data-testid="custom-swatch-item"]')];
    const stored = JSON.parse(localStorage.getItem("draftline-custom-swatches-v1") || "[]");
    return { domCount: items.length, storedLen: stored.length };
  `);
  check("Deleting custom swatch removes it from grid and localStorage", afterDelSwatch.domCount === 0 && afterDelSwatch.storedLen === 0, JSON.stringify(afterDelSwatch));

  // 7. Zero console/page errors
  check("Zero console/page errors", consoleErrors.length === 0 && pageErrors.length === 0, JSON.stringify({ consoleErrors, pageErrors }));

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nSUMMARY: ${passed}/${results.length} passed`);
  fs.writeFileSync(OUT + "/results.json", JSON.stringify({ passed, total: results.length, results }, null, 2));
  process.exitCode = passed === results.length ? 0 : 1;
} finally {
  try { ws?.close(); } catch {}
  chrome.kill("SIGKILL");
}
