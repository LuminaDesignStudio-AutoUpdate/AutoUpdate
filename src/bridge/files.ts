import { exportDocumentToDXF } from "../core/dxfExport";
import { exportDocumentToPngBlob } from "../core/pngExport";
import type { DraftlineDocument, VectorPath } from "../types/document";
import {
  deserializeProjectJson,
  exportDocumentToSvg,
  serializeProjectJson
} from "../core/serializer";
import {
  documentNameFromFileName,
  exportFileName,
  saveFileName,
  type ExportFormat,
  type SaveFormat
} from "../core/filename";
import { exportDocumentToPdf, importPdfBytes } from "../core/pdf";
import { exportDocumentToEps, exportFlattenedEps, importEpsBytes } from "../core/eps";
import { flattenDocumentToJpeg } from "../core/pngExport";
import { parseSvgToPaths } from "../core/svgImport";
import { createEmptyDocument } from "../core/presets";
import {
  baseNameOf,
  browserPickerAvailable,
  getActiveFile,
  isTauriRuntime,
  planSaveAction,
  saveFormatFromName,
  setActiveFile,
  type BrowserFileHandle
} from "./fileSession";

export { isTauriRuntime } from "./fileSession";

function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function triggerBrowserDownloadBytes(filename: string, bytes: Uint8Array, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function pickBrowserFileBytes(accept: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const buf = reader.result;
        if (buf instanceof ArrayBuffer) {
          resolve({ name: file.name, bytes: new Uint8Array(buf) });
        } else {
          resolve({ name: file.name, bytes: new TextEncoder().encode(String(buf ?? "")) });
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsArrayBuffer(file);
    };
    input.click();
  });
}

function pickBrowserFile(accept: string): Promise<{ name: string; content: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        resolve({ name: file.name, content: String(reader.result ?? "") });
      };
      reader.onerror = () => resolve(null);
      reader.readAsText(file);
    };
    input.click();
  });
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

export function detectStreamKind(bytes: Uint8Array): "pdf" | "eps" | "unknown" {
  // Check DOS binary EPS header (C5 D0 D3 C6)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xc5 &&
    bytes[1] === 0xd0 &&
    bytes[2] === 0xd3 &&
    bytes[3] === 0xc6
  ) {
    return "eps";
  }
  const headLen = Math.min(bytes.length, 1024);
  let head = "";
  for (let i = 0; i < headLen; i++) head += String.fromCharCode(bytes[i]);
  if (head.includes("%PDF-")) return "pdf";
  if (head.includes("%!PS-Adobe")) return "eps";
  return "unknown";
}

export const AI_PROPRIETARY_ERROR =
  "This .ai file was saved without PDF compatibility and contains only proprietary data. Please export it as .pdf, .eps, or .svg to open in LUMINA.";

/**
 * Pure file-bytes opener supporting .pdf, .eps, .ai (public PDF/EPS stream),
 * .lumina.json, .draftline.json, and .json. Always retains the opened file's filename.
 */
export async function openDocumentFromBytes(
  bytes: Uint8Array,
  fileName: string
): Promise<DraftlineDocument> {
  const lower = fileName.toLowerCase();
  const derivedName = documentNameFromFileName(fileName, "Untitled Artwork");

  if (lower.endsWith(".lumina.json") || lower.endsWith(".draftline.json") || lower.endsWith(".json")) {
    const raw = utf8Decoder.decode(bytes);
    const doc = deserializeProjectJson(raw);
    return { ...doc, name: derivedName };
  }

  if (lower.endsWith(".svg")) {
    const paths = parseSvgToPaths(utf8Decoder.decode(bytes));
    return { ...createEmptyDocument(), name: derivedName, paths };
  }

  if (lower.endsWith(".pdf")) {
    const res = await importPdfBytes(bytes, fileName);
    return { ...res.doc, name: derivedName };
  }

  if (lower.endsWith(".eps")) {
    const res = importEpsBytes(bytes, fileName);
    return { ...res.doc, name: derivedName };
  }

  if (lower.endsWith(".ai")) {
    const kind = detectStreamKind(bytes);
    if (kind === "pdf") {
      const res = await importPdfBytes(bytes, fileName);
      return { ...res.doc, name: derivedName };
    }
    if (kind === "eps") {
      const res = importEpsBytes(bytes, fileName);
      return { ...res.doc, name: derivedName };
    }
    throw new Error(AI_PROPRIETARY_ERROR);
  }

  // Fallback by sniffing header bytes
  const kind = detectStreamKind(bytes);
  if (kind === "pdf") {
    const res = await importPdfBytes(bytes, fileName);
    return { ...res.doc, name: derivedName };
  }
  if (kind === "eps") {
    const res = importEpsBytes(bytes, fileName);
    return { ...res.doc, name: derivedName };
  }
  const raw = utf8Decoder.decode(bytes);
  const doc = deserializeProjectJson(raw);
  return { ...doc, name: derivedName };
}

