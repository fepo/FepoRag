import type * as THREE from 'three';
import type {
  ClassId,
  ContentBundle,
  Direction4,
  HouseId,
} from '@feporag/shared';
import {
  type AnimState,
  buildHouseRamp,
  type EnvironmentTextureId,
  type HousePaletteRamp,
  PixelSurface,
} from './pixel-surface';
import {
  generateCastleWall,
  generateCastleWindow,
  generateCourtyardPlaza,
  generateCourtyardStone,
  generateFountainStone,
  generateMagicWater,
  generateMeadowGrass,
  generateMeadowPath,
  generatePillarStone,
  generateRunicRock,
  generateTreeBark,
  generateTreeFoliage,
} from './environment-tiles';
import {
  generateGroundShadow,
  generateHouseBanner,
  generateMagicCircle,
  generateParticleGlow,
  generateParticleSpark,
  generatePortalVortex,
  generatePropCrystalPool,
  generatePropDandelion,
  generatePropLantern,
  generatePropTallGrass,
  generatePropTorch,
  generatePropWildflower,
  generateSelectionRing,
  generateTelegraphCircle,
} from './environment-props';
import { drawNpcSurface, drawPlayerSurface } from './character-sprites';
import { drawMonsterSurface, drawSummonSurface } from './creature-sprites';

export type { AnimState, EnvironmentTextureId, HousePaletteRamp };
export { PixelSurface };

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
