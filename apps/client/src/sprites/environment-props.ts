import type * as THREE from 'three';
import { createSeededRandom, type HousePaletteRamp, PixelSurface, shadeHex } from './pixel-surface';

export function generatePropDandelion(): THREE.CanvasTexture {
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

export function generatePropWildflower(): THREE.CanvasTexture {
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

export function generatePropTallGrass(): THREE.CanvasTexture {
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

export function generatePropLantern(): THREE.CanvasTexture {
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

export function generatePropTorch(): THREE.CanvasTexture {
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

export function generatePropCrystalPool(): THREE.CanvasTexture {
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

export function generateHouseBanner(ramp: HousePaletteRamp): THREE.CanvasTexture {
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

export function generateMagicCircle(): THREE.CanvasTexture {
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

export function generateTelegraphCircle(): THREE.CanvasTexture {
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

export function generateSelectionRing(): THREE.CanvasTexture {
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

export function generatePortalVortex(): THREE.CanvasTexture {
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

export function generateGroundShadow(): THREE.CanvasTexture {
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

export function generateParticleSpark(): THREE.CanvasTexture {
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

export function generateParticleGlow(): THREE.CanvasTexture {
  const s = new PixelSurface(16, 16);
  s.circle(8, 8, 6, 'rgba(255,255,255,0.28)');
  s.circle(8, 8, 4, 'rgba(255,255,255,0.68)');
  s.circle(8, 8, 2, '#ffffff');
  return s.toTexture();
}

// ---------------------------------------------------------------------------
