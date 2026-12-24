import type { EditorStore } from "../state/editorStore";

type StoreProps = { store: EditorStore } & Record<string, unknown>;

/**
 * React.memo comparator for UI panels that never read the viewport (pan/zoom).
 * Committing a pan/zoom updates `store.viewport`; panels skip that re-render.
 */
export function propsEqualIgnoringViewport(prev: StoreProps, next: StoreProps): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    if (key === "store") continue;
    if (!Object.is(prev[key], next[key])) return false;
  }
  const a = prev.store as unknown as Record<string, unknown>;
  const b = next.store as unknown as Record<string, unknown>;
  if (a === b) return true;
  const storeKeys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of storeKeys) {
    if (key === "viewport") continue;
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}
