/**
 * Opt-in update check helpers. Nothing here touches the network until the user
 * explicitly clicks "Check Now" in the Check for Updates dialog.
 */

export const UPDATE_REPO_STORAGE_KEY = "lumina.updateRepo.v1";

export const DEFAULT_UPDATE_REPO: string =
  ((import.meta as unknown as { env?: Record<string, string> })?.env?.VITE_LUMINA_UPDATE_REPO?.trim() ||
    "LuminaDesignStudio-AutoUpdate/AutoUpdate");

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

/** Parse "v1.2.3", "V1.2.3", "1.2", "1.2.3-beta.1" (build metadata ignored). Returns null if invalid. */
export function parseSemVer(input: string): SemVer | null {
  const m = /^\s*[vV]?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(
    String(input ?? "")
  );
  if (!m) return null;
  // SemVer forbids leading zeros in numeric core identifiers ("01.2.3").
  for (const part of [m[1], m[2], m[3]]) {
    if (part !== undefined && part.length > 1 && part.startsWith("0")) return null;
  }
  const prerelease = m[4] ? m[4].split(".") : [];
  // Prerelease identifiers must be non-empty; numeric ones must not have leading zeros.
  if (prerelease.some((id) => id.length === 0 || (/^\d+$/.test(id) && id.length > 1 && id.startsWith("0")))) {
    return null;
  }
  return {
    major: Number(m[1]),
    minor: m[2] === undefined ? 0 : Number(m[2]),
    patch: m[3] === undefined ? 0 : Number(m[3]),
    prerelease
  };
}

function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1; // release > prerelease
  if (b.length === 0) return -1;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1;
    } else if (xn !== yn) {
      return xn ? -1 : 1; // numeric identifiers have lower precedence
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** -1 if a < b, 0 if equal, 1 if a > b. Invalid versions compare as equal to avoid false updates. */
export function compareSemVer(a: string, b: string): number {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (!pa || !pb) return 0;
  for (const k of ["major", "minor", "patch"] as const) {
    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;
  }
  return comparePrerelease(pa.prerelease, pb.prerelease);
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareSemVer(candidate, current) > 0;
}

/** Normalize "owner/repo" (also accepts a full GitHub URL). Returns null if invalid. */
export function normalizeRepoSlug(input: string): string | null {
  let s = String(input ?? "").trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)$/.exec(s);
  if (!m) return null;
  return `${m[1]}/${m[2]}`;
}

export function latestReleaseApiUrl(repoSlug: string): string {
  const [owner, repo] = repoSlug.split("/");
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;
}

export interface ParsedRelease {
  version: string;
  tagName: string;
  releaseUrl: string;
  /** Direct download for LUMINA.exe, or the portable zip, if the release has one. */
  downloadUrl: string | null;
  downloadName: string | null;
  publishedAt: string | null;
  notes: string;
  /** Direct download for a checksum asset (LUMINA.exe.sha256, SHA256SUMS.txt, checksums.txt). */
  checksumUrl: string | null;
  checksumName: string | null;
  /** True when the chosen download is the bare LUMINA.exe (required for self-update). */
  isExeAsset: boolean;
}

const CHECKSUM_ASSET_PRIORITY = ["lumina.exe.sha256", "sha256sums.txt", "checksums.txt"];

/** Parse the JSON body of GET /repos/{owner}/{repo}/releases/latest. */
export function parseGitHubRelease(json: unknown): ParsedRelease | null {
  if (!json || typeof json !== "object") return null;
  const r = json as Record<string, unknown>;
  const tag = typeof r.tag_name === "string" ? r.tag_name : typeof r.name === "string" ? r.name : "";
  const parsed = parseSemVer(tag) ?? (typeof r.name === "string" ? parseSemVer(r.name) : null);
  if (!parsed) return null;
  const version = `${parsed.major}.${parsed.minor}.${parsed.patch}${
    parsed.prerelease.length ? "-" + parsed.prerelease.join(".") : ""
  }`;
  const assets = Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : [];
  const findAsset = (test: (name: string) => boolean) =>
    assets.find((a) => typeof a.name === "string" && test(a.name.toLowerCase()));
  const exe = findAsset((n) => n === "lumina.exe" || n.endsWith("/lumina.exe"));
  const zip = findAsset((n) => n.endsWith(".zip") && n.includes("lumina"));
  const chosen = exe ?? zip ?? null;
  const downloadUrl =
    chosen && typeof chosen.browser_download_url === "string" ? chosen.browser_download_url : null;
  let checksum: Record<string, unknown> | null = null;
  for (const wanted of CHECKSUM_ASSET_PRIORITY) {
    const hit = findAsset((n) => n === wanted);
    if (hit && typeof hit.browser_download_url === "string") {
      checksum = hit;
      break;
    }
  }
  return {
    version,
    tagName: tag,
    releaseUrl: typeof r.html_url === "string" ? r.html_url : "",
    downloadUrl,
    downloadName: chosen && typeof chosen.name === "string" ? chosen.name : null,
    publishedAt: typeof r.published_at === "string" ? r.published_at : null,
    notes: typeof r.body === "string" ? r.body : "",
    checksumUrl: checksum ? (checksum.browser_download_url as string) : null,
    checksumName: checksum && typeof checksum.name === "string" ? checksum.name : null,
    isExeAsset: Boolean(exe) && chosen === exe && downloadUrl !== null
  };
}

