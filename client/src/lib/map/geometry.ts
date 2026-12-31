import type { Lang } from '../types';

export interface Layers {
  ownership: boolean;
  provinces: boolean;
  roads: boolean;
  seas: boolean;
  points: boolean;
  terrain: boolean;
  live: boolean;
  supply: boolean;
  fog: boolean;
}

export const defaultLayers: Layers = {
  ownership: true, provinces: true, roads: true, seas: true, points: false, terrain: true, live: true,
  supply: true, fog: true,
};

export interface MapCallbacks {
  onTap?: (pid: number | null, lon: number, lat: number) => void;
  onCamera?: () => void;
}

export const TERRAIN_COLORS: Record<string, string> = {
  mountain: 'rgba(170,132,94,0.30)',
  plateau: 'rgba(186,152,98,0.24)',
  desert: 'rgba(232,196,112,0.30)',
  jungle: 'rgba(44,138,76,0.30)',
  forest: 'rgba(40,112,62,0.24)',
  plains: 'rgba(126,168,86,0.10)',
  tundra: 'rgba(196,216,228,0.26)',
  marsh: 'rgba(64,146,146,0.26)',
  basin: 'rgba(178,164,94,0.20)',
  delta: 'rgba(70,156,108,0.24)',
};

export function hexToRgba(hex: string, alpha: number): string {
  if (!hex || hex[0] !== '#' || hex.length < 7) return `rgba(120,150,180,${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function shadeHex(hex: string, f: number): string {
  if (!hex || hex[0] !== '#' || hex.length < 7) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(1, 3), 16) * f)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(3, 5), 16) * f)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(5, 7), 16) * f)));
  return `rgb(${r},${g},${b})`;
}

export function pointInFlatPoly(lon: number, lat: number, flat: number[]): boolean {
  let inside = false;
  const n = flat.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = flat[i], yi = flat[i + 1];
    const xj = flat[j], yj = flat[j + 1];
    if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInRings(lon: number, lat: number, rings: number[][]): boolean {
  let inside = false;
  for (const ring of rings) {
    if (pointInFlatPoly(lon, lat, ring)) inside = !inside;
  }
  return inside;
}

export interface LabelCandidate {
  lon: number; lat: number; text: string; kind: 'country' | 'city' | 'capital' | 'province' | 'sea' | 'strait';
  owned?: boolean; color?: string; size?: number;
}