/**
 * Pure artwork-bytes importer supporting .svg, .pdf, .eps, and .ai (public PDF/EPS stream).
 */
export async function importArtworkFromBytes(
  bytes: Uint8Array,
  fileName: string
): Promise<VectorPath[]> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".svg")) {
    return parseSvgToPaths(utf8Decoder.decode(bytes));
  }
  if (lower.endsWith(".pdf")) {
    const res = await importPdfBytes(bytes, fileName);
    return res.paths;
  }
  if (lower.endsWith(".eps")) {
    const res = importEpsBytes(bytes, fileName);
    return res.paths;
  }
  if (lower.endsWith(".ai")) {
    const kind = detectStreamKind(bytes);
    if (kind === "pdf") {
      const res = await importPdfBytes(bytes, fileName);
      return res.paths;
    }
    if (kind === "eps") {
      const res = importEpsBytes(bytes, fileName);
      return res.paths;
    }
    throw new Error(AI_PROPRIETARY_ERROR);
  }
  const kind = detectStreamKind(bytes);
  if (kind === "pdf") return (await importPdfBytes(bytes, fileName)).paths;
  if (kind === "eps") return importEpsBytes(bytes, fileName).paths;
  return parseSvgToPaths(utf8Decoder.decode(bytes));
}

export interface SaveOutcome {
  saved: boolean;
  /** True when the user cancelled the dialog (not an error). */
  cancelled?: boolean;
  location: string;
  /** True when an existing file was overwritten in place. */
  inPlace?: boolean;
}

export function serializeDocumentBytes(doc: DraftlineDocument, format: SaveFormat): Uint8Array {
  if (format === "pdf") return exportDocumentToPdf(doc, { embedProject: true });
  return new TextEncoder().encode(serializeProjectJson(doc));
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    const v = data as ArrayBufferView;
    return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  }
  if (Array.isArray(data)) return Uint8Array.from(data as number[]);
  throw new Error("Unexpected file data returned by the desktop runtime");
}

async function writeNativeFile(path: string, bytes: Uint8Array): Promise<void> {
  await tauriInvoke<void>("write_binary_file", { path, bytes: Array.from(bytes) });
}

async function writeBrowserHandle(handle: BrowserFileHandle, bytes: Uint8Array): Promise<void> {
  if (handle.queryPermission) {
    let perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted" && handle.requestPermission) {
      perm = await handle.requestPermission({ mode: "readwrite" });
    }
    if (perm !== "granted") throw new Error("Permission to write to the file was not granted");
  }
  const writable = await handle.createWritable();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  await writable.write(copy);
  await writable.close();
}

function pickerTypes(format: SaveFormat) {
  return format === "pdf"
    ? [{ description: "LUMINA Vector PDF", accept: { "application/pdf": [".pdf"] } }]
    : [{ description: "LUMINA Project", accept: { "application/json": [".json"] } }];
}

/**
 * Save Project with in-place semantics.
 * - Tauri desktop: Ctrl+S overwrites the active file with no dialog; otherwise (or Save As)
 *   opens the native Save dialog and remembers the chosen path.
 * - Browser standalone: keeps the existing name dialog flow; when the File System Access API
 *   is available (and not blocked, e.g. on file://), reuses a remembered file handle to
 *   overwrite in place, falling back to a normal download otherwise.
 */
