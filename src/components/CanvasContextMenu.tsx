import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  /** Hover tooltip (also shown for disabled items). */
  title?: string;
  danger?: boolean;
  onSelect?: () => void;
  submenu?: ContextMenuEntry[];
}

export type ContextMenuEntry = ContextMenuItem | { id: string; separator: true } | { id: string; heading: string };

interface CanvasContextMenuProps {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

function isSeparator(e: ContextMenuEntry): e is { id: string; separator: true } {
  return (e as { separator?: boolean }).separator === true;
}
function isHeading(e: ContextMenuEntry): e is { id: string; heading: string } {
  return typeof (e as { heading?: string }).heading === "string";
}

function MenuList({
  entries,
  onClose,
  onSubOpen
}: {
  entries: ContextMenuEntry[];
  onClose: () => void;
  onSubOpen?: (id: string | null) => void;
}) {
  const [openSub, setOpenSub] = useState<string | null>(null);
  const setSub = (id: string | null) => {
    setOpenSub(id);
    onSubOpen?.(id);
  };
  return (
    <>
      {entries.map((entry) => {
        if (isSeparator(entry)) return <div key={entry.id} className="ctx-sep" role="separator" />;
        if (isHeading(entry))
          return (
            <div key={entry.id} className="ctx-heading">
              {entry.heading}
            </div>
          );
        const item = entry;
        if (item.submenu) {
          const open = openSub === item.id;
          return (
            <div
              key={item.id}
              className="ctx-sub-wrap"
              onMouseEnter={() => setSub(item.id)}
              onMouseLeave={() => setSub(null)}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={open}
                className={`ctx-item ${open ? "ctx-item-active" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSub(open ? null : item.id);
                }}
              >
                <span className="ctx-label">{item.label}</span>
                <span className="ctx-arrow">▸</span>
              </button>
              {open && <SubMenu items={item.submenu} onClose={onClose} />}
            </div>
          );
        }
        const button = (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            aria-disabled={item.disabled ? true : undefined}
            title={item.title}
            className={`ctx-item ${item.danger ? "ctx-danger" : ""} ${item.disabled ? "ctx-item-disabled" : ""}`}
            data-menu-id={item.id}
            onMouseEnter={() => setSub(null)}
            onClick={(e) => {
              e.stopPropagation();
              if (item.disabled) return;
              item.onSelect?.();
              onClose();
            }}
          >
            <span className="ctx-label">{item.label}</span>
            {item.shortcut && <span className="ctx-shortcut">{item.shortcut}</span>}
          </button>
        );
        // Disabled items with a tooltip are wrapped so the hover title still appears.
        if (item.disabled && item.title) {
          return (
            <div key={item.id} className="ctx-disabled-wrap" title={item.title} onMouseEnter={() => setSub(null)}>
              {button}
            </div>
          );
        }
        return button;
      })}
    </>
  );
}

function SubMenu({ items, onClose }: { items: ContextMenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ left: "100%", top: -5 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pad = 4;
    // Measure from the default placement so re-runs are stable.
    el.style.left = "100%";
    el.style.right = "auto";
    el.style.top = "-5px";
    const r = el.getBoundingClientRect();
    const next: React.CSSProperties = { left: "100%", right: "auto", top: -5 };
    if (r.right > window.innerWidth - pad) {
      next.left = "auto";
      next.right = "100%";
    }
    // Shift upward if it would overflow the bottom, then clamp so the top never leaves the viewport.
    const wrap = el.parentElement;
    const wrapTop = wrap ? wrap.getBoundingClientRect().top : r.top + 5;
    let absTop = r.top;
    if (r.bottom > window.innerHeight - pad) absTop -= r.bottom - (window.innerHeight - pad);
    if (absTop < pad) absTop = pad;
    if (r.height > window.innerHeight - pad * 2) {
      next.maxHeight = window.innerHeight - pad * 2;
      next.overflowY = "auto";
    }
    next.top = absTop - wrapTop;
    setStyle(next);
  }, []);
  return (
    <div ref={ref} className="ctx-menu ctx-submenu" role="menu" style={style}>
      <MenuList entries={items} onClose={onClose} />
    </div>
  );
}

export const CanvasContextMenu: React.FC<CanvasContextMenuProps> = ({ x, y, entries, onClose }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 6;
    let left = x;
    let top = y;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - pad - r.width);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - pad - r.height);
    // If it still doesn't fit below, open upward from the click point.
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, y - r.height);
    setPos({ left, top, ready: true });
  }, [x, y, entries]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onWheel = () => onClose();
    const onBlur = () => onClose();
    const onCtx = (e: MouseEvent) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) e.preventDefault();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onWheel, { capture: true, passive: true });
    window.addEventListener("blur", onBlur);
    window.addEventListener("contextmenu", onCtx, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("contextmenu", onCtx, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="ctx-menu"
      role="menu"
      aria-label="Canvas context menu"
      data-testid="canvas-context-menu"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <MenuList entries={entries} onClose={onClose} />
    </div>
  );
};
