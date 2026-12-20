import type * as THREE from 'three';
import { createSeededRandom, PixelSurface, shadeHex } from './pixel-surface';

export function generateCourtyardStone(): THREE.CanvasTexture {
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

export function generateCourtyardPlaza(): THREE.CanvasTexture {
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

export function generateMeadowGrass(): THREE.CanvasTexture {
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

export function generateMeadowPath(): THREE.CanvasTexture {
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

export function generateCastleWall(): THREE.CanvasTexture {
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

export function generateCastleWindow(isNight: boolean): THREE.CanvasTexture {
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

export function generatePillarStone(isRuin: boolean): THREE.CanvasTexture {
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

export function generateFountainStone(): THREE.CanvasTexture {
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

export function generateMagicWater(): THREE.CanvasTexture {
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

export function generateTreeBark(): THREE.CanvasTexture {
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

export function generateTreeFoliage(): THREE.CanvasTexture {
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

export function generateRunicRock(): THREE.CanvasTexture {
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
