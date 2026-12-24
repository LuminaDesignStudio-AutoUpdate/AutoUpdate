import type { SaveFormat } from "../core/filename";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: { description?: string; accept: Record<string, string[]> }[];
    }) => Promise<FileSystemFileHandle>;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

/** Minimal shape of the File System Access API handle we rely on. */
export interface BrowserFileHandle {
  readonly name: string;
  createWritable: () => Promise<{
    write: (data: BufferSource | Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
  queryPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
}

export interface ActiveFileState {
  /** Full native path (Tauri desktop build). Null in browser mode or when never saved. */
  path: string | null;
  /** Browser File System Access handle (standalone lumina.html, when supported). */
  handle: BrowserFileHandle | null;
  /** Display name of the active file (e.g. "logo.pdf"). */
  name: string | null;
  /** Format the active file is saved in. */
  format: SaveFormat;
}

let active: ActiveFileState = { path: null, handle: null, name: null, format: "pdf" };
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

export function getActiveFile(): ActiveFileState {
  return active;
}

export function subscribeActiveFile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function baseNameOf(pathOrName: string): string {
  return String(pathOrName ?? "").split(/[\\/]/).pop() ?? "";
}

/** Detect the save format from a file name/path. Returns null for non-savable types (svg/eps/ai). */
export function saveFormatFromName(pathOrName: string): SaveFormat | null {
  const lower = baseNameOf(pathOrName).toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".json")) return "lumina.json";
  return null;
}

export function setActiveFile(next: {
  path?: string | null;
  handle?: BrowserFileHandle | null;
  name?: string | null;
  format?: SaveFormat;
}): void {
  const path = next.path ?? null;
  const handle = next.handle ?? null;
  const name = next.name ?? (path ? baseNameOf(path) : handle ? handle.name : null);
  const format = next.format ?? (name ? saveFormatFromName(name) : null) ?? "pdf";
  active = { path, handle, name, format };
  notify();
}

/** Forget the active file (New Document). */
export function clearActiveFile(): void {
  active = { path: null, handle: null, name: null, format: "pdf" };
  notify();
}

/**
 * Called after Open. Remembers the opened native file only when it is a savable
 * LUMINA format (.pdf / .lumina.json); otherwise clears it so the next Ctrl+S asks where to save.
 */
export function rememberOpenedFile(pathOrName: string | null, nativePath: boolean): void {
  const format = pathOrName ? saveFormatFromName(pathOrName) : null;
  if (!pathOrName || !format) {
    clearActiveFile();
    return;
  }
  if (nativePath) setActiveFile({ path: pathOrName, name: baseNameOf(pathOrName), format });
  else setActiveFile({ name: baseNameOf(pathOrName), format });
}

export type SavePlan =
  | "native-overwrite"
  | "native-dialog"
  | "browser-overwrite"
  | "browser-dialog";

/**
 * Decide what Save / Save As should do.
 * - Save As always asks for a new location.
 * - Save overwrites the remembered file when there is one, otherwise asks.
 */
export function planSaveAction(input: {
  saveAs: boolean;
  tauri: boolean;
  activePath: string | null;
  hasBrowserHandle: boolean;
  browserPickerAvailable: boolean;
}): SavePlan {
  if (input.tauri) {
    if (!input.saveAs && input.activePath) return "native-overwrite";
    return "native-dialog";
  }
  if (!input.saveAs && input.hasBrowserHandle && input.browserPickerAvailable) {
    return "browser-overwrite";
  }
  return "browser-dialog";
}

/** True when the browser exposes showSaveFilePicker and it can work (not blocked on file://). */
export function browserPickerAvailable(): boolean {
  if (typeof window === "undefined" || typeof window.showSaveFilePicker !== "function") return false;
  try {
    if (window.location?.protocol === "file:") return false;
  } catch {
    // ignore
  }
  return true;
}
