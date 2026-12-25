import { clearLazyFonts, registerLazyFont } from "../core/textOutlines";
import { isTauriRuntime } from "./files";

export interface FolderFontEntry {
  name: string;
  fileName: string;
  path: string;
}

export interface LinkedFontsFolderResult {
  folderName: string;
  count: number;
  /** Fonts indexed from the linked folder (.ttf/.otf), lazy-loaded on first use. */
  fonts: FolderFontEntry[];
  /** True when the user cancelled the folder picker; the linked folder is unchanged. */
  cancelled?: boolean;
}

interface FsFileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}

interface FsDirectoryHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterableIterator<FsFileHandle | FsDirectoryHandle>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      id?: string;
      mode?: "read" | "readwrite";
    }) => Promise<FsDirectoryHandle>;
  }
}

function isFontFilename(name: string): boolean {
  return /\.(ttf|otf)$/i.test(name);
}

function formatFontLabel(fileName: string): string {
  return fileName
    .replace(/\.(ttf|otf)$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
}

function folderFontId(key: string): string {
  return "folder-" + key.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** Scan the active Tauri fonts folder (custom linked folder or default) and register lazily. */
async function scanTauriFontsFolder(invoke: InvokeFn): Promise<LinkedFontsFolderResult> {
  const dir = await invoke<string>("get_fonts_dir");
  const entries = await invoke<FolderFontEntry[]>("list_folder_fonts");
  clearLazyFonts();
  for (const entry of entries) {
    registerLazyFont({
      id: folderFontId(entry.fileName),
      label: entry.name || formatFontLabel(entry.fileName),
      loader: async () => {
        const bytes = await invoke<number[]>("read_font_file", { path: entry.path });
        return Uint8Array.from(bytes).buffer;
      }
    });
  }
  return { folderName: dir, count: entries.length, fonts: entries };
}

/**
 * Scan the active Fonts folder in the Tauri desktop app (the persisted custom folder from
 * LUMINA-Data/fonts-folder.json, or Documents/Draftline/Fonts) — filenames only, lazy byte
 * loading — and subscribe to live "fonts-folder-changed" events from the Rust notify watcher.
 */
export async function initTauriFontFolder(
  onChanged: (info: { dir: string; count: number }) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};

  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");

  const scan = async () => {
    // Re-read the active folder each scan so a newly linked folder is reported correctly.
    const dir = await invoke<string>("get_fonts_dir").catch(() => "Documents/Draftline/Fonts");
    const res = await scanTauriFontsFolder(invoke as InvokeFn);
    onChanged({ dir: res.folderName || dir, count: res.count });
  };

  await scan();
  const unlisten = await listen("fonts-folder-changed", () => {
    void scan();
  });
  return () => {
    unlisten();
  };
}

/**
 * Link a Fonts folder.
 * - Tauri desktop app: opens the native Windows folder picker (pick_fonts_folder). The chosen
 *   folder is persisted by Rust in LUMINA-Data/fonts-folder.json and watched for changes.
 *   Cancelling returns { cancelled: true } with the current folder unchanged.
 * - Browser / standalone HTML: prompt the user once per session via the File System
 *   Access API to pick a local Fonts folder, then index .ttf/.otf handles lazily without
 *   eagerly reading their bytes into RAM. Cancelling returns null.
 */
export async function linkBrowserFontsFolder(): Promise<LinkedFontsFolderResult | null> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const picked = await invoke<string | null>("pick_fonts_folder");
    const scanned = await scanTauriFontsFolder(invoke as InvokeFn);
    if (picked === null || picked === undefined) {
      return { ...scanned, cancelled: true };
    }
    return { ...scanned, folderName: picked };
  }

  if (typeof window === "undefined" || typeof window.showDirectoryPicker !== "function") {
    throw new Error("Folder linking requires Chrome/Edge or the LUMINA desktop app.");
  }

  let dirHandle: FsDirectoryHandle;
  try {
    dirHandle = await window.showDirectoryPicker({ id: "draftline-fonts", mode: "read" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    throw err;
  }

  const found: FsFileHandle[] = [];
  for await (const entry of dirHandle.values()) {
    if (entry.kind === "file" && isFontFilename(entry.name)) {
      found.push(entry);
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  clearLazyFonts();
  const fonts: FolderFontEntry[] = [];
  for (const fileHandle of found) {
    registerLazyFont({
      id: folderFontId(fileHandle.name),
      label: formatFontLabel(fileHandle.name),
      loader: async () => {
        const file = await fileHandle.getFile();
        return file.arrayBuffer();
      }
    });
    fonts.push({
      name: formatFontLabel(fileHandle.name),
      fileName: fileHandle.name,
      path: fileHandle.name
    });
  }

  return { folderName: dirHandle.name, count: found.length, fonts };
}
