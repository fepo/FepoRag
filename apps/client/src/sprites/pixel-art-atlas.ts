import * as THREE from 'three';
import type {
  ClassId,
  ContentBundle,
  Direction4,
  EntitySnapshot,
  HouseDef,
  HouseId,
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

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function toHex(r: number, g: number, b: number): string {
  const rr = clampByte(r).toString(16).padStart(2, '0');
  const gg = clampByte(g).toString(16).padStart(2, '0');
  const bb = clampByte(b).toString(16).padStart(2, '0');
  return `#${rr}${gg}${bb}`;
}

/**
 * Pixel-art hue-shifted shading: shadows cool subtly toward indigo-violet,
 * highlights warm gently toward cream-gold (Octopath / RO palette theory).
 */
function shadeHex(hex: string, amount: number): string {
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

function buildHouseRamp(house: HouseDef): HousePaletteRamp {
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

class PixelSurface {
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

// ---------------------------------------------------------------------------
// Environment Tile & Prop Generators
// ---------------------------------------------------------------------------

function generateCourtyardStone(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(101);
  // Warm slate-stone mortar base
  s.rect(0, 0, 64, 64, '#47403c');

  // Hand-laid medieval ashlar flagstones (4 staggered rows)
  const tones = ['#857c74', '#7d746d', '#8e857c', '#766e68', '#898178'];
  const rows = [
    { y: 0, h: 15, cuts: [0, 20, 42, 64] },
    { y: 16, h: 15, cuts: [0, 12, 34, 54, 64] },
    { y: 32, h: 15, cuts: [0, 24, 48, 64] },
    { y: 48, h: 15, cuts: [0, 16, 38, 64] },
  ];

  for (const row of rows) {
    for (let i = 0; i < row.cuts.length - 1; i += 1) {
      const x0 = row.cuts[i] ?? 0;
      const x1 = row.cuts[i + 1] ?? 64;
      const w = x1 - x0 - 1;
      if (w <= 1) continue;
      const base = tones[Math.floor(rand() * tones.length)] ?? '#827a72';
      const hi = shadeHex(base, 0.16);
      const lo = shadeHex(base, -0.18);
      s.rect(x0 + 1, row.y + 1, w - 1, row.h - 1, base);
      // Beveled top-left sunlit stone rim & bottom-right shadow
      s.hline(x0 + 1, row.y + 1, w - 1, hi);
      s.vline(x0 + 1, row.y + 1, row.h - 1, hi);
      s.hline(x0 + 1, row.y + row.h - 1, w - 1, lo);
      s.vline(x0 + w - 1, row.y + 1, row.h - 1, lo);

      // Stone grain speckles
      for (let k = 0; k < 6; k += 1) {
        const gx = x0 + 2 + Math.floor(rand() * Math.max(1, w - 3));
        const gy = row.y + 2 + Math.floor(rand() * Math.max(1, row.h - 3));
        s.px(gx, gy, rand() > 0.5 ? hi : lo);
      }
    }
  }

  // Subtle golden college inlay corner studs & tender green moss tufts in mortar
  const mossSpots: ReadonlyArray<readonly [number, number]> = [
    [20, 15],
    [42, 15],
    [12, 31],
    [48, 47],
    [16, 63],
  ];
  for (const [mx, my] of mossSpots) {
    s.px(mx, my, '#496e3f');
    s.px((mx + 1) % 64, my, '#5e8b4c');
    s.px(mx, (my + 1) % 64, '#3d5c35');
  }

  // Subtle gilded magic filigree corner accents on select tiles
  s.px(3, 3, '#c9a452');
  s.px(4, 3, '#e2c478');
  s.px(3, 4, '#b38c3d');
  s.px(36, 35, '#c9a452');
  s.px(37, 35, '#e2c478');

  return s.toTexture({ repeat: true });
}

function generateCourtyardPlaza(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  s.rect(0, 0, 64, 64, '#544e5c');
  // Ornate inlaid sanctuary flagstones with warm gold trim
  s.rect(2, 2, 60, 60, '#726b7d');
  s.rect(4, 4, 56, 56, '#877f91');
  // Golden border inlay
  s.hline(5, 5, 54, '#cfa44a');
  s.hline(5, 58, 54, '#cfa44a');
  s.vline(5, 5, 54, '#cfa44a');
  s.vline(58, 5, 54, '#cfa44a');
  s.hline(6, 6, 52, '#f0d584');
  // Inner inlaid octagon & celestial star
  s.rect(8, 8, 48, 48, '#666073');
  s.circle(32, 32, 20, '#797287');
  s.ring(32, 32, 20, 18, '#d4a64a');
  s.ring(32, 32, 12, 10.5, '#68b4d8');
  s.circle(32, 32, 4, '#f5d982');
  // Cardinal rune ticks
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    const x = Math.round(32 + Math.cos(a) * 15);
    const y = Math.round(32 + Math.sin(a) * 15);
    s.rect(x - 1, y - 1, 2, 2, '#f5de93');
  }
  return s.toTexture({ repeat: false });
}

function generateMeadowGrass(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(202);
  // Lush vibrant sunlit meadow green
  s.rect(0, 0, 64, 64, '#5a8f40');

  // Organic sunlit & shaded patches (dithered pixel style)
  for (let i = 0; i < 24; i += 1) {
    const cx = Math.floor(rand() * 64);
    const cy = Math.floor(rand() * 64);
    const r = 3 + Math.floor(rand() * 5);
    s.circle(cx, cy, r, rand() > 0.45 ? '#669f48' : '#4f8039');
  }

  // Crisp pixel grass blade tufts
  for (let i = 0; i < 75; i += 1) {
    const x = Math.floor(rand() * 62) + 1;
    const y = Math.floor(rand() * 60) + 2;
    const tone = rand();
    const col = tone > 0.65 ? '#7ec053' : tone > 0.3 ? '#467332' : '#6ca847';
    s.px(x, y, col);
    s.px(x, y - 1, col);
    if (rand() > 0.4) {
      s.px(x + (rand() > 0.5 ? 1 : -1), y - 2, '#8fd15e');
    }
  }

  // Scattered tiny meadow clover & dandelion specks
  for (let i = 0; i < 12; i += 1) {
    const x = Math.floor(rand() * 60) + 2;
    const y = Math.floor(rand() * 60) + 2;
    const isYellow = rand() > 0.35;
    s.px(x, y, isYellow ? '#fde047' : '#f8fafc');
    s.px(x + 1, y, isYellow ? '#facc15' : '#e2e8f0');
    s.px(x, y + 1, '#3f6c2e');
  }

  return s.toTexture({ repeat: true });
}

function generateMeadowPath(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(303);
  s.rect(0, 0, 64, 64, '#9c7c54');

  for (let i = 0; i < 34; i += 1) {
    const x = Math.floor(rand() * 60) + 2;
    const y = Math.floor(rand() * 60) + 2;
    const w = 2 + Math.floor(rand() * 5);
    const h = 2 + Math.floor(rand() * 3);
    s.rect(x, y, w, h, rand() > 0.5 ? '#ae8e63' : '#896a46');
  }
  // Small worn stepping pebbles
  for (let i = 0; i < 18; i += 1) {
    const x = Math.floor(rand() * 58) + 3;
    const y = Math.floor(rand() * 58) + 3;
    s.rect(x, y, 3, 2, '#b9a68b');
    s.px(x, y, '#d4c5ae');
    s.px(x + 2, y + 1, '#6f573a');
  }
  // Soft grass speckles near edges
  for (let y = 0; y < 64; y += 3) {
    if (rand() > 0.4) {
      s.rect(0, y, 2 + Math.floor(rand() * 3), 2, '#5a8f40');
      s.rect(61 - Math.floor(rand() * 3), y, 3, 2, '#5a8f40');
    }
  }
  return s.toTexture({ repeat: true });
}

function generateCastleWall(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(404);
  s.rect(0, 0, 64, 64, '#3c3745');

  // Coursed gothic limestone blocks
  for (let row = 0; row < 8; row += 1) {
    const y = row * 8;
    const offset = row % 2 === 0 ? 0 : 8;
    for (let x = -8; x < 64; x += 16) {
      const bx = x + offset;
      const base = rand() > 0.5 ? '#6c6678' : '#615b6d';
      const hi = shadeHex(base, 0.18);
      const lo = shadeHex(base, -0.2);
      s.rect(bx + 1, y + 1, 14, 6, base);
      s.hline(bx + 1, y + 1, 14, hi);
      s.hline(bx + 1, y + 6, 14, lo);
      if (rand() > 0.55) {
        s.px(bx + 4 + Math.floor(rand() * 8), y + 3, hi);
      }
    }
  }

  // Decorative carved frieze band near top & warm sandstone plinth at bottom
  s.rect(0, 0, 64, 6, '#877f94');
  s.hline(0, 5, 64, '#d1aa56');
  s.hline(0, 6, 64, '#443e4f');
  s.rect(0, 56, 64, 8, '#554f5e');
  s.hline(0, 56, 64, '#928a9e');

  // Subtle creeping emerald ivy near the bottom
  for (let i = 0; i < 6; i += 1) {
    const ix = 6 + i * 10;
    const height = 6 + Math.floor(rand() * 10);
    for (let dy = 0; dy < height; dy += 2) {
      s.rect(ix + ((dy / 2) % 2), 62 - dy, 2, 2, dy % 4 === 0 ? '#4d8242' : '#376130');
    }
  }

  return s.toTexture({ repeat: true });
}

function generateCastleWindow(isNight: boolean): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  // Stone surround
  s.rect(0, 0, 64, 64, '#5a5466');
  s.rect(4, 4, 56, 56, '#474152');
  // Pointed gothic arch cutout
  const glassBase = isNight ? '#ffbe4d' : '#6fa8dc';
  const glassMid = isNight ? '#ff932b' : '#4a7cb5';
  const glassHi = isNight ? '#fff3b0' : '#a8d5f7';
  const glassRuby = isNight ? '#ff5c4d' : '#9c3d59';
  const glassSapphire = isNight ? '#ffd97d' : '#3a568f';

  // Arch fill
  s.rect(14, 24, 36, 34, glassBase);
  s.polygon(
    [
      [14, 24],
      [20, 12],
      [32, 5],
      [44, 12],
      [50, 24],
    ],
    glassHi,
  );

  // Stained glass diamond mosaic
  for (let y = 26; y < 56; y += 6) {
    for (let x = 16; x < 48; x += 6) {
      const col = (x + y) % 12 === 0 ? glassHi : (x + y) % 18 === 0 ? glassRuby : glassMid;
      s.rect(x, y, 5, 5, col);
    }
  }
  // Rose medallion in upper gothic arch
  s.circle(32, 18, 6, glassRuby);
  s.circle(32, 18, 3, glassHi);
  s.px(32, 18, '#ffffff');
  s.rect(18, 25, 8, 6, glassSapphire);
  s.rect(38, 25, 8, 6, glassSapphire);

  // Crisp dark stone mullions & leaded tracery
  s.vline(31, 6, 52, '#2d2836');
  s.vline(32, 6, 52, '#3d3748');
  s.hline(14, 24, 36, '#2d2836');
  s.hline(14, 40, 36, '#2d2836');
  s.vline(22, 24, 34, '#2d2836');
  s.vline(41, 24, 34, '#2d2836');

  // Outer carved arch frame
  s.hline(12, 58, 40, '#968ea3');
  s.hline(12, 59, 40, '#3a3444');
  return s.toTexture({ repeat: false });
}

function generatePillarStone(isRuin: boolean): THREE.CanvasTexture {
  const s = new PixelSurface(32, 64);
  const rand = createSeededRandom(isRuin ? 505 : 506);
  const base = isRuin ? '#6c7369' : '#857e8a';
  const hi = shadeHex(base, 0.2);
  const lo = shadeHex(base, -0.24);
  const trim = isRuin ? '#546b51' : '#cfa349';

  s.rect(0, 0, 32, 64, base);
  // Fluted vertical grooves
  for (let x = 2; x < 30; x += 6) {
    s.vline(x, 8, 48, hi);
    s.vline(x + 1, 8, 48, base);
    s.vline(x + 3, 8, 48, lo);
  }
  // Ornate capital & plinth
  s.rect(0, 0, 32, 8, hi);
  s.hline(0, 7, 32, trim);
  s.hline(0, 8, 32, '#3d3745');
  s.rect(0, 56, 32, 8, lo);
  s.hline(0, 56, 32, hi);
  s.hline(0, 54, 32, trim);

  // Carved glowing runic band around middle
  s.rect(0, 28, 32, 7, lo);
  const runeCol = isRuin ? '#5eead4' : '#f7d674';
  for (let x = 3; x < 29; x += 6) {
    s.px(x + 1, 30, runeCol);
    s.px(x, 31, runeCol);
    s.px(x + 2, 31, runeCol);
    s.px(x + 1, 32, runeCol);
  }

  // Mossy vines on ruin pillars
  if (isRuin) {
    for (let i = 0; i < 32; i += 1) {
      const mx = Math.floor(rand() * 30);
      const my = Math.floor(rand() * 62);
      s.rect(mx, my, 2, 2, rand() > 0.45 ? '#4d8a42' : '#366630');
    }
  }

  return s.toTexture({ repeat: false });
}

function generateFountainStone(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 32);
  s.rect(0, 0, 64, 32, '#7d7887');
  s.hline(0, 0, 64, '#aba4b8');
  s.hline(0, 1, 64, '#9a93a6');
  s.hline(0, 3, 64, '#d8ae52');
  s.hline(0, 4, 64, '#464152');
  for (let x = 0; x < 64; x += 16) {
    s.vline(x, 5, 22, '#4a4557');
    s.vline(x + 1, 5, 22, '#9992a6');
    // Relief medallion
    s.rect(x + 6, 11, 5, 7, '#645e70');
    s.rect(x + 7, 12, 3, 5, '#76c5e8');
    s.px(x + 8, 13, '#d7f4ff');
  }
  s.rect(0, 26, 64, 6, '#595366');
  s.hline(0, 26, 64, '#948da1');
  return s.toTexture({ repeat: true });
}

function generateMagicWater(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(606);
  s.rect(0, 0, 64, 64, '#1f74a8');

  // Crisp pixel ripples
  for (let y = 0; y < 64; y += 4) {
    for (let x = 0; x < 64; x += 8) {
      const shift = (y / 4) % 2 === 0 ? 0 : 4;
      s.hline((x + shift) % 64, y, 5, '#2b95cc');
      s.hline((x + shift + 1) % 64, y + 1, 3, '#52c0eb');
    }
  }
  // Sparkling mana motes on water surface
  for (let i = 0; i < 16; i += 1) {
    const x = Math.floor(rand() * 60) + 2;
    const y = Math.floor(rand() * 60) + 2;
    s.px(x, y, '#e0f7ff');
    s.px(x + 1, y, '#9ae6ff');
  }
  return s.toTexture({ repeat: true });
}

function generateTreeBark(): THREE.CanvasTexture {
  const s = new PixelSurface(32, 64);
  const rand = createSeededRandom(707);
  s.rect(0, 0, 32, 64, '#63432c');
  for (let x = 0; x < 32; x += 4) {
    s.vline(x, 0, 64, '#4a301e');
    s.vline(x + 1, 0, 64, '#7a5438');
    if (rand() > 0.4) {
      s.vline(x + 2, Math.floor(rand() * 20), 28, '#876042');
    }
  }
  // Mossy base roots
  for (let x = 0; x < 32; x += 2) {
    const mh = 4 + Math.floor(rand() * 8);
    s.rect(x, 64 - mh, 2, mh, rand() > 0.5 ? '#4c7d3b' : '#3a632c');
  }
  return s.toTexture({ repeat: true });
}

function generateTreeFoliage(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(808);

  // Layered lush pixel leaf clusters (dark back -> rich mid -> sunlit crown)
  const clusters: ReadonlyArray<readonly [number, number, number, string]> = [
    [32, 36, 22, '#244d2a'],
    [18, 38, 13, '#29572f'],
    [46, 38, 13, '#29572f'],
    [32, 29, 20, '#387035'],
    [20, 30, 14, '#3f7d3a'],
    [44, 30, 14, '#3f7d3a'],
    [32, 22, 16, '#539941'],
    [23, 24, 11, '#5ea847'],
    [41, 24, 11, '#4c8e3d'],
    [30, 16, 11, '#75bd4d'],
    [36, 18, 9, '#69b047'],
    [28, 13, 7, '#94d45b'],
  ];

  for (const [cx, cy, r, col] of clusters) {
    s.circle(cx, cy, r, col);
  }

  // Pixel leaf highlights & tiny warm sunlit blossoms
  for (let i = 0; i < 48; i += 1) {
    const a = rand() * Math.PI * 2;
    const rad = rand() * 19;
    const x = Math.round(32 + Math.cos(a) * rad);
    const y = Math.round(25 + Math.sin(a) * rad * 0.8);
    s.rect(x, y, 2, 1, y < 22 ? '#a9e26b' : '#2d5c30');
  }
  for (let i = 0; i < 7; i += 1) {
    const x = 18 + Math.floor(rand() * 28);
    const y = 14 + Math.floor(rand() * 20);
    s.px(x, y, '#fef08a');
    s.px(x + 1, y, '#fde047');
  }

  s.applyOutline('#162c1c');
  return s.toTexture();
}

function generateRunicRock(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  const rand = createSeededRandom(909);
  s.rect(0, 0, 64, 64, '#6b7075');

  // Faceted boulder planes
  s.polygon(
    [
      [0, 0],
      [64, 0],
      [64, 24],
      [30, 32],
      [0, 20],
    ],
    '#858b91',
  );
  s.polygon(
    [
      [0, 40],
      [34, 34],
      [64, 44],
      [64, 64],
      [0, 64],
    ],
    '#52575e',
  );

  // Mossy crown & speckles
  for (let x = 0; x < 64; x += 2) {
    const mh = 4 + Math.floor(rand() * 8);
    s.rect(x, 0, 2, mh, rand() > 0.5 ? '#558c40' : '#407032');
  }
  for (let i = 0; i < 30; i += 1) {
    s.px(Math.floor(rand() * 64), Math.floor(rand() * 64), rand() > 0.5 ? '#9ba1a8' : '#43474d');
  }

  // Carved luminescent turquoise elder rune in center
  s.line(32, 18, 32, 46, '#38bdf8');
  s.line(22, 26, 32, 18, '#7dd3fc');
  s.line(42, 26, 32, 18, '#7dd3fc');
  s.line(24, 36, 40, 36, '#5eead4');
  s.circle(32, 29, 2, '#e0f2fe');

  return s.toTexture({ repeat: false });
}

function generatePropDandelion(): THREE.CanvasTexture {
  const s = new PixelSurface(32, 32);
  // Crisp grass base
  s.line(10, 30, 7, 22, '#417330');
  s.line(16, 30, 16, 20, '#4f8a39');
  s.line(22, 30, 25, 22, '#417330');
  // Tall golden dandelion stem
  s.line(12, 30, 10, 14, '#5fa142');
  s.circle(10, 12, 4, '#facc15');
  s.circle(10, 11, 2.5, '#fef08a');
  // Fluffy white dandelion seed head
  s.line(20, 30, 22, 11, '#5fa142');
  s.circle(22, 10, 4.5, '#e2e8f0');
  s.circle(22, 9, 3, '#ffffff');
  s.px(17, 7, '#ffffff');
  s.px(27, 6, '#ffffff');
  s.px(24, 4, '#f8fafc');
  s.applyOutline('#1e3819');
  return s.toTexture();
}

function generatePropWildflower(): THREE.CanvasTexture {
  const s = new PixelSurface(32, 32);
  // Lush leaves
  s.line(10, 30, 8, 17, '#468034');
  s.line(16, 30, 16, 13, '#57993f');
  s.line(22, 30, 24, 18, '#468034');
  // Lavender, sky-blue, and rose blossoms
  s.circle(8, 15, 3, '#a78bfa');
  s.px(8, 15, '#fef08a');
  s.circle(16, 11, 3.5, '#60a5fa');
  s.px(16, 11, '#ffffff');
  s.circle(24, 16, 3, '#f472b6');
  s.px(24, 16, '#fef08a');
  s.applyOutline('#1d331a');
  return s.toTexture();
}

function generatePropTallGrass(): THREE.CanvasTexture {
  const s = new PixelSurface(32, 32);
  const blades: ReadonlyArray<readonly [number, number, number, string]> = [
    [8, 30, 14, '#3d702d'],
    [11, 30, 10, '#5a9940'],
    [15, 30, 8, '#73ba4e'],
    [19, 30, 11, '#508c3a'],
    [23, 30, 15, '#3d702d'],
  ];
  for (const [x, y0, y1, col] of blades) {
    s.line(x, y0, x + (x < 16 ? -3 : 3), y1, col);
    s.line(x + 1, y0, x + (x < 16 ? -2 : 4), y1 + 1, col);
  }
  s.applyOutline('#1a3316');
  return s.toTexture();
}

function generatePropLantern(): THREE.CanvasTexture {
  const s = new PixelSurface(32, 32);
  // Floating ornate medieval wrought-iron magic lantern
  s.rect(14, 2, 4, 3, '#d4a64a'); // top ring
  s.polygon(
    [
      [16, 5],
      [25, 10],
      [7, 10],
    ],
    '#343040',
  );
  s.hline(8, 10, 16, '#d4a64a');
  // Glowing golden crystal chamber
  s.rect(10, 11, 12, 13, '#ffb833');
  s.rect(12, 12, 8, 11, '#ffe580');
  s.rect(14, 14, 4, 7, '#fffbeb');
  // Iron ribs
  s.vline(10, 11, 13, '#2b2736');
  s.vline(21, 11, 13, '#2b2736');
  s.vline(16, 11, 13, '#473e57');
  // Bottom finial
  s.hline(9, 24, 14, '#d4a64a');
  s.polygon(
    [
      [10, 25],
      [22, 25],
      [16, 30],
    ],
    '#343040',
  );
  s.px(16, 30, '#f5d26b');
  s.applyOutline('#1a1523');
  return s.toTexture();
}

function generatePropTorch(): THREE.CanvasTexture {
  const s = new PixelSurface(24, 32);
  // Iron wall sconce
  s.rect(10, 18, 4, 12, '#3d3847');
  s.rect(8, 16, 8, 3, '#c49841');
  // Layered pixel flame
  s.ellipse(12, 12, 5, 6, '#f97316');
  s.ellipse(12, 11, 3.5, 4.5, '#facc15');
  s.ellipse(12, 11, 2, 2.8, '#fffbeb');
  s.px(12, 4, '#fde047');
  s.applyOutline('#24161a');
  return s.toTexture();
}

function generatePropCrystalPool(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  // Organic shimmering crystal pond for Crystal Frogs in Prados
  s.ellipse(32, 32, 29, 24, '#4e7c3e');
  s.ellipse(32, 32, 26, 21, '#857d6e');
  s.ellipse(32, 32, 23, 18, '#1f7fb5');
  s.ellipse(31, 31, 19, 14, '#38bdf8');
  s.ellipse(29, 29, 13, 9, '#7dd3fc');
  // Sparkle ripples
  s.hline(20, 27, 8, '#e0f2fe');
  s.hline(34, 34, 9, '#e0f2fe');
  s.hline(25, 38, 6, '#bae6fd');
  // Tiny lily pads
  s.circle(44, 24, 4, '#3f8a3b');
  s.px(44, 24, '#f472b6');
  s.circle(18, 36, 3.5, '#4c9c44');
  return s.toTexture();
}

function generateHouseBanner(ramp: HousePaletteRamp): THREE.CanvasTexture {
  const s = new PixelSurface(32, 64);
  // Top gilded crossbar
  s.rect(2, 2, 28, 3, '#d4a64a');
  s.px(3, 2, '#f7df94');
  s.px(28, 2, '#f7df94');
  // Hanging swallowtail medieval banner
  s.rect(5, 5, 22, 46, ramp.base);
  s.polygon(
    [
      [5, 51],
      [16, 51],
      [5, 61],
    ],
    ramp.base,
  );
  s.polygon(
    [
      [16, 51],
      [27, 51],
      [27, 61],
    ],
    ramp.base,
  );
  // Shading folds
  s.vline(7, 5, 52, ramp.light);
  s.vline(24, 5, 52, ramp.shadow);
  // House secondary border trim
  s.vline(5, 5, 55, ramp.secondary);
  s.vline(26, 5, 55, ramp.secondary);
  s.hline(5, 7, 22, ramp.secondary);
  s.hline(5, 48, 22, ramp.secondary);
  // Central glowing diamond crest
  s.polygon(
    [
      [16, 16],
      [23, 27],
      [16, 38],
      [9, 27],
    ],
    ramp.secondary,
  );
  s.polygon(
    [
      [16, 20],
      [20, 27],
      [16, 34],
      [12, 27],
    ],
    ramp.accent,
  );
  s.circle(16, 27, 2, ramp.accentGlow);
  s.applyOutline('#191424');
  return s.toTexture();
}

// ---------------------------------------------------------------------------
// VFX & Reticle Pixel Textures
// ---------------------------------------------------------------------------

function generateMagicCircle(): THREE.CanvasTexture {
  const s = new PixelSurface(128, 128);
  const cx = 64;
  const cy = 64;
  // Crisp concentric arcane rings
  s.ring(cx, cy, 60, 57, '#ffffff');
  s.ring(cx, cy, 52, 50, '#d8e8ff');
  s.ring(cx, cy, 34, 32, '#ffffff');
  s.ring(cx, cy, 12, 10, '#ffffff');

  // Dual rotated squares forming an 8-point arcane octagram
  for (let rot = 0; rot < 2; rot += 1) {
    const offset = rot * (Math.PI / 4);
    const r = 49;
    for (let i = 0; i < 4; i += 1) {
      const a0 = offset + (i * Math.PI) / 2;
      const a1 = offset + ((i + 1) * Math.PI) / 2;
      s.line(
        cx + Math.cos(a0) * r,
        cy + Math.sin(a0) * r,
        cx + Math.cos(a1) * r,
        cy + Math.sin(a1) * r,
        '#e8f3ff',
      );
    }
  }

  // Pixel rune glyphs around perimeter band
  for (let i = 0; i < 16; i += 1) {
    const a = (i * Math.PI * 2) / 16;
    const rx = Math.round(cx + Math.cos(a) * 55);
    const ry = Math.round(cy + Math.sin(a) * 55);
    s.rect(rx - 1, ry - 1, 3, 3, '#ffffff');
  }
  return s.toTexture();
}

function generateTelegraphCircle(): THREE.CanvasTexture {
  const s = new PixelSurface(128, 128);
  const cx = 64;
  const cy = 64;
  // Bold outer warning border
  s.ring(cx, cy, 61, 55, '#ffffff');
  s.ring(cx, cy, 48, 46, '#ffe4e6');
  // Soft translucent pixel-dithered danger fill
  for (let y = 10; y < 118; y += 2) {
    for (let x = 10; x < 118; x += 2) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d < 54) {
        s.px(x, y, 'rgba(255,255,255,0.42)');
      }
    }
  }
  // 8 directional hazard chevron ticks pointing inward
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    const x0 = cx + Math.cos(a) * 54;
    const y0 = cy + Math.sin(a) * 54;
    const x1 = cx + Math.cos(a) * 42;
    const y1 = cy + Math.sin(a) * 42;
    s.line(x0, y0, x1, y1, '#ffffff');
  }
  return s.toTexture();
}

