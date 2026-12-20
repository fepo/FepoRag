import * as THREE from 'three';
import type {
  EntitySnapshot,
  HouseDef,
} from '@feporag/shared';

export type AnimState = EntitySnapshot['animState'];

export interface HousePaletteRamp {
  readonly deep: string;
  readonly shadow: string;
  readonly base: string;
  readonly light: string;
  readonly secondaryDark: string;
  readonly secondary: string;
  readonly secondaryLight: string;
  readonly accent: string;
  readonly accentGlow: string;
}

export type EnvironmentTextureId =
  | 'courtyard_stone'
  | 'courtyard_plaza'
  | 'meadow_grass'
  | 'meadow_path'
  | 'castle_wall'
  | 'castle_window_day'
  | 'castle_window_night'
  | 'pillar_stone'
  | 'ruin_pillar'
  | 'fountain_stone'
  | 'magic_water'
  | 'tree_bark'
  | 'tree_foliage'
  | 'runic_rock'
  | 'prop_dandelion'
  | 'prop_wildflower'
  | 'prop_tall_grass'
  | 'prop_lantern'
  | 'prop_torch'
  | 'prop_crystal_pool'
  | 'magic_circle'
  | 'telegraph_circle'
  | 'selection_ring'
  | 'portal_vortex'
  | 'ground_shadow'
  | 'particle_spark'
  | 'particle_glow';

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG & Color Utilities
// ---------------------------------------------------------------------------

export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function toHex(r: number, g: number, b: number): string {
  const rr = clampByte(r).toString(16).padStart(2, '0');
  const gg = clampByte(g).toString(16).padStart(2, '0');
  const bb = clampByte(b).toString(16).padStart(2, '0');
  return `#${rr}${gg}${bb}`;
}

/**
 * Pixel-art hue-shifted shading: shadows cool subtly toward indigo-violet,
 * highlights warm gently toward cream-gold (Octopath / RO palette theory).
 */
export function shadeHex(hex: string, amount: number): string {
  const [r, g, b] = parseHex(hex);
  if (amount < 0) {
    const k = 1 + amount;
    return toHex(r * k * 0.96, g * k * 0.97, Math.min(255, b * k * 1.07 + 8 * -amount));
  }
  return toHex(
    r + (255 - r) * amount * 1.04,
    g + (252 - g) * amount * 0.98,
    b + (225 - b) * amount * 0.85,
  );
}

export function buildHouseRamp(house: HouseDef): HousePaletteRamp {
  return {
    deep: shadeHex(house.palette.primary, -0.52),
    shadow: shadeHex(house.palette.primary, -0.26),
    base: house.palette.primary,
    light: shadeHex(house.palette.primary, 0.28),
    secondaryDark: shadeHex(house.palette.secondary, -0.32),
    secondary: house.palette.secondary,
    secondaryLight: shadeHex(house.palette.secondary, 0.34),
    accent: house.palette.accent,
    accentGlow: shadeHex(house.palette.accent, 0.45),
  };
}

// ---------------------------------------------------------------------------
// Crisp Pixel-Art Surface Builder (Zero Anti-Aliasing)
// ---------------------------------------------------------------------------

