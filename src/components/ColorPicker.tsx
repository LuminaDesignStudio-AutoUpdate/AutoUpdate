import React, { useEffect, useRef, useState } from "react";
import { hexToHsv, hsvToHex, normalizeHex } from "../core/color";
import { EyedropperIcon } from "./Icons";

interface ColorPickerProps {
  color: string;
  targetLabel: string;
  eyedropperActive: boolean;
  onChange: (hex: string) => void;
  onToggleEyedropper: () => void;
  onSaveSwatch: (hex: string) => void;
}

export const ColorPicker: React.FC<ColorPickerProps> = ({
  color,
  targetLabel,
  eyedropperActive,
  onChange,
  onToggleEyedropper,
  onSaveSwatch
}) => {
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const [hexInput, setHexInput] = useState(() => normalizeHex(color) ?? "#a855f7");
  const svBoxRef = useRef<HTMLDivElement | null>(null);
  const hueBarRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<"sv" | "hue" | null>(null);

  // Sync when external color prop changes (e.g. selecting another shape, swatch, or eyedropper)
  useEffect(() => {
    const norm = normalizeHex(color);
    if (!norm) return;
    setHexInput(norm);
    const next = hexToHsv(norm);
    setHsv((prev) => ({
      h: next.s < 0.01 ? prev.h : next.h,
      s: next.s,
      v: next.v
    }));
  }, [color]);

  const emitHsv = (next: { h: number; s: number; v: number }) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setHexInput(hex);
    onChange(hex);
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
    emitHsv({ h: hsv.h, s, v });
  };

  const updateHueFromPointer = (clientY: number) => {
    const el = hueBarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    emitHsv({ h: ratio * 360, s: hsv.s, v: hsv.v });
  };

  const pureHueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const currentHex = hsvToHex(hsv);

  return (
    <div className="color-picker-widget">
      <div className="cp-top-row">
        <span className="cp-target-pill">Color: {targetLabel}</span>
        <div className="cp-actions">
          <button
            type="button"
            className={`mini-btn cp-eyedropper-btn ${eyedropperActive ? "active" : ""}`}
            title="Eyedropper — sample any color directly from the artboard (I)"
            onClick={onToggleEyedropper}
          >
            <EyedropperIcon />
            <span>Sample</span>
          </button>
          <button
            type="button"
            className="mini-btn cp-add-swatch-btn"
            title="Save this color to Custom Swatches"
            onClick={() => onSaveSwatch(currentHex)}
          >
            + Swatch
          </button>
        </div>
      </div>

      <div className="cp-main">
        {/* 2D Saturation x Value gradient square */}
        <div
          ref={svBoxRef}
          className="cp-sv-box"
          style={{ backgroundColor: pureHueHex }}
          onPointerDown={(e) => {
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
            draggingRef.current = "sv";
            updateSvFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (draggingRef.current === "sv") {
              updateSvFromPointer(e.clientX, e.clientY);
            }
          }}
          onPointerUp={() => {
            draggingRef.current = null;
          }}
          role="slider"
          aria-label="Color saturation and brightness"
        >
          <div className="cp-sv-white" />
          <div className="cp-sv-black" />
          <div
            className="cp-sv-reticle"
            style={{
              left: `${hsv.s * 100}%`,
              top: `${(1 - hsv.v) * 100}%`,
              backgroundColor: currentHex
            }}
          />
        </div>

        {/* Vertical Hue / Spectrum bar on the side */}
        <div
          ref={hueBarRef}
          className="cp-hue-bar"
          onPointerDown={(e) => {
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
            draggingRef.current = "hue";
            updateHueFromPointer(e.clientY);
          }}
          onPointerMove={(e) => {
            if (draggingRef.current === "hue") {
              updateHueFromPointer(e.clientY);
            }
          }}
          onPointerUp={() => {
            draggingRef.current = null;
          }}
          role="slider"
          aria-label="Color hue spectrum"
        >
          <div
            className="cp-hue-thumb"
            style={{ top: `${(hsv.h / 360) * 100}%` }}
          />
        </div>
      </div>

      <div className="cp-hex-row">
        <span className="cp-preview-chip" style={{ backgroundColor: currentHex }} />
        <input
          type="text"
          className="cp-hex-input"
          value={hexInput}
          aria-label="Hex color code"
          onChange={(e) => {
            setHexInput(e.target.value);
            const norm = normalizeHex(e.target.value);
            if (norm) onChange(norm);
          }}
          onBlur={() => setHexInput(currentHex)}
        />
      </div>
    </div>
  );
};