export async function saveProjectFile(
  doc: DraftlineDocument,
  fileName?: string,
  format: SaveFormat = "pdf"
): Promise<SaveOutcome> {
  return saveProject(doc, { fileName, format, saveAs: false });
}

export async function saveProject(
  doc: DraftlineDocument,
  opts: { fileName?: string; format?: SaveFormat; saveAs?: boolean }
): Promise<SaveOutcome> {
  const current = getActiveFile();
  const format: SaveFormat = opts.format ?? current.format ?? "pdf";
  const defaultName = saveFileName(opts.fileName ?? doc.name, format);
  const saveAs = Boolean(opts.saveAs);
  const tauri = isTauriRuntime();
  const plan = planSaveAction({
    saveAs,
    tauri,
    activePath: current.path,
    hasBrowserHandle: Boolean(current.handle),
    browserPickerAvailable: browserPickerAvailable()
  });

  if (plan === "native-overwrite" && current.path) {
    const pathFormat = saveFormatFromName(current.path) ?? format;
    await writeNativeFile(current.path, serializeDocumentBytes(doc, pathFormat));
    return { saved: true, inPlace: true, location: baseNameOf(current.path) };
  }

  if (plan === "native-dialog") {
    const chosen = await tauriInvoke<string | null>("pick_save_path", { defaultName, format });
    if (!chosen) return { saved: false, cancelled: true, location: "" };
    const chosenFormat = saveFormatFromName(chosen) ?? format;
    await writeNativeFile(chosen, serializeDocumentBytes(doc, chosenFormat));
    setActiveFile({ path: chosen, format: chosenFormat });
    return { saved: true, location: chosen };
  }

  const bytes = serializeDocumentBytes(doc, format);

  if (plan === "browser-overwrite" && current.handle) {
    try {
      await writeBrowserHandle(current.handle, bytes);
      return { saved: true, inPlace: true, location: current.handle.name };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { saved: false, cancelled: true, location: "" };
      }
      // Handle no longer writable: forget it and fall back to download.
      setActiveFile({ name: current.name, format: current.format });
    }
  }

  // Browser dialog flow: offer the File System Access picker when usable so later
  // Ctrl+S presses can overwrite the same file; otherwise download as before.
  if (browserPickerAvailable() && window.showSaveFilePicker) {
    try {
      const handle = (await window.showSaveFilePicker({
        suggestedName: defaultName,
        types: pickerTypes(format)
      })) as unknown as BrowserFileHandle;
      await writeBrowserHandle(handle, bytes);
      setActiveFile({ handle, name: handle.name, format });
      return { saved: true, location: handle.name };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { saved: false, cancelled: true, location: "" };
      }
      // SecurityError (e.g. file:// or sandboxed frame) or unsupported: fall back to download.
    }
  }

  if (format === "pdf") triggerBrowserDownloadBytes(defaultName, bytes, "application/pdf");
  else triggerBrowserDownload(defaultName, new TextDecoder().decode(bytes), "application/json");
  if (saveAs) setActiveFile({ name: defaultName, format });
  return { saved: true, location: defaultName };
}

export interface OpenOutcome {
  doc: DraftlineDocument;
  source: string;
  /** Native path when opened through the desktop dialog. */
  path: string | null;
}

export async function openProjectFileAtPath(path: string): Promise<OpenOutcome> {
  if (!isTauriRuntime()) {
    throw new Error("Reopening recent files by path requires the LUMINA desktop app.");
  }
  const raw = await tauriInvoke<unknown>("read_binary_file", { path });
  const doc = await openDocumentFromBytes(toUint8Array(raw), baseNameOf(path));
  return { doc, source: path, path };
}

