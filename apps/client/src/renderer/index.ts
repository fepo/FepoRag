import * as THREE from 'three';
import type {
  ClassId,
  ContentBundle,
  Direction4,
  EntitySnapshot,
  HouseId,
  MapDef,
  MonsterDef,
  Vec2,
  WorldSnapshot,
} from '@feporag/shared';
import type {
  Hd2dRendererHandle,
  MountHd2dRendererFn,
  RendererCallbacks,
} from '../client-contracts';
import { PixelArtAtlas } from '../sprites/pixel-art-atlas';
import { DayNightController } from './day-night';
import { buildMapScene, type BuiltMapScene } from './map-builder';
import { ELEMENT_COLORS, ELEMENT_HEX, VfxSystem } from './vfx-system';

// ---------------------------------------------------------------------------
// Entity Visual & Overhead Plate Helpers
// ---------------------------------------------------------------------------

interface EntityVisual {
  readonly id: string;
  readonly kind: EntitySnapshot['kind'];
  readonly defId: string;
  readonly isBoss: boolean;
  readonly group: THREE.Group;
  readonly spriteMesh: THREE.Mesh;
  readonly spriteMat: THREE.MeshStandardMaterial;
  readonly hitMesh: THREE.Mesh;
  readonly shadowMesh: THREE.Mesh;
  readonly castCircleMesh: THREE.Mesh;
  readonly castCircleMat: THREE.MeshBasicMaterial;
  readonly shieldRingMesh: THREE.Mesh;
  readonly shieldRingMat: THREE.MeshBasicMaterial;
  readonly plateSprite: THREE.Sprite;
  readonly plateCanvas: HTMLCanvasElement;
  readonly plateCtx: CanvasRenderingContext2D | null;
  readonly plateTexture: THREE.CanvasTexture;
  readonly plateMat: THREE.SpriteMaterial;
  readonly spriteWidth: number;
  readonly spriteHeight: number;
  renderX: number;
  renderZ: number;
  targetX: number;
  targetZ: number;
  animTimer: number;
  lastSnapshot: EntitySnapshot;
  lastPlateKey: string;
  lastSpriteTex: THREE.CanvasTexture | null;
}

const DIRECTION_INDEX: Record<Direction4, number> = {
  south: 0,
  east: 1,
  north: 2,
  west: 3,
};

const INDEX_TO_DIRECTION: readonly Direction4[] = ['south', 'east', 'north', 'west'];

/**
 * Converts world 4-direction facing into camera-relative 4-direction facing so rotating
 * the 2.5D camera shows authentic side/back views just like Ragnarok Online.
 */
function getCameraRelativeFacing(worldFacing: Direction4, cameraYaw: number): Direction4 {
  const quarterTurns = Math.round(cameraYaw / (Math.PI / 2));
  const worldIdx = DIRECTION_INDEX[worldFacing];
  const relIdx = (((worldIdx - quarterTurns) % 4) + 4) % 4;
  return INDEX_TO_DIRECTION[relIdx] ?? worldFacing;
}

function getEntitySpriteDimensions(
  ent: EntitySnapshot,
  monsterDef: MonsterDef | undefined,
): { w: number; h: number; shadowScale: number; plateY: number } {
  if (ent.kind === 'monster' && monsterDef?.tier === 'miniboss') {
    return { w: 3.3, h: 3.3, shadowScale: 2.35, plateY: 3.65 };
  }
  if (ent.kind === 'monster') {
    if (ent.defId === 'broto_mandragora') {
      return { w: 1.56, h: 1.68, shadowScale: 1.05, plateY: 2.02 };
    }
    return { w: 1.44, h: 1.44, shadowScale: 1.0, plateY: 1.82 };
  }
  if (ent.kind === 'summon') {
    return { w: 1.5, h: 1.75, shadowScale: 1.0, plateY: 2.15 };
  }
  // Player & NPCs (48x64 RO chibi-anime proportion)
  return { w: 1.62, h: 2.16, shadowScale: 1.08, plateY: 2.52 };
}

