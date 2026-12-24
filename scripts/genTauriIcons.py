#!/usr/bin/env python3
"""Generate LUMINA Tauri app icons from brand/favicon-square.svg (clean-room LUMINA DESIGN STUDIO logo).

Renders the SVG with headless Chrome at high resolution, downsamples with Pillow (Lanczos),
and writes src-tauri/icons/{32x32.png,128x128.png,128x128@2x.png,icon.png,icon.ico}.
"""
import os, re, subprocess, tempfile
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "brand", "favicon-square.svg")
OUT = os.path.join(ROOT, "src-tauri", "icons")
CHROME = os.environ.get("CHROME", "google-chrome")

svg = open(SRC, encoding="utf-8").read()
# The exported SVG uses the React-style camelCase "stopColor", which standalone SVG renderers
# ignore (gradient falls back to black). Normalize it for rendering only.
svg = svg.replace("stopColor=", "stop-color=")
svg = svg.replace("<svg ", '<svg width="1024" height="1024" ', 1)
html = ('<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent}</style>'
        '</head><body>' + svg + '</body></html>')

with tempfile.TemporaryDirectory() as tmp:
    page = os.path.join(tmp, "icon.html")
    shot = os.path.join(tmp, "icon.png")
    open(page, "w", encoding="utf-8").write(html)
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
                    "--default-background-color=00000000", "--window-size=1024,1024",
                    f"--screenshot={shot}", "file://" + page], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    big = Image.open(shot).convert("RGBA")

os.makedirs(OUT, exist_ok=True)

def scaled(size):
    return big.resize((size, size), Image.LANCZOS)

scaled(32).save(os.path.join(OUT, "32x32.png"))
scaled(128).save(os.path.join(OUT, "128x128.png"))
scaled(256).save(os.path.join(OUT, "128x128@2x.png"))
scaled(512).save(os.path.join(OUT, "icon.png"))
ico_sizes = [16, 24, 32, 48, 64, 128, 256]
scaled(256).save(os.path.join(OUT, "icon.ico"), format="ICO",
                 sizes=[(s, s) for s in ico_sizes],
                 append_images=[scaled(s) for s in ico_sizes if s != 256])
for f in ["32x32.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.ico"]:
    p = os.path.join(OUT, f)
    print(f, Image.open(p).size, os.path.getsize(p), "bytes")