function generateSelectionRing(): THREE.CanvasTexture {
  const s = new PixelSurface(64, 64);
  s.ring(32, 32, 29, 26, '#ffffff');
  s.ring(32, 32, 21, 19.5, '#fef08a');
  // Four crisp RO-style cardinal pointers
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2;
    const px = Math.round(32 + Math.cos(a) * 25);
    const py = Math.round(32 + Math.sin(a) * 25);
    s.rect(px - 2, py - 2, 5, 5, '#ffffff');
  }
  return s.toTexture();
}

function generatePortalVortex(): THREE.CanvasTexture {
  const s = new PixelSurface(128, 128);
  const cx = 64;
  const cy = 64;
  s.ring(cx, cy, 60, 56, '#fde68a');
  s.ring(cx, cy, 55, 52, '#38bdf8');
  s.circle(cx, cy, 51, 'rgba(30, 58, 138, 0.55)');
  // Swirling starry arms
  for (let arm = 0; arm < 4; arm += 1) {
    const baseAngle = (arm * Math.PI) / 2;
    for (let step = 4; step < 52; step += 1) {
      const a = baseAngle + step * 0.085;
      const px = Math.round(cx + Math.cos(a) * step);
      const py = Math.round(cy + Math.sin(a) * step);
      const col = step < 18 ? '#ffffff' : step < 36 ? '#7dd3fc' : '#c084fc';
      s.rect(px - 1, py - 1, 3, 3, col);
    }
  }
  s.circle(cx, cy, 12, '#e0f2fe');
  s.circle(cx, cy, 6, '#ffffff');
  return s.toTexture();
}

