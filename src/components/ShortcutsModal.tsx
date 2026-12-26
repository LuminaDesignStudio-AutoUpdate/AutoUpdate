import React, { useEffect } from "react";

interface ShortcutItem {
  keys: string[];
  label: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Tools",
    items: [
      { keys: ["V"], label: "Select Tool" },
      { keys: ["A"], label: "Direct Select Tool" },
      { keys: ["P"], label: "Pen Tool (Bézier)" },
      { keys: ["Shift", "C"], label: "Anchor Point Tool" },
      { keys: ["N"], label: "Pencil Tool (Stylus)" },
      { keys: ["T"], label: "Type Tool" },
      { keys: ["M"], label: "Rectangle Tool" },
      { keys: ["L"], label: "Ellipse Tool" },
      { keys: ["\\"], label: "Line Tool" },
      { keys: ["Shift", "M"], label: "Shape Builder Tool" },
      { keys: ["G"], label: "Gradient Tool (Linear / Radial)" },
      { keys: ["U"], label: "Gradient Mesh Tool" },
      { keys: ["I"], label: "Eyedropper Tool" },
      { keys: ["Shift", "O"], label: "Artboard Adjustment Tool" },
      { keys: ["H"], label: "Hand / Pan Tool" }
    ]
  },
  {
    title: "Selection & Transform",
    items: [
      { keys: ["Ctrl", "A"], label: "Select All" },
      { keys: ["Ctrl", "Alt", "A"], label: "Select Similar" },
      { keys: ["Ctrl", "G"], label: "Group Selection" },
      { keys: ["Ctrl", "Shift", "G"], label: "Ungroup Selection" },
      { keys: ["Ctrl", "2"], label: "Lock Selection" },
      { keys: ["Ctrl", "Alt", "2"], label: "Unlock All" },
      { keys: ["Ctrl", "3"], label: "Hide Selection" },
      { keys: ["Ctrl", "Alt", "3"], label: "Show / Unhide All" },
      { keys: ["Ctrl", "7"], label: "Make Clipping Mask" },
      { keys: ["Ctrl", "Alt", "7"], label: "Release Clipping Mask" },
      { keys: ["Ctrl", "8"], label: "Make Compound Path" },
      { keys: ["Ctrl", "Alt", "8"], label: "Release Compound Path" },
      { keys: ["Ctrl", "D"], label: "Transform Again" },
      { keys: ["Ctrl", "]"], label: "Bring Forward" },
      { keys: ["Ctrl", "["], label: "Send Backward" },
      { keys: ["Ctrl", "Shift", "]"], label: "Bring to Front" },
      { keys: ["Ctrl", "Shift", "["], label: "Send to Back" },
      { keys: ["Arrows"], label: "Nudge 1 px" },
      { keys: ["Shift", "Arrows"], label: "Nudge 10 px" },
      { keys: ["Shift", "Drag"], label: "Constrain / 15° Rotate Snap" },
      { keys: ["Alt", "Drag"], label: "Duplicate / Shape Builder Erase" },
      { keys: ["Del"], label: "Delete Selection" }
    ]
  },
  {
    title: "Drawing & Paths",
    items: [
      { keys: ["Ctrl", "Shift", "O"], label: "Convert Text to Outlines" },
      { keys: ["X"], label: "Swap Fill & Stroke" },
      { keys: ["/"], label: "Set Fill or Stroke to None" },
      { keys: ["Esc"], label: "Finish Open Pen Path" },
      { keys: ["Alt", "Click"], label: "Break / Convert Pen Handle" }
    ]
  },
  {
    title: "Bitmap Mode & Touch Gestures",
    items: [
      { label: "Move / Manipulate Layer", keys: ["V"] },
      { label: "Brush / Eraser / Fill", keys: ["B", "E", "G"] },
      { label: "Eyedropper (or hold Alt on Brush/Fill)", keys: ["I"] },
      { label: "Marquee / Lasso / Magic Wand", keys: ["M", "L", "W"] },
      { label: "Crop / Clone Stamp / Heal / Retouch", keys: ["C", "S", "J", "R"] },
      { label: "Bitmap Type Tool", keys: ["T"] },
      { label: "Resize Brush / Eraser", keys: ["[", "]"] },
      { label: "Adjust Brush Hardness", keys: ["Shift", "[ / ]"] },
      { label: "Swap / Reset FG & BG Colors", keys: ["X", "D"] },
      { label: "Surface Pen Back-End Eraser", keys: ["Flip Pen"] },
      { label: "Two-Finger Tap Undo / Three-Finger Redo", keys: ["2-Tap", "3-Tap"] },
      { label: "Deselect / Clear Selected Pixels", keys: ["Ctrl+D", "Del"] }
    ]
  },
  {
    title: "View & Canvas",
    items: [
      { keys: ["Ctrl", "0"], label: "Fit Artboard to View" },
      { keys: ["Ctrl", "Y"], label: "Toggle Outline Wireframe" },
      { keys: ["Ctrl", "U"], label: "Toggle Smart Guides" },
      { keys: ["Ctrl", "'"], label: "Toggle Show Grid" },
      { keys: ["Ctrl", ";"], label: "Toggle Ruler Guides" },
      { keys: ["Space", "Drag"], label: "Pan Canvas" },
      { keys: ["Wheel"], label: "Zoom Canvas" },
      { keys: ["?"], label: "Toggle Keyboard Shortcuts" }
    ]
  },
  {
    title: "File & History",
    items: [
      { keys: ["Ctrl", "S"], label: "Save (overwrites the current file)" },
      { keys: ["Ctrl", "Shift", "S"], label: "Save As…" },
      { keys: ["Ctrl", "Z"], label: "Undo" },
      { keys: ["Ctrl", "Shift", "Z"], label: "Redo" }
    ]
  }
];

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="shortcuts-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="shortcuts-modal">
        <div className="shortcuts-header">
          <div className="shortcuts-title-wrap">
            <span className="shortcuts-icon" aria-hidden="true">⌨</span>
            <h2>Keyboard Shortcuts</h2>
          </div>
          <button
            type="button"
            className="panel-ctrl-btn close-btn"
            aria-label="Close Keyboard Shortcuts"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="shortcuts-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="shortcuts-group">
              <h3 className="shortcuts-group-title">{group.title}</h3>
              <ul className="shortcuts-list">
                {group.items.map((item) => (
                  <li key={item.label} className="shortcut-row">
                    <span className="shortcut-label">{item.label}</span>
                    <span className="shortcut-keys">
                      {item.keys.map((k, idx) => (
                        <React.Fragment key={k + idx}>
                          {idx > 0 && <span className="shortcut-plus">+</span>}
                          <kbd className="kbd-cap">{k}</kbd>
                        </React.Fragment>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
