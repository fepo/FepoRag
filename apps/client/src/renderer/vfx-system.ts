import * as THREE from 'three';
import type {
  CombatEvent,
  ContentBundle,
  ElementType,
  GroundZoneSnapshot,
  Vec2,
} from '@feporag/shared';
import type { PixelArtAtlas } from '../sprites/pixel-art-atlas';

export const ELEMENT_COLORS: Record<ElementType, number> = {
  neutral: 0xe2e8f0,
  fire: 0xf97316,
  ice: 0x38bdf8,
  lightning: 0xfacc15,
  earth: 0x4ade80,
  light: 0xfef08a,
  shadow: 0xc084fc,
};

export const ELEMENT_HEX: Record<ElementType, string> = {
  neutral: '#f8fafc',
  fire: '#fb923c',
  ice: '#7dd3fc',
  lightning: '#fde047',
  earth: '#86efac',
  light: '#fef08a',
  shadow: '#d8b4fe',
};

interface ZoneVisual {
  readonly id: string;
  readonly group: THREE.Group;
  readonly ringMesh: THREE.Mesh;
  readonly ringMat: THREE.MeshBasicMaterial;
  readonly innerFill: THREE.Mesh | null;
  readonly innerMat: THREE.MeshBasicMaterial | null;
  readonly dome: THREE.Mesh | null;
  readonly domeMat: THREE.MeshBasicMaterial | null;
  readonly isTelegraph: boolean;
  readonly maxRemainingMs: number;
  readonly radius: number;
  lastRemainingMs: number;
}

interface FloatingBanner {
  readonly sprite: THREE.Sprite;
  readonly texture: THREE.CanvasTexture;
  readonly material: THREE.SpriteMaterial;
  readonly vx: number;
  readonly vy: number;
  readonly baseScaleX: number;
  readonly baseScaleY: number;
  ageSec: number;
  readonly lifetimeSec: number;
}

interface BurstParticle {
  readonly sprite: THREE.Sprite;
  readonly material: THREE.SpriteMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  ageSec: number;
  lifetimeSec: number;
  startScale: number;
  endScale: number;
}

interface ExpandingRing {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  ageSec: number;
  lifetimeSec: number;
  startScale: number;
  endScale: number;
}

interface SpellStreak {
  readonly mesh: THREE.Sprite;
  readonly material: THREE.SpriteMaterial;
  readonly start: THREE.Vector3;
  readonly end: THREE.Vector3;
  ageSec: number;
  readonly lifetimeSec: number;
}