function generateGroundShadow(): THREE.CanvasTexture {
  const s = new PixelSurface(32, 32);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      const nx = (x + 0.5 - 16) / 14;
      const ny = (y + 0.5 - 16) / 10;
      const d = nx * nx + ny * ny;
      if (d <= 0.65) {
        s.px(x, y, 'rgba(12, 10, 22, 0.52)');
      } else if (d <= 1.0 && (x + y) % 2 === 0) {
        s.px(x, y, 'rgba(12, 10, 22, 0.34)');
      }
    }
  }
  return s.toTexture();
}

function generateParticleSpark(): THREE.CanvasTexture {
  const s = new PixelSurface(16, 16);
  // Crisp 4-point pixel star
  s.rect(7, 1, 2, 14, '#ffffff');
  s.rect(1, 7, 14, 2, '#ffffff');
  s.rect(5, 5, 6, 6, '#ffffff');
  s.px(4, 4, 'rgba(255,255,255,0.7)');
  s.px(11, 4, 'rgba(255,255,255,0.7)');
  s.px(4, 11, 'rgba(255,255,255,0.7)');
  s.px(11, 11, 'rgba(255,255,255,0.7)');
  return s.toTexture();
}

function generateParticleGlow(): THREE.CanvasTexture {
  const s = new PixelSurface(16, 16);
  s.circle(8, 8, 6, 'rgba(255,255,255,0.28)');
  s.circle(8, 8, 4, 'rgba(255,255,255,0.68)');
  s.circle(8, 8, 2, '#ffffff');
  return s.toTexture();
}

// ---------------------------------------------------------------------------
// Playable Character Generator (48x64 Ragnarok Online Chibi-Anime Wizard)
// ---------------------------------------------------------------------------