const SHA256_HEX = /^[0-9a-fA-F]{64}$/;

/**
 * Extract the SHA-256 for fileName from checksum text.
 * Supports sha256sum format ("<64-hex>  LUMINA.exe", "<64-hex> *LUMINA.exe", paths allowed)
 * and single-hash .sha256 files that contain only the 64-hex digest.
 */
export function parseSha256ForFile(checksumText: string, fileName: string): string | null {
  const text = String(checksumText ?? "").replace(/^\uFEFF/, "");
  const wanted = fileName.toLowerCase();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const m = /^\\?([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!m) continue;
    const name = m[2].trim().replace(/^\.\//, "").split(/[\\/]/).pop() ?? "";
    if (name.toLowerCase() === wanted) return m[1].toLowerCase();
  }
  // Single bare hash (e.g. a LUMINA.exe.sha256 containing only the digest, optionally "sha256:<hex>").
  if (lines.length === 1) {
    const bare = lines[0].replace(/^sha256:/i, "").trim();
    if (SHA256_HEX.test(bare)) return bare.toLowerCase();
  }
  // "SHA256 (LUMINA.exe) = <hex>" (BSD style)
  for (const line of lines) {
    const m = /^SHA256\s*\((.+)\)\s*=\s*([0-9a-fA-F]{64})$/i.exec(line);
    if (m && (m[1].split(/[\\/]/).pop() ?? "").toLowerCase() === wanted) return m[2].toLowerCase();
  }
  return null;
}

export interface RateLimitHeaders {
  get(name: string): string | null;
}

function formatWait(seconds: number): string {
  if (seconds <= 0) return "a moment";
  if (seconds < 60) return seconds + (seconds === 1 ? " second" : " seconds");
  const minutes = Math.ceil(seconds / 60);
  return minutes + (minutes === 1 ? " minute" : " minutes");
}

/**
 * If a GitHub 403/429 response is a rate limit (X-RateLimit-Remaining: 0 or Retry-After present),
 * return a clear message with the wait time from Retry-After (seconds or HTTP date) or
 * X-RateLimit-Reset (Unix seconds). Returns null when the response is not a rate limit.
 */
export function githubRateLimitMessage(
  status: number,
  headers: RateLimitHeaders | null | undefined,
  nowMs: number = Date.now()
): string | null {
  if (status !== 403 && status !== 429) return null;
  const read = (name: string) => {
    try {
      const v = headers?.get(name);
      return v === null || v === undefined ? null : String(v).trim();
    } catch {
      return null;
    }
  };
  const remaining = read("x-ratelimit-remaining");
  const retryAfter = read("retry-after");
  if (remaining !== "0" && !retryAfter) return null;
  let waitSeconds: number | null = null;
  if (retryAfter) {
    if (/^\d+$/.test(retryAfter)) {
      waitSeconds = Number(retryAfter);
    } else {
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) waitSeconds = Math.ceil((at - nowMs) / 1000);
    }
  }
  if (waitSeconds === null) {
    const reset = read("x-ratelimit-reset");
    if (reset && /^\d+$/.test(reset)) waitSeconds = Math.ceil(Number(reset) - nowMs / 1000);
  }
  if (waitSeconds === null || !Number.isFinite(waitSeconds)) {
    return "GitHub rate limit reached; please try again later.";
  }
  return "GitHub rate limit reached; try again in " + formatWait(Math.max(0, waitSeconds)) + ".";
}

export type ExpectedSha256Result =
  | { ok: true; sha256: string | null }
  | { ok: false; message: string };

