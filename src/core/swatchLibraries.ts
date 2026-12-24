import type { CustomSwatch, FillGradient, SwatchLibrary } from "../types/document";
import { STARTER_SWATCHES } from "./presets";
import { normalizeHex } from "./color";
import { uid } from "./math";

export const SWATCH_LIBRARIES_STORAGE_KEY = "lumina.swatchLibraries.v1";
const LEGACY_SWATCHES_KEY = "draftline.customSwatches.v1";

export const DEFAULT_LIBRARY_ID = "default";
export const PRINT_APPAREL_LIBRARY_ID = "print-apparel";

export function createDefaultSwatchLibrary(): SwatchLibrary {
  return {
    id: DEFAULT_LIBRARY_ID,
    name: "Default",
    builtIn: true,
    swatches: STARTER_SWATCHES.map((s, idx) => ({
      id: `default-sw-${idx + 1}`,
      name: s.name,
      hex: s.hex.toLowerCase()
    }))
  };
}

/** Clean-room starter set of common screen-print & T-shirt apparel ink tones (no proprietary color books). */
export function createPrintApparelLibrary(): SwatchLibrary {
  const inks: { code: string; name: string; hex: string }[] = [
    { code: "INK-01", name: "Jet Black", hex: "#111827" },
    { code: "INK-02", name: "Athletic White", hex: "#f8fafc" },
    { code: "INK-03", name: "Varsity Red", hex: "#c81e1e" },
    { code: "INK-04", name: "Cardinal", hex: "#881337" },
    { code: "INK-05", name: "Safety Orange", hex: "#f97316" },
    { code: "INK-06", name: "Athletic Gold", hex: "#f59e0b" },
    { code: "INK-07", name: "Lemon Yellow", hex: "#fde047" },
    { code: "INK-08", name: "Kelly Green", hex: "#15803d" },
    { code: "INK-09", name: "Forest Green", hex: "#14532d" },
    { code: "INK-10", name: "Mint", hex: "#5eead4" },
    { code: "INK-11", name: "Carolina Blue", hex: "#60a5fa" },
    { code: "INK-12", name: "Royal Blue", hex: "#1d4ed8" },
    { code: "INK-13", name: "Navy", hex: "#1e3a8a" },
    { code: "INK-14", name: "Varsity Purple", hex: "#6d28d9" },
    { code: "INK-15", name: "Hot Pink", hex: "#ec4899" },
    { code: "INK-16", name: "Heather Gray", hex: "#9ca3af" },
    { code: "INK-17", name: "Natural Sand", hex: "#e7e5e4" },
    { code: "INK-18", name: "Chocolate", hex: "#5c3a21" }
  ];
  return {
    id: PRINT_APPAREL_LIBRARY_ID,
    name: "Print & Apparel Inks",
    builtIn: true,
    swatches: inks.map((s, idx) => ({
      id: `apparel-sw-${idx + 1}`,
      code: s.code,
      name: s.name,
      hex: s.hex.toLowerCase()
    }))
  };
}

export function createInitialSwatchLibraries(): SwatchLibrary[] {
  return [createDefaultSwatchLibrary(), createPrintApparelLibrary()];
}

function sanitizeSwatch(raw: unknown): CustomSwatch | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const hex = typeof r.hex === "string" ? normalizeHex(r.hex) : null;
  if (!hex) return null;
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim() : hex.toUpperCase();
  const id = typeof r.id === "string" && r.id.trim() ? r.id : uid("sw");
  const code = typeof r.code === "string" && r.code.trim() ? r.code.trim() : undefined;
  const gradient =
    r.gradient && typeof r.gradient === "object" && Array.isArray((r.gradient as FillGradient).stops)
      ? (r.gradient as FillGradient)
      : undefined;
  return {
    id,
    name,
    hex,
    ...(code ? { code } : {}),
    ...(gradient ? { gradient } : {})
  };
}

