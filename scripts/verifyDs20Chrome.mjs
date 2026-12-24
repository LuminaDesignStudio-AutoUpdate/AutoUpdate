import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9320;
const OUT = "/workspace/vector-editor/verification-notes/ds20";
const DL = OUT + "/downloads";
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--window-size=1440,900",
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
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(150);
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
const clickBtn = (label) => evalJs("const b = [...document.querySelectorAll('.top-btn')].find((b) => b.textContent.trim() === " + JSON.stringify(label) + "); if (!b) return false; b.click(); return true;");
const state = () => evalJs(`return {
  name: document.querySelector('.doc-name-input')?.value,
  dirty: Boolean(document.querySelector('.unsaved-dot')),
  preset: document.querySelector('#artboard-preset')?.value,
  layers: [...document.querySelectorAll('.layer-row')].map((r) => r.textContent.trim()),
  selectedLayers: [...document.querySelectorAll('.layer-row.selected')].length
};`);
async function saveJson(tag) {
  await evalJs("document.activeElement && document.activeElement.blur && document.activeElement.blur();");
  for (const f of fs.readdirSync(DL)) fs.rmSync(DL + "/" + f);
  await key("s", "KeyS", 83, 2);
  await sleep(300);
  await evalJs("document.querySelector('.file-format-pill[data-format=\"lumina.json\"]')?.click();");
  await sleep(120);
  await key("Enter", "Enter", 13);
  await sleep(800);
  const f = fs.readdirSync(DL).find((x) => x.endsWith(".json"));
  if (!f) return null;
  fs.copyFileSync(DL + "/" + f, OUT + "/" + tag + ".lumina.json");
  return JSON.parse(fs.readFileSync(DL + "/" + f, "utf8"));
}
function logoSummary(d) {
  if (!d) return "no save";
  return JSON.stringify({ artboard: [d.artboard.width, d.artboard.height], name: d.name, paths: d.paths.map((p) => p.name + (p.style.fill ? " " + p.style.fill : "") + (p.fillGradient ? " gradient" : "")), groups: [...new Set(d.paths.map((p) => (p.groupIds || []).join("/")))].length });
}
function isLogo(d) {
  return d && d.paths.length === 6 && d.paths.filter((p) => p.style.fill === "#45d654").length === 5 && d.paths.filter((p) => p.fillGradient).length === 1 && new Set(d.paths.map((p) => (p.groupIds || []).join("/"))).size === 1 && !d.paths.some((p) => /Emblem Ring|Center Mark/.test(p.name));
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
  await sleep(1000);
  await evalJs("window.confirm = () => true;");
  await key("0", "Digit0", 48, 2);
  await sleep(300);

  // 1. Initial launch
  const s0 = await state();
  await shot("01-initial-launch.png");
  check("Initial launch: name is 'Untitled Artwork'", s0.name === "Untitled Artwork", s0.name);
  check("Initial launch: not dirty (no unsaved dot)", !s0.dirty);
  check("Initial launch: 6 layer rows (logo), no Emblem Ring / Center Mark", s0.layers.length === 6 && !s0.layers.some((l) => /Emblem Ring|Center Mark/.test(l)), JSON.stringify(s0.layers));
  const d0 = await saveJson("initial");
  check("Initial launch document = 6 grouped LUMINA logo paths", isLogo(d0), logoSummary(d0));
  await clickBtn("Cancel").catch(() => {});

  // 2. Click the logo -> selects whole group; Delete clears
  await key("v", "KeyV", 86);
  const cr = await canvasRect();
  // artboard center (logo is centered there; the wordmark crosses the center)
  const d0ab = d0 ? [d0.artboard.width, d0.artboard.height] : [960, 960];
  const zoom = Math.min((cr.w - 128) / d0ab[0], (cr.h - 128) / d0ab[1], 2);
  const cx = cr.x + cr.w / 2, cy = cr.y + cr.h / 2;
  await click(cx, cy);
  const s1 = await state();
  await shot("02-logo-clicked-group-selected.png");
  check("Clicking the logo selects all 6 grouped paths", s1.selectedLayers === 6, "selected layers=" + s1.selectedLayers);
  await key("Delete", "Delete", 46);
  await sleep(250);
  const s2 = await state();
  await shot("03-after-delete-cleared.png");
  check("Delete removes the whole logo group (0 layers)", s2.layers.length === 0, "layers=" + s2.layers.length);
  await key("z", "KeyZ", 90, 2);
  await sleep(250);
  const s2b = await state();
  check("Ctrl+Z restores the logo", s2b.layers.length === 6, "layers=" + s2b.layers.length);

  // 3. Choose a different preset (T-Shirt 12 × 16 in), then New
  await evalJs("const sel = document.querySelector('#artboard-preset'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, 'tshirt-standard'); sel.dispatchEvent(new Event('change', { bubbles: true }));");
  await sleep(300);
  await clickBtn("New");
  await sleep(500);
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  const s3 = await state();
  await shot("04-new-tshirt-preset.png");
  check("New (T-Shirt preset): name 'Untitled Artwork', not dirty, 6 layers", s3.name === "Untitled Artwork" && !s3.dirty && s3.layers.length === 6 && s3.preset === "tshirt-standard", JSON.stringify(s3));
  const d3 = await saveJson("new-tshirt");
  check("New (T-Shirt 12 × 16 in) document = 6 grouped LUMINA logo paths on 1152 × 1536 artboard", isLogo(d3) && d3.artboard.width === 1152 && d3.artboard.height === 1536, logoSummary(d3));

  // 4. Another preset: Left Chest 4 × 4 in (small)
  await evalJs("const sel = document.querySelector('#artboard-preset'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, 'tshirt-chest'); sel.dispatchEvent(new Event('change', { bubbles: true }));");
  await sleep(300);
  await clickBtn("New");
  await sleep(500);
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  const s4 = await state();
  await shot("05-new-left-chest-4x4.png");
  const d4 = await saveJson("new-chest");
  check("New (Left Chest 4 × 4 in): 6 grouped logo paths, clean, named Untitled Artwork", isLogo(d4) && s4.name === "Untitled Artwork" && !s4.dirty, logoSummary(d4) + " dirty=" + s4.dirty);

  // 5. Large custom artboard 24 × 36 in
  await evalJs("const sel = document.querySelector('#artboard-preset'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, 'custom'); sel.dispatchEvent(new Event('change', { bubbles: true }));");
  await sleep(300);
  const setInput = async (idx, val) => evalJs("const inp = document.querySelectorAll('.custom-dim-field input')[" + idx + "]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(inp, " + JSON.stringify(val) + "); inp.dispatchEvent(new Event('input', { bubbles: true }));");
  const typeInto = async (idx, val) => {
    await evalJs("const inp = document.querySelectorAll('.custom-dim-field input')[" + idx + "]; inp.focus(); inp.select();");
    await send("Input.insertText", { text: val });
    await sleep(150);
    await evalJs("document.activeElement && document.activeElement.blur && document.activeElement.blur();");
  };
  await typeInto(0, "24");
  await typeInto(1, "36");
  console.log("custom inputs:", await evalJs("return [...document.querySelectorAll('.custom-dim-field input')].map((i) => i.value);"));
  await sleep(150);
  await evalJs("const inp = document.querySelectorAll('.custom-dim-field input')[1]; inp.focus(); inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));");
  await sleep(300);
  console.log("after apply preset:", await evalJs("return document.querySelector('#artboard-preset').selectedOptions[0].textContent;"));
  const probe = async (tag) => console.log(tag, await evalJs(`
    const c = document.querySelector('canvas.editor-canvas'); const W = c.width, H = c.height; const g = c.getContext('2d');
    const d = g.getImageData(0, 0, W, H).data;
    let minX = W, maxX = -1, minY = H, maxY = -1;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const i = (y * W + x) * 4; if (d[i] > 245 && d[i+1] > 245 && d[i+2] > 245) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; } }
    const r = c.getBoundingClientRect();
    return JSON.stringify({ canvas: [W, H], css: [r.width, r.height], white: [minX, minY, maxX, maxY], whiteCssW: (maxX-minX) / (W / r.width), whiteCssH: (maxY-minY) / (H / r.height), inputs: [...document.querySelectorAll('.custom-dim-field input')].map((i) => i.value), units: [...document.querySelectorAll('.unit-btn')].map((b) => b.textContent + (b.className.includes('active') ? '*' : '')), zoom: document.body.textContent.match(/(\d+)%/)?.[1] });`));
  await probe("before New:");
  await shot("06a-custom-24x36-applied-before-new.png");
  await clickBtn("New");
  await sleep(500);
  const s5 = await state();
  await probe("after New:");
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  await shot("06-new-custom-24x36.png");
  console.log("pre-save unit:", await evalJs("return [...document.querySelectorAll('.unit-btn')].map((b) => b.textContent + (b.className.includes('active') ? '*' : ''));"), "inputs:", await evalJs("return [...document.querySelectorAll('.custom-dim-field input')].map((i) => i.value);"), "status:", await evalJs("return document.querySelector('.status-bar, .statusbar, footer')?.textContent;"));
  const d5 = await saveJson("new-custom-24x36");
  await shot("06b-after-ctrl-s.png");
  console.log("unit buttons:", await evalJs("return [...document.querySelectorAll('.unit-btn')].map((b) => b.textContent + (b.className.includes('active') ? '*' : ''));"), "custom inputs:", await evalJs("return [...document.querySelectorAll('.custom-dim-field input')].map((i) => i.value);"));
  console.log("downloads:", fs.readdirSync(DL), "state5:", JSON.stringify(s5), "dialogs:", await evalJs("return [...document.querySelectorAll('[role=dialog], .file-dialog, .modal')].map((d) => d.className + ':' + d.textContent.slice(0, 120));"));
  check("New (custom 24 × 36 in): keeps custom size, 6 grouped logo paths, clean, named Untitled Artwork", isLogo(d5) && d5.artboard.width === 2304 && d5.artboard.height === 3456 && s5.name === "Untitled Artwork" && !s5.dirty, logoSummary(d5) + " preset=" + (d5 && d5.artboard.presetId) + " dirty=" + s5.dirty);

  check("0 console errors", consoleErrors.length === 0, consoleErrors.join(" | "));
  check("0 page errors", pageErrors.length === 0, pageErrors.join(" | "));
  const passed = results.filter((r) => r.pass).length;
  console.log("RESULT " + passed + "/" + results.length);
} catch (e) {
  console.error("ERROR", e);
} finally {
  chrome.kill("SIGKILL");
}
