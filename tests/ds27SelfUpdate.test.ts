import { describe, expect, it } from "vitest";
import {
  canSelfUpdate,
  checkForUpdates,
  DEFAULT_UPDATE_REPO,
  isCustomUpdateRepo,
  loadSavedUpdateRepo,
  resetSavedUpdateRepo,
  saveUpdateRepo,
  UPDATE_REPO_STORAGE_KEY,
  evaluateRelease,
  fetchExpectedSha256,
  formatDownloadProgress,
  needsUnsavedConfirmation,
  parseGitHubRelease,
  parseSha256ForFile,
  parseSemVer,
  compareSemVer,
  githubRateLimitMessage,
  startupUpdateNotice,
  type UpdateCheckResult
} from "../src/core/updates";

const HASH_A = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const HASH_B = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function release(assets: { name: string; browser_download_url: string }[], tag = "v0.2.0") {
  return parseGitHubRelease({ tag_name: tag, html_url: "https://github.com/kory/lumina/releases/tag/" + tag, assets })!;
}

describe("DS-27 release checksum + exe asset detection", () => {
  it("detects LUMINA.exe and a LUMINA.exe.sha256 checksum asset", () => {
    const rel = release([
      { name: "LUMINA-Windows-Portable.zip", browser_download_url: "https://example.com/zip" },
      { name: "LUMINA.exe", browser_download_url: "https://example.com/exe" },
      { name: "LUMINA.exe.sha256", browser_download_url: "https://example.com/exe.sha256" }
    ]);
    expect(rel.isExeAsset).toBe(true);
    expect(rel.downloadUrl).toBe("https://example.com/exe");
    expect(rel.checksumUrl).toBe("https://example.com/exe.sha256");
    expect(rel.checksumName).toBe("LUMINA.exe.sha256");
  });

  it("detects SHA256SUMS.txt and checksums.txt, preferring LUMINA.exe.sha256", () => {
    const sums = release([
      { name: "LUMINA.exe", browser_download_url: "https://example.com/exe" },
      { name: "SHA256SUMS.txt", browser_download_url: "https://example.com/sums" }
    ]);
    expect(sums.checksumUrl).toBe("https://example.com/sums");
    const checks = release([
      { name: "LUMINA.exe", browser_download_url: "https://example.com/exe" },
      { name: "checksums.txt", browser_download_url: "https://example.com/checks" }
    ]);
    expect(checks.checksumName).toBe("checksums.txt");
    const both = release([
      { name: "SHA256SUMS.txt", browser_download_url: "https://example.com/sums" },
      { name: "lumina.exe.sha256", browser_download_url: "https://example.com/exe.sha256" },
      { name: "LUMINA.exe", browser_download_url: "https://example.com/exe" }
    ]);
    expect(both.checksumUrl).toBe("https://example.com/exe.sha256");
  });

  it("reports no checksum and non-exe assets correctly", () => {
    const rel = release([{ name: "LUMINA.exe", browser_download_url: "https://example.com/exe" }]);
    expect(rel.checksumUrl).toBeNull();
    expect(rel.checksumName).toBeNull();
    const zipOnly = release([{ name: "LUMINA-Windows-Portable.zip", browser_download_url: "https://example.com/zip" }]);
    expect(zipOnly.isExeAsset).toBe(false);
    const none = release([]);
    expect(none.isExeAsset).toBe(false);
    expect(none.downloadUrl).toBeNull();
  });
});

describe("DS-27 parseSha256ForFile", () => {
  it("parses sha256sum text format (two spaces)", () => {
    expect(parseSha256ForFile(HASH_B + "  other.zip\n" + HASH_A + "  LUMINA.exe\n", "LUMINA.exe")).toBe(HASH_A);
  });

  it("parses binary-mode '*' format and paths, case-insensitively", () => {
    expect(parseSha256ForFile(HASH_A.toUpperCase() + " *LUMINA.exe", "lumina.exe")).toBe(HASH_A);
    expect(parseSha256ForFile(HASH_A + "  ./release/LUMINA.exe\r\n", "LUMINA.exe")).toBe(HASH_A);
  });

  it("parses a single-hash .sha256 file", () => {
    expect(parseSha256ForFile(HASH_A + "\n", "LUMINA.exe")).toBe(HASH_A);
    expect(parseSha256ForFile("\uFEFF" + HASH_A.toUpperCase(), "LUMINA.exe")).toBe(HASH_A);
  });

  it("parses BSD-style checksum lines", () => {
    expect(parseSha256ForFile("SHA256 (LUMINA.exe) = " + HASH_A, "LUMINA.exe")).toBe(HASH_A);
  });

  it("returns null when the file is not listed or the text is invalid", () => {
    expect(parseSha256ForFile(HASH_B + "  other.zip\n", "LUMINA.exe")).toBeNull();
    expect(parseSha256ForFile("not a checksum", "LUMINA.exe")).toBeNull();
    expect(parseSha256ForFile("", "LUMINA.exe")).toBeNull();
    expect(parseSha256ForFile(HASH_A.slice(0, 63), "LUMINA.exe")).toBeNull();
  });
});

