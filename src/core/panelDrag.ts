export interface PanelDropResolution {
  x: number;
  y: number;
  clientX: number;
  clientY: number;
}

/**
 * Filter pointer events so only the active drag pointer (ignoring incidental palm touches)
 * can move, finish, or cancel a panel drag.
 */
export function shouldHandlePanelPointer(activePointerId: number, eventPointerId: number): boolean {
  return activePointerId === eventPointerId;
}

/**
 * Compute a safe floating panel drop coordinate, falling back to the last tracked pointermove
 * coordinates if a browser/WebView2 ever emits (0, 0) on release, and clamping inside the viewport.
 */
export function resolvePanelDropPosition(opts: {
  eventClientX: number;
  eventClientY: number;
  lastClientX: number;
  lastClientY: number;
  offsetX: number;
  offsetY: number;
  viewportWidth: number;
  viewportHeight: number;
  panelWidth: number;
}): PanelDropResolution {
  const isZeroRelease = opts.eventClientX === 0 && opts.eventClientY === 0 && (opts.lastClientX !== 0 || opts.lastClientY !== 0);
  const clientX = isZeroRelease ? opts.lastClientX : opts.eventClientX;
  const clientY = isZeroRelease ? opts.lastClientY : opts.eventClientY;
  const maxX = Math.max(8, opts.viewportWidth - Math.min(opts.panelWidth, opts.viewportWidth - 16) - 8);
  const maxY = Math.max(46, opts.viewportHeight - 60);
  const x = Math.max(8, Math.min(maxX, Math.round(clientX - opts.offsetX)));
  const y = Math.max(46, Math.min(maxY, Math.round(clientY - opts.offsetY)));
  return { x, y, clientX, clientY };
}