export async function openProjectFile(): Promise<OpenOutcome | null> {
  if (isTauriRuntime()) {
    try {
      const path = await tauriInvoke<string | null>("pick_open_path");
      if (!path) return null;
      const raw = await tauriInvoke<unknown>("read_binary_file", { path });
      const doc = await openDocumentFromBytes(toUint8Array(raw), baseNameOf(path));
      return { doc, source: path, path };
    } catch (err) {
      // If the native dialog command is unavailable, fall through to the browser picker.
      if (err instanceof Error && /not found|unknown/i.test(err.message)) {
        // fall through
      } else {
        throw err;
      }
    }
  }

  const picked = await pickBrowserFileBytes(
    ".pdf,.lumina.json,.draftline.json,.json,.svg,.eps,.ai,application/pdf,application/postscript,application/json,image/svg+xml"
  );
  if (!picked) return null;
  const doc = await openDocumentFromBytes(picked.bytes, picked.name);
  return { doc, source: picked.name, path: null };
}

export async function exportArtworkFile(
  doc: DraftlineDocument,
  fileName?: string,
  format: ExportFormat = "pdf"
): Promise<{ exported: boolean; location: string; detail?: string }> {
  const defaultName = exportFileName(fileName ?? doc.name, format);

  if (format === "pdf") {
    const pdfBytes = exportDocumentToPdf(doc, { embedProject: false });
    triggerBrowserDownloadBytes(defaultName, pdfBytes, "application/pdf");
    return { exported: true, location: defaultName };
  }

  if (format === "eps") {
    const eps = exportDocumentToEps(doc);
    triggerBrowserDownload(defaultName, eps, "application/postscript");
    return { exported: true, location: defaultName };
  }

  if (format === "dxf") {
    const dxf = exportDocumentToDXF(doc);
    triggerBrowserDownload(defaultName, dxf, "application/dxf;charset=utf-8");
    return { exported: true, location: defaultName };
  }

  if (format === "png") {
    const { blob, spec } = await exportDocumentToPngBlob(doc, doc.artboard.dpi || 300);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return {
      exported: true,
      location: defaultName,
      detail: `${spec.widthPx} × ${spec.heightPx} px (${spec.effectiveDpi} DPI transparent)`
    };
  }

  return exportSvgFile(doc, fileName);
}

/** Export a flattened (raster JPEG) EPS at the chosen DPI. */
export async function exportFlattenedEpsFile(
  doc: DraftlineDocument,
  fileName: string | undefined,
  dpi: number
): Promise<{ exported: boolean; location: string; detail?: string }> {
  const defaultName = exportFileName(fileName ?? doc.name, "eps");
  const raster = await flattenDocumentToJpeg(doc, dpi, 0.92);
  const eps = exportFlattenedEps(doc, raster);
  triggerBrowserDownload(defaultName, eps, "application/postscript");
  return {
    exported: true,
    location: defaultName,
    detail: "flattened " + raster.widthPx + " × " + raster.heightPx + " px (" + raster.dpi + " DPI JPEG)"
  };
}

export async function exportSvgFile(
  doc: DraftlineDocument,
  fileName?: string
): Promise<{ exported: boolean; location: string }> {
  const svg = exportDocumentToSvg(doc);
  const defaultName = exportFileName(fileName ?? doc.name, "svg");

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const savedPath = await invoke<string>("export_svg_file", {
        defaultName,
        contents: svg
      });
      return { exported: true, location: savedPath };
    } catch {
      // Fall through to browser download
    }
  }

  triggerBrowserDownload(defaultName, svg, "image/svg+xml;charset=utf-8");
  return { exported: true, location: defaultName };
}

export async function importArtworkFile(): Promise<{ name: string; paths: VectorPath[] } | null> {
  const picked = await pickBrowserFileBytes(
    ".svg,.pdf,.eps,.ai,image/svg+xml,application/pdf,application/postscript"
  );
  if (!picked) return null;
  const paths = await importArtworkFromBytes(picked.bytes, picked.name);
  return { name: picked.name, paths };
}

export async function importSvgFile(): Promise<{ name: string; svgText: string } | null> {
  const picked = await pickBrowserFile(".svg,image/svg+xml");
  if (!picked) return null;
  return { name: picked.name, svgText: picked.content };
}
