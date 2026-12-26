export const RECENT_FILES_STORAGE_KEY = "lumina:recentFiles";
export const MAX_RECENT_FILES = 8;

export interface RecentFileEntry {
  /** Full file path on desktop, or filename in standalone browser mode. */
  path: string;
  /** Short display name. */
  name: string;
  /** True when path is a real desktop filesystem path that can be reopened directly. */
  isDesktopPath: boolean;
}

export function extractFileName(pathOrName: string): string {
  const cleaned = String(pathOrName ?? "").trim();
  if (!cleaned) return "Untitled";
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function loadRecentFiles(storage?: Storage | null): RecentFileEntry[] {
  const s = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!s) return [];
  try {
    const raw = s.getItem(RECENT_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentFileEntry =>
          Boolean(item) &&
          typeof item.path === "string" &&
          item.path.trim().length > 0 &&
          typeof item.name === "string"
      )
      .slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

export function recordRecentFile(
  pathOrName: string,
  isDesktopPath: boolean,
  storage?: Storage | null
): RecentFileEntry[] {
  const trimmed = String(pathOrName ?? "").trim();
  if (!trimmed) return loadRecentFiles(storage);
  const existing = loadRecentFiles(storage);
  const key = trimmed.toLowerCase();
  const next: RecentFileEntry[] = [
    { path: trimmed, name: extractFileName(trimmed), isDesktopPath },
    ...existing.filter((e) => e.path.toLowerCase() !== key)
  ].slice(0, MAX_RECENT_FILES);
  const s = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  try {
    s?.setItem(RECENT_FILES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearRecentFiles(storage?: Storage | null): void {
  const s = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  try {
    s?.removeItem(RECENT_FILES_STORAGE_KEY);
  } catch {
    // ignore
  }
}