describe("DS-27 fetchExpectedSha256", () => {
  it("does not fetch when the release has no checksum asset", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      return new Response("", { status: 200 });
    }) as unknown as typeof fetch;
    expect(await fetchExpectedSha256(null, "LUMINA.exe", f)).toEqual({ ok: true, sha256: null });
    expect(calls).toBe(0);
  });

  it("downloads and parses the checksum", async () => {
    const f = (async () => new Response(HASH_A + "  LUMINA.exe\n", { status: 200 })) as unknown as typeof fetch;
    expect(await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", f)).toEqual({ ok: true, sha256: HASH_A });
  });

  it("reports HTTP errors, missing entries and network failures", async () => {
    const notFound = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    expect((await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", notFound)).ok).toBe(false);
    const missing = (async () => new Response(HASH_B + "  other.zip\n", { status: 200 })) as unknown as typeof fetch;
    const res = await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", missing);
    expect(res.ok).toBe(false);
    const offline = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    expect((await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", offline)).ok).toBe(false);
  });
});

describe("DS-30 fetchExpectedSha256 via Rust checksum fetcher (fetchTextImpl)", () => {
  const noFetch = (async () => {
    throw new Error("WebView fetch must not be used when fetchTextImpl is provided");
  }) as unknown as typeof fetch;

  it("parses valid sha256sum text returned by the Rust backend", async () => {
    const urls: string[] = [];
    const rust = async (url: string) => {
      urls.push(url);
      return HASH_B + "  other.zip\n" + HASH_A + "  LUMINA.exe\n";
    };
    expect(await fetchExpectedSha256("https://example.com/LUMINA.exe.sha256", "LUMINA.exe", noFetch, rust)).toEqual({
      ok: true,
      sha256: HASH_A
    });
    expect(urls).toEqual(["https://example.com/LUMINA.exe.sha256"]);
  });

  it("parses a bare-hash LUMINA.exe.sha256 file", async () => {
    const rust = async () => HASH_A + "\n";
    expect(await fetchExpectedSha256("https://example.com/LUMINA.exe.sha256", "LUMINA.exe", noFetch, rust)).toEqual({
      ok: true,
      sha256: HASH_A
    });
  });

  it("reports when the checksum file does not list the file name", async () => {
    const rust = async () => HASH_B + "  other.zip\n";
    expect(await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", noFetch, rust)).toEqual({
      ok: false,
      message: "The published checksum file does not list LUMINA.exe."
    });
  });

  it("preserves the exact Rust error string (Tauri rejects with a string)", async () => {
    const rust404 = async () => {
      throw "Could not download the published checksum (HTTP 404).";
    };
    expect(await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", noFetch, rust404)).toEqual({
      ok: false,
      message: "Could not download the published checksum (HTTP 404)."
    });
    const rustErr = async () => {
      throw new Error("Could not read the published checksum file.");
    };
    expect(await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", noFetch, rustErr)).toEqual({
      ok: false,
      message: "Could not read the published checksum file."
    });
  });

  it("falls back to the connection message when the error has no message", async () => {
    for (const thrown of ["", "   ", {}, new Error("")]) {
      const rust = async () => {
        throw thrown;
      };
      expect(await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", noFetch, rust)).toEqual({
        ok: false,
        message: "Could not download the published checksum. Check your internet connection."
      });
    }
  });

  it("does not call the Rust fetcher when the release has no checksum asset", async () => {
    let calls = 0;
    const rust = async () => {
      calls++;
      return HASH_A;
    };
    expect(await fetchExpectedSha256(null, "LUMINA.exe", noFetch, rust)).toEqual({ ok: true, sha256: null });
    expect(calls).toBe(0);
  });
});

