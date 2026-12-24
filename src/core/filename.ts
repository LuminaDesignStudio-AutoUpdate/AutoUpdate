/** Project file extension used by LUMINA JSON saves. Older .draftline.json files still open. */
export const PROJECT_EXTENSION = ".lumina.json";

export type SaveFormat = "pdf" | "lumina.json";
export type ExportFormat = "pdf" | "eps" | "svg" | "png" | "dxf";

/**
 * Make a user-entered document name safe as a Windows/macOS/Linux file name:
 * strips \ / : * ? " < > | and control characters, collapses whitespace,
 * and trims trailing dots/spaces (invalid on Windows). Falls back when empty.
 */
export function sanitizeFileName(name: string, fallback = "untitled-artwork"): string {
  const cleaned = String(name ?? "")
    .replace(/[\t\n\r\f\v]/g, " ")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .trim();
  return cleaned || fallback;
}

/** Strip a trailing project/export extension (compound extensions first, case-insensitive). */
export function stripKnownExtension(name: string): string {
  return String(name ?? "").replace(
    /\.(lumina\.json|draftline\.json|json|pdf|eps|ai|svg|png|dxf|html)$/i,
    ""
  );
}

/**
 * Derive a clean document title from an opened file path or filename,
 * stripping directory prefixes and known vector/project extensions.
 */
export function documentNameFromFileName(fileName: string, fallback = "Untitled Artwork"): string {
  const raw = String(fileName ?? "").trim();
  if (!raw) return fallback;
  const baseName = raw.split(/[\\/]/).pop() ?? raw;
  const stripped = stripKnownExtension(baseName).trim();
  return stripped || fallback;
}

/** "<sanitized-name>.lumina.json" */
export function projectFileName(name: string): string {
  return sanitizeFileName(stripKnownExtension(name)) + PROJECT_EXTENSION;
}

/** "<sanitized-name>.pdf" or "<sanitized-name>.lumina.json" for Save Project. */
export function saveFileName(name: string, format: SaveFormat = "pdf"): string {
  const base = sanitizeFileName(stripKnownExtension(name));
  return format === "pdf" ? `${base}.pdf` : `${base}${PROJECT_EXTENSION}`;
}

/** "<sanitized-name>.<ext>" for PDF / EPS / SVG / PNG / DXF exports. */
export function exportFileName(
  name: string,
  ext: "svg" | "png" | "pdf" | "dxf" | "eps"
): string {
  return sanitizeFileName(stripKnownExtension(name)) + "." + ext;
}
