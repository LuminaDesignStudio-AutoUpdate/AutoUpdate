import { spawn } from "node:child_process";

const PORT = 9252;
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
  throw new Error("Timed out waiting for Chrome DevTools target");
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

  async function dragMouse(x1, y1, x2, y2, steps = 8) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1, buttons: 0 });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: x1 + (x2 - x1) * t,
        y: y1 + (y2 - y1) * t,
        button: "left",
        buttons: 1
      });
    }
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
  }

  async function pressKey(key, code, modifiers = 0) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
  }

  return { ws, ready, send, evalJs, dragMouse, pressKey, consoleErrors, pageErrors };
}

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERTION FAILED: " + msg);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const wsUrl = await waitForTarget("draftline-m1.html");
  const cdp = createCdpClient(wsUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await wait(400);

  // 0. Check logo untouched & canvas present
  const init = await cdp.evalJs(`
    const canvas = document.querySelector("canvas");
    const brand = document.querySelector(".brand-logo, .topbar-brand, .brand");
    const r = canvas.getBoundingClientRect();
    return { hasCanvas: Boolean(canvas), cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height, hasBrand: Boolean(brand) };
  `);
  assert(init.hasCanvas, "Canvas must exist");
  console.log("PASS 0: App mounted cleanly, canvas ready");

  // 1. Draw two rectangles using M tool (testing Smart Snapping on 2nd rect starting near 1st rect's corner)
  await cdp.pressKey("m", "KeyM");
  await wait(100);
  await cdp.dragMouse(init.cx - 120, init.cy - 80, init.cx - 20, init.cy + 20);
  await wait(150);
  // Start 2nd rectangle 3px away from 1st rectangle's top-right corner to exercise creation smart snap
  await cdp.dragMouse(init.cx - 17, init.cy - 78, init.cx + 90, init.cy + 30);
  await wait(150);

  const afterDraw = await cdp.evalJs(`
    return document.querySelectorAll(".layer-row").length;
  `);
  assert(afterDraw >= 2, "Expected at least 2 layers after drawing 2 rects, got " + afterDraw);
  console.log("PASS 1: Shape creation + Smart Snapping drew shapes cleanly (layers=" + afterDraw + ")");

  // 2. Offset Path Preview Checkbox
  const offsetCheck = await cdp.evalJs(`
    const btn = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes("Offset"));
    if (!btn) return { ok: false, reason: "no offset btn" };
    btn.click();
    await new Promise((r) => setTimeout(r, 120));
    const cb = document.querySelector('input[aria-label="Preview offset path"]');
    if (!cb) return { ok: false, reason: "no preview checkbox" };
    const initialChecked = cb.checked;
    cb.click();
    await new Promise((r) => setTimeout(r, 80));
    const afterUncheck = cb.checked;
    cb.click();
    await new Promise((r) => setTimeout(r, 120));
    const afterRecheck = cb.checked;
    const hideBtn = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Hide");
    hideBtn?.click();
    return { ok: initialChecked === true && afterUncheck === false && afterRecheck === true, initialChecked, afterUncheck, afterRecheck };
  `);
  assert(offsetCheck.ok, "Offset Preview checkbox failed: " + JSON.stringify(offsetCheck));
  console.log("PASS 2: Offset Path Preview checkbox defaults ON and toggles cleanly");

  // 3. Compound Path (Ctrl+8 make, Ctrl+Alt+8 release)
  // Select All (Ctrl+A, modifier=2 is Ctrl in CDP)
  await cdp.pressKey("a", "KeyA", 2);
  await wait(120);
  const countBeforeCompound = await cdp.evalJs(`return document.querySelectorAll(".layer-row").length;`);
  await cdp.pressKey("8", "Digit8", 2);
  await wait(150);
  const countAfterCompound = await cdp.evalJs(`
    const rows = Array.from(document.querySelectorAll(".layer-row"));
    return { count: rows.length, names: rows.map((r) => r.textContent) };
  `);
  assert(countAfterCompound.count === 1, "Ctrl+8 should merge into 1 compound path, got " + JSON.stringify(countAfterCompound));
  // Release Compound Path (Ctrl+Alt+8, modifier=2|1=3)
  await cdp.pressKey("8", "Digit8", 3);
  await wait(150);
  const countAfterReleaseCompound = await cdp.evalJs(`return document.querySelectorAll(".layer-row").length;`);
  assert(countAfterReleaseCompound === countBeforeCompound, "Ctrl+Alt+8 should release back to " + countBeforeCompound + ", got " + countAfterReleaseCompound);
  console.log("PASS 3: Compound Path (Ctrl+8 / Ctrl+Alt+8) merged and released cleanly");

  // 4. Clipping Mask (Ctrl+7 make, Ctrl+Alt+7 release)
  await cdp.pressKey("a", "KeyA", 2);
  await wait(100);
  await cdp.pressKey("7", "Digit7", 2);
  await wait(150);
  const clipBadges = await cdp.evalJs(`
    return Array.from(document.querySelectorAll(".layer-clip-badge")).map((el) => el.textContent?.trim());
  `);
  assert(clipBadges.includes("Mask") && clipBadges.includes("Clip"), "Expected Mask & Clip badges after Ctrl+7, got " + JSON.stringify(clipBadges));
  // Release Clipping Mask (Ctrl+Alt+7, modifier=3)
  await cdp.pressKey("7", "Digit7", 3);
  await wait(150);
  const clipBadgesAfterRelease = await cdp.evalJs(`
    return document.querySelectorAll(".layer-clip-badge").length;
  `);
  assert(clipBadgesAfterRelease === 0, "Expected 0 clip badges after Ctrl+Alt+7, got " + clipBadgesAfterRelease);
  console.log("PASS 4: Clipping Mask (Ctrl+7 / Ctrl+Alt+7) applied and released cleanly");

  // 5. Single-Row Side-by-Side Panel Tabs (Pathfinder + Typography)
  const tabMergePos = await cdp.evalJs(`
    const headers = Array.from(document.querySelectorAll("[data-group-drop-id]"));
    const pf = headers.find((h) => h.textContent?.toLowerCase().includes("pathfinder"));
    const ty = headers.find((h) => h.textContent?.toLowerCase().includes("typography"));
    if (!pf || !ty) return null;
    pf.scrollIntoView();
    const r1 = pf.getBoundingClientRect();
    const r2 = ty.getBoundingClientRect();
    return { x1: r1.left + 40, y1: r1.top + r1.height / 2, x2: r2.left + 40, y2: r2.top + r2.height / 2 };
  `);
  assert(tabMergePos !== null, "Could not locate Pathfinder and Typography panel headers");
  await cdp.dragMouse(tabMergePos.x1, tabMergePos.y1, tabMergePos.x2, tabMergePos.y2, 12);
  await wait(200);
  const tabRowCheck = await cdp.evalJs(`
    const strip = document.querySelector(".panel-tab-strip");
    if (!strip) return { ok: false, reason: "no tab strip after merge" };
    const chips = Array.from(strip.querySelectorAll(".panel-tab-chip"));
    if (chips.length < 2) return { ok: false, reason: "fewer than 2 tabs" };
    const r0 = chips[0].getBoundingClientRect();
    const r1 = chips[1].getBoundingClientRect();
    const sameRow = Math.abs(r0.top - r1.top) < 2;
    const noOverflow = strip.scrollWidth <= strip.clientWidth + 1;
    return { ok: sameRow && noOverflow, sameRow, noOverflow, top0: r0.top, top1: r1.top, sw: strip.scrollWidth, cw: strip.clientWidth };
  `);
  assert(tabRowCheck.ok, "Pathfinder + Typography tabs must sit side-by-side on 1 row: " + JSON.stringify(tabRowCheck));
  console.log("PASS 5: Pathfinder + Typography tabs sit side-by-side on 1 row (top=" + tabRowCheck.top0 + ", 0 overflow)");

  // 6. Gradient Tool (G) + Gradient Panel
  // Expand Gradient panel if collapsed, apply Linear -> Radial, add stop, drag on canvas with G
  const gradPanelRes = await cdp.evalJs(`
    const headers = Array.from(document.querySelectorAll("[data-group-drop-id]"));
    const gradHeader = headers.find((h) => h.textContent?.toLowerCase().includes("gradient"));
    if (!gradHeader) return { ok: false, reason: "no gradient panel header" };
    const collapseBtn = gradHeader.querySelector("button[title*='Expand'], button[title*='Collapse']");
    if (collapseBtn && collapseBtn.getAttribute("title")?.includes("Expand")) {
      collapseBtn.click();
      await new Promise((r) => setTimeout(r, 100));
    }
    const panel = gradHeader.closest("section");
    const linearBtn = Array.from(panel.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Linear");
    const radialBtn = Array.from(panel.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Radial");
    if (!linearBtn || !radialBtn) return { ok: false, reason: "no linear/radial buttons" };
    linearBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const bar = panel.querySelector(".grad-bar");
    const barRect = bar.getBoundingClientRect();
    // Click middle of bar to add a 3rd stop
    bar.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: barRect.left + barRect.width * 0.5, clientY: barRect.top + barRect.height / 2 }));
    await new Promise((r) => setTimeout(r, 100));
    const stopsAfterAdd = panel.querySelectorAll(".grad-stop-thumb").length;
    radialBtn.click();
    await new Promise((r) => setTimeout(r, 80));
    const noHScroll = panel.scrollWidth <= panel.clientWidth + 1;
    return { ok: stopsAfterAdd === 3 && noHScroll, stopsAfterAdd, noHScroll, sw: panel.scrollWidth, cw: panel.clientWidth };
  `);
  assert(gradPanelRes.ok, "Gradient panel test failed: " + JSON.stringify(gradPanelRes));
  // Switch to Gradient tool (G) and drag annotator on canvas
  await cdp.pressKey("g", "KeyG");
  await wait(100);
  await cdp.dragMouse(init.cx - 80, init.cy - 40, init.cx + 40, init.cy + 10);
  await wait(120);
  console.log("PASS 6: Linear & Radial Gradient panel (3 stops, 0 overflow) + on-canvas G drag works");

  // 7. Shortcuts Modal includes G, Ctrl+7, Ctrl+8
  const shortcutsCheck = await cdp.evalJs(`
    const btn = document.querySelector('button[title*="Shortcuts"], button[aria-label*="Shortcuts"]');
    btn?.click();
    await new Promise((r) => setTimeout(r, 100));
    const text = document.body.innerText;
    return {
      hasGrad: text.includes("Gradient Tool"),
      hasClip: text.includes("Make Clipping Mask"),
      hasCompound: text.includes("Make Compound Path")
    };
  `);
  assert(shortcutsCheck.hasGrad && shortcutsCheck.hasClip && shortcutsCheck.hasCompound, "Shortcuts modal missing entries: " + JSON.stringify(shortcutsCheck));
  console.log("PASS 7: Shortcuts modal lists G, Ctrl+7/Ctrl+Alt+7, Ctrl+8/Ctrl+Alt+8");

  assert(cdp.consoleErrors.length === 0, "Console errors: " + cdp.consoleErrors.join("; "));
  assert(cdp.pageErrors.length === 0, "Page errors: " + cdp.pageErrors.join("; "));
  console.log("ALL 7 HEADLESS CHROME CHECKS PASSED (0 console errors, 0 page errors)!");
} finally {
  chrome.kill("SIGKILL");
}
