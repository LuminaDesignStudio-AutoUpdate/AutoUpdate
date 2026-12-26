import { isTauriRuntime } from "./fileSession";

/**
 * Portable settings for the desktop build: mirrors selected localStorage keys into
 * a "LUMINA-Data" folder beside LUMINA.exe so swatches, workspace presets, dock layout,
 * tool rail width and the auto-recovery draft travel with the app on a USB drive.
 * In browser standalone mode every function here is a no-op.
 */

export const PORTABLE_STORAGE_KEYS: readonly string[] = [
  "lumina.swatchLibraries.v1",
  "draftline.customSwatches.v1",
  "draftline.workspace.v3",
  "draftline.panelLayout.v1",
  "lumina.toolrail.mode",
  "lumina-autosave-v1",
  "lumina.updateRepo.v1",
  "lumina:customArtboardDpi",
  "lumina:colorPickerMode",
  "lumina:twoFingerTapUndo",
  "lumina:comfortableUi",
  "lumina:tabletQuickBar",
  "lumina:recentFiles"
];

export interface PortableBackend {
  read: (key: string) => Promise<string | null>;
  write: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

export interface SimpleStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

async function tauriBackend(): Promise<PortableBackend> {
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    read: (key) => invoke<string | null>("read_portable_kv", { key }),
    write: async (key, value) => {
      await invoke<void>("write_portable_kv", { key, value });
    },
    remove: async (key) => {
      await invoke<void>("remove_portable_kv", { key });
    }
  };
}

/**
 * Hydrate localStorage from LUMINA-Data before the UI reads it.
 * - If LUMINA-Data has a key, it wins (the USB drive is the source of truth).
 * - If only localStorage has it (first run after upgrading), copy it into LUMINA-Data.
 */
export async function hydratePortableStorage(
  backend: PortableBackend,
  storage: SimpleStorage,
  keys: readonly string[] = PORTABLE_STORAGE_KEYS
): Promise<{ restored: string[]; migrated: string[] }> {
  const restored: string[] = [];
  const migrated: string[] = [];
  for (const key of keys) {
    try {
      const portable = await backend.read(key);
      if (portable !== null && portable !== undefined) {
        storage.setItem(key, portable);
        restored.push(key);
      } else {
        const local = storage.getItem(key);
        if (local !== null) {
          await backend.write(key, local);
          migrated.push(key);
        }
      }
    } catch {
      // Ignore individual key failures; the app still starts with localStorage.
    }
  }
  return { restored, migrated };
}

/** Mirror future writes/removals of portable keys to LUMINA-Data (async, best effort). */
export function installPortableMirror(
  backend: PortableBackend,
  storageObject: Storage,
  keys: readonly string[] = PORTABLE_STORAGE_KEYS
): () => void {
  const keySet = new Set(keys);
  const proto = Object.getPrototypeOf(storageObject) as Storage;
  const originalSet = proto.setItem;
  const originalRemove = proto.removeItem;
  const originalClear = proto.clear;

  proto.setItem = function (this: Storage, key: string, value: string) {
    originalSet.call(this, key, value);
    if (this === storageObject && keySet.has(String(key))) {
      void backend.write(String(key), String(value)).catch(() => undefined);
    }
  };
  proto.removeItem = function (this: Storage, key: string) {
    originalRemove.call(this, key);
    if (this === storageObject && keySet.has(String(key))) {
      void backend.remove(String(key)).catch(() => undefined);
    }
  };
  proto.clear = function (this: Storage) {
    originalClear.call(this);
    if (this === storageObject) {
      for (const key of keySet) void backend.remove(key).catch(() => undefined);
    }
  };

  return () => {
    proto.setItem = originalSet;
    proto.removeItem = originalRemove;
    proto.clear = originalClear;
  };
}

/** Startup entry point. Resolves quickly; never throws. */
export async function initPortableStorage(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const backend = await tauriBackend();
    await hydratePortableStorage(backend, window.localStorage);
    installPortableMirror(backend, window.localStorage);
  } catch {
    // Portable folder unavailable: continue with localStorage only.
  }
}