function getClassVisualStyle(classId: ClassId): {
  hairBase: string;
  hairLight: string;
  hairDark: string;
  gemColor: string;
  gemGlow: string;
  tunicBase: string;
  tunicShadow: string;
  staffWood: string;
  hasShield: boolean;
  hasPlume: boolean;
} {
  switch (classId) {
    case 'elementalista':
      return {
        hairBase: '#4b335c',
        hairLight: '#7c5691',
        hairDark: '#2f1e3d',
        gemColor: '#38bdf8',
        gemGlow: '#e0f2fe',
        tunicBase: '#e8e2d5',
        tunicShadow: '#c7beae',
        staffWood: '#784829',
        hasShield: false,
        hasPlume: false,
      };
    case 'guardiao-egide':
      return {
        hairBase: '#8c5c32',
        hairLight: '#bd8753',
        hairDark: '#59371b',
        gemColor: '#facc15',
        gemGlow: '#fef9c3',
        tunicBase: '#cbd5e1',
        tunicShadow: '#94a3b8',
        staffWood: '#94a3b8',
        hasShield: true,
        hasPlume: false,
      };
    case 'invocador':
      return {
        hairBase: '#2c4a52',
        hairLight: '#4e7c87',
        hairDark: '#1a2e33',
        gemColor: '#c084fc',
        gemGlow: '#f3e8ff',
        tunicBase: '#ede6d8',
        tunicShadow: '#cfc5b4',
        staffWood: '#5c3c2e',
        hasShield: false,
        hasPlume: true,
      };
    case 'ocultista':
      return {
        hairBase: '#272338',
        hairLight: '#494263',
        hairDark: '#14111f',
        gemColor: '#a855f7',
        gemGlow: '#f3e8ff',
        tunicBase: '#3f384f',
        tunicShadow: '#2a2436',
        staffWood: '#3a2d47',
        hasShield: false,
        hasPlume: false,
      };
    case 'taumaturgo':
      return {
        hairBase: '#c79c56',
        hairLight: '#ebd094',
        hairDark: '#8f6930',
        gemColor: '#4ade80',
        gemGlow: '#dcfce7',
        tunicBase: '#f8f5ec',
        tunicShadow: '#ddd5c2',
        staffWood: '#a37b4b',
        hasShield: false,
        hasPlume: true,
      };
    case 'iniciado':
    default:
      return {
        hairBase: '#6e4733',
        hairLight: '#9c6c51',
        hairDark: '#472c1e',
        gemColor: '#fbbf24',
        gemGlow: '#fef3c7',
        tunicBase: '#e8e2d5',
        tunicShadow: '#c7beae',
        staffWood: '#7a5233',
        hasShield: false,
        hasPlume: false,
      };
  }
}

