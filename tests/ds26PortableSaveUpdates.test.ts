import { describe, expect, it, beforeEach } from "vitest";
import {
  clearActiveFile,
  getActiveFile,
  planSaveAction,
  rememberOpenedFile,
  saveFormatFromName,
  setActiveFile,
  baseNameOf,
  type BrowserFileHandle
} from "../src/bridge/fileSession";
import {
  compareSemVer,
  evaluateRelease,
  isNewerVersion,
  latestReleaseApiUrl,
  normalizeRepoSlug,
  parseGitHubRelease,
  parseSemVer,
  checkForUpdates
} from "../src/core/updates";
import {
  hydratePortableStorage,
  PORTABLE_STORAGE_KEYS,
  type PortableBackend,
  type SimpleStorage
} from "../src/bridge/portableStorage";

function memStorage(init: Record<string, string> = {}): SimpleStorage & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    }
  };
}

function memBackend(init: Record<string, string> = {}): PortableBackend & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    read: async (k) => (k in data ? data[k] : null),
    write: async (k, v) => {
      data[k] = v;
    },
    remove: async (k) => {
      delete data[k];
    }
  };
}

describe("DS-26 active file + in-place save planning", () => {
  beforeEach(() => clearActiveFile());

  it("starts with no active file and clears on New Document", () => {
    expect(getActiveFile().path).toBeNull();
    setActiveFile({ path: "D:\\Art\\logo.pdf" });
    expect(getActiveFile().path).toBe("D:\\Art\\logo.pdf");
    expect(getActiveFile().name).toBe("logo.pdf");
    expect(getActiveFile().format).toBe("pdf");
    clearActiveFile();
    expect(getActiveFile()).toEqual({ path: null, handle: null, name: null, format: "pdf" });
  });

  it("detects save formats and base names", () => {
    expect(saveFormatFromName("C:\\x\\Logo.PDF")).toBe("pdf");
    expect(saveFormatFromName("/home/k/logo.lumina.json")).toBe("lumina.json");
    expect(saveFormatFromName("art.svg")).toBeNull();
    expect(baseNameOf("E:\\USB\\shirt.lumina.json")).toBe("shirt.lumina.json");
  });

  it("remembers opened .pdf/.lumina.json native files, clears for svg/eps", () => {
    rememberOpenedFile("E:\\Work\\badge.lumina.json", true);
    expect(getActiveFile().path).toBe("E:\\Work\\badge.lumina.json");
    expect(getActiveFile().format).toBe("lumina.json");
    rememberOpenedFile("E:\\Work\\clip.svg", true);
    expect(getActiveFile().path).toBeNull();
    // Browser open has no path, so it never enables native overwrite
    rememberOpenedFile("badge.pdf", false);
    expect(getActiveFile().path).toBeNull();
    expect(getActiveFile().name).toBe("badge.pdf");
  });

  it("Ctrl+S in Tauri overwrites when an active path exists", () => {
    expect(
      planSaveAction({ saveAs: false, tauri: true, activePath: "C:\\a.pdf", hasBrowserHandle: false, browserPickerAvailable: false })
    ).toBe("native-overwrite");
  });

  it("Ctrl+S in Tauri asks for a location when nothing is active", () => {
    expect(
      planSaveAction({ saveAs: false, tauri: true, activePath: null, hasBrowserHandle: false, browserPickerAvailable: false })
    ).toBe("native-dialog");
  });

  it("Save As always prompts, even with an active file", () => {
    expect(
      planSaveAction({ saveAs: true, tauri: true, activePath: "C:\\a.pdf", hasBrowserHandle: false, browserPickerAvailable: false })
    ).toBe("native-dialog");
    const handle = { name: "a.pdf" } as unknown as BrowserFileHandle;
    setActiveFile({ handle });
    expect(
      planSaveAction({ saveAs: true, tauri: false, activePath: null, hasBrowserHandle: true, browserPickerAvailable: true })
    ).toBe("browser-dialog");
  });

  it("browser Save reuses a handle only when the picker is available", () => {
    expect(
      planSaveAction({ saveAs: false, tauri: false, activePath: null, hasBrowserHandle: true, browserPickerAvailable: true })
    ).toBe("browser-overwrite");
    expect(
      planSaveAction({ saveAs: false, tauri: false, activePath: null, hasBrowserHandle: true, browserPickerAvailable: false })
    ).toBe("browser-dialog");
    expect(
      planSaveAction({ saveAs: false, tauri: false, activePath: null, hasBrowserHandle: false, browserPickerAvailable: true })
    ).toBe("browser-dialog");
  });
});

