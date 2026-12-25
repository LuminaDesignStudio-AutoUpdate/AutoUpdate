import { afterEach, describe, expect, it, vi } from "vitest";
import { getAllFontFamilies } from "../src/core/textOutlines";
import { initTauriFontFolder, linkBrowserFontsFolder } from "../src/bridge/fonts";

type G = Record<string, unknown>;
const g = globalThis as G;
const prevWindow = g.window;

afterEach(() => {
  if (prevWindow === undefined) delete g.window;
  else g.window = prevWindow;
  vi.restoreAllMocks();
});

function folderFontIds(): string[] {
  return getAllFontFamilies()
    .filter((f) => f.id.startsWith("folder-"))
    .map((f) => f.id)
    .sort();
}

function installTauri(opts: {
  picked: string | null;
  dir: string;
  entries: { name: string; fileName: string; path: string }[];
}) {
  const calls: string[] = [];
  const listeners: Record<string, () => void> = {};
  const invoke = vi.fn(async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "pick_fonts_folder") return opts.picked;
    if (cmd === "get_fonts_dir") return opts.dir;
    if (cmd === "list_folder_fonts") return opts.entries;
    if (cmd === "read_font_file") return [0, 1, 0, 0];
    throw new Error("unexpected command " + cmd);
  });
  g.window = {
    __TAURI_INTERNALS__: {
      invoke,
      transformCallback: () => 1,
      unregisterCallback: () => {}
    },
    // Tauri event plugin uses internals; provide listen via module mock below if needed.
    __listeners: listeners
  };
  return { calls, invoke };
}

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {})
}));

describe("Link Font Folder — Tauri desktop picker", () => {
  it("opens the native picker, rescans the chosen folder, and returns its fonts", async () => {
    const { calls } = installTauri({
      picked: "D:\\My Fonts",
      dir: "D:\\My Fonts",
      entries: [
        { name: "Brand Sans", fileName: "BrandSans.ttf", path: "D:\\My Fonts\\BrandSans.ttf" },
        { name: "Logo Serif", fileName: "LogoSerif.otf", path: "D:\\My Fonts\\LogoSerif.otf" }
      ]
    });
    const res = await linkBrowserFontsFolder();
    expect(calls[0]).toBe("pick_fonts_folder");
    expect(res).not.toBeNull();
    expect(res!.cancelled).toBeFalsy();
    expect(res!.folderName).toBe("D:\\My Fonts");
    expect(res!.count).toBe(2);
    expect(res!.fonts.map((f) => f.fileName)).toEqual(["BrandSans.ttf", "LogoSerif.otf"]);
    expect(folderFontIds()).toEqual(["folder-brandsans-ttf", "folder-logoserif-otf"]);
  });

  it("returns a cancelled status without throwing when the picker is cancelled", async () => {
    installTauri({
      picked: null,
      dir: "C:\\Users\\Kory\\Documents\\Draftline\\Fonts",
      entries: [{ name: "Kept", fileName: "Kept.ttf", path: "C:\\Fonts\\Kept.ttf" }]
    });
    const res = await linkBrowserFontsFolder();
    expect(res).not.toBeNull();
    expect(res!.cancelled).toBe(true);
    expect(res!.folderName).toBe("C:\\Users\\Kory\\Documents\\Draftline\\Fonts");
    expect(res!.count).toBe(1);
  });

  it("reports an empty chosen folder with zero fonts", async () => {
    installTauri({ picked: "E:\\Empty", dir: "E:\\Empty", entries: [] });
    const res = await linkBrowserFontsFolder();
    expect(res!.cancelled).toBeFalsy();
    expect(res!.folderName).toBe("E:\\Empty");
    expect(res!.count).toBe(0);
    expect(res!.fonts).toEqual([]);
    expect(folderFontIds()).toEqual([]);
  });

  it("startup scan loads from the persisted active folder reported by get_fonts_dir", async () => {
    const { calls } = installTauri({
      picked: null,
      dir: "D:\\Persisted Fonts",
      entries: [{ name: "Saved", fileName: "Saved.otf", path: "D:\\Persisted Fonts\\Saved.otf" }]
    });
    const seen: { dir: string; count: number }[] = [];
    const stop = await initTauriFontFolder((info) => seen.push(info));
    stop();
    expect(calls).not.toContain("pick_fonts_folder");
    expect(seen).toEqual([{ dir: "D:\\Persisted Fonts", count: 1 }]);
    expect(folderFontIds()).toEqual(["folder-saved-otf"]);
  });
});

describe("Link Font Folder — browser showDirectoryPicker", () => {
  function installBrowser(picker: () => Promise<unknown>) {
    g.window = { showDirectoryPicker: picker };
  }

  it("still links a folder picked with showDirectoryPicker", async () => {
    const files = [
      { kind: "file", name: "WebFont.ttf", getFile: async () => new Blob([]) },
      { kind: "file", name: "notes.txt", getFile: async () => new Blob([]) },
      { kind: "file", name: "Display.OTF", getFile: async () => new Blob([]) }
    ];
    installBrowser(async () => ({
      kind: "directory",
      name: "BrowserFonts",
      values: async function* () {
        for (const f of files) yield f;
      }
    }));
    const res = await linkBrowserFontsFolder();
    expect(res).not.toBeNull();
    expect(res!.folderName).toBe("BrowserFonts");
    expect(res!.count).toBe(2);
    expect(folderFontIds()).toEqual(["folder-display-otf", "folder-webfont-ttf"]);
  });

  it("returns null when the browser picker is cancelled", async () => {
    installBrowser(async () => {
      throw new DOMException("The user aborted a request.", "AbortError");
    });
    await expect(linkBrowserFontsFolder()).resolves.toBeNull();
  });
});