export function loadSwatchLibraryState(): { libraries: SwatchLibrary[]; activeLibraryId: string } {
  const fallback = {
    libraries: createInitialSwatchLibraries(),
    activeLibraryId: DEFAULT_LIBRARY_ID
  };
  try {
    const raw = window.localStorage.getItem(SWATCH_LIBRARIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { libraries?: unknown[]; activeLibraryId?: string };
      if (parsed && Array.isArray(parsed.libraries) && parsed.libraries.length > 0) {
        const libs: SwatchLibrary[] = [];
        for (const item of parsed.libraries) {
          if (!item || typeof item !== "object") continue;
          const obj = item as Record<string, unknown>;
          if (typeof obj.id !== "string" || typeof obj.name !== "string" || !Array.isArray(obj.swatches)) continue;
          const swatches = obj.swatches.map(sanitizeSwatch).filter((s): s is CustomSwatch => s !== null);
          libs.push({
            id: obj.id,
            name: obj.name,
            swatches,
            builtIn: Boolean(obj.builtIn)
          });
        }
        if (libs.length > 0) {
          const activeId =
            typeof parsed.activeLibraryId === "string" && libs.some((l) => l.id === parsed.activeLibraryId)
              ? parsed.activeLibraryId
              : libs[0].id;
          return { libraries: libs, activeLibraryId: activeId };
        }
      }
    }
    // Migrate legacy custom swatches into Default library if present
    const legacyRaw = window.localStorage.getItem(LEGACY_SWATCHES_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw);
      if (Array.isArray(legacyParsed)) {
        const legacySwatches = legacyParsed.map(sanitizeSwatch).filter((s): s is CustomSwatch => s !== null);
        if (legacySwatches.length > 0) {
          fallback.libraries[0].swatches = [...fallback.libraries[0].swatches, ...legacySwatches];
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function saveSwatchLibraryState(libraries: SwatchLibrary[], activeLibraryId: string): void {
  try {
    window.localStorage.setItem(
      SWATCH_LIBRARIES_STORAGE_KEY,
      JSON.stringify({ libraries, activeLibraryId })
    );
  } catch {
    // ignore quota errors
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        cols.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
  }
  cols.push(cur.trim());
  return cols;
}

function baseNameFromFile(filename: string): string {
  const stripped = filename.replace(/^.*[\/\\]/, "").replace(/\.[^.]+$/, "").trim();
  return stripped || "Imported Library";
}

function parseHexLoose(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return normalizeHex(candidate);
}

/**
 * Parse a clean-room swatch library from JSON, CSV, or GPL (GIMP/Inkscape Palette) text.
 */
export function parseSwatchLibraryFile(
  filename: string,
  text: string
): { name: string; swatches: CustomSwatch[] } {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  const fallbackName = baseNameFromFile(filename);
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Swatch library file is empty.");
  }

  // 1. GPL (GIMP / Inkscape Palette)
  if (ext === "gpl" || trimmed.startsWith("GIMP Palette")) {
    const lines = trimmed.split(/\r?\n/);
    let libName = fallbackName;
    const swatches: CustomSwatch[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#") || line === "GIMP Palette") continue;
      const nameMatch = /^Name:\s*(.+)$/i.exec(line);
      if (nameMatch) {
        libName = nameMatch[1].trim() || fallbackName;
        continue;
      }
      if (/^Columns:/i.test(line)) continue;
      const m = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s+(.*))?$/.exec(line);
      if (m) {
        const r = Number(m[1]);
        const g = Number(m[2]);
        const b = Number(m[3]);
        if (r <= 255 && g <= 255 && b <= 255) {
          const hex = rgbToHex(r, g, b);
          const label = (m[4] || "").trim() || hex.toUpperCase();
          swatches.push({ id: uid("sw"), name: label, hex });
        }
      }
    }
    if (swatches.length === 0) throw new Error("No valid RGB colors found in GPL palette.");
    return { name: libName, swatches };
  }

  // 2. JSON
  if (ext === "json" || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Invalid JSON swatch library file.");
    }
    let libName = fallbackName;
    let rawList: unknown[] = [];
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.name === "string" && obj.name.trim()) libName = obj.name.trim();
      if (Array.isArray(obj.swatches)) rawList = obj.swatches;
      else if (Array.isArray(obj.colors)) rawList = obj.colors;
    }
    const swatches: CustomSwatch[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const rawHex = typeof r.hex === "string" ? r.hex : typeof r.color === "string" ? r.color : "";
      const hex = parseHexLoose(rawHex);
      if (!hex) continue;
      const name = typeof r.name === "string" && r.name.trim() ? r.name.trim() : hex.toUpperCase();
      const code = typeof r.code === "string" && r.code.trim() ? r.code.trim() : undefined;
      const gradient =
        r.gradient && typeof r.gradient === "object" && Array.isArray((r.gradient as FillGradient).stops)
          ? (r.gradient as FillGradient)
          : undefined;
      swatches.push({
        id: uid("sw"),
        name,
        hex,
        ...(code ? { code } : {}),
        ...(gradient ? { gradient } : {})
      });
    }
    if (swatches.length === 0) throw new Error("No valid swatches found in JSON file.");
    return { name: libName, swatches };
  }

  // 3. CSV (header or headerless: name,hex | code,name,hex | hex,name)
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error("CSV file has no rows.");

  const firstCols = parseCsvLine(lines[0]).map((c) => c.toLowerCase());
  let startIdx = 0;
  let hexCol = -1;
  let nameCol = -1;
  let codeCol = -1;

  const looksLikeHeader = firstCols.some((c) => ["hex", "color", "name", "code", "label"].includes(c));
  if (looksLikeHeader) {
    startIdx = 1;
    hexCol = firstCols.findIndex((c) => c === "hex" || c === "color");
    nameCol = firstCols.findIndex((c) => c === "name" || c === "label");
    codeCol = firstCols.findIndex((c) => c === "code" || c === "id");
  }

  const swatches: CustomSwatch[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length === 0) continue;

    let hex: string | null = null;
    let name = "";
    let code: string | undefined;

    if (hexCol >= 0) {
      hex = parseHexLoose(cols[hexCol] ?? "");
      name = (nameCol >= 0 ? cols[nameCol] : "")?.trim() || "";
      code = (codeCol >= 0 ? cols[codeCol] : "")?.trim() || undefined;
    } else {
      // Auto-detect which column contains the hex color
      const detectedHexIdx = cols.findIndex((c) => parseHexLoose(c) !== null);
      if (detectedHexIdx === -1) continue;
      hex = parseHexLoose(cols[detectedHexIdx]);
      const others = cols.filter((_, idx) => idx !== detectedHexIdx).map((c) => c.trim()).filter(Boolean);
      if (others.length >= 2) {
        code = others[0];
        name = others[1];
      } else if (others.length === 1) {
        name = others[0];
      }
    }

    if (!hex) continue;
    swatches.push({
      id: uid("sw"),
      name: name || hex.toUpperCase(),
      hex,
      ...(code ? { code } : {})
    });
  }

  if (swatches.length === 0) {
    throw new Error("No valid swatches found. Supported formats: JSON, CSV, or GPL.");
  }
  return { name: fallbackName, swatches };
}

export function serializeSwatchLibraryToJson(lib: SwatchLibrary): string {
  return JSON.stringify(
    {
      name: lib.name,
      swatches: lib.swatches.map((s) => ({
        name: s.name,
        hex: s.hex,
        ...(s.code ? { code: s.code } : {}),
        ...(s.gradient ? { gradient: s.gradient } : {})
      }))
    },
    null,
    2
  );
}