describe("DS-26 portable LUMINA-Data hydration", () => {
  it("includes swatches, workspace, tool rail, recovery and update repo keys", () => {
    for (const k of [
      "lumina.swatchLibraries.v1",
      "draftline.workspace.v3",
      "lumina.toolrail.mode",
      "lumina-autosave-v1",
      "lumina.updateRepo.v1"
    ]) {
      expect(PORTABLE_STORAGE_KEYS).toContain(k);
    }
  });

  it("restores portable values into localStorage (USB drive wins)", async () => {
    const backend = memBackend({ "lumina.swatchLibraries.v1": "{\"from\":\"usb\"}" });
    const storage = memStorage({ "lumina.swatchLibraries.v1": "{\"from\":\"pc\"}" });
    const res = await hydratePortableStorage(backend, storage);
    expect(storage.data["lumina.swatchLibraries.v1"]).toBe("{\"from\":\"usb\"}");
    expect(res.restored).toEqual(["lumina.swatchLibraries.v1"]);
  });

  it("migrates existing localStorage values into an empty LUMINA-Data", async () => {
    const backend = memBackend();
    const storage = memStorage({ "draftline.workspace.v3": "{\"layout\":1}", "lumina.toolrail.mode": "slim" });
    const res = await hydratePortableStorage(backend, storage);
    expect(backend.data["draftline.workspace.v3"]).toBe("{\"layout\":1}");
    expect(backend.data["lumina.toolrail.mode"]).toBe("slim");
    expect(res.migrated.sort()).toEqual(["draftline.workspace.v3", "lumina.toolrail.mode"]);
  });

  it("keeps going when one key fails to read", async () => {
    const backend = memBackend({ "lumina.toolrail.mode": "slim" });
    backend.read = async (k) => {
      if (k === "lumina-autosave-v1") throw new Error("io");
      return k in backend.data ? backend.data[k] : null;
    };
    const storage = memStorage();
    await hydratePortableStorage(backend, storage);
    expect(storage.data["lumina.toolrail.mode"]).toBe("slim");
  });
});

describe("DS-26 update check helpers", () => {
  it("parses semver with optional v prefix", () => {
    expect(parseSemVer("v1.2.3")).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
    expect(parseSemVer("0.1")).toEqual({ major: 0, minor: 1, patch: 0, prerelease: [] });
    expect(parseSemVer("1.0.0-beta.2")?.prerelease).toEqual(["beta", "2"]);
    expect(parseSemVer("latest")).toBeNull();
  });

  it("compares versions", () => {
    expect(compareSemVer("v1.0.1", "1.0.0")).toBe(1);
    expect(compareSemVer("1.0.0", "v1.0.0")).toBe(0);
    expect(compareSemVer("0.9.9", "1.0.0")).toBe(-1);
    expect(compareSemVer("1.10.0", "1.9.0")).toBe(1);
    expect(compareSemVer("1.0.0-beta", "1.0.0")).toBe(-1);
    expect(isNewerVersion("v0.2.0", "0.1.0")).toBe(true);
    expect(isNewerVersion("0.1.0", "0.1.0")).toBe(false);
  });

  it("normalizes repo slugs", () => {
    expect(normalizeRepoSlug("kory/lumina")).toBe("kory/lumina");
    expect(normalizeRepoSlug(" https://github.com/kory/lumina/ ")).toBe("kory/lumina");
    expect(normalizeRepoSlug("kory/lumina.git")).toBe("kory/lumina");
    expect(normalizeRepoSlug("not a repo")).toBeNull();
    expect(normalizeRepoSlug("")).toBeNull();
    expect(latestReleaseApiUrl("kory/lumina")).toBe("https://api.github.com/repos/kory/lumina/releases/latest");
  });

  it("parses a GitHub latest release and prefers LUMINA.exe asset", () => {
    const rel = parseGitHubRelease({
      tag_name: "v0.3.0",
      html_url: "https://github.com/kory/lumina/releases/tag/v0.3.0",
      published_at: "2026-12-24T00:00:00Z",
      body: "notes",
      assets: [
        { name: "LUMINA-Windows-Portable.zip", browser_download_url: "https://example.com/zip" },
        { name: "LUMINA.exe", browser_download_url: "https://example.com/exe" }
      ]
    });
    expect(rel?.version).toBe("0.3.0");
    expect(rel?.downloadUrl).toBe("https://example.com/exe");
    expect(rel?.downloadName).toBe("LUMINA.exe");
    expect(parseGitHubRelease({ tag_name: "nightly" })).toBeNull();
    expect(parseGitHubRelease(null)).toBeNull();
  });

  it("falls back to the portable zip asset", () => {
    const rel = parseGitHubRelease({
      tag_name: "v0.3.0",
      assets: [{ name: "LUMINA-Windows-Portable.zip", browser_download_url: "https://example.com/zip" }]
    });
    expect(rel?.downloadName).toBe("LUMINA-Windows-Portable.zip");
  });

  it("evaluates update availability", () => {
    const rel = parseGitHubRelease({ tag_name: "v0.2.0", html_url: "x", assets: [] })!;
    expect(evaluateRelease("0.1.0", rel).status).toBe("update-available");
    expect(evaluateRelease("0.2.0", rel).status).toBe("up-to-date");
    expect(evaluateRelease("0.3.0", rel).status).toBe("up-to-date");
  });

  it("checkForUpdates only calls fetch when invoked, and reports errors", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ tag_name: "v9.0.0", html_url: "u", assets: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(calls).toBe(0);
    const res = await checkForUpdates("0.1.0", "kory/lumina", fakeFetch);
    expect(calls).toBe(1);
    expect(res.status).toBe("update-available");
    const bad = await checkForUpdates("0.1.0", "", fakeFetch);
    expect(bad.status).toBe("error");
    expect(calls).toBe(1);
  });
});
