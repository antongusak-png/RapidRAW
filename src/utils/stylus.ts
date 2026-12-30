import type { useDraggable } from '@dnd-kit/core';
import type { BrushSettings } from '../types/editor';

type DraggableListeners = ReturnType<typeof useDraggable>['listeners'];

declare global {
  interface Window {
    AndroidSystemUI?: {
      syncTheme(isLight: boolean, bgColorHex: string): void;
      requestInsets(): void;
      setStylusDrawingActive?(active: boolean): void;
      moveTaskToBack?(): void;
    };
    __onAndroidStylusBarrel?: (pressed: boolean) => void;
    __onAndroidTrimMemory?: (level: number) => void;
    __handleAndroidBack?: () => void;
  }
}

export const filterMouseDragListeners = (listeners: DraggableListeners, isAndroid: boolean): DraggableListeners => {
  if (!listeners || !isAndroid) return listeners;
  const originalPointerDown = listeners.onPointerDown;
  if (typeof originalPointerDown !== 'function') return listeners;
  return {
    ...listeners,
    onPointerDown: (event: { pointerType?: string }) => {
      if (event.pointerType !== 'mouse') return;
      originalPointerDown(event);
    },
  };
};

interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const readSafeAreaInsets = (): SafeAreaInsets => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const style = getComputedStyle(document.documentElement);
  const parseInset = (prop: string) => {
    const parsed = parseFloat(style.getPropertyValue(prop));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  return {
    top: parseInset('--safe-area-inset-top'),
    right: parseInset('--safe-area-inset-right'),
    bottom: parseInset('--safe-area-inset-bottom'),
    left: parseInset('--safe-area-inset-left'),
  };
};

interface StylusDynamics {
  smoothedPressure: number;
  radiusMultiplier?: number;
  opacityMultiplier?: number;
  feather?: number;
  aspectRatio?: number;
  angle?: number;
}

const PEN_TOUCH_SUPPRESS_MS = 200;

let penDown = false;
let penHovering = false;
let lastPenActivityMs = -Infinity;
let androidStylusBarrelPressed = false;
const barrelListeners = new Set<(pressed: boolean) => void>();

export const markPenDown = (down: boolean) => {
  penDown = down;
  lastPenActivityMs = performance.now();
};

export const markPenHovering = (hovering: boolean) => {
  penHovering = hovering;
  if (hovering) {
    lastPenActivityMs = performance.now();
  }
};

export const isPenSuppressingTouch = (): boolean =>
  penDown || penHovering || performance.now() - lastPenActivityMs < PEN_TOUCH_SUPPRESS_MS;

export const setAndroidStylusBarrel = (pressed: boolean) => {
  if (androidStylusBarrelPressed === pressed) return;
  androidStylusBarrelPressed = pressed;
  barrelListeners.forEach((listener) => listener(pressed));
};

export const isAndroidStylusBarrelPressed = (): boolean => androidStylusBarrelPressed;

export const subscribeStylusBarrel = (listener: (pressed: boolean) => void) => {
  barrelListeners.add(listener);
  return () => {
    barrelListeners.delete(listener);
  };
};

export const isStylusEraserEvent = (e: { pointerType?: string; button?: number; buttons?: number }): boolean =>
  e.pointerType === 'pen' && (e.button === 5 || ((e.buttons ?? 0) & 32) !== 0 || androidStylusBarrelPressed);

export const computeStylusDynamics = (
  e: PointerEvent,
  settings: BrushSettings | null,
  baseFeather: number,
  prevPressure: number | null,
): StylusDynamics | null => {
  if (e.pointerType !== 'pen') return null;

  const rawPressure = typeof e.pressure === 'number' && Number.isFinite(e.pressure) ? e.pressure : 0.5;
  const clampedPressure = Math.max(0.01, Math.min(1, rawPressure > 0 ? rawPressure : (prevPressure ?? 0.5)));
  const smoothedPressure = prevPressure === null ? clampedPressure : prevPressure * 0.35 + clampedPressure * 0.65;
  const curvedPressure = Math.pow(smoothedPressure, 1.35);

  const usePressureSize = settings?.pressureSize !== false;
  const usePressureOpacity = settings?.pressureOpacity !== false;
  const useTiltDynamics = settings?.tiltDynamics !== false;

  const result: StylusDynamics = { smoothedPressure };

  if (usePressureSize) {
    result.radiusMultiplier = Math.round((0.18 + 0.82 * curvedPressure) * 1000) / 1000;
  }

  if (usePressureOpacity) {
    result.opacityMultiplier = Math.round((0.12 + 0.88 * curvedPressure) * 1000) / 1000;
  }

  if (useTiltDynamics) {
    const tiltX = typeof e.tiltX === 'number' && Number.isFinite(e.tiltX) ? e.tiltX : 0;
    const tiltY = typeof e.tiltY === 'number' && Number.isFinite(e.tiltY) ? e.tiltY : 0;
    const pointerWithAngles = e as PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };
    let tiltMag = Math.min(1, Math.hypot(tiltX, tiltY) / 60);
    let azimuth = Math.atan2(tiltY, tiltX);

    if (
      tiltMag < 0.01 &&
      typeof pointerWithAngles.altitudeAngle === 'number' &&
      Number.isFinite(pointerWithAngles.altitudeAngle)
    ) {
      const fromVertical = Math.max(0, Math.PI / 2 - pointerWithAngles.altitudeAngle);
      tiltMag = Math.min(1, fromVertical / (Math.PI / 3));
      if (typeof pointerWithAngles.azimuthAngle === 'number' && Number.isFinite(pointerWithAngles.azimuthAngle)) {
        azimuth = pointerWithAngles.azimuthAngle;
      }
    }

    if (tiltMag > 0.08) {
      result.aspectRatio = Math.round((1 - tiltMag * 0.45) * 1000) / 1000;
      result.angle = Math.round(azimuth * 1000) / 1000;
      const clampedBase = Math.max(0, Math.min(1, baseFeather));
      result.feather = Math.round(Math.min(1, clampedBase + tiltMag * (1 - clampedBase) * 0.45) * 1000) / 1000;
    }
  }

  return result;
};

export const rgbCssToHex = (color: string | undefined, fallback: string): string => {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  const match = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(trimmed);
  if (!match) return fallback;
  const toHex = (value: string) =>
    Math.max(0, Math.min(255, Number(value)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`;
};