/**
 * Download and parse the checksum asset. Only called after the user clicks "Update & Restart".
 * Returns sha256 null when the release publishes no checksum asset.
 */
export async function fetchExpectedSha256(
  checksumUrl: string | null,
  fileName: string,
  fetchImpl: typeof fetch = fetch,
  fetchTextImpl?: (url: string) => Promise<string>
): Promise<ExpectedSha256Result> {
  if (!checksumUrl) return { ok: true, sha256: null };
  let text: string;
  if (fetchTextImpl) {
    // Desktop builds download the checksum through the Rust backend (no WebView2 CORS).
    try {
      text = await fetchTextImpl(checksumUrl);
    } catch (err) {
      // Tauri rejects invoke() with the Rust error string itself; plain Errors carry .message.
      const message =
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "";
      return {
        ok: false,
        message: message.trim()
          ? message
          : "Could not download the published checksum. Check your internet connection."
      };
    }
  } else {
    try {
      const res = await fetchImpl(checksumUrl, { cache: "no-store" });
      if (!res.ok) {
        const limited = githubRateLimitMessage(res.status, res.headers);
        return {
          ok: false,
          message: limited ?? "Could not download the published checksum (HTTP " + res.status + ")."
        };
      }
      text = await res.text();
    } catch {
      return { ok: false, message: "Could not download the published checksum. Check your internet connection." };
    }
  }
  try {
    const sha = parseSha256ForFile(text, fileName);
    if (!sha) {
      return { ok: false, message: "The published checksum file does not list " + fileName + "." };
    }
    return { ok: true, sha256: sha };
  } catch {
    return { ok: false, message: "Could not download the published checksum. Check your internet connection." };
  }
}

/** Whether the "Update & Restart" self-update button should be offered. */
export function canSelfUpdate(
  result: UpdateCheckResult | null,
  isTauri: boolean
): result is Extract<UpdateCheckResult, { status: "update-available" }> {
  return Boolean(
    result &&
      result.status === "update-available" &&
      isTauri &&
      result.release.isExeAsset &&
      result.release.downloadUrl
  );
}

/** Clicking "Update & Restart" must ask first when the canvas has unsaved changes. */
export function needsUnsavedConfirmation(isDirty: boolean | undefined): boolean {
  return Boolean(isDirty);
}

export function formatDownloadProgress(version: string, percent: number | null | undefined): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) {
    return "Downloading v" + version + "\u2026";
  }
  return "Downloading v" + version + "\u2026 " + Math.max(0, Math.min(100, Math.round(percent))) + "%";
}

export type StartupUpdateStatus =
  | { status: "updated"; fromVersion: string; toVersion: string }
  | { status: "rolled-back"; fromVersion: string; toVersion: string; reason: string }
  | { status: "none" };

export interface StartupNotice {
  kind: "success" | "warning";
  text: string;
}

/** Build the startup banner text after an update or rollback. */
export function startupUpdateNotice(status: StartupUpdateStatus | null | undefined): StartupNotice | null {
  if (!status) return null;
  const v = (x: string) => "v" + String(x ?? "").replace(/^v/i, "");
  if (status.status === "updated") {
    return { kind: "success", text: "Updated to " + v(status.toVersion) };
  }
  if (status.status === "rolled-back") {
    return {
      kind: "warning",
      text: "Update to " + v(status.toVersion) + " failed to start \u2014 rolled back to " + v(status.fromVersion) + "."
    };
  }
  return null;
}

export type UpdateCheckResult =
  | { status: "up-to-date"; current: string; release: ParsedRelease }
  | { status: "update-available"; current: string; release: ParsedRelease }
  | { status: "error"; message: string };

export function evaluateRelease(current: string, release: ParsedRelease): UpdateCheckResult {
  return isNewerVersion(release.version, current)
    ? { status: "update-available", current, release }
    : { status: "up-to-date", current, release };
}

/** Perform the one-time, user-initiated release check. */
export async function checkForUpdates(
  current: string,
  repoInput: string,
  fetchImpl: typeof fetch = fetch
): Promise<UpdateCheckResult> {
  const slug = normalizeRepoSlug(repoInput);
  if (!slug) {
    return { status: "error", message: "Enter the GitHub repository as owner/repo first." };
  }
  try {
    const res = await fetchImpl(latestReleaseApiUrl(slug), {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store"
    });
    if (res.status === 404) {
      return { status: "error", message: `No published release found for ${slug}.` };
    }
    if (!res.ok) {
      const limited = githubRateLimitMessage(res.status, res.headers);
      if (limited) return { status: "error", message: limited };
      return { status: "error", message: `GitHub returned HTTP ${res.status}. Try again later.` };
    }
    const release = parseGitHubRelease(await res.json());
    if (!release) return { status: "error", message: "The latest release has no readable version tag." };
    return evaluateRelease(current, release);
  } catch {
    return { status: "error", message: "Could not reach GitHub. Check your internet connection." };
  }
}

