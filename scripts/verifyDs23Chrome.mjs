import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 9323;
const OUT = "/workspace/vector-editor/verification-notes/ds23";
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
  const res = await send("Runtime.evaluate", { expression: "(async () => { " + expr + " })()", awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error("Eval exception: " + JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mouse(type, x, y, extra = {}) { await send("Input.dispatchMouseEvent", { type, x, y, ...extra }); }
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
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT + "/" + name, Buffer.from(r.data, "base64"));
}
const checks = [];
function check(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass) });
  console.log((pass ? "PASS" : "FAIL") + " | " + name + (detail ? " — " + detail : ""));
}
async function clickTab(label) {
  const pos = await evalJs(`
    const t = [...document.querySelectorAll(".inspector [role='tab'], .inspector .dock-tab-btn, .inspector .dock-tab")].find(t => t.textContent?.toLowerCase().includes("${label}"));
    const r = t?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;`);
  if (pos) await drag(pos.x, pos.y, pos.x, pos.y);
  await sleep(150);
  return Boolean(pos);
}
async function savedDoc() {
  await sleep(1600);
  return evalJs(`const raw = localStorage.getItem("lumina-autosave-v1"); return raw ? JSON.parse(raw).doc : null;`);
}

try {
  const wsUrl = await waitForTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      consoleErrors.push(msg.params.args?.map((a) => a.value ?? a.description).join(" "));
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageErrors.push(msg.params?.exceptionDetails?.text || "exception");
    }
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(1000);

  // Logo
  const logo = await evalJs(`
    const svg = document.querySelector(".brand-group svg");
    const grad = svg?.querySelector("#lumina-logo-grad");
    const stops = grad ? [...grad.querySelectorAll("stop")].map(s => (s.getAttribute("stop-color") || "").toLowerCase()) : [];
    const fills = svg ? [...svg.querySelectorAll("path")].map(p => p.getAttribute("fill")) : [];
    const r = svg?.getBoundingClientRect();
    return { hasSvg: Boolean(svg), hasGrad: Boolean(grad), units: grad?.getAttribute("gradientUnits"), stops, fills, paths: fills.length, orange: svg ? svg.outerHTML.toLowerCase().includes("#ea580c") : null, rect: r ? [r.left, r.top, r.width, r.height] : null };`);
  check("Top-left logo has #lumina-logo-grad with #38bdf8 -> #a855f7, wordmark uses gradient, no #ea580c",
    logo.hasGrad && logo.stops.join(",") === "#38bdf8,#a855f7" && logo.fills.includes("url(#lumina-logo-grad)") && !logo.orange && logo.paths === 7,
    JSON.stringify(logo));

  // Menus
  for (const [label, aria] of [["File ▾", "File menu"], ["View ▾", "View options"], ["Window ▾", "Workspace panels and presets"]]) {
    await evalJs(`[...document.querySelectorAll(".top-bar button")].find(b => b.textContent?.includes("${label}"))?.click();`);
    await sleep(200);
    const m = await evalJs(`
      const el = document.querySelector('.window-dropdown[aria-label="${aria}"]');
      if (!el) return null;
      const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      const bar = document.querySelector(".top-bar").getBoundingClientRect();
      const probe = document.elementFromPoint(r.left + r.width / 2, r.top + 12);
      return { top: Math.round(r.top), barBottom: Math.round(bar.bottom), bg: cs.backgroundColor, z: cs.zIndex, pos: cs.position, border: cs.borderTopWidth + " " + cs.borderTopStyle, shadow: cs.boxShadow !== "none", items: el.querySelectorAll(".window-menu-item").length, headings: el.querySelectorAll(".window-menu-section-label").length, onTop: Boolean(probe && el.contains(probe)), bottom: Math.round(r.bottom) };`);
    const opaque = m && m.bg && !/rgba\([^)]*,\s*0\)$/.test(m.bg) && m.bg !== "transparent";
    check(`${label} dropdown opens below top bar, solid bg, z-index >= 1000, on top of rulers`,
      m && m.top >= 40 && m.top >= 40 && opaque && Number(m.z) >= 1000 && m.onTop && m.items > 0,
      JSON.stringify(m));
    if (label === "File ▾") await shot("file-menu.png");
    await evalJs(`[...document.querySelectorAll(".top-bar button")].find(b => b.textContent?.includes("${label}"))?.click();`);
    await sleep(120);
  }
  const leftover = await evalJs(`return document.querySelectorAll(".window-menu").length;`);
  check("No unstyled .window-menu containers remain", leftover === 0, String(leftover));

  // Pathfinder + Offset Path
  await clickTab("pathfinder");
  const pf = await evalJs(`
    const pfBtns = document.querySelectorAll(".inspector .pf-btn").length;
    const offs = [...document.querySelectorAll(".offset-path-box")];
    const info = offs.map(o => { const card = o.closest(".dock-panel, .panel-card, .inspector-panel, .dock-card") ; return { inInspector: Boolean(o.closest(".inspector")), cardText: (o.parentElement?.parentElement?.textContent || "").slice(0, 0), near: Boolean(o.parentElement?.previousElementSibling?.querySelector?.(".pf-btn")) || Boolean(o.parentElement?.previousElementSibling?.classList?.contains("panel-body")), text: o.textContent?.slice(0, 30) }; });
    return { pfBtns, offsetCount: offs.length, info };`);
  check("Offset Path rendered inside Pathfinder tab under the operations",
    pf.pfBtns >= 10 && pf.offsetCount === 1 && pf.info[0].near, JSON.stringify(pf));
  const pfScroll = await evalJs(`
    const o = document.querySelector(".offset-path-box");
    o?.scrollIntoView({ block: "end" });
    await new Promise(r => setTimeout(r, 150));
    const r = o?.getBoundingClientRect();
    return { offsetTop: Math.round(r?.top ?? -1), offsetBottom: Math.round(r?.bottom ?? -1) };`);
  console.log("PFSCROLL", JSON.stringify(pfScroll));
  await shot("pathfinder-offset.png");
  await clickTab("properties");
  const props = await evalJs(`
    const propsTab = [...document.querySelectorAll(".inspector [role='tab']")].find(t => t.textContent?.toLowerCase().includes("properties"));
    const list = propsTab?.closest("[role='tablist']");
    const card = list?.parentElement;
    const activeTab = [...(list?.querySelectorAll("[role='tab']") || [])].find(t => t.getAttribute("aria-selected") === "true")?.textContent?.trim();
    return { activeTab, offsetInPropsCard: card ? card.querySelectorAll(".offset-path-box").length : -1, propsHasText: (card?.textContent || "").includes("Offset Path"), totalOffset: document.querySelectorAll(".offset-path-box").length };`);
  check("Offset Path no longer in Properties", props.activeTab?.toLowerCase().includes("properties") && props.offsetInPropsCard === 0 && !props.propsHasText, JSON.stringify(props));
  await shot("properties.png");

  // Toolbar wide default
  const railInfo = async () => evalJs(`
    const rail = document.querySelector(".tool-rail"); const r = rail.getBoundingClientRect();
    const cols = new Set([...rail.querySelectorAll(".tool-btn")].map(b => Math.round(b.getBoundingClientRect().left))).size;
    const fill = document.querySelector(".fill-box").getBoundingClientRect(); const strk = document.querySelector(".stroke-box").getBoundingClientRect();
    return { mode: rail.dataset.mode, width: Math.round(r.width), cols, scroll: rail.scrollHeight > rail.clientHeight + 1, fillStrkSideBySide: Math.abs(fill.left - strk.left) > 10, fillVisible: fill.bottom <= r.bottom + 1 && strk.bottom <= r.bottom + 1, stored: localStorage.getItem("lumina.toolrail.mode") };`);
  let ri = await railInfo();
  check("Toolbar starts wide (2-column, 86px)", ri.mode === "wide" && ri.width === 86 && ri.cols === 2 && ri.fillStrkSideBySide && !ri.scroll, JSON.stringify(ri));
  await shot("wide-1280x800.png");

  // Drag handle inward -> slim
  const h = await evalJs(`const r = document.querySelector(".tool-rail-resize-handle").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 300, railLeft: document.querySelector(".tool-rail").getBoundingClientRect().left };`);
  await drag(h.x, h.y, h.railLeft + 40, h.y);
  ri = await railInfo();
  check("Dragging handle left past midpoint snaps to slim (1-column, 52px), persisted", ri.mode === "slim" && ri.width === 52 && ri.cols === 1 && ri.stored === "slim" && !ri.fillStrkSideBySide && ri.fillVisible && !ri.scroll, JSON.stringify(ri));
  await shot("slim-1280x800.png");

  // Drag outward -> wide
  const h2 = await evalJs(`const r = document.querySelector(".tool-rail-resize-handle").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 300 };`);
  await drag(h2.x, h2.y, h.railLeft + 80, h2.y);
  ri = await railInfo();
  check("Dragging handle right past midpoint snaps to wide (86px)", ri.mode === "wide" && ri.width === 86 && ri.stored === "wide", JSON.stringify(ri));

  // Double-click handle toggles
  const h3 = await evalJs(`const r = document.querySelector(".tool-rail-resize-handle").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 300 };`);
  await mouse("mousePressed", h3.x, h3.y, { button: "left", clickCount: 1 });
  await mouse("mouseReleased", h3.x, h3.y, { button: "left", clickCount: 1 });
  await mouse("mousePressed", h3.x, h3.y, { button: "left", clickCount: 2 });
  await mouse("mouseReleased", h3.x, h3.y, { button: "left", clickCount: 2 });
  await sleep(150);
  ri = await railInfo();
  check("Double-clicking drag handle toggles to slim", ri.mode === "slim" && ri.width === 52, JSON.stringify(ri));

  // Top toggle button
  await evalJs(`document.querySelector(".tool-rail-toggle")?.click();`);
  await sleep(150);
  ri = await railInfo();
  check("Top ‹/› toggle button switches back to wide", ri.mode === "wide" && ri.width === 86, JSON.stringify(ri));
  await evalJs(`document.querySelector(".tool-rail-toggle")?.click();`);
  await sleep(150);
  await send("Page.reload");
  await sleep(1200);
  ri = await railInfo();
  check("Slim mode persists across reload", ri.mode === "slim" && ri.width === 52, JSON.stringify(ri));
  await evalJs(`document.querySelector(".tool-rail-toggle")?.click();`);
  await sleep(150);

  // New rectangle default style
  const before = await savedDoc();
  const beforeCount = before?.paths?.length ?? -1;
  await evalJs(`document.querySelector('button[aria-label*="Rectangle Tool"]')?.click();`);
  await sleep(100);
  await drag(200, 640, 330, 720);
  const after = await savedDoc();
  const newPaths = (after?.paths ?? []).slice(beforeCount >= 0 ? beforeCount : undefined).filter(p => p.kind === "rect");
  const rect = newPaths[newPaths.length - 1];
  check("Newly drawn rectangle has fill #3b82f6 and stroke null",
    rect && rect.style.fill === "#3b82f6" && rect.style.stroke === null,
    JSON.stringify({ beforeCount, afterCount: after?.paths?.length, rect: rect ? { name: rect.name, style: rect.style } : null }));
  await shot("new-rect-default.png");

  // Line fallback
  const c2 = after?.paths?.length ?? 0;
  await evalJs(`document.querySelector('button[aria-label*="Line Tool"]')?.click();`);
  await sleep(100);
  await drag(200, 600, 340, 600);
  const after2 = await savedDoc();
  const line = (after2?.paths ?? []).slice(c2).find(p => p.kind === "line");
  check("Newly drawn line still has a visible stroke", line && line.style.stroke && line.style.stroke !== "none", JSON.stringify(line ? line.style : null));

  // Pencil fallback
  const c3 = after2?.paths?.length ?? 0;
  await evalJs(`document.querySelector('button[aria-label*="Pencil Tool"]')?.click();`);
  await sleep(100);
  await drag(380, 640, 520, 700);
  const after3 = await savedDoc();
  const pencil = (after3?.paths ?? []).slice(c3).find(p => p.name === "Pencil Stroke");
  check("Newly drawn pencil stroke still has a visible stroke", pencil && pencil.style.stroke && pencil.style.stroke !== "none", JSON.stringify(pencil ? pencil.style : (after3?.paths ?? []).slice(c3).map(p => p.name)));

  check("0 console/page errors", consoleErrors.length === 0 && pageErrors.length === 0, JSON.stringify({ consoleErrors, pageErrors }));
} catch (e) {
  check("Script ran without exception", false, String(e));
} finally {
  const passed = checks.filter(c => c.pass).length;
  console.log(`RESULT ${passed}/${checks.length} passed`);
  chrome.kill();
  process.exit(0);
}