export class PixelSurface {
  readonly width: number;
  readonly height: number;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create 2D context for pixel-art surface.');
    }
    ctx.imageSmoothingEnabled = false;
    this.ctx = ctx;
  }

  px(x: number, y: number, color: string): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(ix, iy, 1, 1);
  }

  rect(x: number, y: number, w: number, h: number, color: string): void {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.ctx.clearRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  hline(x: number, y: number, len: number, color: string): void {
    this.rect(x, y, len, 1, color);
  }

  vline(x: number, y: number, len: number, color: string): void {
    this.rect(x, y, 1, len, color);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: string): void {
    if (rx <= 0 || ry <= 0) return;
    this.ctx.fillStyle = color;
    const x0 = Math.max(0, Math.floor(cx - rx));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + ry));
    for (let y = y0; y <= y1; y += 1) {
      const ny = (y + 0.5 - cy) / ry;
      for (let x = x0; x <= x1; x += 1) {
        const nx = (x + 0.5 - cx) / rx;
        if (nx * nx + ny * ny <= 1.0) {
          this.ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }

  circle(cx: number, cy: number, r: number, color: string): void {
    this.ellipse(cx, cy, r, r, color);
  }

  ring(cx: number, cy: number, rOuter: number, rInner: number, color: string): void {
    this.ctx.fillStyle = color;
    const x0 = Math.max(0, Math.floor(cx - rOuter));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + rOuter));
    const y0 = Math.max(0, Math.floor(cy - rOuter));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + rOuter));
    const rOutSq = rOuter * rOuter;
    const rInSq = rInner * rInner;
    for (let y = y0; y <= y1; y += 1) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x += 1) {
        const dx = x + 0.5 - cx;
        const dSq = dx * dx + dy * dy;
        if (dSq <= rOutSq && dSq >= rInSq) {
          this.ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, color: string): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    this.ctx.fillStyle = color;
    for (;;) {
      if (ix0 >= 0 && iy0 >= 0 && ix0 < this.width && iy0 < this.height) {
        this.ctx.fillRect(ix0, iy0, 1, 1);
      }
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = err * 2;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  polygon(points: ReadonlyArray<readonly [number, number]>, color: string): void {
    if (points.length < 3) return;
    let minY = this.height;
    let maxY = 0;
    for (const [, py] of points) {
      if (py < minY) minY = Math.floor(py);
      if (py > maxY) maxY = Math.ceil(py);
    }
    minY = Math.max(0, minY);
    maxY = Math.min(this.height - 1, maxY);
    this.ctx.fillStyle = color;

    for (let y = minY; y <= maxY; y += 1) {
      const scanY = y + 0.5;
      const nodes: number[] = [];
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (!a || !b) continue;
        const [x1, y1] = a;
        const [x2, y2] = b;
        if ((y1 <= scanY && y2 > scanY) || (y2 <= scanY && y1 > scanY)) {
          const t = (scanY - y1) / (y2 - y1);
          nodes.push(x1 + t * (x2 - x1));
        }
      }
      nodes.sort((u, v) => u - v);
      for (let i = 0; i < nodes.length; i += 2) {
        const n0 = nodes[i];
        const n1 = nodes[i + 1];
        if (n0 === undefined || n1 === undefined) break;
        const xStart = Math.max(0, Math.floor(n0));
        const xEnd = Math.min(this.width - 1, Math.ceil(n1));
        if (xEnd >= xStart) {
          this.ctx.fillRect(xStart, y, xEnd - xStart + 1, 1);
        }
      }
    }
  }

  /**
   * Adds a crisp 1px dark-ink outline around all opaque pixels for unmistakable
   * HD-2D / Ragnarok Online readability against both sunlit grass and moonlit stone.
   */
  applyOutline(outlineColor = '#1b1626'): void {
    const img = this.ctx.getImageData(0, 0, this.width, this.height);
    const data = img.data;
    const [or, og, ob] = parseHex(outlineColor);
    const out = new Uint8ClampedArray(data);
    const w = this.width;
    const h = this.height;

    const isOpaque = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return (data[(y * w + x) * 4 + 3] ?? 0) > 140;
    };

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        if ((data[idx + 3] ?? 0) > 140) continue;
        if (isOpaque(x - 1, y) || isOpaque(x + 1, y) || isOpaque(x, y - 1) || isOpaque(x, y + 1)) {
          out[idx] = or;
          out[idx + 1] = og;
          out[idx + 2] = ob;
          out[idx + 3] = 255;
        }
      }
    }
    this.ctx.putImageData(new ImageData(out, w, h), 0, 0);
  }

  flipHorizontal(): PixelSurface {
    const flipped = new PixelSurface(this.width, this.height);
    flipped.ctx.save();
    flipped.ctx.translate(this.width, 0);
    flipped.ctx.scale(-1, 1);
    flipped.ctx.drawImage(this.canvas, 0, 0);
    flipped.ctx.restore();
    return flipped;
  }

  tintOverlay(color: string, alpha: number): void {
    this.ctx.save();
    this.ctx.globalCompositeOperation = 'source-atop';
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(0, 0, this.width, this.height);
    this.ctx.restore();
  }

  toTexture(options?: { repeat?: boolean }): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(this.canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    if (options?.repeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    } else {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    }
    tex.needsUpdate = true;
    return tex;
  }
}