function createFloatingTextTexture(
  text: string,
  fillColor: string,
  strokeColor: string,
  fontSize: number,
  subtitle?: string,
): { texture: THREE.CanvasTexture; aspect: number } {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = subtitle ? 112 : 84;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const mainY = subtitle ? 40 : canvas.height / 2;
    ctx.font = `900 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(5, Math.round(fontSize * 0.22));
    ctx.strokeStyle = strokeColor;
    ctx.strokeText(text, canvas.width / 2, mainY);
    ctx.fillStyle = fillColor;
    ctx.fillText(text, canvas.width / 2, mainY);

    if (subtitle) {
      ctx.font = '800 20px "Segoe UI", system-ui, sans-serif';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#120d1f';
      ctx.strokeText(subtitle, canvas.width / 2, 82);
      ctx.fillStyle = '#fef08a';
      ctx.fillText(subtitle, canvas.width / 2, 82);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, aspect: canvas.width / canvas.height };
}

export class VfxSystem {
  readonly root = new THREE.Group();

  private readonly atlas: PixelArtAtlas;
  private readonly spellColorById = new Map<string, number>();

  // Shared unit geometries (disposed cleanly on unmount)
  private readonly unitPlaneGeo: THREE.PlaneGeometry;
  private readonly unitCircleGeo: THREE.CircleGeometry;
  private readonly unitDomeGeo: THREE.SphereGeometry;

  // Persistent overlays
  private readonly selectionMesh: THREE.Mesh;
  private readonly selectionMat: THREE.MeshBasicMaterial;
  private selectionBaseScale = 0.85;
  private readonly targetingMesh: THREE.Mesh;
  private readonly targetingMat: THREE.MeshBasicMaterial;
  private targetingActive = false;
  private targetingRadius = 1.8;
  private readonly castTargetMesh: THREE.Mesh;
  private readonly castTargetMat: THREE.MeshBasicMaterial;

  // Dynamic pools
  private readonly zones = new Map<string, ZoneVisual>();
  private readonly banners: FloatingBanner[] = [];
  private readonly particles: BurstParticle[] = [];
  private readonly rings: ExpandingRing[] = [];
  private readonly streaks: SpellStreak[] = [];

  private lastProcessedTick = -1;

  constructor(content: ContentBundle, atlas: PixelArtAtlas) {
    this.atlas = atlas;
    this.root.name = 'vfx-root';

    for (const spell of content.spells.spells) {
      this.spellColorById.set(spell.id, new THREE.Color(spell.vfxColor).getHex());
    }

    this.unitPlaneGeo = new THREE.PlaneGeometry(2, 2);
    this.unitPlaneGeo.rotateX(-Math.PI / 2);

    this.unitCircleGeo = new THREE.CircleGeometry(1, 32);
    this.unitCircleGeo.rotateX(-Math.PI / 2);

    this.unitDomeGeo = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2);

    // Selected target ground reticle
    this.selectionMat = new THREE.MeshBasicMaterial({
      map: atlas.getEnvironmentTexture('selection_ring'),
      color: 0xfde047,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.92,
    });
    this.selectionMesh = new THREE.Mesh(this.unitPlaneGeo, this.selectionMat);
    this.selectionMesh.position.y = 0.06;
    this.selectionMesh.visible = false;
    this.root.add(this.selectionMesh);

    // AoE targeting reticle following mouse hover
    this.targetingMat = new THREE.MeshBasicMaterial({
      map: atlas.getEnvironmentTexture('magic_circle'),
      color: 0x7dd3fc,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.85,
    });
    this.targetingMesh = new THREE.Mesh(this.unitPlaneGeo, this.targetingMat);
    this.targetingMesh.position.y = 0.08;
    this.targetingMesh.visible = false;
    this.root.add(this.targetingMesh);

    // Active AoE spell cast target ground preview circle
    this.castTargetMat = new THREE.MeshBasicMaterial({
      map: atlas.getEnvironmentTexture('magic_circle'),
      color: 0xf97316,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.78,
    });
    this.castTargetMesh = new THREE.Mesh(this.unitPlaneGeo, this.castTargetMat);
    this.castTargetMesh.position.y = 0.07;
    this.castTargetMesh.visible = false;
    this.root.add(this.castTargetMesh);
  }

  setTargetingOverlay(spellId: string | null, radius: number, colorHex: string): void {
    this.targetingActive = spellId !== null;
    this.targetingRadius = Math.max(0.9, radius);
    this.targetingMat.color.set(colorHex || '#7dd3fc');
    this.targetingMesh.scale.set(this.targetingRadius, 1, this.targetingRadius);
    if (!this.targetingActive) {
      this.targetingMesh.visible = false;
    }
  }

  setHoverGroundPosition(worldPos: Vec2 | null): void {
    if (!this.targetingActive || !worldPos) {
      this.targetingMesh.visible = false;
      return;
    }
    this.targetingMesh.visible = true;
    this.targetingMesh.position.set(worldPos.x, 0.08, worldPos.y);
  }

  updateSelectionRing(pos: Vec2 | null, scale = 0.85, colorHex = 0xfde047): void {
    if (!pos) {
      this.selectionMesh.visible = false;
      return;
    }
    this.selectionBaseScale = scale;
    this.selectionMesh.visible = true;
    this.selectionMesh.position.set(pos.x, 0.06, pos.y);
    this.selectionMat.color.setHex(colorHex);
  }

  updateCastTargetPreview(
    pos: Vec2 | null,
    radius: number,
    element: ElementType,
    progress: number,
  ): void {
    if (!pos || radius <= 0) {
      this.castTargetMesh.visible = false;
      return;
    }
    this.castTargetMesh.visible = true;
    this.castTargetMesh.position.set(pos.x, 0.07, pos.y);
    const sc = radius * (0.72 + progress * 0.28);
    this.castTargetMesh.scale.set(sc, 1, sc);
    this.castTargetMat.color.setHex(ELEMENT_COLORS[element]);
    this.castTargetMat.opacity = 0.45 + progress * 0.45;
  }

  spawnHouseChangeCelebration(pos: Vec2, accentHex: string): void {
    const color = new THREE.Color(accentHex).getHex();
    this.spawnExpandingRing(pos.x, pos.y, color, 0.3, 2.2, 0.6, 'magic_circle');
    this.spawnBurstParticles(pos.x, 1.0, pos.y, color, 16, 2.6, -1.6);
  }

  spawnMoveMarker(worldPos: Vec2): void {
    this.spawnExpandingRing(worldPos.x, worldPos.y, 0x86efac, 0.25, 0.95, 0.42, 'selection_ring');
  }

  syncGroundZones(snapshotZones: readonly GroundZoneSnapshot[]): void {
    const activeIds = new Set<string>();

    for (const z of snapshotZones) {
      activeIds.add(z.id);
      let vis = this.zones.get(z.id);
      if (!vis) {
        vis = this.createZoneVisual(z);
        this.zones.set(z.id, vis);
        this.root.add(vis.group);
      }
      vis.group.position.set(z.position.x, 0, z.position.y);
      vis.lastRemainingMs = z.remainingMs;
    }

    for (const [id, vis] of this.zones.entries()) {
      if (!activeIds.has(id)) {
        this.root.remove(vis.group);
        vis.ringMat.dispose();
        vis.innerMat?.dispose();
        vis.domeMat?.dispose();
        this.zones.delete(id);
      }
    }
  }

  processCombatEvents(
    tick: number,
    events: readonly CombatEvent[],
    resolveEntityPos: (entityId: string) => Vec2 | null,
    selfPlayerId: string,
  ): void {
    if (tick === this.lastProcessedTick || events.length === 0) return;
    this.lastProcessedTick = tick;

    for (const ev of events) {
      switch (ev.type) {
        case 'damage': {
          const isPlayerHit = ev.targetId === selfPlayerId;
          const colorStr = isPlayerHit
            ? '#f87171'
            : ev.isCrit
              ? '#fef08a'
              : ELEMENT_HEX[ev.element];
          const amountText = ev.isCrit ? `${Math.round(ev.amount)}!` : `${Math.round(ev.amount)}`;
          const comboSubtitle = ev.comboName ? `✦ ${ev.comboName.toUpperCase()}!` : undefined;
          const fontSize = ev.isCrit ? 48 : ev.comboName ? 42 : 34;

          this.spawnFloatingBanner(
            ev.position.x + (Math.random() - 0.5) * 0.45,
            2.15,
            ev.position.y,
            amountText,
            colorStr,
            ev.isCrit ? '#7c2d12' : '#130f22',
            fontSize,
            ev.isCrit || ev.comboName ? 1.25 : 0.92,
            comboSubtitle,
          );

          const elemHex = ELEMENT_COLORS[ev.element];
          this.spawnBurstParticles(
            ev.position.x,
            1.0,
            ev.position.y,
            elemHex,
            ev.isCrit || ev.comboName ? 14 : 7,
            ev.isCrit ? 3.2 : 2.1,
          );

          if (ev.comboName) {
            this.spawnExpandingRing(ev.position.x, ev.position.y, elemHex, 0.4, 2.6, 0.55, 'magic_circle');
          }

          // Fast glowing spell streak from caster to target when distant
          const srcPos = resolveEntityPos(ev.sourceId);
          if (srcPos) {
            const dist = Math.hypot(ev.position.x - srcPos.x, ev.position.y - srcPos.y);
            if (dist > 1.8) {
              this.spawnSpellStreak(srcPos, ev.position, elemHex);
            }
          }
          break;
        }

        case 'heal': {
          this.spawnFloatingBanner(
            ev.position.x,
            2.1,
            ev.position.y,
            `+${Math.round(ev.amount)}`,
            '#4ade80',
            '#064e3b',
            34,
            1.0,
          );
          this.spawnBurstParticles(ev.position.x, 0.8, ev.position.y, 0x4ade80, 9, 1.5, -0.5);
          break;
        }

        case 'level_up': {
          const pos = resolveEntityPos(ev.entityId);
          if (pos) {
            this.spawnFloatingBanner(
              pos.x,
              2.8,
              pos.y,
              'LEVEL UP!',
              '#fef08a',
              '#854d0e',
              48,
              1.85,
              `Base ${ev.baseLevel} · Job ${ev.jobLevel}`,
            );
            this.spawnExpandingRing(pos.x, pos.y, 0xfde047, 0.4, 3.8, 0.95, 'magic_circle');
            this.spawnExpandingRing(pos.x, pos.y, 0x7dd3fc, 0.2, 2.8, 0.75, 'selection_ring');
            this.spawnBurstParticles(pos.x, 0.4, pos.y, 0xfef08a, 24, 3.6, -2.5);
          }
          break;
        }

        case 'loot_gained': {
          if (ev.isSeal) {
            const pos = resolveEntityPos(selfPlayerId);
            if (pos) {
              this.spawnFloatingBanner(
                pos.x,
                2.7,
                pos.y,
                '✦ SELO RARO!',
                '#e9d5ff',
                '#4c1d95',
                38,
                1.65,
              );
              this.spawnBurstParticles(pos.x, 1.2, pos.y, 0xc084fc, 18, 2.8, -1.2);
            }
          }
          break;
        }

        case 'status_applied':
        case 'system_log':
          break;
      }
    }
  }

  update(elapsedSec: number, dtSec: number): void {
    // Rotate selection, cast-target & AoE reticles
    if (this.selectionMesh.visible) {
      this.selectionMesh.rotation.y += dtSec * 1.4;
      const pulse = this.selectionBaseScale * (1 + Math.sin(elapsedSec * 5) * 0.06);
      this.selectionMesh.scale.set(pulse, 1, pulse);
      this.selectionMesh.position.y = 0.06 + Math.sin(elapsedSec * 4) * 0.01;
      this.selectionMat.opacity = 0.78 + Math.sin(elapsedSec * 5) * 0.16;
    }
    if (this.targetingMesh.visible) {
      this.targetingMesh.rotation.y -= dtSec * 1.2;
      const pulse = this.targetingRadius * (0.98 + Math.sin(elapsedSec * 6) * 0.03);
      this.targetingMesh.scale.set(pulse, 1, pulse);
    }
    if (this.castTargetMesh.visible) {
      this.castTargetMesh.rotation.y += dtSec * 2.1;
    }

    // Animate ground zones & pulsing boss telegraphs
    for (const vis of this.zones.values()) {
      if (vis.isTelegraph) {
        const progress = Math.max(
          0,
          Math.min(1, 1 - vis.lastRemainingMs / Math.max(1, vis.maxRemainingMs)),
        );
        const pulse = 0.65 + Math.sin(elapsedSec * 14) * 0.28;
        vis.ringMat.opacity = Math.min(1, pulse + progress * 0.25);
        vis.ringMesh.rotation.y += dtSec * 0.8;
        if (vis.innerFill && vis.innerMat) {
          const fillRadius = Math.max(0.08, progress * vis.radius);
          vis.innerFill.scale.set(fillRadius, 1, fillRadius);
          vis.innerMat.opacity = 0.22 + progress * 0.36;
        }
      } else {
        vis.ringMesh.rotation.y += dtSec * 1.15;
        vis.ringMat.opacity = 0.72 + Math.sin(elapsedSec * 6) * 0.16;
        if (vis.dome && vis.domeMat) {
          vis.dome.rotation.y -= dtSec * 0.4;
          vis.domeMat.opacity = 0.16 + Math.sin(elapsedSec * 4) * 0.05;
        }
      }
    }

    // Update floating damage / combo / heal / level-up banners
    for (let i = this.banners.length - 1; i >= 0; i -= 1) {
      const b = this.banners[i];
      if (!b) continue;
      b.ageSec += dtSec;
      const t = b.ageSec / b.lifetimeSec;
      if (t >= 1) {
        this.root.remove(b.sprite);
        b.material.dispose();
        b.texture.dispose();
        this.banners.splice(i, 1);
        continue;
      }
      b.sprite.position.x += b.vx * dtSec;
      b.sprite.position.y += b.vy * (1 - t * 0.65) * dtSec;
      // Snappy RO pop-in bounce
      const pop = t < 0.14 ? 0.65 + (t / 0.14) * 0.55 : t < 0.26 ? 1.2 - ((t - 0.14) / 0.12) * 0.2 : 1.0;
      b.sprite.scale.set(b.baseScaleX * pop, b.baseScaleY * pop, 1);
      b.material.opacity = t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.3) : 1;
    }

    // Update burst particles
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      if (!p) continue;
      p.ageSec += dtSec;
      const t = p.ageSec / p.lifetimeSec;
      if (t >= 1) {
        this.root.remove(p.sprite);
        p.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dtSec;
      p.sprite.position.x += p.vx * dtSec;
      p.sprite.position.y = Math.max(0.08, p.sprite.position.y + p.vy * dtSec);
      p.sprite.position.z += p.vz * dtSec;
      const sc = p.startScale + (p.endScale - p.startScale) * t;
      p.sprite.scale.set(sc, sc, 1);
      p.material.opacity = Math.max(0, 1 - t);
    }

    // Update expanding shockwave & click ripples
    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i];
      if (!r) continue;
      r.ageSec += dtSec;
      const t = r.ageSec / r.lifetimeSec;
      if (t >= 1) {
        this.root.remove(r.mesh);
        r.material.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const ease = 1 - (1 - t) * (1 - t);
      const sc = r.startScale + (r.endScale - r.startScale) * ease;
      r.mesh.scale.set(sc, 1, sc);
      r.mesh.rotation.y += dtSec * 1.5;
      r.material.opacity = Math.max(0, (1 - t) * 0.9);
    }

    // Update fast spell streaks
    for (let i = this.streaks.length - 1; i >= 0; i -= 1) {
      const st = this.streaks[i];
      if (!st) continue;
      st.ageSec += dtSec;
      const t = st.ageSec / st.lifetimeSec;
      if (t >= 1) {
        this.root.remove(st.mesh);
        st.material.dispose();
        this.streaks.splice(i, 1);
        continue;
      }
      st.mesh.position.lerpVectors(st.start, st.end, t);
      st.mesh.position.y += Math.sin(t * Math.PI) * 0.55;
      st.material.opacity = 1 - t * 0.4;
    }
  }

  private createZoneVisual(z: GroundZoneSnapshot): ZoneVisual {
    const group = new THREE.Group();
    group.position.set(z.position.x, 0, z.position.y);

    const colorHex = z.isTelegraph
      ? z.element === 'shadow'
        ? 0xf43f5e
        : 0xef4444
      : (this.spellColorById.get(z.spellId) ?? ELEMENT_COLORS[z.element]);

    const ringMat = new THREE.MeshBasicMaterial({
      map: this.atlas.getEnvironmentTexture(z.isTelegraph ? 'telegraph_circle' : 'magic_circle'),
      color: colorHex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.9,
    });
    const ringMesh = new THREE.Mesh(this.unitPlaneGeo, ringMat);
    ringMesh.position.y = 0.055;
    ringMesh.scale.set(z.radius, 1, z.radius);
    group.add(ringMesh);

    let innerFill: THREE.Mesh | null = null;
    let innerMat: THREE.MeshBasicMaterial | null = null;
    if (z.isTelegraph) {
      innerMat = new THREE.MeshBasicMaterial({
        color: z.element === 'shadow' ? 0xd946ef : 0xf97316,
        transparent: true,
        depthWrite: false,
        opacity: 0.3,
      });
      innerFill = new THREE.Mesh(this.unitCircleGeo, innerMat);
      innerFill.position.y = 0.045;
      innerFill.scale.set(0.1, 1, 0.1);
      group.add(innerFill);
    }

    let dome: THREE.Mesh | null = null;
    let domeMat: THREE.MeshBasicMaterial | null = null;
    if (!z.isTelegraph && z.spellId === 'cupula_de_egide') {
      domeMat = new THREE.MeshBasicMaterial({
        color: 0x3b82f6,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        wireframe: false,
        opacity: 0.2,
      });
      dome = new THREE.Mesh(this.unitDomeGeo, domeMat);
      dome.scale.set(z.radius, z.radius * 0.65, z.radius);
      group.add(dome);
    }

    return {
      id: z.id,
      group,
      ringMesh,
      ringMat,
      innerFill,
      innerMat,
      dome,
      domeMat,
      isTelegraph: z.isTelegraph,
      maxRemainingMs: Math.max(250, z.remainingMs),
      radius: z.radius,
      lastRemainingMs: z.remainingMs,
    };
  }

  private spawnFloatingBanner(
    x: number,
    y: number,
    z: number,
    text: string,
    fillColor: string,
    strokeColor: string,
    fontSize: number,
    lifetimeSec: number,
    subtitle?: string,
  ): void {
    // Hard cap to protect 60 FPS during massive AoE waves
    if (this.banners.length > 36) {
      const oldest = this.banners.shift();
      if (oldest) {
        this.root.remove(oldest.sprite);
        oldest.material.dispose();
        oldest.texture.dispose();
      }
    }

    const { texture, aspect } = createFloatingTextTexture(
      text,
      fillColor,
      strokeColor,
      fontSize,
      subtitle,
    );
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.set(x, y, z);
    sprite.renderOrder = 30;
    const baseScaleY = subtitle ? 1.12 : 0.82;
    const baseScaleX = baseScaleY * aspect;
    sprite.scale.set(baseScaleX, baseScaleY, 1);
    this.root.add(sprite);

    this.banners.push({
      sprite,
      texture,
      material,
      vx: (Math.random() - 0.5) * 0.7,
      vy: 1.85,
      baseScaleX,
      baseScaleY,
      ageSec: 0,
      lifetimeSec,
    });
  }

  private spawnBurstParticles(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    count: number,
    speed: number,
    gravity = 5.5,
  ): void {
    const sparkTex = this.atlas.getEnvironmentTexture('particle_spark');
    for (let i = 0; i < count; i += 1) {
      if (this.particles.length > 140) break;
      const mat = new THREE.SpriteMaterial({
        map: sparkTex,
        color: colorHex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.75);
      const startScale = 0.28 + Math.random() * 0.22;
      sprite.scale.set(startScale, startScale, 1);
      this.root.add(sprite);

      this.particles.push({
        sprite,
        material: mat,
        vx: Math.cos(ang) * spd,
        vy: 1.4 + Math.random() * 2.2,
        vz: Math.sin(ang) * spd,
        gravity,
        ageSec: 0,
        lifetimeSec: 0.38 + Math.random() * 0.32,
        startScale,
        endScale: 0.05,
      });
    }
  }

  private spawnExpandingRing(
    x: number,
    z: number,
    colorHex: number,
    startScale: number,
    endScale: number,
    lifetimeSec: number,
    texId: 'magic_circle' | 'selection_ring',
  ): void {
    const material = new THREE.MeshBasicMaterial({
      map: this.atlas.getEnvironmentTexture(texId),
      color: colorHex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(this.unitPlaneGeo, material);
    mesh.position.set(x, 0.065, z);
    mesh.scale.set(startScale, 1, startScale);
    this.root.add(mesh);

    this.rings.push({
      mesh,
      material,
      ageSec: 0,
      lifetimeSec,
      startScale,
      endScale,
    });
  }

  private spawnSpellStreak(from: Vec2, to: Vec2, colorHex: number): void {
    const material = new THREE.SpriteMaterial({
      map: this.atlas.getEnvironmentTexture('particle_glow'),
      color: colorHex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Sprite(material);
    mesh.scale.set(0.75, 0.75, 1);
    const start = new THREE.Vector3(from.x, 1.25, from.y);
    const end = new THREE.Vector3(to.x, 1.05, to.y);
    mesh.position.copy(start);
    this.root.add(mesh);

    this.streaks.push({
      mesh,
      material,
      start,
      end,
      ageSec: 0,
      lifetimeSec: 0.18,
    });
  }

  clearDynamic(): void {
    for (const vis of this.zones.values()) {
      this.root.remove(vis.group);
      vis.ringMat.dispose();
      vis.innerMat?.dispose();
      vis.domeMat?.dispose();
    }
    this.zones.clear();

    for (const b of this.banners) {
      this.root.remove(b.sprite);
      b.material.dispose();
      b.texture.dispose();
    }
    this.banners.length = 0;

    for (const p of this.particles) {
      this.root.remove(p.sprite);
      p.material.dispose();
    }
    this.particles.length = 0;

    for (const r of this.rings) {
      this.root.remove(r.mesh);
      r.material.dispose();
    }
    this.rings.length = 0;

    for (const st of this.streaks) {
      this.root.remove(st.mesh);
      st.material.dispose();
    }
    this.streaks.length = 0;
  }

  dispose(): void {
    this.clearDynamic();
    this.unitPlaneGeo.dispose();
    this.unitCircleGeo.dispose();
    this.unitDomeGeo.dispose();
    this.selectionMat.dispose();
    this.targetingMat.dispose();
    this.castTargetMat.dispose();
  }
}