describe("DS-27 self-update modal / guard logic", () => {
  const exeRelease = release([
    { name: "LUMINA.exe", browser_download_url: "https://example.com/exe" },
    { name: "LUMINA.exe.sha256", browser_download_url: "https://example.com/sha" }
  ]);
  const available: UpdateCheckResult = evaluateRelease("0.1.0", exeRelease);

  it("offers Update & Restart only in Tauri when a newer LUMINA.exe asset exists", () => {
    expect(available.status).toBe("update-available");
    expect(canSelfUpdate(available, true)).toBe(true);
    expect(canSelfUpdate(available, false)).toBe(false);
    expect(canSelfUpdate(evaluateRelease("0.2.0", exeRelease), true)).toBe(false);
    expect(canSelfUpdate(null, true)).toBe(false);
    const zipRelease = release([{ name: "LUMINA-Windows-Portable.zip", browser_download_url: "https://example.com/zip" }]);
    expect(canSelfUpdate(evaluateRelease("0.1.0", zipRelease), true)).toBe(false);
    expect(canSelfUpdate({ status: "error", message: "x" }, true)).toBe(false);
  });

  it("asks about unsaved changes only when the canvas is dirty", () => {
    expect(needsUnsavedConfirmation(true)).toBe(true);
    expect(needsUnsavedConfirmation(false)).toBe(false);
    expect(needsUnsavedConfirmation(undefined)).toBe(false);
  });

  it("formats download progress", () => {
    expect(formatDownloadProgress("0.2.0", 42.4)).toBe("Downloading v0.2.0\u2026 42%");
    expect(formatDownloadProgress("0.2.0", null)).toBe("Downloading v0.2.0\u2026");
    expect(formatDownloadProgress("0.2.0", 140)).toBe("Downloading v0.2.0\u2026 100%");
  });

  it("builds startup notices for update and rollback", () => {
    expect(startupUpdateNotice({ status: "updated", fromVersion: "0.1.0", toVersion: "0.2.0" })).toEqual({
      kind: "success",
      text: "Updated to v0.2.0"
    });
    expect(
      startupUpdateNotice({ status: "rolled-back", fromVersion: "0.1.0", toVersion: "0.2.0", reason: "exited" })
    ).toEqual({
      kind: "warning",
      text: "Update to v0.2.0 failed to start \u2014 rolled back to v0.1.0."
    });
    expect(startupUpdateNotice({ status: "none" })).toBeNull();
    expect(startupUpdateNotice(null)).toBeNull();
  });
});

