
import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9319;
const OUT = "/workspace/vector-editor/verification-notes/ds19";
const DL = OUT + "/downloads";
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

const KAPPA = 0.5522847498307936;
function ellipse(cx, cy, rx, ry, angDeg, name, id) {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  let anchors = [
    { x: cx, y: cy - ry, inHandle: { x: cx - kx, y: cy - ry }, outHandle: { x: cx + kx, y: cy - ry } },
    { x: cx + rx, y: cy, inHandle: { x: cx + rx, y: cy - ky }, outHandle: { x: cx + rx, y: cy + ky } },
    { x: cx, y: cy + ry, inHandle: { x: cx + kx, y: cy + ry }, outHandle: { x: cx - kx, y: cy + ry } },
    { x: cx - rx, y: cy, inHandle: { x: cx - rx, y: cy + ky }, outHandle: { x: cx - rx, y: cy - ky } }
  ];
  const r = angDeg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const f = (q) => q ? { x: cx + (q.x - cx) * c - (q.y - cy) * s, y: cy + (q.x - cx) * s + (q.y - cy) * c } : null;
  anchors = anchors.map((a, i) => ({ id: id + "_a" + i, x: f(a).x, y: f(a).y, inHandle: f(a.inHandle), outHandle: f(a.outHandle), mode: "symmetric" }));
  return { id, name, kind: "ellipse", anchors, closed: true, style: { fill: "#45d654", stroke: null, strokeWidth: 0, strokeCap: "round", strokeJoin: "round", opacity: 1 }, visible: true, locked: false };
}
function doc(paths, w, h) {
  return { version: 1, name: "curve-test", artboard: { id: "ab1", name: "AB", presetId: "custom", width: w, height: h, dpi: 300, unit: "in", background: "#111827" }, paths };
}
// LUMINA-logo-scale rotated eccentric ellipses (the failing case)
const logoCase = doc([
  ellipse(3510, 1610, 2070, 470, 50, "Outer ellipse", "e1"),
  ellipse(3540, 1574, 1930, 457, 50, "Inner ellipse", "e2")
], 7000, 3300);
const logoPath = OUT + "/logo-ellipses.lumina.json";
fs.writeFileSync(logoPath, JSON.stringify(logoCase));

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1440,900",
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
  const res = await send("Runtime.evaluate", { expression: "(async () => { " + expr + " })()", awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error("Eval exception: " + JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mouse(type, x, y, extra = {}) {
  await send("Input.dispatchMouseEvent", { type, x, y, ...extra });
}
async function click(x, y, modifiers = 0) {
  await mouse("mouseMoved", x, y, { modifiers });
  await mouse("mousePressed", x, y, { button: "left", clickCount: 1, modifiers });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1, modifiers });
  await sleep(160);
}
async function drag(x1, y1, x2, y2, modifiers = 0) {
  await mouse("mouseMoved", x1, y1, { modifiers });
  await mouse("mousePressed", x1, y1, { button: "left", clickCount: 1, modifiers });
  for (let i = 1; i <= 12; i++) await mouse("mouseMoved", x1 + (x2 - x1) * i / 12, y1 + (y2 - y1) * i / 12, { button: "left", modifiers });
  await mouse("mouseReleased", x2, y2, { button: "left", clickCount: 1, modifiers });
  await sleep(200);
}
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(150);
}
async function wheel(x, y, deltaY) {
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
  await sleep(120);
}
async function shot(name) {
  const s = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/" + name, Buffer.from(s.data, "base64"));
}
const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass: Boolean(pass), detail });
  console.log((pass ? "PASS" : "FAIL") + " | " + name + (detail ? " — " + detail : ""));
}

async function openFile(path, name) {
  const raw = fs.readFileSync(path, "utf8");
  await evalJs("const openBtn = [...document.querySelectorAll('.top-btn')].find((b) => b.textContent.trim() === 'Open'); openBtn.click();");
  await sleep(150);
  await evalJs(
    "const input = window.__lastFileInput;" +
    "const dt = new DataTransfer();" +
    "dt.items.add(new File([" + JSON.stringify(raw) + "], " + JSON.stringify(name) + ", { type: 'application/json' }));" +
    "Object.defineProperty(input, 'files', { value: dt.files });" +
    "input.onchange();"
  );
  await sleep(400);
  // If an unsaved-changes confirm dialog appears, accept it
  await evalJs("const b = [...document.querySelectorAll('button')].find((x) => /discard|continue|don.t save|open anyway/i.test(x.textContent)); if (b) b.click();");
  await sleep(300);
}

async function saveJson(tag) {
  for (const f of fs.readdirSync(DL)) fs.rmSync(DL + "/" + f);
  await key("s", "KeyS", 83, 2);
  await sleep(300);
  await evalJs("document.querySelector('.file-format-pill[data-format=\"lumina.json\"]').click();");
  await sleep(120);
  await key("Enter", "Enter", 13);
  await sleep(800);
  const f = fs.readdirSync(DL).find((x) => x.endsWith(".json"));
  if (!f) return null;
  fs.copyFileSync(DL + "/" + f, OUT + "/" + tag + ".lumina.json");
  return JSON.parse(fs.readFileSync(DL + "/" + f, "utf8"));
}