function drawPlayerSurface(
  ramp: HousePaletteRamp,
  classId: ClassId,
  facing: Direction4,
  animState: AnimState,
  frame: number,
): PixelSurface {
  // Mirror east to obtain west cleanly while keeping hat & cloak natural
  if (facing === 'west') {
    return drawPlayerSurface(ramp, classId, 'east', animState, frame).flipHorizontal();
  }

  const s = new PixelSurface(48, 64);
  const style = getClassVisualStyle(classId);

  // Special KO pose (fallen chibi wizard + tilted hat)
  if (animState === 'ko') {
    s.ellipse(24, 52, 14, 5, ramp.base);
    s.ellipse(24, 51, 12, 4, ramp.light);
    s.circle(15, 49, 6, '#fcd5b5');
    s.hline(12, 49, 2, '#2d1e2f');
    s.hline(16, 49, 2, '#2d1e2f');
    // Tilted pointed hat beside head
    s.polygon(
      [
        [4, 49],
        [15, 42],
        [17, 52],
      ],
      ramp.base,
    );
    s.hline(6, 50, 10, ramp.secondary);
    // Boots sticking out right
    s.rect(35, 50, 5, 4, '#3a2a24');
    // Dizzy stars
    s.px(12, 40, '#fde047');
    s.px(18, 38, '#fef08a');
    s.px(22, 41, '#fde047');
    s.applyOutline('#1a1426');
    return s;
  }

  const isWalk = animState === 'walk';
  const isCast = animState === 'cast';
  const isSit = animState === 'sit';
  const isHit = animState === 'hit';

  const walkPhase = frame % 4;
  const bob = isSit
    ? 6
    : isWalk
      ? walkPhase === 1 || walkPhase === 3
        ? -2
        : 0
      : isCast
        ? frame % 2 === 0
          ? -1
          : -2
        : frame % 2 === 1
          ? 1
          : 0;
  const recoilX = isHit ? -2 : 0;
  const cx = 24 + recoilX;
  const capeSway = isCast ? (frame % 2 === 0 ? 3 : 4) : isWalk ? (walkPhase % 2 === 0 ? 2 : 1) : frame % 2;

  const skin = '#fde0c4';
  const skinShadow = '#e6b894';
  const bootCol = '#3b2924';
  const bootHi = '#5c4138';

  // ---- SOUTH (Front View) ----
  if (facing === 'south') {
    // 1. Back flowing cloak behind body
    s.polygon(
      [
        [cx - 10, 34 + bob],
        [cx + 10, 34 + bob],
        [cx + 13 + capeSway, 54 + bob],
        [cx - 13 - capeSway, 54 + bob],
      ],
      ramp.shadow,
    );
    s.hline(cx - 13 - capeSway, 54 + bob, 26 + capeSway * 2, ramp.secondary);

    // 2. Boots / Legs
    if (isSit) {
      s.rect(cx - 8, 53 + bob, 6, 4, bootCol);
      s.rect(cx + 2, 53 + bob, 6, 4, bootCol);
      s.hline(cx - 7, 53 + bob, 4, bootHi);
      s.hline(cx + 3, 53 + bob, 4, bootHi);
    } else {
      const leftStep = isWalk ? (walkPhase === 1 ? -2 : walkPhase === 3 ? 2 : 0) : 0;
      const rightStep = -leftStep;
      s.rect(cx - 6, 52 + bob + leftStep, 5, 7, bootCol);
      s.rect(cx + 1, 52 + bob + rightStep, 5, 7, bootCol);
      s.hline(cx - 5, 53 + bob + leftStep, 3, bootHi);
      s.hline(cx + 2, 53 + bob + rightStep, 3, bootHi);
    }

    // 3. Scholar Tunic + House Cloak Front Panels
    s.rect(cx - 7, 35 + bob, 14, 18, style.tunicBase);
    s.rect(cx - 7, 45 + bob, 14, 8, style.tunicShadow);
    // House sash & belt
    s.rect(cx - 7, 43 + bob, 14, 3, ramp.deep);
    s.rect(cx - 2, 43 + bob, 4, 3, ramp.secondary);
    s.px(cx, 44 + bob, ramp.accent);
    // Cloak shoulder mantle & open front lapels in House primary + secondary trim
    s.polygon(
      [
        [cx - 10, 34 + bob],
        [cx - 3, 35 + bob],
        [cx - 5, 52 + bob],
        [cx - 12 - Math.floor(capeSway / 2), 51 + bob],
      ],
      ramp.base,
    );
    s.polygon(
      [
        [cx + 10, 34 + bob],
        [cx + 3, 35 + bob],
        [cx + 5, 52 + bob],
        [cx + 12 + Math.floor(capeSway / 2), 51 + bob],
      ],
      ramp.base,
    );
    // Cloak collar & gilded clasp
    s.rect(cx - 9, 33 + bob, 18, 4, ramp.light);
    s.rect(cx - 3, 34 + bob, 6, 3, ramp.secondary);
    s.rect(cx - 1, 35 + bob, 2, 2, ramp.accent);
    // Gold vertical trim along cloak front
    s.vline(cx - 4, 37 + bob, 15, ramp.secondary);
    s.vline(cx + 4, 37 + bob, 15, ramp.secondary);

    // Optional Guardião de Égide pauldrons & buckler
    if (style.hasShield) {
      s.rect(cx - 11, 34 + bob, 4, 4, '#cbd5e1');
      s.rect(cx + 7, 34 + bob, 4, 4, '#cbd5e1');
      s.ellipse(cx - 10, 44 + bob, 4, 5, '#2563eb');
      s.ellipse(cx - 10, 44 + bob, 2.5, 3.5, '#60a5fa');
      s.px(cx - 10, 44 + bob, '#fef08a');
    }

    // 4. Expressive Chibi-Anime Head
    s.ellipse(cx, 25 + bob, 8.5, 8, skin);
    s.hline(cx - 5, 32 + bob, 10, skinShadow);
    // Hair framing face
    s.ellipse(cx, 21 + bob, 9.5, 5.5, style.hairBase);
    s.rect(cx - 9, 21 + bob, 3, 10, style.hairBase);
    s.rect(cx + 6, 21 + bob, 3, 10, style.hairBase);
    s.rect(cx - 8, 20 + bob, 16, 3, style.hairLight);
    // Bangs
    s.rect(cx - 6, 21 + bob, 3, 3, style.hairBase);
    s.rect(cx - 1, 21 + bob, 4, 3, style.hairDark);
    s.rect(cx + 4, 21 + bob, 3, 2, style.hairBase);
    // Anime eyes (deep navy/house iris + bright white sparkle!)
    s.rect(cx - 5, 25 + bob, 3, 4, '#1b1d36');
    s.rect(cx + 2, 25 + bob, 3, 4, '#1b1d36');
    s.px(cx - 4, 27 + bob, ramp.accent);
    s.px(cx + 3, 27 + bob, ramp.accent);
    s.px(cx - 5, 25 + bob, '#ffffff');
    s.px(cx + 2, 25 + bob, '#ffffff');
    // Rosy cheeks
    s.px(cx - 6, 29 + bob, '#f59e9e');
    s.px(cx + 5, 29 + bob, '#f59e9e');

    // 5. Iconic Pointed Wizard Hat (House Colored!)
    s.ellipse(cx, 18 + bob, 14, 3.5, ramp.shadow);
    s.ellipse(cx, 17 + bob, 13, 2.8, ramp.base);
    s.polygon(
      [
        [cx - 9, 17 + bob],
        [cx + 9, 17 + bob],
        [cx + 2, 4 + bob],
        [cx - 3, 7 + bob],
      ],
      ramp.base,
    );
    // Bent whimsical wizard tip
    s.polygon(
      [
        [cx - 1, 6 + bob],
        [cx + 5, 4 + bob],
        [cx + 10, 8 + bob],
        [cx + 4, 9 + bob],
      ],
      ramp.light,
    );
    // Hat band & buckle in House secondary/accent
    s.rect(cx - 8, 15 + bob, 16, 2, ramp.secondary);
    s.rect(cx - 2, 14 + bob, 4, 3, ramp.secondaryLight);
    s.px(cx, 15 + bob, ramp.accent);
    if (style.hasPlume) {
      s.line(cx + 7, 15 + bob, cx + 12, 8 + bob, ramp.accent);
      s.line(cx + 8, 15 + bob, cx + 13, 9 + bob, ramp.accentGlow);
    }

    // 6. Staff / Wand with Glowing Gem in Right Hand
    const staffX = isCast ? cx + 13 : cx + 11;
    const staffTop = isCast ? 14 + bob : 24 + bob;
    const staffBot = isCast ? 44 + bob : 56 + bob;
    s.vline(staffX, staffTop, staffBot - staffTop, style.staffWood);
    s.vline(staffX + 1, staffTop, staffBot - staffTop, shadeHex(style.staffWood, -0.25));
    // Hand gripping staff
    s.rect(staffX - 1, isCast ? 31 + bob : 41 + bob, 3, 3, skin);
    // Glowing focus gem
    s.circle(staffX, staffTop, isCast ? 4 : 2.8, style.gemColor);
    s.circle(staffX, staffTop, isCast ? 2.2 : 1.4, style.gemGlow);
    if (isCast) {
      s.px(staffX - 5, staffTop - 2, '#ffffff');
      s.px(staffX + 5, staffTop - 3, ramp.accentGlow);
      s.px(staffX, staffTop - 6, '#ffffff');
    }
  }
  // ---- NORTH (Back View — Full Glorious House Cloak!) ----
  else if (facing === 'north') {
    const leftStep = isWalk ? (walkPhase === 1 ? -2 : walkPhase === 3 ? 2 : 0) : 0;
    const rightStep = -leftStep;
    if (!isSit) {
      s.rect(cx - 6, 52 + bob + leftStep, 5, 7, bootCol);
      s.rect(cx + 1, 52 + bob + rightStep, 5, 7, bootCol);
    }

    // Staff peeking at right
    const staffX = cx + 11;
    const staffTop = isCast ? 14 + bob : 23 + bob;
    s.vline(staffX, staffTop, 33, style.staffWood);
    s.circle(staffX, staffTop, isCast ? 4 : 2.8, style.gemColor);
    s.circle(staffX, staffTop, isCast ? 2 : 1.3, style.gemGlow);

    // Full flowing House Cloak across back
    s.polygon(
      [
        [cx - 10, 33 + bob],
        [cx + 10, 33 + bob],
        [cx + 13 + capeSway, 54 + bob],
        [cx - 13 - capeSway, 54 + bob],
      ],
      ramp.base,
    );
    // Cloak vertical folds & highlight
    s.vline(cx - 5, 35 + bob, 18, ramp.shadow);
    s.vline(cx + 5, 35 + bob, 18, ramp.shadow);
    s.vline(cx - 2, 35 + bob, 18, ramp.light);
    // Golden House hem trim
    s.hline(cx - 12 - capeSway, 52 + bob, 24 + capeSway * 2, ramp.secondary);
    s.hline(cx - 13 - capeSway, 54 + bob, 26 + capeSway * 2, ramp.secondaryDark);
    // House Diamond Emblem on back of cloak!
    s.polygon(
      [
        [cx, 38 + bob],
        [cx + 4, 43 + bob],
        [cx, 48 + bob],
        [cx - 4, 43 + bob],
      ],
      ramp.secondary,
    );
    s.circle(cx, 43 + bob, 1.8, ramp.accent);
    // Shoulder mantle
    s.ellipse(cx, 35 + bob, 10, 3, ramp.light);

    // Back of hair & head
    s.ellipse(cx, 26 + bob, 8.5, 7.5, style.hairBase);
    s.ellipse(cx, 24 + bob, 7.5, 4.5, style.hairLight);
    s.rect(cx - 7, 29 + bob, 14, 4, style.hairDark);

    // Wizard Hat from behind
    s.ellipse(cx, 18 + bob, 14, 3.5, ramp.shadow);
    s.ellipse(cx, 17 + bob, 13, 2.8, ramp.base);
    s.polygon(
      [
        [cx - 9, 17 + bob],
        [cx + 9, 17 + bob],
        [cx - 2, 4 + bob],
        [cx - 9, 8 + bob],
      ],
      ramp.base,
    );
    s.rect(cx - 8, 15 + bob, 16, 2, ramp.secondary);
  }
  // ---- EAST (Side Profile — Dynamic Billowing Cape!) ----
  else {
    const stride = isWalk ? (walkPhase === 1 ? 3 : walkPhase === 3 ? -3 : 0) : 0;
    // Trailing flowing House Cloak behind character
    s.polygon(
      [
        [cx - 4, 34 + bob],
        [cx + 3, 35 + bob],
        [cx - 2, 53 + bob],
        [cx - 14 - capeSway, 52 + bob],
        [cx - 11 - capeSway, 40 + bob],
      ],
      ramp.base,
    );
    s.line(cx - 13 - capeSway, 52 + bob, cx - 2, 53 + bob, ramp.secondary);
    s.vline(cx - 7, 37 + bob, 14, ramp.shadow);

    // Boots
    if (isSit) {
      s.rect(cx + 1, 53 + bob, 7, 4, bootCol);
    } else {
      s.rect(cx - 3 - stride, 52 + bob, 5, 7, shadeHex(bootCol, -0.2));
      s.rect(cx + stride, 52 + bob, 5, 7, bootCol);
      s.hline(cx + 1 + stride, 53 + bob, 3, bootHi);
    }

    // Body tunic & side mantle
    s.rect(cx - 5, 35 + bob, 11, 18, style.tunicBase);
    s.rect(cx - 5, 43 + bob, 11, 3, ramp.deep);
    s.rect(cx + 2, 43 + bob, 3, 3, ramp.secondary);
    s.polygon(
      [
        [cx - 7, 34 + bob],
        [cx + 6, 34 + bob],
        [cx + 4, 41 + bob],
        [cx - 9, 42 + bob],
      ],
      ramp.light,
    );
    s.hline(cx - 6, 34 + bob, 12, ramp.secondary);

    if (style.hasShield) {
      s.ellipse(cx + 6, 44 + bob, 3.5, 5, '#2563eb');
      s.ellipse(cx + 6, 44 + bob, 2, 3.5, '#60a5fa');
    }

    // Head profile
    s.ellipse(cx + 1, 25 + bob, 7.5, 7.8, skin);
    // Hair covering back of head & flowing bangs
    s.ellipse(cx - 2, 23 + bob, 7.5, 6.5, style.hairBase);
    s.rect(cx - 8, 22 + bob, 6, 10, style.hairBase);
    s.rect(cx - 6, 20 + bob, 11, 3, style.hairLight);
    // Expressive side eye
    s.rect(cx + 4, 25 + bob, 3, 4, '#1b1d36');
    s.px(cx + 5, 27 + bob, ramp.accent);
    s.px(cx + 4, 25 + bob, '#ffffff');
    s.px(cx + 5, 29 + bob, '#f59e9e');

    // Wizard hat angled forward with jaunty trailing tip
    s.ellipse(cx + 1, 18 + bob, 13, 3.2, ramp.shadow);
    s.ellipse(cx + 1, 17 + bob, 12, 2.5, ramp.base);
    s.polygon(
      [
        [cx - 8, 17 + bob],
        [cx + 8, 17 + bob],
        [cx - 4, 5 + bob],
        [cx - 12, 9 + bob],
      ],
      ramp.base,
    );
    s.rect(cx - 7, 15 + bob, 14, 2, ramp.secondary);
    s.px(cx + 4, 15 + bob, ramp.accent);
    if (style.hasPlume) {
      s.line(cx - 5, 14 + bob, cx - 12, 8 + bob, ramp.accent);
      s.line(cx - 6, 15 + bob, cx - 13, 9 + bob, ramp.accentGlow);
    }

    // Staff held forward
    const staffX = isCast ? cx + 13 : cx + 10;
    const staffTop = isCast ? 15 + bob : 24 + bob;
    s.vline(staffX, staffTop, 32, style.staffWood);
    s.rect(staffX - 2, isCast ? 31 + bob : 40 + bob, 3, 3, skin);
    s.circle(staffX, staffTop, isCast ? 4 : 2.8, style.gemColor);
    s.circle(staffX, staffTop, isCast ? 2.2 : 1.4, style.gemGlow);
  }

  s.applyOutline('#1a1426');
  if (isHit) {
    s.tintOverlay('#ff6b6b', 0.42);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Unique NPC Pixel-Art Sprites (48x64 px)
// ---------------------------------------------------------------------------

function drawNpcSurface(defId: string, frame: number): PixelSurface {
  const s = new PixelSurface(48, 64);
  const bob = frame % 2 === 1 ? 1 : 0;
  const cx = 24;

  if (defId.includes('mentor')) {
    // Mentor Alaric — Royal-Blue Archmage with Flowing Silver Beard & Astral Staff
    s.polygon(
      [
        [cx - 11, 34 + bob],
        [cx + 11, 34 + bob],
        [cx + 14, 59],
        [cx - 14, 59],
      ],
      '#1e3a8a',
    );
    s.rect(cx - 4, 36 + bob, 8, 22, '#2563eb');
    s.vline(cx - 4, 36 + bob, 22, '#f5c542');
    s.vline(cx + 4, 36 + bob, 22, '#f5c542');
    s.hline(cx - 13, 56, 26, '#f5c542');
    // Astral shoulder mantle
    s.ellipse(cx, 35 + bob, 12, 4, '#1d4ed8');
    s.hline(cx - 10, 35 + bob, 20, '#fde047');
    // Wise face + glorious white beard
    s.ellipse(cx, 25 + bob, 7.5, 7, '#f8d4b4');
    s.rect(cx - 4, 24 + bob, 2, 2, '#1e293b');
    s.rect(cx + 2, 24 + bob, 2, 2, '#1e293b');
    s.polygon(
      [
        [cx - 6, 28 + bob],
        [cx + 6, 28 + bob],
        [cx + 4, 41 + bob],
        [cx, 44 + bob],
        [cx - 4, 41 + bob],
      ],
      '#f1f5f9',
    );
    s.vline(cx - 2, 30 + bob, 11, '#cbd5e1');
    s.vline(cx + 2, 30 + bob, 10, '#cbd5e1');
    // Archmage tall pointed hat
    s.ellipse(cx, 18 + bob, 14, 3.5, '#172554');
    s.polygon(
      [
        [cx - 9, 18 + bob],
        [cx + 9, 18 + bob],
        [cx + 1, 2 + bob],
      ],
      '#1e40af',
    );
    s.rect(cx - 8, 16 + bob, 16, 2, '#facc15');
    s.px(cx, 10 + bob, '#fef08a');
    s.px(cx - 3, 13 + bob, '#fde047');
    // Sapphire Oak Staff
    s.vline(cx + 13, 16 + bob, 43, '#7c4a24');
    s.circle(cx + 13, 15 + bob, 3.5, '#38bdf8');
    s.circle(cx + 13, 15 + bob, 1.8, '#ffffff');
  } else if (defId.includes('pocoes') || defId.includes('alchemist')) {
    // Mestra Isolde — Emerald Alchemist with Potion Belt & Bubbling Cauldron!
    // Little bubbling copper-iron cauldron beside her
    s.ellipse(10, 54, 7, 5, '#334155');
    s.ellipse(10, 50, 6, 2.5, '#475569');
    s.ellipse(10, 50, 4.5, 1.5, '#34d399');
    s.circle(9, 45 - bob * 2, 1.5, '#6ee7b7');
    s.circle(12, 42 - bob, 1.2, '#a7f3d0');

    // Emerald apothecary dress & leather apron
    s.polygon(
      [
        [cx - 8, 35 + bob],
        [cx + 10, 35 + bob],
        [cx + 13, 59],
        [cx - 10, 59],
      ],
      '#166534',
    );
    s.rect(cx - 5, 37 + bob, 11, 19, '#a16207');
    // Colorful potion vials on belt
    s.rect(cx - 6, 44 + bob, 13, 2, '#451a03');
    s.rect(cx - 5, 45 + bob, 3, 4, '#ef4444');
    s.rect(cx - 1, 45 + bob, 3, 4, '#38bdf8');
    s.rect(cx + 3, 45 + bob, 3, 4, '#4ade80');
    // Face & warm auburn braided hair
    s.ellipse(cx + 1, 25 + bob, 7.5, 7.5, '#fde0c4');
    s.ellipse(cx + 1, 21 + bob, 9, 5, '#b45309');
    s.rect(cx - 8, 22 + bob, 3, 12, '#b45309');
    s.rect(cx + 7, 22 + bob, 3, 12, '#92400e');
    s.rect(cx - 3, 25 + bob, 2, 3, '#1e293b');
    s.rect(cx + 3, 25 + bob, 2, 3, '#1e293b');
    s.px(cx - 3, 25 + bob, '#ffffff');
    s.px(cx + 3, 25 + bob, '#ffffff');
    s.px(cx - 4, 29 + bob, '#f59e9e');
    s.px(cx + 5, 29 + bob, '#f59e9e');
    // Herbalist brimmed hat with emerald band
    s.ellipse(cx + 1, 18 + bob, 14, 3.5, '#14532d');
    s.polygon(
      [
        [cx - 7, 17 + bob],
        [cx + 9, 17 + bob],
        [cx + 3, 6 + bob],
      ],
      '#15803d',
    );
    s.rect(cx - 7, 15 + bob, 15, 2, '#facc15');
    // Holding glowing emerald elixir flask
    s.circle(cx + 12, 41 + bob, 3.5, '#34d399');
    s.rect(cx + 11, 36 + bob, 2, 3, '#d1fae5');
    s.px(cx + 11, 40 + bob, '#ffffff');
  } else {
    // Curador Vesper — Twilight-Violet & Gold Seal Curator with Floating Golden Orb!
    s.polygon(
      [
        [cx - 10, 34 + bob],
        [cx + 10, 34 + bob],
        [cx + 13, 59],
        [cx - 13, 59],
      ],
      '#3b1f5e',
    );
    s.rect(cx - 4, 36 + bob, 8, 22, '#4c287a');
    s.vline(cx - 4, 36 + bob, 22, '#e2b144');
    s.vline(cx + 4, 36 + bob, 22, '#e2b144');
    s.ellipse(cx, 35 + bob, 11, 4, '#5b2d91');
    // Hooded cowl & golden spectacles
    s.ellipse(cx, 24 + bob, 9.5, 9, '#2e164a');
    s.ellipse(cx, 26 + bob, 6.5, 6.5, '#f5d2b3');
    s.ring(cx - 3, 26 + bob, 2.5, 1.5, '#facc15');
    s.ring(cx + 3, 26 + bob, 2.5, 1.5, '#facc15');
    s.px(cx - 3, 26 + bob, '#60a5fa');
    s.px(cx + 3, 26 + bob, '#60a5fa');
    // Hovering radiant golden runic orb between hands!
    const orbY = 42 - bob * 2;
    s.circle(cx, orbY, 5, '#f59e0b');
    s.circle(cx, orbY, 3.5, '#fde047');
    s.circle(cx, orbY, 1.8, '#ffffff');
    s.ring(cx, orbY, 7, 6, '#fcd34d');
  }

  s.applyOutline('#1a1426');
  return s;
}

// ---------------------------------------------------------------------------
// Familiars (Summons): Golem de Quartzo & Corvo de Faísca
// ---------------------------------------------------------------------------

function drawSummonSurface(defId: string, facing: Direction4, frame: number): PixelSurface {
  if (facing === 'west') {
    return drawSummonSurface(defId, 'east', frame).flipHorizontal();
  }
  const s = new PixelSurface(48, 56);
  const bob = frame % 2 === 1 ? -2 : 0;
  const cx = 24;

  if (defId.includes('corvo')) {
    // Corvo de Faísca — Electric Arcane Raven with Flapping Wings!
    const wingUp = frame % 2 === 0;
    const cy = 28 + bob;
    // Crackling lightning tail arcs
    s.line(cx - 12, cy + 4, cx - 18, cy + 8, '#38bdf8');
    s.line(cx - 18, cy + 8, cx - 14, cy + 12, '#fde047');
    // Wings
    if (wingUp) {
      s.polygon(
        [
          [cx - 4, cy],
          [cx - 18, cy - 14],
          [cx - 8, cy - 12],
          [cx + 2, cy - 4],
        ],
        '#1e2952',
      );
      s.polygon(
        [
          [cx + 2, cy - 2],
          [cx + 16, cy - 14],
          [cx + 12, cy - 4],
        ],
        '#2e3f78',
      );
      s.line(cx - 17, cy - 13, cx - 9, cy - 11, '#7dd3fc');
      s.line(cx + 15, cy - 13, cx + 11, cy - 5, '#fde047');
    } else {
      s.polygon(
        [
          [cx - 4, cy],
          [cx - 17, cy + 10],
          [cx - 8, cy + 11],
          [cx + 2, cy + 3],
        ],
        '#1e2952',
      );
      s.polygon(
        [
          [cx + 2, cy + 1],
          [cx + 16, cy + 9],
          [cx + 9, cy + 10],
        ],
        '#2e3f78',
      );
      s.line(cx - 16, cy + 10, cx - 9, cy + 10, '#7dd3fc');
    }
    // Sleek raven body & head
    s.ellipse(cx, cy + 2, 7.5, 6, '#1e2952');
    s.ellipse(cx + 3, cy - 4, 5.5, 5, '#2b3b70');
    // Sharp golden beak & electric eye
    s.polygon(
      [
        [cx + 7, cy - 5],
        [cx + 14, cy - 3],
        [cx + 7, cy - 1],
      ],
      '#facc15',
    );
    s.rect(cx + 4, cy - 6, 2, 2, '#38bdf8');
    s.px(cx + 4, cy - 6, '#ffffff');
    // Electric spark crest
    s.px(cx + 1, cy - 11, '#fde047');
    s.px(cx - 2, cy - 9, '#7dd3fc');
  } else {
    // Golem de Quartzo — Crystalline Quartz & Granite Frontline Guardian!
    const cy = 30 + Math.floor(bob / 2);
    // Heavy legs
    s.rect(cx - 9, 43, 6, 10, '#64748b');
    s.rect(cx + 3, 43, 6, 10, '#64748b');
    // Broad stone torso
    s.polygon(
      [
        [cx - 13, cy - 8],
        [cx + 13, cy - 8],
        [cx + 10, cy + 14],
        [cx - 10, cy + 14],
      ],
      '#78716c',
    );
    s.rect(cx - 10, cy - 6, 20, 14, '#94a3b8');
    // Faceted amber-rose quartz crystals bursting from shoulders!
    s.polygon(
      [
        [cx - 15, cy - 6],
        [cx - 11, cy - 18],
        [cx - 5, cy - 8],
      ],
      '#f59e0b',
    );
    s.polygon(
      [
        [cx - 11, cy - 18],
        [cx - 8, cy - 10],
        [cx - 5, cy - 8],
      ],
      '#fde68a',
    );
    s.polygon(
      [
        [cx + 15, cy - 6],
        [cx + 11, cy - 18],
        [cx + 5, cy - 8],
      ],
      '#d97706',
    );
    s.polygon(
      [
        [cx + 11, cy - 18],
        [cx + 9, cy - 9],
        [cx + 5, cy - 8],
      ],
      '#fef08a',
    );
    // Heavy floating granite fists
    s.rect(cx - 18, cy + 2 + bob, 7, 11, '#57534e');
    s.rect(cx + 11, cy + 2 - bob, 7, 11, '#57534e');
    s.hline(cx - 17, cy + 3 + bob, 5, '#a8a29e');
    s.hline(cx + 12, cy + 3 - bob, 5, '#a8a29e');
    // Head & glowing golden runic core
    s.rect(cx - 6, cy - 15, 12, 8, '#64748b');
    s.rect(cx - 4, cy - 12, 3, 2, '#fde047');
    s.rect(cx + 1, cy - 12, 3, 2, '#fde047');
    s.polygon(
      [
        [cx, cy - 3],
        [cx + 5, cy + 3],
        [cx, cy + 9],
        [cx - 5, cy + 3],
      ],
      '#f59e0b',
    );
    s.circle(cx, cy + 3, 2.2, '#fffbeb');
  }

  s.applyOutline('#191426');
  return s;
}

// ---------------------------------------------------------------------------
// All 4 Ring-1 Monsters (Lume, Sapo, Mandrágora, & 80x80 Mini-Boss!)
// ---------------------------------------------------------------------------

function drawMonsterSurface(
  defId: string,
  facing: Direction4,
  animState: AnimState,
  frame: number,
): PixelSurface {
  if (facing === 'west') {
    return drawMonsterSurface(defId, 'east', animState, frame).flipHorizontal();
  }

  const isHit = animState === 'hit';
  const isCast = animState === 'cast';
  const isWalk = animState === 'walk';
  const isKo = animState === 'ko';

  // ---- 4. MINI-BOSS: Guardião de Musgo Antigo (80x80 majestic pixel monolith!) ----
  if (defId === 'guardiao_musgo_antigo') {
    const s = new PixelSurface(80, 80);
    const bob = isWalk ? (frame % 2 === 0 ? -2 : 1) : frame % 2 === 1 ? 1 : 0;
    const cx = 40;

    if (isKo) {
      s.ellipse(cx, 66, 26, 9, '#57534e');
      s.ellipse(cx - 4, 64, 18, 6, '#15803d');
      s.circle(cx, 65, 4, '#a855f7');
      s.applyOutline('#142018');
      return s;
    }

    // Massive mossy stone legs
    const legOff = isWalk ? (frame % 2 === 0 ? 3 : -3) : 0;
    s.rect(cx - 17, 56 + legOff, 12, 18, '#52525b');
    s.rect(cx + 5, 56 - legOff, 12, 18, '#52525b');
    s.rect(cx - 16, 56 + legOff, 10, 5, '#166534');
    s.rect(cx + 6, 56 - legOff, 10, 5, '#166534');

    // Towering carved ancient stone torso
    s.polygon(
      [
        [cx - 23, 24 + bob],
        [cx + 23, 24 + bob],
        [cx + 17, 58 + bob],
        [cx - 17, 58 + bob],
      ],
      '#646b68',
    );
    s.polygon(
      [
        [cx - 19, 26 + bob],
        [cx + 19, 26 + bob],
        [cx + 14, 54 + bob],
        [cx - 14, 54 + bob],
      ],
      '#78807c',
    );

    // Massive cascading emerald moss mantle & hanging vines
    s.ellipse(cx, 24 + bob, 24, 9, '#15803d');
    s.ellipse(cx, 22 + bob, 21, 7, '#22c55e');
    s.ellipse(cx - 12, 20 + bob, 9, 5, '#4ade80');
    s.ellipse(cx + 12, 20 + bob, 9, 5, '#4ade80');
    // Hanging vines
    for (const vx of [-18, -9, 8, 17]) {
      s.rect(cx + vx, 27 + bob, 3, 12 + (Math.abs(vx) % 5), '#16a34a');
      s.px(cx + vx + 1, 35 + bob, '#fde047'); // tiny blossom
    }

    // Colossal runic arms (raised during telegraphed cast!)
    const armY = isCast ? 20 + bob : 34 + bob;
    s.rect(cx - 33, armY, 12, 22, '#575d5a');
    s.rect(cx + 21, armY, 12, 22, '#575d5a');
    s.rect(cx - 32, armY, 10, 6, '#22c55e');
    s.rect(cx + 22, armY, 10, 6, '#22c55e');
    // Glowing runes on forearms
    const armRune = isCast ? '#f59e0b' : '#4ade80';
    s.line(cx - 27, armY + 8, cx - 27, armY + 18, armRune);
    s.line(cx + 27, armY + 8, cx + 27, armY + 18, armRune);

    // Ancient horned stone head & piercing luminescent eyes
    s.rect(cx - 10, 10 + bob, 20, 14, '#5d6360');
    // Antler/branch moss horns
    s.line(cx - 10, 12 + bob, cx - 19, 4 + bob, '#4d3a2a');
    s.line(cx + 10, 12 + bob, cx + 19, 4 + bob, '#4d3a2a');
    s.circle(cx - 18, 5 + bob, 3.5, '#4ade80');
    s.circle(cx + 18, 5 + bob, 3.5, '#4ade80');
    // Glowing eyes
    const eyeCol = isCast ? '#f97316' : '#86efac';
    s.rect(cx - 6, 15 + bob, 4, 3, eyeCol);
    s.rect(cx + 2, 15 + bob, 4, 3, eyeCol);
    s.px(cx - 5, 16 + bob, '#ffffff');
    s.px(cx + 3, 16 + bob, '#ffffff');

    // Pulsing Veil Rift violet fissure in chest core!
    const corePulse = isCast ? 2 : frame % 2;
    s.polygon(
      [
        [cx, 31 + bob - corePulse],
        [cx + 7 + corePulse, 41 + bob],
        [cx, 51 + bob + corePulse],
        [cx - 7 - corePulse, 41 + bob],
      ],
      '#7e22ce',
    );
    s.polygon(
      [
        [cx, 34 + bob],
        [cx + 4 + corePulse, 41 + bob],
        [cx, 48 + bob],
        [cx - 4 - corePulse, 41 + bob],
      ],
      '#c084fc',
    );
    s.circle(cx, 41 + bob, 2.5, '#ffffff');
    // Glowing fissure cracks
    s.line(cx - 7, 41 + bob, cx - 13, 38 + bob, '#a855f7');
    s.line(cx + 7, 41 + bob, cx + 13, 44 + bob, '#a855f7');

    s.applyOutline('#132118');
    if (isHit) s.tintOverlay('#ff6b6b', 0.4);
    return s;
  }

  // ---- 1. Lume Saltitante (48x48 cute glowing Poring-like solar slime!) ----
  if (defId === 'lume_saltitante') {
    const s = new PixelSurface(48, 48);
    const hop = isWalk ? (frame % 2 === 0 ? -5 : 0) : frame % 2 === 1 ? -1 : 0;
    const squashX = isWalk && frame % 2 === 1 ? 15 : 13;
    const squashY = isWalk && frame % 2 === 1 ? 10 : 12;
    const cx = 24;
    const cy = 33 + hop;

    if (isKo) {
      s.ellipse(cx, 40, 15, 4, '#fbbf24');
      s.ellipse(cx, 39, 11, 2.5, '#fef08a');
      s.applyOutline('#452c0c');
      return s;
    }

    // Translucent golden sunlight droplet body
    s.ellipse(cx, cy, squashX, squashY, '#f59e0b');
    s.ellipse(cx, cy - 1, squashX - 2, squashY - 2, '#fde047');
    s.ellipse(cx - 2, cy - 3, squashX - 5, squashY - 5, '#fef9c3');
    // Glossy anime slime specular highlight!
    s.ellipse(cx - 6, cy - 6, 3.5, 2, '#ffffff');
    s.px(cx - 3, cy - 8, '#ffffff');

    // Cute glowing dandelion-wisp sprout on top
    s.line(cx, cy - squashY, cx + 2, cy - squashY - 6, '#f59e0b');
    s.circle(cx + 2, cy - squashY - 7, 3, '#fffbeb');
    s.px(cx + 2, cy - squashY - 7, '#fde047');

    // Adorable Poring-style face
    const faceShift = facing === 'east' ? 3 : 0;
    if (facing !== 'north') {
      s.rect(cx - 5 + faceShift, cy - 1, 2, 4, '#2e1d0d');
      s.rect(cx + 3 + faceShift, cy - 1, 2, 4, '#2e1d0d');
      s.px(cx - 5 + faceShift, cy - 1, '#ffffff');
      s.px(cx + 3 + faceShift, cy - 1, '#ffffff');
      // Rosy blush & tiny happy smile
      s.rect(cx - 8 + faceShift, cy + 2, 2, 1, '#fb7185');
      s.rect(cx + 6 + faceShift, cy + 2, 2, 1, '#fb7185');
      s.hline(cx - 1 + faceShift, cy + 3, 2, '#78350f');
    }

    s.applyOutline('#4a2d0b');
    if (isHit) s.tintOverlay('#ff6b6b', 0.45);
    return s;
  }

  // ---- 2. Sapo de Cristal (48x48 faceted cyan ice-quartz frog!) ----
  if (defId === 'sapo_de_cristal') {
    const s = new PixelSurface(48, 48);
    const hop = isWalk ? (frame % 2 === 0 ? -4 : 0) : 0;
    const cx = 24;
    const cy = 33 + hop;

    if (isKo) {
      s.ellipse(cx, 40, 14, 4, '#0284c7');
      s.ellipse(cx, 39, 10, 2, '#bae6fd');
      s.applyOutline('#0c2842');
      return s;
    }

    // Hind crystal legs
    s.ellipse(cx - 11, cy + 6, 5, 4, '#0369a1');
    s.ellipse(cx + 11, cy + 6, 5, 4, '#0369a1');
    s.rect(cx - 14, cy + 9, 6, 2, '#38bdf8');
    s.rect(cx + 8, cy + 9, 6, 2, '#38bdf8');

    // Faceted ice-crystal amphibian body
    s.polygon(
      [
        [cx - 13, cy + 6],
        [cx - 11, cy - 6],
        [cx, cy - 11],
        [cx + 11, cy - 6],
        [cx + 13, cy + 6],
        [cx, cy + 10],
      ],
      '#0284c7',
    );
    s.polygon(
      [
        [cx - 10, cy + 2],
        [cx - 8, cy - 6],
        [cx, cy - 9],
        [cx + 8, cy - 5],
        [cx + 4, cy + 3],
      ],
      '#38bdf8',
    );
    // Crisp specular crystal ridges & dorsal frost spikes
    s.polygon(
      [
        [cx - 4, cy - 9],
        [cx, cy - 16],
        [cx + 3, cy - 9],
      ],
      '#bae6fd',
    );
    s.polygon(
      [
        [cx - 10, cy - 6],
        [cx - 12, cy - 12],
        [cx - 6, cy - 8],
      ],
      '#7dd3fc',
    );
    s.line(cx - 7, cy - 5, cx, cy - 9, '#e0f2fe');

    // Puffed glowing frost vocal sac (brightens when casting!)
    s.ellipse(cx, cy + 4, isCast ? 8 : 6, isCast ? 5 : 3.5, isCast ? '#e0f2fe' : '#bae6fd');

    // Big expressive amber-gold frog eyes
    const shift = facing === 'east' ? 2 : 0;
    if (facing !== 'north') {
      s.circle(cx - 6 + shift, cy - 6, 3.5, '#0369a1');
      s.circle(cx + 6 + shift, cy - 6, 3.5, '#0369a1');
      s.circle(cx - 6 + shift, cy - 6, 2.3, '#facc15');
      s.circle(cx + 6 + shift, cy - 6, 2.3, '#facc15');
      s.px(cx - 6 + shift, cy - 6, '#1e293b');
      s.px(cx + 6 + shift, cy - 6, '#1e293b');
      s.px(cx - 7 + shift, cy - 7, '#ffffff');
      s.px(cx + 5 + shift, cy - 7, '#ffffff');
    }

    s.applyOutline('#0a243d');
    if (isHit) s.tintOverlay('#ff6b6b', 0.45);
    return s;
  }

  // ---- 3. Broto-Mandrágora (52x56 expressive leafy root creature!) ----
  const s = new PixelSurface(52, 56);
  const bob = isWalk ? (frame % 2 === 0 ? -2 : 1) : frame % 2 === 1 ? 1 : 0;
  const cx = 26;
  const cy = 36 + bob;

  if (isKo) {
    s.ellipse(cx, 48, 13, 5, '#8c6138');
    s.ellipse(cx + 4, 45, 9, 4, '#22c55e');
    s.applyOutline('#241a10');
    return s;
  }

  // Sturdy little root feet
  const stride = isWalk ? (frame % 2 === 0 ? 3 : -3) : 0;
  s.rect(cx - 8 + stride, 46, 5, 7, '#754e2b');
  s.rect(cx + 3 - stride, 46, 5, 7, '#754e2b');

  // Plump earthy mandrake root body
  s.ellipse(cx, cy, 11, 12, '#a67546');
  s.ellipse(cx - 1, cy - 1, 9, 10, '#c49562');
  s.ellipse(cx - 4, cy - 4, 4, 5, '#d9b182');
  // Root crease lines
  s.hline(cx - 6, cy + 6, 5, '#825731');
  s.hline(cx + 2, cy + 4, 5, '#825731');
  // Little twig arms
  s.line(cx - 10, cy, cx - 16, cy - 4 + bob, '#825731');
  s.line(cx + 10, cy, cx + 16, cy - 4 - bob, '#825731');

  // Lush 3-layered emerald leaf crown & budding golden blossom!
  const sway = frame % 2 === 0 ? -1 : 1;
  s.polygon(
    [
      [cx, cy - 11],
      [cx - 15 + sway, cy - 22],
      [cx - 6 + sway, cy - 14],
    ],
    '#16a34a',
  );
  s.polygon(
    [
      [cx, cy - 11],
      [cx + 15 + sway, cy - 22],
      [cx + 6 + sway, cy - 14],
    ],
    '#16a34a',
  );
  s.polygon(
    [
      [cx - 4, cy - 11],
      [cx + sway, cy - 29],
      [cx + 5, cy - 11],
    ],
    '#22c55e',
  );
  s.line(cx, cy - 12, cx + sway, cy - 27, '#86efac');
  // Tiny budding blossom on top
  s.circle(cx + sway, cy - 29, 3, '#fde047');
  s.px(cx + sway, cy - 29, '#fffbeb');

  // Mischievous glowing eyes & cheeky grin
  const shift = facing === 'east' ? 2 : 0;
  if (facing !== 'north') {
    s.rect(cx - 6 + shift, cy - 3, 4, 4, '#241a10');
    s.rect(cx + 2 + shift, cy - 3, 4, 4, '#241a10');
    s.rect(cx - 5 + shift, cy - 2, 2, 2, '#a3e635');
    s.rect(cx + 3 + shift, cy - 2, 2, 2, '#a3e635');
    s.px(cx - 5 + shift, cy - 2, '#ffffff');
    s.px(cx + 3 + shift, cy - 2, '#ffffff');
    // Cheeky leaf-grin
    s.hline(cx - 3 + shift, cy + 4, 6, '#3b2413');
    s.px(cx - 4 + shift, cy + 3, '#3b2413');
    s.px(cx + 3 + shift, cy + 3, '#3b2413');
  }

  s.applyOutline('#1e2414');
  if (isHit) s.tintOverlay('#ff6b6b', 0.45);
  return s;
}

// ---------------------------------------------------------------------------
// PixelArtAtlas Class — Cached Texture Registry with Full Clean Dispose
// ---------------------------------------------------------------------------

export class PixelArtAtlas {
  private readonly houseRamps = new Map<HouseId, HousePaletteRamp>();
  private readonly envCache = new Map<EnvironmentTextureId, THREE.CanvasTexture>();
  private readonly bannerCache = new Map<HouseId, THREE.CanvasTexture>();
  private readonly spriteCache = new Map<string, THREE.CanvasTexture>();

  constructor(content: ContentBundle) {
    for (const house of content.houses.houses) {
      this.houseRamps.set(house.id, buildHouseRamp(house));
    }
  }

  getHouseRamp(houseId: HouseId): HousePaletteRamp {
    const existing = this.houseRamps.get(houseId);
    if (existing) return existing;
    const fallback = this.houseRamps.values().next().value;
    if (fallback) return fallback;
    return buildHouseRamp({
      id: 'coruja-cinza',
      name: 'Coruja-Cinza',
      motto: '',
      commonRoom: '',
      spirit: '',
      palette: { primary: '#1C2E54', secondary: '#C0CAD8', accent: '#60A5FA' },
    });
  }

  getEnvironmentTexture(id: EnvironmentTextureId): THREE.CanvasTexture {
    const cached = this.envCache.get(id);
    if (cached) return cached;

    let tex: THREE.CanvasTexture;
    switch (id) {
      case 'courtyard_stone':
        tex = generateCourtyardStone();
        break;
      case 'courtyard_plaza':
        tex = generateCourtyardPlaza();
        break;
      case 'meadow_grass':
        tex = generateMeadowGrass();
        break;
      case 'meadow_path':
        tex = generateMeadowPath();
        break;
      case 'castle_wall':
        tex = generateCastleWall();
        break;
      case 'castle_window_day':
        tex = generateCastleWindow(false);
        break;
      case 'castle_window_night':
        tex = generateCastleWindow(true);
        break;
      case 'pillar_stone':
        tex = generatePillarStone(false);
        break;
      case 'ruin_pillar':
        tex = generatePillarStone(true);
        break;
      case 'fountain_stone':
        tex = generateFountainStone();
        break;
      case 'magic_water':
        tex = generateMagicWater();
        break;
      case 'tree_bark':
        tex = generateTreeBark();
        break;
      case 'tree_foliage':
        tex = generateTreeFoliage();
        break;
      case 'runic_rock':
        tex = generateRunicRock();
        break;
      case 'prop_dandelion':
        tex = generatePropDandelion();
        break;
      case 'prop_wildflower':
        tex = generatePropWildflower();
        break;
      case 'prop_tall_grass':
        tex = generatePropTallGrass();
        break;
      case 'prop_lantern':
        tex = generatePropLantern();
        break;
      case 'prop_torch':
        tex = generatePropTorch();
        break;
      case 'prop_crystal_pool':
        tex = generatePropCrystalPool();
        break;
      case 'magic_circle':
        tex = generateMagicCircle();
        break;
      case 'telegraph_circle':
        tex = generateTelegraphCircle();
        break;
      case 'selection_ring':
        tex = generateSelectionRing();
        break;
      case 'portal_vortex':
        tex = generatePortalVortex();
        break;
      case 'ground_shadow':
        tex = generateGroundShadow();
        break;
      case 'particle_spark':
        tex = generateParticleSpark();
        break;
      case 'particle_glow':
        tex = generateParticleGlow();
        break;
    }

    this.envCache.set(id, tex);
    return tex;
  }

  getHouseBannerTexture(houseId: HouseId): THREE.CanvasTexture {
    const cached = this.bannerCache.get(houseId);
    if (cached) return cached;
    const tex = generateHouseBanner(this.getHouseRamp(houseId));
    this.bannerCache.set(houseId, tex);
    return tex;
  }

  /**
   * Smart cached player sprite keyed by (houseId, classId, facing, animState, frame)
   * enabling instant real-time House & Discipline switching with zero stutter.
   */
  getPlayerSprite(
    houseId: HouseId,
    classId: ClassId,
    facing: Direction4,
    animState: AnimState,
    frame: number,
  ): THREE.CanvasTexture {
    const normalizedFrame =
      animState === 'walk'
        ? frame % 4
        : animState === 'idle' || animState === 'cast'
          ? frame % 2
          : 0;
    const key = `player:${houseId}:${classId}:${facing}:${animState}:${normalizedFrame}`;
    const cached = this.spriteCache.get(key);
    if (cached) return cached;

    const surface = drawPlayerSurface(
      this.getHouseRamp(houseId),
      classId,
      facing,
      animState,
      normalizedFrame,
    );
    const tex = surface.toTexture();
    this.spriteCache.set(key, tex);
    return tex;
  }

  getNpcSprite(defId: string, frame: number): THREE.CanvasTexture {
    const normalizedFrame = frame % 2;
    const key = `npc:${defId}:${normalizedFrame}`;
    const cached = this.spriteCache.get(key);
    if (cached) return cached;

    const tex = drawNpcSurface(defId, normalizedFrame).toTexture();
    this.spriteCache.set(key, tex);
    return tex;
  }

  getSummonSprite(defId: string, facing: Direction4, frame: number): THREE.CanvasTexture {
    const normalizedFrame = frame % 2;
    const key = `summon:${defId}:${facing}:${normalizedFrame}`;
    const cached = this.spriteCache.get(key);
    if (cached) return cached;

    const tex = drawSummonSurface(defId, facing, normalizedFrame).toTexture();
    this.spriteCache.set(key, tex);
    return tex;
  }

  getMonsterSprite(
    defId: string,
    facing: Direction4,
    animState: AnimState,
    frame: number,
  ): THREE.CanvasTexture {
    const normalizedFrame = animState === 'ko' || animState === 'hit' ? 0 : frame % 2;
    const key = `monster:${defId}:${facing}:${animState}:${normalizedFrame}`;
    const cached = this.spriteCache.get(key);
    if (cached) return cached;

    const tex = drawMonsterSurface(defId, facing, animState, normalizedFrame).toTexture();
    this.spriteCache.set(key, tex);
    return tex;
  }

  /**
   * Releases all generated GPU textures to prevent WebGL memory leaks on unmount.
   */
  dispose(): void {
    for (const tex of this.envCache.values()) tex.dispose();
    for (const tex of this.bannerCache.values()) tex.dispose();
    for (const tex of this.spriteCache.values()) tex.dispose();
    this.envCache.clear();
    this.bannerCache.clear();
    this.spriteCache.clear();
  }
}