describe("Preconfigured default update source (LuminaDesignStudio-AutoUpdate/AutoUpdate)", () => {
  function mockLocalStorage(): { store: Map<string, string>; cleanup: () => void } {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const fakeStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      }
    };
    (globalThis as Record<string, unknown>).window = { localStorage: fakeStorage };
    return {
      store,
      cleanup: () => {
        if (prevWindow === undefined) {
          delete (globalThis as Record<string, unknown>).window;
        } else {
          (globalThis as Record<string, unknown>).window = prevWindow;
        }
      }
    };
  }

  it("fresh launch returns LuminaDesignStudio-AutoUpdate/AutoUpdate without touching network", () => {
    const { cleanup } = mockLocalStorage();
    try {
      expect(DEFAULT_UPDATE_REPO).toBe("LuminaDesignStudio-AutoUpdate/AutoUpdate");
      expect(loadSavedUpdateRepo()).toBe("LuminaDesignStudio-AutoUpdate/AutoUpdate");
      expect(isCustomUpdateRepo(loadSavedUpdateRepo())).toBe(false);
    } finally {
      cleanup();
    }
  });

  it("persists custom overrides and resets cleanly to default", () => {
    const { store, cleanup } = mockLocalStorage();
    try {
      saveUpdateRepo("other-org/custom-lumina");
      expect(store.get(UPDATE_REPO_STORAGE_KEY)).toBe("other-org/custom-lumina");
      expect(loadSavedUpdateRepo()).toBe("other-org/custom-lumina");
      expect(isCustomUpdateRepo("other-org/custom-lumina")).toBe(true);

      // Saving the default repo (case-insensitive) or blank clears the custom override key
      saveUpdateRepo("luminadesignstudio-autoupdate/autoupdate");
      expect(store.has(UPDATE_REPO_STORAGE_KEY)).toBe(false);
      expect(loadSavedUpdateRepo()).toBe(DEFAULT_UPDATE_REPO);

      saveUpdateRepo("custom/repo");
      expect(loadSavedUpdateRepo()).toBe("custom/repo");
      expect(resetSavedUpdateRepo()).toBe(DEFAULT_UPDATE_REPO);
      expect(store.has(UPDATE_REPO_STORAGE_KEY)).toBe(false);
      expect(loadSavedUpdateRepo()).toBe(DEFAULT_UPDATE_REPO);
    } finally {
      cleanup();
    }
  });

  it("queries LuminaDesignStudio-AutoUpdate/AutoUpdate/releases/latest with zero typing and stays offline until called", async () => {
    const { cleanup } = mockLocalStorage();
    try {
      const requestedUrls: string[] = [];
      const fakeFetch = (async (url: string | URL) => {
        requestedUrls.push(String(url));
        return new Response(
          JSON.stringify({
            tag_name: "v0.2.0",
            html_url: "https://github.com/LuminaDesignStudio-AutoUpdate/AutoUpdate/releases/tag/v0.2.0",
            assets: [{ name: "LUMINA.exe", browser_download_url: "https://example.com/LUMINA.exe" }]
          }),
          { status: 200 }
        );
      }) as unknown as typeof fetch;

      const repo = loadSavedUpdateRepo();
      expect(requestedUrls).toEqual([]);
      const res = await checkForUpdates("0.1.0", repo, fakeFetch);
      expect(requestedUrls).toEqual([
        "https://api.github.com/repos/LuminaDesignStudio-AutoUpdate/AutoUpdate/releases/latest"
      ]);
      expect(res.status).toBe("update-available");
    } finally {
      cleanup();
    }
  });
});

const NOW = Date.UTC(2026, 11, 25, 3, 0, 0);
const headersOf = (h: Record<string, string>) => new Headers(h);

describe("v0.2.3 version-string parsing edge cases", () => {
  it("accepts uppercase V prefix and surrounding whitespace", () => {
    expect(parseSemVer("V0.2.3")).toEqual({ major: 0, minor: 2, patch: 3, prerelease: [] });
    expect(parseSemVer("  V0.2.3 \t")).toEqual({ major: 0, minor: 2, patch: 3, prerelease: [] });
    expect(compareSemVer("V0.2.3", "0.2.2")).toBe(1);
    expect(compareSemVer(" v0.2.2 ", "V0.2.2")).toBe(0);
  });

  it("rejects a doubled prefix and a space after the prefix", () => {
    expect(parseSemVer("vv0.2.3")).toBeNull();
    expect(parseSemVer("v 0.2.3")).toBeNull();
  });

  it("rejects empty prerelease identifiers", () => {
    expect(parseSemVer("0.2.3-beta..1")).toBeNull();
    expect(parseSemVer("0.2.3-.1")).toBeNull();
    expect(parseSemVer("0.2.3-beta.")).toBeNull();
    expect(parseSemVer("0.2.3-")).toBeNull();
  });

  it("rejects leading zeros in core and numeric prerelease identifiers", () => {
    expect(parseSemVer("01.2.3")).toBeNull();
    expect(parseSemVer("0.02.3")).toBeNull();
    expect(parseSemVer("0.2.03")).toBeNull();
    expect(parseSemVer("0.2.3-01")).toBeNull();
    expect(parseSemVer("0.0.0")).not.toBeNull();
    expect(parseSemVer("0.2.3-0")).not.toBeNull();
  });

  it("keeps prerelease, build metadata, and missing minor/patch behavior", () => {
    expect(parseSemVer("0.2")).toEqual({ major: 0, minor: 2, patch: 0, prerelease: [] });
    expect(parseSemVer("1")).toEqual({ major: 1, minor: 0, patch: 0, prerelease: [] });
    expect(parseSemVer("V0.3.0-rc.1+build.7")?.prerelease).toEqual(["rc", "1"]);
    expect(compareSemVer("0.2.3-rc.1", "0.2.3")).toBe(-1);
    expect(compareSemVer("0.2.10", "0.2.9")).toBe(1);
    expect(parseGitHubRelease({ tag_name: "V0.2.3", assets: [] })?.version).toBe("0.2.3");
    expect(parseGitHubRelease({ tag_name: "01.2.3", assets: [] })).toBeNull();
  });
});

