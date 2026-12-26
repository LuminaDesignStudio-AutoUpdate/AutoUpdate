import React, { useEffect, useRef, useState } from "react";
import {
  clampWheelInnerSv,
  hexToHsv,
  hitTestColorWheel,
  hsvToHex,
  hueToWheelPoint,
  normalizeHex,
  wheelAngleToHue,
  wheelInnerSquareRect
} from "../core/color";
import { EyedropperIcon } from "./Icons";

export const COLOR_PICKER_MODE_KEY = "lumina:colorPickerMode";
export type ColorPickerMode = "square" | "wheel";

function loadColorPickerMode(): ColorPickerMode {
  try {
    return window.localStorage.getItem(COLOR_PICKER_MODE_KEY) === "wheel" ? "wheel" : "square";
  } catch {
    return "square";
  }
}

function saveColorPickerMode(mode: ColorPickerMode): void {
  try {
    window.localStorage.setItem(COLOR_PICKER_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

interface ColorPickerProps {
  color: string;
  targetLabel: string;
  eyedropperActive: boolean;
  onChange: (hex: string) => void;
  onToggleEyedropper: () => void;
  onSaveSwatch: (hex: string) => void;
}

const WHEEL_SIZE = 168;
const WHEEL_RING_THICKNESS = 18;
const WHEEL_OUTER_R = WHEEL_SIZE / 2;
const WHEEL_INNER_R = WHEEL_OUTER_R - WHEEL_RING_THICKNESS;
const WHEEL_CENTER = WHEEL_SIZE / 2;
const WHEEL_MID_R = (WHEEL_OUTER_R + WHEEL_INNER_R) / 2;
const WHEEL_INNER_RECT = wheelInnerSquareRect(WHEEL_CENTER, WHEEL_CENTER, WHEEL_INNER_R, 5);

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
  const [mode, setMode] = useState<ColorPickerMode>(() => loadColorPickerMode());
  const svBoxRef = useRef<HTMLDivElement | null>(null);
  const hueBarRef = useRef<HTMLDivElement | null>(null);
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<"sv" | "hue" | "wheel-ring" | "wheel-sv" | null>(null);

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

  const toggleMode = () => {
    const next: ColorPickerMode = mode === "square" ? "wheel" : "square";
    setMode(next);
    saveColorPickerMode(next);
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

  const updateWheelFromPointer = (clientX: number, clientY: number, kind: "wheel-ring" | "wheel-sv") => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const scaleX = WHEEL_SIZE / Math.max(1, rect.width);
    const scaleY = WHEEL_SIZE / Math.max(1, rect.height);
    const lx = (clientX - rect.left) * scaleX;
    const ly = (clientY - rect.top) * scaleY;
    if (kind === "wheel-ring") {
      const h = wheelAngleToHue(lx - WHEEL_CENTER, ly - WHEEL_CENTER);
      emitHsv({ h, s: hsv.s, v: hsv.v });
    } else {
      const { s, v } = clampWheelInnerSv(lx, ly, WHEEL_INNER_RECT);
      emitHsv({ h: hsv.h, s, v });
    }
  };

  const pureHueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const currentHex = hsvToHex(hsv);
  const wheelThumb = hueToWheelPoint(hsv.h, WHEEL_CENTER, WHEEL_CENTER, WHEEL_MID_R);

  return (
    <div className="color-picker-widget">
      <div className="cp-top-row">
        <span className="cp-target-pill">Color: {targetLabel}</span>
        <div className="cp-actions">
          <button
            type="button"
            className="mini-btn cp-mode-toggle-btn"
            title={mode === "square" ? "Switch to Circular Color Wheel" : "Switch to Square Color Picker"}
            aria-label={mode === "square" ? "Switch to Circular Color Wheel" : "Switch to Square Color Picker"}
            onClick={toggleMode}
          >
            {mode === "square" ? "◯ Wheel" : "▢ Square"}
          </button>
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

      {mode === "square" ? (
        <div className="cp-main">
          <div
            ref={svBoxRef}
            className="cp-sv-box"
            style={{ backgroundColor: pureHueHex }}
            onPointerDown={(e) => {
              e.preventDefault();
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
            onPointerCancel={() => {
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

          <div
            ref={hueBarRef}
            className="cp-hue-bar"
            onPointerDown={(e) => {
              e.preventDefault();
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
            onPointerCancel={() => {
              draggingRef.current = null;
            }}
            role="slider"
            aria-label="Color hue"
          >
            <div
              className="cp-hue-thumb"
              style={{ top: `${(hsv.h / 360) * 100}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="cp-wheel-wrap">
          <div
            ref={wheelRef}
            className="cp-wheel"
            style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
            onPointerDown={(e) => {
              e.preventDefault();
              try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
              const rect = e.currentTarget.getBoundingClientRect();
              const lx = ((e.clientX - rect.left) * WHEEL_SIZE) / Math.max(1, rect.width);
              const ly = ((e.clientY - rect.top) * WHEEL_SIZE) / Math.max(1, rect.height);
              const zone = hitTestColorWheel(lx, ly, WHEEL_CENTER, WHEEL_CENTER, WHEEL_INNER_R, WHEEL_OUTER_R);
              const kind = zone === "ring" ? "wheel-ring" : "wheel-sv";
              draggingRef.current = kind;
              updateWheelFromPointer(e.clientX, e.clientY, kind);
            }}
            onPointerMove={(e) => {
              if (draggingRef.current === "wheel-ring" || draggingRef.current === "wheel-sv") {
                updateWheelFromPointer(e.clientX, e.clientY, draggingRef.current);
              }
            }}
            onPointerUp={() => {
              draggingRef.current = null;
            }}
            onPointerCancel={() => {
              draggingRef.current = null;
            }}
            role="slider"
            aria-label="Circular color wheel"
          >
            <div className="cp-wheel-ring" />
            <div
              className="cp-wheel-hole"
              style={{
                width: WHEEL_INNER_R * 2,
                height: WHEEL_INNER_R * 2
              }}
            />
            <div
              className="cp-wheel-hue-thumb"
              style={{
                left: `${wheelThumb.x}px`,
                top: `${wheelThumb.y}px`,
                backgroundColor: pureHueHex
              }}
            />
            <div
              className="cp-wheel-inner-sv"
              style={{
                left: `${WHEEL_INNER_RECT.left}px`,
                top: `${WHEEL_INNER_RECT.top}px`,
                width: `${WHEEL_INNER_RECT.size}px`,
                height: `${WHEEL_INNER_RECT.size}px`,
                backgroundColor: pureHueHex
              }}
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
          </div>
        </div>
      )}

      <div className="cp-footer">
        <span className="cp-preview-chip" style={{ backgroundColor: currentHex }} />
        <label className="cp-hex-label">
          <span>HEX</span>
          <input
            type="text"
            className="cp-hex-input"
            value={hexInput}
            maxLength={7}
            spellCheck={false}
            onChange={(e) => {
              const v = e.target.value;
              setHexInput(v);
              const norm = normalizeHex(v);
              if (norm) {
                setHsv(hexToHsv(norm));
                onChange(norm);
              }
            }}
            onBlur={() => setHexInput(currentHex)}
          />
        </label>
      </div>
    </div>
  );
};
