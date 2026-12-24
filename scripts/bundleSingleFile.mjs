
import fs from "node:fs";
import path from "node:path";

const root = "/workspace/vector-editor";
const distDir = path.join(root, "dist");
let html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");

// Inline stylesheets
html = html.replace(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/g, (_, href) => {
  const filePath = path.join(distDir, href.replace(/^\//, ""));
  const css = fs.readFileSync(filePath, "utf8");
  return "<style>" + css + "</style>";
});

// Inline module scripts
html = html.replace(/<script[^>]+type="module"[^>]+src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
  const filePath = path.join(distDir, src.replace(/^\//, ""));
  let js = fs.readFileSync(filePath, "utf8");
  // Avoid premature closing </script> tags inside string literals
  js = js.replace(/<\/script>/gi, "<\\/script>");
  return '<script type="module">' + js + "</script>";
});

const outPath = path.join(root, "release", "lumina.html");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, "utf8");
const stat = fs.statSync(outPath);
console.log("Built single-file offline bundle:", outPath, stat.size, "bytes (" + Math.round(stat.size / 1024) + " KB)");

// Verify zero external dependencies
const extScripts = html.match(/<script[^>]+src=/gi) || [];
const extLinks = html.match(/<link[^>]+href=/gi) || [];
const remoteUrls = (html.match(/https?:\/\/[^"'\s<>)]+/gi) || []).filter(
  (u) => !u.startsWith("http://www.w3.org/") && !u.startsWith("https://www.w3.org/")
);
console.log("External <script src>:", extScripts.length);
console.log("External <link href>:", extLinks.length);
console.log("Non-W3C remote URLs:", remoteUrls.length, remoteUrls.slice(0, 10));