function redrawEntityPlate(
  vis: EntityVisual,
  ent: EntitySnapshot,
  isSelected: boolean,
  isSelf: boolean,
): void {
  const ctx = vis.plateCtx;
  if (!ctx) return;

  const w = vis.plateCanvas.width;
  const h = vis.plateCanvas.height;
  ctx.clearRect(0, 0, w, h);

  // 1. Name Tag
  const label = vis.isBoss ? `♛ ${ent.name}` : ent.name;
  ctx.font = vis.isBoss
    ? '800 20px "Segoe UI", system-ui, sans-serif'
    : '700 18px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = 'rgba(10, 12, 24, 0.92)';

  const nameColor =
    ent.kind === 'npc'
      ? '#fde68a'
      : vis.isBoss
        ? '#f0abfc'
        : ent.kind === 'monster'
          ? isSelected
            ? '#fca5a5'
            : '#fed7aa'
          : ent.kind === 'summon'
            ? '#7dd3fc'
            : isSelf
              ? '#fef9c3'
              : '#e2e8f0';

  const nameY = ent.kind === 'npc' ? 48 : 22;
  ctx.strokeText(label, w / 2, nameY);
  ctx.fillStyle = nameColor;
  ctx.fillText(label, w / 2, nameY);

  // NPCs show only their crisp golden title nameplate (zero combat bar clutter)
  if (ent.kind === 'npc') {
    vis.plateTexture.needsUpdate = true;
    return;
  }

  // 2. Crisp Pixel-Bordered HP + Shield Bar
  const barW = vis.isBoss ? 196 : 136;
  const barH = vis.isBoss ? 15 : 12;
  const barX = Math.round((w - barW) / 2);
  const barY = 40;

  ctx.fillStyle = 'rgba(11, 15, 28, 0.88)';
  ctx.fillRect(barX - 2, barY - 2, barW + 4, barH + 4);
  ctx.strokeStyle = isSelected ? '#fde047' : vis.isBoss ? '#c084fc' : '#475569';
  ctx.lineWidth = 2;
  ctx.strokeRect(barX - 1, barY - 1, barW + 2, barH + 2);

  const hpRatio = Math.max(0, Math.min(1, ent.hp / Math.max(1, ent.maxHp)));
  const fillW = Math.round(barW * hpRatio);
  const hpColor =
    ent.kind === 'monster'
      ? vis.isBoss
        ? '#e11d48'
        : '#ef4444'
      : ent.kind === 'summon'
        ? '#38bdf8'
        : hpRatio > 0.35
          ? '#22c55e'
          : '#f97316';
  ctx.fillStyle = hpColor;
  ctx.fillRect(barX, barY, fillW, barH);
  // Subtle top pixel highlight on HP bar
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(barX, barY, fillW, 3);

  // Sapphire Shield Overlay Bar when shield > 0
  if (ent.shield > 0) {
    const shieldRatio = Math.max(0, Math.min(1, ent.shield / Math.max(1, ent.maxHp)));
    const shW = Math.max(4, Math.round(barW * shieldRatio));
    ctx.fillStyle = 'rgba(96, 165, 250, 0.85)';
    ctx.fillRect(barX, barY + barH - 4, shW, 4);
  }

  // 3. Compact Cast Bar beneath HP when entity is actively casting
  if (ent.activeCast) {
    const castW = barW;
    const castH = 9;
    const castY = barY + barH + 6;
    ctx.fillStyle = 'rgba(11, 15, 28, 0.9)';
    ctx.fillRect(barX - 1, castY - 1, castW + 2, castH + 2);
    const castFill = Math.round(castW * Math.max(0, Math.min(1, ent.activeCast.progress)));
    ctx.fillStyle = ELEMENT_HEX[ent.activeCast.element];
    ctx.fillRect(barX, castY, castFill, castH);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(barX + Math.max(0, castFill - 2), castY, 2, castH);
  }

  vis.plateTexture.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Main Mount Factory
// ---------------------------------------------------------------------------

export const mountHd2dRenderer: MountHd2dRendererFn = (
  container: HTMLElement,
  content: ContentBundle,
  callbacks: RendererCallbacks,
): Hd2dRendererHandle => {
  // Content lookup maps
  const mapsById = new Map<string, MapDef>(content.maps.maps.map((m) => [m.id, m]));
  const monstersById = new Map<string, MonsterDef>(
    content.monsters.monsters.map((m) => [m.id, m]),
  );

  // Core Three.js Scene & WebGLRenderer
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0xbfe2f5, 0.012);
  scene.fog = fog;
  scene.background = new THREE.Color(0x8bc9f2);

  const initialWidth = Math.max(1, container.clientWidth);
  const initialHeight = Math.max(1, container.clientHeight);

  // Telephoto-style 34° FOV preserves crisp 2.5D Octopath / RO sprite silhouettes
  const camera = new THREE.PerspectiveCamera(34, initialWidth / initialHeight, 0.5, 190);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(initialWidth, initialHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.userSelect = 'none';
  container.appendChild(renderer.domElement);

  // Global Lighting Rig (modulated smoothly by DayNightController)
  const hemiLight = new THREE.HemisphereLight(0xdaf0ff, 0x736954, 1.05);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff3d4, 1.85);
  sunLight.position.set(16, 26, 14);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 90;
  const shadowExtent = 24;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Player Wand Dynamic Point Light (glows softly by day, illuminates flagstones at night!)
  const wandLight = new THREE.PointLight(0xffe094, 0.8, 10.5, 1.6);
  wandLight.position.set(0, 1.6, 0);
  scene.add(wandLight);

  // Subsystems
  const atlas = new PixelArtAtlas(content);
  const dayNight = new DayNightController();
  const vfx = new VfxSystem(content, atlas);
  scene.add(vfx.root);

  const entitiesRoot = new THREE.Group();
  entitiesRoot.name = 'entities-root';
  scene.add(entitiesRoot);

  // Shared unit geometries for entities (disposed cleanly on unmount)
  const unitQuadGeo = new THREE.PlaneGeometry(1, 1);
  const unitFlatGeo = new THREE.PlaneGeometry(2, 2);
  unitFlatGeo.rotateX(-Math.PI / 2);
  const sharedHitMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
  const sharedShadowMat = new THREE.MeshBasicMaterial({
    map: atlas.getEnvironmentTexture('ground_shadow'),
    transparent: true,
    depthWrite: false,
  });

  // Mutable runtime state
  let currentMapScene: BuiltMapScene | null = null;
  let currentMapId: string | null = null;
  let latestSnapshot: WorldSnapshot | null = null;
  let selectedTargetId: string | null = null;
  let targetingSpellId: string | null = null;
  let lastPlayerHouseId: HouseId | null = null;
  let lastPlayerClassId: ClassId | null = null;

  const entityVisuals = new Map<string, EntityVisual>();

  // Smooth RO Camera State (~40° oblique elevation, zoom & yaw orbit)
  const CAMERA_PITCH_RAD = (40 * Math.PI) / 180;
  let camFocusX = 0;
  let camFocusZ = 6;
  let camTargetFocusX = 0;
  let camTargetFocusZ = 6;
  let camDistance = 16.8;
  let camTargetDistance = 16.8;
  let camYaw = 0;
  let camTargetYaw = 0;
  let cameraInitialized = false;

  // Input / Orbit / Raycasting State
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const groundMathPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const tmpIntersect = new THREE.Vector3();
  const tmpWandColor = new THREE.Color();

  let isRightDragging = false;
  let rightDragStartX = 0;
  let leftDownX = 0;
  let leftDownY = 0;
  let isLeftDown = false;
  const pressedCamKeys = new Set<string>();

  const loadMap = (mapId: string): void => {
    if (currentMapId === mapId && currentMapScene) return;
    const def = mapsById.get(mapId) ?? content.maps.maps[0];
    if (!def) return;

    if (currentMapScene) {
      scene.remove(currentMapScene.root);
      currentMapScene.dispose();
      currentMapScene = null;
    }

    vfx.clearDynamic();
    currentMapId = def.id;
    currentMapScene = buildMapScene(def, atlas);
    scene.add(currentMapScene.root);
    fog.density = def.atmosphere.fogDensity;
    cameraInitialized = false;
  };

  // Boot immediately onto initial Courtyard map so canvas is vivid before first snapshot
  if (content.maps.maps[0]) {
    loadMap(content.maps.maps[0].id);
  }

  // -------------------------------------------------------------------------
  // Entity Creation & Synchronization
  // -------------------------------------------------------------------------
  const createEntityVisual = (ent: EntitySnapshot): EntityVisual => {
    const monsterDef = ent.kind === 'monster' ? monstersById.get(ent.defId) : undefined;
    const isBoss = monsterDef?.tier === 'miniboss' || monsterDef?.tier === 'mvp';
    const dims = getEntitySpriteDimensions(ent, monsterDef);

    const group = new THREE.Group();
    group.position.set(ent.position.x, 0, ent.position.y);

    // Contact shadow on ground
    const shadowMesh = new THREE.Mesh(unitFlatGeo, sharedShadowMat);
    shadowMesh.scale.set(dims.shadowScale * 0.55, 1, dims.shadowScale * 0.45);
    shadowMesh.position.y = 0.035;
    group.add(shadowMesh);

    // Active cast spinning runic circle beneath caster
    const castCircleMat = new THREE.MeshBasicMaterial({
      map: atlas.getEnvironmentTexture('magic_circle'),
      color: 0x7dd3fc,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.9,
    });
    const castCircleMesh = new THREE.Mesh(unitFlatGeo, castCircleMat);
    castCircleMesh.position.y = 0.06;
    castCircleMesh.visible = false;
    group.add(castCircleMesh);

    // Shield / Sanctuary / Status ground aura ring
    const shieldRingMat = new THREE.MeshBasicMaterial({
      map: atlas.getEnvironmentTexture('selection_ring'),
      color: 0x60a5fa,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.7,
    });
    const shieldRingMesh = new THREE.Mesh(unitFlatGeo, shieldRingMat);
    shieldRingMesh.position.y = 0.05;
    shieldRingMesh.scale.set(dims.shadowScale * 0.72, 1, dims.shadowScale * 0.72);
    shieldRingMesh.visible = false;
    group.add(shieldRingMesh);

    // Crisp Pixel-Perfect HD-2D Billboard Sprite receiving dynamic lantern & sun lighting
    const spriteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.16,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0.0,
    });
    const spriteMesh = new THREE.Mesh(unitQuadGeo, spriteMat);
    spriteMesh.scale.set(dims.w, dims.h, 1);
    spriteMesh.position.y = dims.h * 0.5;
    group.add(spriteMesh);

    // Slightly generous invisible raycast target plane (for comfortable clicking on moving monsters!)
    const hitMesh = new THREE.Mesh(unitQuadGeo, sharedHitMat);
    hitMesh.scale.set(dims.w * 1.15, dims.h * 1.05, 1);
    hitMesh.position.y = dims.h * 0.5;
    hitMesh.userData = { entityId: ent.id, entityKind: ent.kind };
    group.add(hitMesh);

    // Overhead Name / HP / Shield / Cast Plate
    const plateCanvas = document.createElement('canvas');
    plateCanvas.width = 288;
    plateCanvas.height = 84;
    const plateCtx = plateCanvas.getContext('2d');
    const plateTexture = new THREE.CanvasTexture(plateCanvas);
    plateTexture.colorSpace = THREE.SRGBColorSpace;
    plateTexture.minFilter = THREE.LinearFilter;
    plateTexture.magFilter = THREE.LinearFilter;
    plateTexture.generateMipmaps = false;

    const plateMat = new THREE.SpriteMaterial({
      map: plateTexture,
      transparent: true,
      depthTest: false,
    });
    const plateSprite = new THREE.Sprite(plateMat);
    plateSprite.position.y = dims.plateY;
    plateSprite.scale.set(isBoss ? 3.5 : 2.6, isBoss ? 1.02 : 0.76, 1);
    plateSprite.renderOrder = 20;
    group.add(plateSprite);

    entitiesRoot.add(group);

    return {
      id: ent.id,
      kind: ent.kind,
      defId: ent.defId,
      isBoss,
      group,
      spriteMesh,
      spriteMat,
      hitMesh,
      shadowMesh,
      castCircleMesh,
      castCircleMat,
      shieldRingMesh,
      shieldRingMat,
      plateSprite,
      plateCanvas,
      plateCtx,
      plateTexture,
      plateMat,
      spriteWidth: dims.w,
      spriteHeight: dims.h,
      renderX: ent.position.x,
      renderZ: ent.position.y,
      targetX: ent.position.x,
      targetZ: ent.position.y,
      animTimer: Math.random() * 2,
      lastSnapshot: ent,
      lastPlateKey: '',
      lastSpriteTex: null,
    };
  };

  const destroyEntityVisual = (vis: EntityVisual): void => {
    entitiesRoot.remove(vis.group);
    vis.spriteMat.dispose();
    vis.castCircleMat.dispose();
    vis.shieldRingMat.dispose();
    vis.plateMat.dispose();
    vis.plateTexture.dispose();
  };

  const syncEntitiesFromSnapshot = (snap: WorldSnapshot, forceSnap: boolean): void => {
    const seen = new Set<string>();

    for (const ent of snap.entities) {
      seen.add(ent.id);
      let vis = entityVisuals.get(ent.id);
      if (!vis) {
        vis = createEntityVisual(ent);
        entityVisuals.set(ent.id, vis);
      }

      // Snap immediately on map transition / large teleport; smooth interpolate otherwise
      const jumpDist = Math.hypot(ent.position.x - vis.renderX, ent.position.y - vis.renderZ);
      if (forceSnap || jumpDist > 6.0) {
        vis.renderX = ent.position.x;
        vis.renderZ = ent.position.y;
      }
      vis.targetX = ent.position.x;
      vis.targetZ = ent.position.y;
      vis.lastSnapshot = ent;

      // Update camera target & trigger magical House/Discipline swap sparkle in real time!
      if (ent.id === snap.selfPlayerId) {
        camTargetFocusX = ent.position.x;
        camTargetFocusZ = ent.position.y;
        if (forceSnap || !cameraInitialized) {
          camFocusX = ent.position.x;
          camFocusZ = ent.position.y;
          cameraInitialized = true;
        }
        const currHouse = ent.houseId ?? 'coruja-cinza';
        const currClass = ent.classId ?? 'elementalista';
        if (
          (lastPlayerHouseId !== null && lastPlayerHouseId !== currHouse) ||
          (lastPlayerClassId !== null && lastPlayerClassId !== currClass)
        ) {
          const ramp = atlas.getHouseRamp(currHouse);
          vfx.spawnHouseChangeCelebration(ent.position, ramp.accent);
        }
        lastPlayerHouseId = currHouse;
        lastPlayerClassId = currClass;
      }
    }

    // Remove entities that left the map or despawned
    for (const [id, vis] of entityVisuals.entries()) {
      if (!seen.has(id)) {
        destroyEntityVisual(vis);
        entityVisuals.delete(id);
      }
    }
  };

  const resolveSpriteTexture = (
    vis: EntityVisual,
    ent: EntitySnapshot,
    cameraYaw: number,
  ): THREE.CanvasTexture => {
    const relFacing = getCameraRelativeFacing(ent.facing, cameraYaw);
    const fps = ent.animState === 'walk' ? 7.5 : ent.animState === 'cast' ? 6.0 : 2.6;
    const frame = Math.floor(vis.animTimer * fps);

    switch (ent.kind) {
      case 'player': {
        const houseId: HouseId = ent.houseId ?? 'coruja-cinza';
        const classId: ClassId = ent.classId ?? 'elementalista';
        return atlas.getPlayerSprite(houseId, classId, relFacing, ent.animState, frame);
      }
      case 'npc':
        return atlas.getNpcSprite(ent.defId, frame);
      case 'summon':
        return atlas.getSummonSprite(ent.defId, relFacing, frame);
      case 'monster':
        return atlas.getMonsterSprite(ent.defId, relFacing, ent.animState, frame);
    }
  };

  // -------------------------------------------------------------------------
  // Raycasting Helpers
  // -------------------------------------------------------------------------
  const updatePointerNdc = (clientX: number, clientY: number): void => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  };

  const raycastGround = (): Vec2 | null => {
    raycaster.setFromCamera(pointerNdc, camera);
    const hit = raycaster.ray.intersectPlane(groundMathPlane, tmpIntersect);
    if (!hit) return null;

    if (currentMapScene) {
      const halfW = currentMapScene.map.width / 2 - 0.4;
      const halfH = currentMapScene.map.height / 2 - 0.4;
      return {
        x: Math.max(-halfW, Math.min(halfW, hit.x)),
        y: Math.max(-halfH, Math.min(halfH, hit.z)),
      };
    }
    return { x: hit.x, y: hit.z };
  };

  const raycastEntity = (): { entityId: string; kind: EntitySnapshot['kind'] } | null => {
    raycaster.setFromCamera(pointerNdc, camera);
    const selfId = latestSnapshot?.selfPlayerId;
    const hitTargets: THREE.Object3D[] = [];
    for (const vis of entityVisuals.values()) {
      if (vis.id === selfId) continue;
      if (vis.lastSnapshot.animState === 'ko') continue;
      hitTargets.push(vis.hitMesh);
    }
    if (hitTargets.length === 0) return null;

    const hits = raycaster.intersectObjects(hitTargets, false);
    const first = hits[0];
    if (!first) return null;
    const data = first.object.userData as {
      entityId?: string;
      entityKind?: EntitySnapshot['kind'];
    };
    if (!data.entityId || !data.entityKind) return null;
    return { entityId: data.entityId, kind: data.entityKind };
  };

  // -------------------------------------------------------------------------
  // Input Listeners (Click, Hover, Wheel Zoom, Right-Drag & Q/E Camera Orbit)
  // -------------------------------------------------------------------------
  const onPointerDown = (e: PointerEvent): void => {
    if (e.button === 2) {
      isRightDragging = true;
      rightDragStartX = e.clientX;
      return;
    }
    if (e.button === 0) {
      isLeftDown = true;
      leftDownX = e.clientX;
      leftDownY = e.clientY;
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (isRightDragging) {
      const dx = e.clientX - rightDragStartX;
      rightDragStartX = e.clientX;
      camTargetYaw -= dx * 0.0075;
      return;
    }

    updatePointerNdc(e.clientX, e.clientY);
    const groundPt = raycastGround();
    vfx.setHoverGroundPosition(groundPt);
    callbacks.onGroundHover?.(groundPt);
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (e.button === 2) {
      isRightDragging = false;
      return;
    }
    if (e.button === 0 && isLeftDown) {
      isLeftDown = false;
      const moveDist = Math.hypot(e.clientX - leftDownX, e.clientY - leftDownY);
      if (moveDist > 8) return;

      updatePointerNdc(e.clientX, e.clientY);

      // When aiming a ground AoE spell, prioritize crisp ground placement
      if (targetingSpellId) {
        const groundPt = raycastGround();
        if (groundPt) {
          callbacks.onGroundClick(groundPt);
        }
        return;
      }

      const entityHit = raycastEntity();
      if (entityHit) {
        callbacks.onEntityClick(entityHit.entityId, entityHit.kind);
        return;
      }

      const groundPt = raycastGround();
      if (groundPt) {
        vfx.spawnMoveMarker(groundPt);
        callbacks.onGroundClick(groundPt);
      }
    }
  };

  const onPointerLeave = (): void => {
    isRightDragging = false;
    isLeftDown = false;
    vfx.setHoverGroundPosition(null);
    callbacks.onGroundHover?.(null);
  };

  const onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    camTargetDistance = Math.max(10.5, Math.min(26, camTargetDistance + e.deltaY * 0.012));
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    ) {
      return;
    }
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      pressedCamKeys.add(e.code);
    }
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      pressedCamKeys.delete(e.code);
    }
  };

  const onWindowBlur = (): void => {
    pressedCamKeys.clear();
    isRightDragging = false;
    isLeftDown = false;
  };

  const handleResize = (): void => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };

  const dom = renderer.domElement;
  dom.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('pointerleave', onPointerLeave);
  dom.addEventListener('contextmenu', onContextMenu);
  dom.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', handleResize);

  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
  resizeObserver?.observe(container);

  // -------------------------------------------------------------------------
  // 60 FPS Main Render Loop
  // -------------------------------------------------------------------------
  let disposed = false;
  let rafId = 0;
  let lastFrameTime = performance.now();
  let elapsedSec = 0;

  const animate = (now: number): void => {
    if (disposed) return;
    rafId = window.requestAnimationFrame(animate);

    const dtSec = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    elapsedSec += dtSec;

    // Smooth Q/E camera orbit
    if (pressedCamKeys.has('KeyQ')) camTargetYaw -= dtSec * 1.45;
    if (pressedCamKeys.has('KeyE')) camTargetYaw += dtSec * 1.45;

    const camEase = 1 - Math.exp(-10 * dtSec);
    camYaw += (camTargetYaw - camYaw) * camEase;
    camDistance += (camTargetDistance - camDistance) * camEase;

    // 1. Update Day / Twilight / Night Atmosphere
    const activeMap = currentMapScene?.map ?? content.maps.maps[0];
    const dayTime = latestSnapshot?.dayTimeNormalized ?? 0.35;
    const lighting = activeMap ? dayNight.evaluate(dayTime, activeMap) : null;

    if (lighting && activeMap) {
      (scene.background as THREE.Color).copy(lighting.skyColor);
      fog.color.copy(lighting.fogColor);
      fog.density = activeMap.atmosphere.fogDensity * (0.92 + lighting.fireflyOpacity * 0.22);

      hemiLight.color.copy(lighting.hemiSkyColor);
      hemiLight.groundColor.copy(lighting.hemiGroundColor);
      hemiLight.intensity = lighting.hemiIntensity;

      sunLight.color.copy(lighting.sunColor);
      sunLight.intensity = lighting.sunIntensity;
    }

    // 2. Interpolate Entities & Update Billboards, Cast Circles, Auras & Plates
    const posEase = 1 - Math.exp(-16 * dtSec);
    const selfId = latestSnapshot?.selfPlayerId ?? null;
    let selectedPos: Vec2 | null = null;
    let selectedScale = 0.85;
    let selectedColor = 0xfde047;
    let selfVisual: EntityVisual | null = null;

    for (const vis of entityVisuals.values()) {
      const ent = vis.lastSnapshot;
      vis.animTimer += dtSec;

      vis.renderX += (vis.targetX - vis.renderX) * posEase;
      vis.renderZ += (vis.targetZ - vis.renderZ) * posEase;
      vis.group.position.set(vis.renderX, 0, vis.renderZ);

      // Keep camera & wand light locked to smooth interpolated player position
      if (ent.id === selfId) {
        selfVisual = vis;
        camTargetFocusX = vis.renderX;
        camTargetFocusZ = vis.renderZ;
      }

      if (ent.id === selectedTargetId) {
        selectedPos = { x: vis.renderX, y: vis.renderZ };
        selectedScale = vis.isBoss ? 1.85 : 0.92;
        selectedColor = ent.kind === 'monster' ? 0xf87171 : ent.kind === 'npc' ? 0xfde047 : 0x7dd3fc;
      }

      // Cylindrical Y-billboard with gentle ~10° pitch tilt so pixel sprites stay bold under 40° camera
      vis.spriteMesh.rotation.set(-0.18, camYaw, 0, 'YXZ');
      vis.hitMesh.rotation.set(-0.18, camYaw, 0, 'YXZ');

      // Floating hover bob for winged summon Corvo de Faísca
      const hoverOffset =
        ent.kind === 'summon' && ent.defId.includes('corvo')
          ? 0.45 + Math.sin(elapsedSec * 4.5) * 0.14
          : 0;
      vis.spriteMesh.position.y = vis.spriteHeight * 0.5 + hoverOffset;

      // Update pixel-art sprite frame & House/Class palette instantly!
      const tex = resolveSpriteTexture(vis, ent, camYaw);
      if (tex !== vis.lastSpriteTex) {
        const needsCompile = vis.lastSpriteTex === null;
        vis.lastSpriteTex = tex;
        vis.spriteMat.map = tex;
        vis.spriteMat.emissiveMap = tex;
        if (needsCompile) {
          vis.spriteMat.needsUpdate = true;
        }
      }

      // Status-reactive sprite emissive glow & ground shield/status aura ring
      const hasShield =
        ent.shield > 0 || ent.statuses.some((st) => st.id === 'shielded' || st.id === 'sanctuary');
      const hasBurn = ent.statuses.some((st) => st.id === 'burning');
      const hasIce = ent.statuses.some((st) => st.id === 'soaked_chilled' || st.id === 'slowed');
      const hasShock = ent.statuses.some((st) => st.id === 'shocked' || st.id === 'stunned');
      const hasCurse = ent.statuses.some((st) => st.id === 'cursed');

      if (ent.animState === 'hit') {
        vis.spriteMat.emissive.setHex(0xff9494);
        vis.spriteMat.emissiveIntensity = 0.55;
      } else if (hasBurn) {
        vis.spriteMat.emissive.setHex(0xffa96b);
        vis.spriteMat.emissiveIntensity = 0.34;
      } else if (hasIce) {
        vis.spriteMat.emissive.setHex(0x88dbff);
        vis.spriteMat.emissiveIntensity = 0.32;
      } else if (hasShock) {
        vis.spriteMat.emissive.setHex(0xfff18a);
        vis.spriteMat.emissiveIntensity = 0.36;
      } else if (hasCurse) {
        vis.spriteMat.emissive.setHex(0xd8a8ff);
        vis.spriteMat.emissiveIntensity = 0.3;
      } else {
        vis.spriteMat.emissive.setHex(0xffffff);
        vis.spriteMat.emissiveIntensity = 0.18 + (lighting ? lighting.lanternGlow * 0.05 : 0);
      }

      if (hasShield) {
        vis.shieldRingMesh.visible = true;
        vis.shieldRingMesh.rotation.y -= dtSec * 1.6;
        vis.shieldRingMat.color.setHex(0x60a5fa);
        vis.shieldRingMat.opacity = 0.65 + Math.sin(elapsedSec * 6) * 0.2;
      } else if (hasCurse || hasBurn || hasShock) {
        vis.shieldRingMesh.visible = true;
        vis.shieldRingMesh.rotation.y += dtSec * 1.2;
        vis.shieldRingMat.color.setHex(hasBurn ? 0xf97316 : hasShock ? 0xfacc15 : 0xa855f7);
        vis.shieldRingMat.opacity = 0.45 + Math.sin(elapsedSec * 7) * 0.15;
      } else {
        vis.shieldRingMesh.visible = false;
      }

      // Active Cast spinning runic circle on the ground!
      if (ent.activeCast) {
        vis.castCircleMesh.visible = true;
        const sc = (vis.isBoss ? 1.8 : 0.95) * (0.75 + ent.activeCast.progress * 0.55);
        vis.castCircleMesh.scale.set(sc, 1, sc);
        vis.castCircleMesh.rotation.y += dtSec * (2.2 + ent.activeCast.progress * 2.5);
        vis.castCircleMat.color.setHex(ELEMENT_COLORS[ent.activeCast.element]);
        vis.castCircleMat.opacity = 0.6 + ent.activeCast.progress * 0.38;
      } else {
        vis.castCircleMesh.visible = false;
      }

      // Dirty-checked overhead HP/Shield/Cast plate redraw
      const castBucket = ent.activeCast
        ? `${ent.activeCast.element}:${Math.round(ent.activeCast.progress * 20)}`
        : 'none';
      const plateKey = `${ent.name}|${Math.round(ent.hp)}|${ent.maxHp}|${Math.round(ent.shield)}|${castBucket}|${ent.id === selectedTargetId ? 1 : 0}`;
      if (plateKey !== vis.lastPlateKey) {
        vis.lastPlateKey = plateKey;
        redrawEntityPlate(vis, ent, ent.id === selectedTargetId, ent.id === selfId);
      }
    }

    // 3. Smooth Camera Follow + Shadow Target Lock + Dynamic Wand PointLight
    const followEase = 1 - Math.exp(-9 * dtSec);
    camFocusX += (camTargetFocusX - camFocusX) * followEase;
    camFocusZ += (camTargetFocusZ - camFocusZ) * followEase;

    const horizDist = Math.cos(CAMERA_PITCH_RAD) * camDistance;
    const height = Math.sin(CAMERA_PITCH_RAD) * camDistance;
    camera.position.set(
      camFocusX + Math.sin(camYaw) * horizDist,
      height,
      camFocusZ + Math.cos(camYaw) * horizDist,
    );
    camera.lookAt(camFocusX, 0.9, camFocusZ);

    if (lighting) {
      sunLight.position.set(
        camFocusX + lighting.sunDirection.x,
        lighting.sunDirection.y,
        camFocusZ + lighting.sunDirection.z,
      );
      sunLight.target.position.set(camFocusX, 0, camFocusZ);
      sunLight.target.updateMatrixWorld();

      if (selfVisual) {
        const selfEnt = selfVisual.lastSnapshot;
        wandLight.position.set(selfVisual.renderX + 0.35, 1.55, selfVisual.renderZ + 0.2);
        if (selfEnt.activeCast) {
          tmpWandColor.setHex(ELEMENT_COLORS[selfEnt.activeCast.element]);
          wandLight.color.copy(tmpWandColor);
          wandLight.intensity = 2.4 + selfEnt.activeCast.progress * 1.8;
        } else {
          const ramp = atlas.getHouseRamp(selfEnt.houseId ?? 'coruja-cinza');
          tmpWandColor.set(ramp.accentGlow);
          wandLight.color.copy(tmpWandColor);
          wandLight.intensity =
            (0.45 + lighting.wandGlow * 1.45) * (0.94 + Math.sin(elapsedSec * 5) * 0.06);
        }
      }
    }

    // 4. Update Map Animations (Lanterns, Fountain, Portals, Trees, Fireflies) & VFX
    if (currentMapScene && lighting) {
      currentMapScene.update(elapsedSec, dtSec, camYaw, lighting);
    }
    const selfCast = selfVisual?.lastSnapshot.activeCast ?? null;
    if (selfCast && selfCast.targetPos && selfCast.radius > 0) {
      vfx.updateCastTargetPreview(
        selfCast.targetPos,
        selfCast.radius,
        selfCast.element,
        selfCast.progress,
      );
    } else {
      vfx.updateCastTargetPreview(null, 0, 'neutral', 0);
    }
    vfx.updateSelectionRing(selectedPos, selectedScale, selectedColor);
    vfx.update(elapsedSec, dtSec);

    renderer.render(scene, camera);
  };

  rafId = window.requestAnimationFrame(animate);

  // -------------------------------------------------------------------------
  // Public Hd2dRendererHandle API
  // -------------------------------------------------------------------------
  return {
    updateSnapshot(snapshot: WorldSnapshot): void {
      if (disposed) return;
      latestSnapshot = snapshot;

      const mapChanged = snapshot.mapId !== currentMapId;
      if (mapChanged) {
        loadMap(snapshot.mapId);
      }

      syncEntitiesFromSnapshot(snapshot, mapChanged);
      vfx.syncGroundZones(snapshot.groundZones);
      vfx.processCombatEvents(
        snapshot.tick,
        snapshot.events,
        (entityId: string) => {
          const vis = entityVisuals.get(entityId);
          if (vis) return { x: vis.renderX, y: vis.renderZ };
          const found = snapshot.entities.find((e) => e.id === entityId);
          return found ? found.position : null;
        },
        snapshot.selfPlayerId,
      );
    },

    setTargetingOverlay(spellId: string | null, radius: number, colorHex: string): void {
      if (disposed) return;
      targetingSpellId = spellId;
      vfx.setTargetingOverlay(spellId, radius, colorHex);
    },

    setSelectedTarget(entityId: string | null): void {
      if (disposed) return;
      selectedTargetId = entityId;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;

      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();

      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointerleave', onPointerLeave);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('resize', handleResize);

      for (const vis of entityVisuals.values()) {
        destroyEntityVisual(vis);
      }
      entityVisuals.clear();

      if (currentMapScene) {
        scene.remove(currentMapScene.root);
        currentMapScene.dispose();
        currentMapScene = null;
      }

      vfx.dispose();
      unitQuadGeo.dispose();
      unitFlatGeo.dispose();
      sharedHitMat.dispose();
      sharedShadowMat.dispose();
      atlas.dispose();

      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    },
  };
};