function summarize(d) {
  return d.paths.map((p) => {
    const all = [p.anchors, ...(p.subpaths || [])].flat();
    return { name: p.name, anchors: all.length, curved: all.filter((a) => a.inHandle || a.outHandle).length };
  });
}

async function minusFront() {
  await key("a", "KeyA", 65, 2); // Ctrl+A
  await sleep(150);
  const ok = await evalJs("const b = document.querySelector('[aria-label=\"Pathfinder Minus Front\"]'); if (!b) return false; b.click(); return true;");
  await sleep(400);
  return ok;
}

async function worldToScreen(wx, wy, abW, abH) {
  const cr = await canvasRect();
  const pad = 64;
  const zoom = Math.min((cr.w - pad * 2) / abW, (cr.h - pad * 2) / abH, 2);
  const panX = (cr.w - abW * zoom) / 2;
  const panY = (cr.h - abH * zoom) / 2;
  return { x: cr.x + panX + wx * zoom, y: cr.y + panY + wy * zoom };
}

async function canvasRect() {
  return evalJs("const c = document.querySelector('canvas.editor-canvas'); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height };");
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
  await sleep(800);
  await evalJs(
    "window.__origCreateElement = document.createElement.bind(document);" +
    "document.createElement = function(tag) { const el = window.__origCreateElement(tag); if (String(tag).toLowerCase() === 'input') { window.__lastFileInput = el; el.click = () => {}; } return el; };"
  );

  // ---------- Case 1: two large overlapping circles drawn with the Ellipse tool (Shift = circle)
  await evalJs("window.confirm = () => true;");
  await evalJs("[...document.querySelectorAll('.top-btn')].find((b) => b.textContent.trim() === 'New').click();");
  await sleep(400);
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  const cr = await canvasRect();
  await key("l", "KeyL", 76);
  const cx = cr.x + cr.w * 0.42, cy = cr.y + cr.h * 0.5;
  await drag(cx - 230, cy - 230, cx + 230, cy + 230, 8);
  await drag(cx - 60, cy - 230, cx + 400, cy + 230, 8);
  await shot("01-circles-drawn.png");
  const before = await saveJson("circles-before");
  check("Drew two large ellipses with Ellipse tool on a blank document", before && before.paths.length === 2, before ? JSON.stringify(before.paths.map((p) => p.kind + ":" + p.anchors.length)) : "no save");

  const clicked = await minusFront();
  check("Pathfinder Minus Front button clicked", clicked);
  await shot("02-circles-minus-front.png");
  const afterCircles = await saveJson("circles-after");
  const sc = afterCircles ? summarize(afterCircles) : [];
  check("Circles Minus Front result is a crescent with <= 10 anchors, all curved",
    sc.length === 1 && sc[0].anchors <= 10 && sc[0].curved === sc[0].anchors, JSON.stringify(sc));

  // Direct Select + zoom in on the crescent edge
  await key("a", "KeyA", 65);
  const zx = cr.x + cr.w * 0.33, zy = cr.y + cr.h * 0.5;
  for (let i = 0; i < 6; i++) await wheel(zx, zy, -200);
  await sleep(500);
  await shot("03-circles-crescent-zoomed-direct-select.png");

  // ---------- Case 2: LUMINA-logo-scale rotated eccentric ellipses
  await openFile(logoPath, "logo-ellipses.lumina.json");
  const opened = await saveJson("logo-opened");
  check("Opened logo-scale rotated ellipse document", opened && opened.paths.length === 2, opened ? JSON.stringify(opened.paths.map((p) => p.name)) : "none");
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  await shot("04-logo-ellipses-opened.png");
  await minusFront();
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  await shot("05-logo-minus-front.png");
  const afterLogo = await saveJson("logo-after");
  const sl = afterLogo ? summarize(afterLogo) : [];
  check("Logo-scale rotated ellipses Minus Front keeps <= 10 anchors, all curved (was 46 faceted)",
    sl.length >= 1 && sl.every((s) => s.anchors <= 10 && s.curved === s.anchors), JSON.stringify(sl));
  if (afterLogo) fs.writeFileSync(OUT + "/logo-after-anchors.json", JSON.stringify(afterLogo.paths.map((p) => p.anchors.map((a) => [+a.x.toFixed(2), +a.y.toFixed(2), a.inHandle ? 1 : 0, a.outHandle ? 1 : 0]))));

  await key("a", "KeyA", 65);
  // zoom toward the crescent tip: find leftmost anchor of result
  const cr2 = await canvasRect();
  // Crescent tip of the logo result is near artboard (2240, 90); zoom centered there.
  const tip = await worldToScreen(2240, 100, 7000, 3300);
  for (let i = 0; i < 7; i++) await wheel(tip.x, tip.y, -200);
  await sleep(500);
  await shot("06-logo-crescent-zoomed-direct-select.png");

  check("0 console errors", consoleErrors.length === 0, consoleErrors.join(" | "));
  check("0 page errors", pageErrors.length === 0, pageErrors.join(" | "));
  const passed = results.filter((r) => r.pass).length;
  console.log("RESULT " + passed + "/" + results.length);
} catch (e) {
  console.error("ERROR", e);
} finally {
  chrome.kill("SIGKILL");
}