export function isCustomUpdateRepo(value: string): boolean {
  const normVal = normalizeRepoSlug(value) ?? String(value ?? "").trim();
  const normDef = normalizeRepoSlug(DEFAULT_UPDATE_REPO) ?? DEFAULT_UPDATE_REPO.trim();
  if (!normVal) return false;
  return normVal.toLowerCase() !== normDef.toLowerCase();
}

export function loadSavedUpdateRepo(): string {
  try {
    const raw = window.localStorage.getItem(UPDATE_REPO_STORAGE_KEY);
    if (raw === null || raw.trim() === "") return DEFAULT_UPDATE_REPO;
    return raw.trim();
  } catch {
    return DEFAULT_UPDATE_REPO;
  }
}

export function saveUpdateRepo(value: string): void {
  try {
    const trimmed = String(value ?? "").trim();
    const normVal = normalizeRepoSlug(trimmed) ?? trimmed;
    const normDef = normalizeRepoSlug(DEFAULT_UPDATE_REPO) ?? DEFAULT_UPDATE_REPO.trim();
    if (!trimmed || normVal.toLowerCase() === normDef.toLowerCase()) {
      window.localStorage.removeItem(UPDATE_REPO_STORAGE_KEY);
    } else {
      window.localStorage.setItem(UPDATE_REPO_STORAGE_KEY, trimmed);
    }
  } catch {
    // ignore
  }
}

export function resetSavedUpdateRepo(): string {
  try {
    window.localStorage.removeItem(UPDATE_REPO_STORAGE_KEY);
  } catch {
    // ignore
  }
  return DEFAULT_UPDATE_REPO;
}

export function releasesListApiUrl(repoSlug: string, perPage = 20): string {
  const [owner, repo] = repoSlug.split("/");
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=${Math.max(1, Math.min(50, Math.round(perPage)))}`;
}

export interface ReleaseHistoryEntry {
  version: string;
  tagName: string;
  releaseUrl: string;
  notes: string;
}

/**
 * Parse the JSON array from GET /repos/{owner}/{repo}/releases:
 * - Filters out drafts and entries with unreadable SemVer tags
 * - Deduplicates by version
 * - Sorts newest-first by SemVer
 */
export function parseGitHubReleases(json: unknown): ReleaseHistoryEntry[] {
  if (!Array.isArray(json)) return [];
  const entries: ReleaseHistoryEntry[] = [];
  const seen = new Set<string>();
  for (const item of json) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    if (raw.draft === true) continue;
    const parsed = parseGitHubRelease(raw);
    if (!parsed) continue;
    if (seen.has(parsed.version)) continue;
    seen.add(parsed.version);
    entries.push({
      version: parsed.version,
      tagName: parsed.tagName || `v${parsed.version}`,
      releaseUrl: parsed.releaseUrl,
      notes: parsed.notes.trim()
    });
  }
  entries.sort((a, b) => compareSemVer(b.version, a.version));
  return entries;
}

export type ReleaseHistoryResult =
  | { ok: true; releases: ReleaseHistoryEntry[] }
  | { ok: false; message: string };

/**
 * Fetch published release history (newest-first, drafts filtered).
 * Falls back cleanly on network/HTTP errors without breaking the main update check.
 */
export async function fetchReleaseHistory(
  repoInput: string,
  fetchImpl: typeof fetch = fetch,
  perPage = 20
): Promise<ReleaseHistoryResult> {
  const slug = normalizeRepoSlug(repoInput);
  if (!slug) return { ok: false, message: "Invalid repository slug." };
  try {
    const res = await fetchImpl(releasesListApiUrl(slug, perPage), {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store"
    });
    if (!res.ok) {
      const limited = githubRateLimitMessage(res.status, res.headers);
      return { ok: false, message: limited ?? `Could not load version history (HTTP ${res.status}).` };
    }
    const releases = parseGitHubReleases(await res.json());
    return { ok: true, releases };
  } catch {
    return { ok: false, message: "Could not load version history." };
  }
}