describe("v0.2.3 SHA-256 file format edge cases", () => {
  it("accepts a bare sha256:<hex> file", () => {
    expect(parseSha256ForFile("sha256:" + HASH_A, "LUMINA.exe")).toBe(HASH_A);
    expect(parseSha256ForFile("\uFEFFSHA256:" + HASH_A.toUpperCase() + "\r\n", "LUMINA.exe")).toBe(HASH_A);
  });

  it("handles BOM, CRLF, binary marker, paths, case and BSD format", () => {
    expect(parseSha256ForFile("\uFEFF" + HASH_B + "  other.zip\r\n" + HASH_A + " *./dist/LUMINA.exe\r\n", "lumina.exe")).toBe(HASH_A);
    expect(parseSha256ForFile(HASH_A.toUpperCase() + "  release\\LUMINA.EXE\r\n", "LUMINA.exe")).toBe(HASH_A);
    expect(parseSha256ForFile("sha256 (./LUMINA.exe) = " + HASH_A.toUpperCase() + "\r\n", "LUMINA.exe")).toBe(HASH_A);
    expect(parseSha256ForFile("\t " + HASH_A + " \r\n", "LUMINA.exe")).toBe(HASH_A);
    expect(parseSha256ForFile("sha256:" + HASH_A.slice(0, 63), "LUMINA.exe")).toBeNull();
  });
});

describe("v0.2.3 GitHub rate-limit messages", () => {
  it("uses Retry-After seconds", () => {
    expect(githubRateLimitMessage(429, headersOf({ "Retry-After": "90" }), NOW)).toBe(
      "GitHub rate limit reached; try again in 2 minutes."
    );
    expect(githubRateLimitMessage(403, headersOf({ "retry-after": "30" }), NOW)).toBe(
      "GitHub rate limit reached; try again in 30 seconds."
    );
  });

  it("uses X-RateLimit-Reset when remaining is 0", () => {
    const reset = String(Math.floor(NOW / 1000) + 61);
    expect(githubRateLimitMessage(403, headersOf({ "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset }), NOW)).toBe(
      "GitHub rate limit reached; try again in 2 minutes."
    );
  });

  it("parses an HTTP-date Retry-After", () => {
    const at = new Date(NOW + 60_000).toUTCString();
    expect(githubRateLimitMessage(429, headersOf({ "Retry-After": at }), NOW)).toBe(
      "GitHub rate limit reached; try again in 1 minute."
    );
  });

  it("falls back to 'later' without timing headers and ignores non-rate-limit errors", () => {
    expect(githubRateLimitMessage(403, headersOf({ "X-RateLimit-Remaining": "0" }), NOW)).toBe(
      "GitHub rate limit reached; please try again later."
    );
    expect(githubRateLimitMessage(403, headersOf({ "X-RateLimit-Remaining": "12" }), NOW)).toBeNull();
    expect(githubRateLimitMessage(404, headersOf({ "Retry-After": "5" }), NOW)).toBeNull();
    expect(githubRateLimitMessage(500, headersOf({}), NOW)).toBeNull();
  });

  it("checkForUpdates surfaces the rate-limit message", async () => {
    const f = (async () =>
      new Response("{}", { status: 403, headers: { "X-RateLimit-Remaining": "0", "Retry-After": "120" } })) as unknown as typeof fetch;
    expect(await checkForUpdates("0.2.2", "o/r", f)).toEqual({
      status: "error",
      message: "GitHub rate limit reached; try again in 2 minutes."
    });
    const plain = (async () => new Response("", { status: 403 })) as unknown as typeof fetch;
    expect(await checkForUpdates("0.2.2", "o/r", plain)).toEqual({
      status: "error",
      message: "GitHub returned HTTP 403. Try again later."
    });
  });

  it("browser checksum fallback surfaces the rate-limit message", async () => {
    const f = (async () => new Response("", { status: 429, headers: { "Retry-After": "45" } })) as unknown as typeof fetch;
    expect(await fetchExpectedSha256("https://example.com/sums", "LUMINA.exe", f)).toEqual({
      ok: false,
      message: "GitHub rate limit reached; try again in 45 seconds."
    });
  });
});
