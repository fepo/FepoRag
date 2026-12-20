import type { ClassId, Direction4 } from '@feporag/shared';
import { type AnimState, type HousePaletteRamp, PixelSurface, shadeHex } from './pixel-surface';

export function getClassVisualStyle(classId: ClassId): {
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

export function drawPlayerSurface(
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

export function drawNpcSurface(defId: string, frame: number): PixelSurface {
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
