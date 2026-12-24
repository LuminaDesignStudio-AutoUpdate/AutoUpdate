import { clearLazyFonts, registerLazyFont } from "../core/textOutlines";
import { isTauriRuntime } from "./files";

export interface FolderFontEntry {
  name: string;
  fileName: string;
  path: string;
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

/**
 * Scan Documents/Draftline/Fonts in the Tauri desktop app (filenames only, lazy byte loading)
 * and subscribe to live "fonts-folder-changed" events from the Rust notify watcher.
 */
export async function initTauriFontFolder(
  onChanged: (info: { dir: string; count: number }) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};

  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");

  const dir = await invoke<string>("get_fonts_dir").catch(() => "Documents/Draftline/Fonts");

  const scan = async () => {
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
    onChanged({ dir, count: entries.length });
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
 * Browser / standalone HTML fallback: prompt the user once per session via the File System
 * Access API to pick a local Fonts folder, then index .ttf/.otf handles lazily without
 * eagerly reading their bytes into RAM.
 */
export async function linkBrowserFontsFolder(): Promise<{
  folderName: string;
  count: number;
} | null> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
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
    return { folderName: dir, count: entries.length };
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
  for (const fileHandle of found) {
    registerLazyFont({
      id: folderFontId(fileHandle.name),
      label: formatFontLabel(fileHandle.name),
      loader: async () => {
        const file = await fileHandle.getFile();
        return file.arrayBuffer();
      }
    });
  }

  return { folderName: dirHandle.name, count: found.length };
}
