import type { Direction4 } from '@feporag/shared';
import { type AnimState, PixelSurface, shadeHex } from './pixel-surface';

export function drawSummonSurface(defId: string, facing: Direction4, frame: number): PixelSurface {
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

export function drawMonsterSurface(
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
