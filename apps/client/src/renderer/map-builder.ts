import * as THREE from 'three';
import type { HouseId, MapDef, MapObstacleSchema, Vec2 } from '@feporag/shared';
import type { z } from 'zod';
import type { PixelArtAtlas } from '../sprites/pixel-art-atlas';
import type { LightingSample } from './day-night';

type MapObstacle = z.infer<typeof MapObstacleSchema>;

interface FloatingLantern {
  readonly group: THREE.Group;
  readonly light: THREE.PointLight | null;
  readonly halo: THREE.Sprite;
  readonly baseY: number;
  readonly phase: number;
  readonly baseIntensity: number;
}

interface PortalVisual {
  readonly outerDisc: THREE.Mesh;
  readonly innerDisc: THREE.Mesh;
  readonly light: THREE.PointLight;
  readonly label: THREE.Sprite;
  readonly baseY: number;
}

interface SwayProp {
  readonly mesh: THREE.Object3D;
  readonly phase: number;
  readonly amplitude: number;
  readonly billboard: boolean;
}

interface AmbientMoteSystem {
  readonly points: THREE.Points;
  readonly material: THREE.PointsMaterial;
  readonly basePositions: Float32Array;
  readonly phases: Float32Array;
  readonly speeds: Float32Array;
}

interface FountainAnimated {
  readonly waterMaterial: THREE.MeshStandardMaterial;
  readonly crystal: THREE.Mesh;
  readonly light: THREE.PointLight;
  readonly droplets: THREE.Points;
  readonly dropletOffsets: Float32Array;
}

export interface BuiltMapScene {
  readonly map: MapDef;
  readonly root: THREE.Group;
  readonly groundPlane: THREE.Mesh;
  update(elapsedSec: number, dtSec: number, cameraYaw: number, lighting: LightingSample): void;
  dispose(): void;
}

const HOUSE_ORDER: readonly HouseId[] = [
  'brasa-viva',
  'coruja-cinza',
  'raiz-funda',
  'veu-de-obsidiana',
];

function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePortalLabelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Medieval parchment/dark-slate plaque with gold filigree border
    const padX = 22;
    const padY = 18;
    const w = canvas.width - padX * 2;
    const h = canvas.height - padY * 2;

    ctx.fillStyle = 'rgba(15, 20, 36, 0.86)';
    ctx.fillRect(padX, padY, w, h);
    ctx.strokeStyle = '#e5bd5a';
    ctx.lineWidth = 4;
    ctx.strokeRect(padX + 2, padY + 2, w - 4, h - 4);
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(padX + 7, padY + 7, w - 14, h - 14);

    ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#090d1a';
    ctx.fillText(`✦ ${text} ✦`, canvas.width / 2 + 2, canvas.height / 2 + 2);
    ctx.fillStyle = '#fef3c7';
    ctx.fillText(`✦ ${text} ✦`, canvas.width / 2, canvas.height / 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function pointNearAnyObstacle(x: number, z: number, obstacles: readonly MapObstacle[], pad: number): boolean {
  for (const obs of obstacles) {
    if (
      Math.abs(x - obs.position.x) < obs.halfExtents.x + pad &&
      Math.abs(z - obs.position.y) < obs.halfExtents.y + pad
    ) {
      return true;
    }
  }
  return false;
}

export function buildMapScene(map: MapDef, atlas: PixelArtAtlas): BuiltMapScene {
  const root = new THREE.Group();
  root.name = `map-${map.id}`;

  // Track resources owned exclusively by this map instance for clean dispose()
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.push(t);
    return t;
  };

  const lanterns: FloatingLantern[] = [];
  const portals: PortalVisual[] = [];
  const swayProps: SwayProp[] = [];
  const glowingWindows: THREE.MeshStandardMaterial[] = [];
  const torches: THREE.Sprite[] = [];
  const fountains: FountainAnimated[] = [];

  const isCourtyard = map.atmosphere.theme === 'courtyard_magic';
  const isMeadow = map.atmosphere.theme === 'meadow_sunny';

  // -------------------------------------------------------------------------
  // 1. Pixel-Perfect Ground Plane
  // -------------------------------------------------------------------------
  const groundW = map.width + 32;
  const groundH = map.height + 32;
  const baseGroundTex = atlas
    .getEnvironmentTexture(isCourtyard ? 'courtyard_stone' : 'meadow_grass')
    .clone();
  baseGroundTex.needsUpdate = true;
  baseGroundTex.repeat.set(groundW / 2.2, groundH / 2.2);
  trackTex(baseGroundTex);

  const groundGeo = trackGeo(new THREE.PlaneGeometry(groundW, groundH));
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: baseGroundTex,
      roughness: 0.94,
      metalness: 0.02,
    }),
  );
  const groundPlane = new THREE.Mesh(groundGeo, groundMat);
  groundPlane.receiveShadow = true;
  groundPlane.name = 'ground-plane';
  root.add(groundPlane);

  // -------------------------------------------------------------------------
  // 2. Biome Ground Details (Plaza, Walkways, Meadow Dirt Trails, Crystal Pool)
  // -------------------------------------------------------------------------
  if (isCourtyard) {
    // Ornate central inlaid stone plaza around fountain
    const plazaGeo = trackGeo(new THREE.PlaneGeometry(10.5, 10.5));
    plazaGeo.rotateX(-Math.PI / 2);
    const plazaMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('courtyard_plaza'),
        roughness: 0.85,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    const plazaMesh = new THREE.Mesh(plazaGeo, plazaMat);
    plazaMesh.position.set(0, 0.015, 0);
    plazaMesh.receiveShadow = true;
    root.add(plazaMesh);

    // Subtle stone walkway runners from center to NPCs & South Portal
    const walkwayMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb6a999,
        map: atlas.getEnvironmentTexture('courtyard_stone'),
        roughness: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    const runners: ReadonlyArray<readonly [number, number, number, number]> = [
      [0, 8.8, 3.6, 8.2], // South road to Portal
      [0, -9.2, 3.6, 8.4], // North road to Curador & Archway
      [-7.2, -1.0, 5.2, 2.8], // West pad for Mentor Alaric
      [7.2, -1.0, 5.2, 2.8], // East pad for Mestra Isolde
    ];
    for (const [rx, rz, rw, rh] of runners) {
      const geo = trackGeo(new THREE.PlaneGeometry(rw, rh));
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, walkwayMat);
      mesh.position.set(rx, 0.01, rz);
      mesh.receiveShadow = true;
      root.add(mesh);
    }

    // Perimeter gothic balustrades & side castle walls framing the courtyard
    const wallTex = atlas.getEnvironmentTexture('castle_wall');
    const borderMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: wallTex,
        roughness: 0.9,
        metalness: 0.05,
      }),
    );
    const halfW = map.width / 2;
    const halfH = map.height / 2;

    const addBorderWall = (x: number, z: number, w: number, h: number, d: number) => {
      const g = trackGeo(new THREE.BoxGeometry(w, h, d));
      const m = new THREE.Mesh(g, borderMat);
      m.position.set(x, h / 2, z);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
    };

    // East & West low ornate courtyard walls + South flanking walls (open at South Gate)
    addBorderWall(-halfW - 0.9, 0, 1.8, 2.8, map.height + 2);
    addBorderWall(halfW + 0.9, 0, 1.8, 2.8, map.height + 2);
    addBorderWall(-11.8, halfH + 0.9, 13.6, 2.4, 1.8);
    addBorderWall(11.8, halfH + 0.9, 13.6, 2.4, 1.8);

    // 4 Grand Corner Castle Towers with glowing stained-glass windows
    const towerGeo = trackGeo(new THREE.BoxGeometry(4.2, 7.6, 4.2));
    const roofGeo = trackGeo(new THREE.ConeGeometry(3.5, 3.2, 4));
    roofGeo.rotateY(Math.PI / 4);
    const roofMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2c3554, roughness: 0.85, metalness: 0.1 }),
    );
    const winGeo = trackGeo(new THREE.PlaneGeometry(1.7, 2.3));
    const winMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('castle_window_day'),
        emissiveMap: atlas.getEnvironmentTexture('castle_window_night'),
        emissive: new THREE.Color(0xffbe55),
        emissiveIntensity: 0.2,
        roughness: 0.4,
      }),
    );
    glowingWindows.push(winMat);

    const towerCoords: ReadonlyArray<readonly [number, number]> = [
      [-halfW - 1.2, -halfH - 1.2],
      [halfW + 1.2, -halfH - 1.2],
      [-halfW - 1.2, halfH + 1.2],
      [halfW + 1.2, halfH + 1.2],
    ];
    for (const [tx, tz] of towerCoords) {
      const tMesh = new THREE.Mesh(towerGeo, borderMat);
      tMesh.position.set(tx, 3.8, tz);
      tMesh.castShadow = true;
      tMesh.receiveShadow = true;
      root.add(tMesh);

      const rMesh = new THREE.Mesh(roofGeo, roofMat);
      rMesh.position.set(tx, 9.2, tz);
      rMesh.castShadow = true;
      root.add(rMesh);

      // Stained-glass window facing into courtyard
      const wMesh = new THREE.Mesh(winGeo, winMat);
      wMesh.position.set(tx + (tx < 0 ? 2.13 : -2.13), 4.6, tz + (tz < 0 ? 0.6 : -0.6));
      wMesh.rotation.y = tx < 0 ? Math.PI / 2 : -Math.PI / 2;
      root.add(wMesh);
    }

    // 4 House Tapestry Banners hanging proudly on the North Castle Walls!
    const bannerGeo = trackGeo(new THREE.PlaneGeometry(1.5, 2.9));
    const bannerXs = [-14.2, -7.8, 7.8, 14.2];
    for (let i = 0; i < HOUSE_ORDER.length; i += 1) {
      const houseId = HOUSE_ORDER[i];
      const bx = bannerXs[i];
      if (!houseId || bx === undefined) continue;
      const bMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: atlas.getHouseBannerTexture(houseId),
          alphaTest: 0.5,
          side: THREE.DoubleSide,
          roughness: 0.88,
        }),
      );
      const bMesh = new THREE.Mesh(bannerGeo, bMat);
      bMesh.position.set(bx, 3.2, -13.92);
      root.add(bMesh);
    }
  } else if (isMeadow) {
    // Handcrafted dirt trail leading south from College Gate and branching cleanly
    const pathTex = atlas.getEnvironmentTexture('meadow_path').clone();
    pathTex.needsUpdate = true;
    pathTex.repeat.set(1.5, 7);
    trackTex(pathTex);

    const pathMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: pathTex,
        roughness: 0.95,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );

    const pathSegments: ReadonlyArray<readonly [number, number, number, number, number]> = [
      [0, -14.5, 4.4, 17, 0], // Main entrance road south from portal
      [-6.5, -9, 3.2, 13, 0.9], // Branch to Lume Saltitante glade
      [7.2, -6.5, 3.2, 13, -0.85], // Branch to Crystal Frog pond
      [-6.5, 6.5, 3.0, 14, -0.55], // Branch to Mandragora grove
      [6.5, 8.0, 3.2, 15, 0.52], // Branch to Ancient Moss Guardian ruins
    ];
    for (const [px, pz, pw, pl, rot] of pathSegments) {
      const geo = trackGeo(new THREE.PlaneGeometry(pw, pl));
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, pathMat);
      mesh.position.set(px, 0.015, pz);
      mesh.rotation.y = rot;
      mesh.receiveShadow = true;
      root.add(mesh);
    }

    // Shimmering Crystal Pond in the Sapo de Cristal glade
    const poolGeo = trackGeo(new THREE.PlaneGeometry(8.2, 6.8));
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('prop_crystal_pool'),
        transparent: true,
        roughness: 0.25,
        metalness: 0.15,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.position.set(14.5, 0.025, -5.5);
    poolMesh.receiveShadow = true;
    root.add(poolMesh);

    // Ancient moss-stone sacred ring around Mini-Boss arena (12, 14)
    const arenaGeo = trackGeo(new THREE.RingGeometry(5.6, 7.2, 24));
    arenaGeo.rotateX(-Math.PI / 2);
    const arenaMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('courtyard_stone'),
        color: 0x7a8a78,
        roughness: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    const arenaMesh = new THREE.Mesh(arenaGeo, arenaMat);
    arenaMesh.position.set(12, 0.02, 14);
    arenaMesh.receiveShadow = true;
    root.add(arenaMesh);
  }

  // -------------------------------------------------------------------------
  // 3. Shared Materials & Geometries for Obstacles
  // -------------------------------------------------------------------------
  const wallMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('castle_wall'),
      roughness: 0.9,
      metalness: 0.04,
    }),
  );
  const pillarMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('pillar_stone'),
      roughness: 0.86,
      metalness: 0.06,
    }),
  );
  const ruinPillarMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('ruin_pillar'),
      roughness: 0.92,
      metalness: 0.04,
    }),
  );
  const barkMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('tree_bark'),
      roughness: 0.95,
    }),
  );
  const foliageMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('tree_foliage'),
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      roughness: 0.92,
    }),
  );
  const rockMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('runic_rock'),
      emissive: new THREE.Color(0x164e63),
      emissiveIntensity: 0.25,
      roughness: 0.88,
    }),
  );
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: atlas.getEnvironmentTexture('ground_shadow'),
      transparent: true,
      depthWrite: false,
    }),
  );
  const lanternSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: atlas.getEnvironmentTexture('prop_lantern'),
      transparent: true,
    }),
  );
  const haloSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: atlas.getEnvironmentTexture('particle_glow'),
      color: 0xffc864,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.55,
    }),
  );
  const torchSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: atlas.getEnvironmentTexture('prop_torch'),
      transparent: true,
    }),
  );
  const wallWindowMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: atlas.getEnvironmentTexture('castle_window_day'),
      emissiveMap: atlas.getEnvironmentTexture('castle_window_night'),
      emissive: new THREE.Color(0xffbe55),
      emissiveIntensity: 0.2,
      roughness: 0.35,
    }),
  );
  glowingWindows.push(wallWindowMat);

  const addFloatingLantern = (
    x: number,
    y: number,
    z: number,
    phase: number,
    withLight: boolean,
    color = 0xffb84d,
  ) => {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const sprite = new THREE.Sprite(lanternSpriteMat);
    sprite.scale.set(0.95, 0.95, 1);
    group.add(sprite);

    const haloMat = haloSpriteMat.clone();
    haloMat.color.setHex(color);
    trackMat(haloMat);
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(2.3, 2.3, 1);
    group.add(halo);

    let light: THREE.PointLight | null = null;
    if (withLight) {
      light = new THREE.PointLight(color, 1.8, 13.5, 1.5);
      light.position.set(0, -0.1, 0);
      group.add(light);
    }

    root.add(group);
    lanterns.push({ group, light, halo, baseY: y, phase, baseIntensity: withLight ? 2.4 : 0 });
  };

  // Helper to construct lush layered pixel-art trees (shared for obstacles & perimeter forest)
  const addPixelTree = (x: number, z: number, scale: number, seedPhase: number) => {
    const treeGroup = new THREE.Group();
    treeGroup.position.set(x, 0, z);

    // Contact shadow
    const shGeo = trackGeo(new THREE.PlaneGeometry(3.8 * scale, 3.0 * scale));
    shGeo.rotateX(-Math.PI / 2);
    const sh = new THREE.Mesh(shGeo, shadowMat);
    sh.position.y = 0.03;
    treeGroup.add(sh);

    // 3D pixel-textured bark trunk
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.32 * scale, 0.52 * scale, 2.6 * scale, 7));
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.position.y = 1.3 * scale;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    treeGroup.add(trunk);

    // Multi-layered crossed 2.5D pixel canopies for full 3D silhouette from any angle
    const canopyGroup = new THREE.Group();
    canopyGroup.position.y = 3.1 * scale;
    const planeGeo = trackGeo(new THREE.PlaneGeometry(4.4 * scale, 4.4 * scale));
    const angles = [0, Math.PI / 3, (2 * Math.PI) / 3];
    for (let i = 0; i < angles.length; i += 1) {
      const leafMesh = new THREE.Mesh(planeGeo, foliageMat);
      leafMesh.rotation.y = angles[i] ?? 0;
      leafMesh.position.y = (i - 1) * 0.25 * scale;
      leafMesh.castShadow = true;
      canopyGroup.add(leafMesh);
    }
    treeGroup.add(canopyGroup);
    root.add(treeGroup);

    swayProps.push({
      mesh: canopyGroup,
      phase: seedPhase,
      amplitude: 0.035,
      billboard: false,
    });
  };

  // -------------------------------------------------------------------------
  // 4. Construct Every Map Obstacle from content.maps.maps
  // -------------------------------------------------------------------------
  let pointLightCount = 0;
  const MAX_MAP_POINT_LIGHTS = 7;

  for (let i = 0; i < map.obstacles.length; i += 1) {
    const obs = map.obstacles[i];
    if (!obs) continue;
    const ox = obs.position.x;
    const oz = obs.position.y;
    const w = obs.halfExtents.x * 2;
    const d = obs.halfExtents.y * 2;

    switch (obs.kind) {
      case 'fountain': {
        const fGroup = new THREE.Group();
        fGroup.position.set(ox, 0, oz);

        const stoneMat = trackMat(
          new THREE.MeshStandardMaterial({
            map: atlas.getEnvironmentTexture('fountain_stone'),
            roughness: 0.82,
            metalness: 0.08,
          }),
        );

        // Stepped octagonal base & basin rim
        const baseGeo = trackGeo(new THREE.CylinderGeometry(obs.halfExtents.x * 1.04, obs.halfExtents.x * 1.12, 0.35, 8));
        const baseMesh = new THREE.Mesh(baseGeo, stoneMat);
        baseMesh.position.y = 0.175;
        baseMesh.receiveShadow = true;
        baseMesh.castShadow = true;
        fGroup.add(baseMesh);

        const rimGeo = trackGeo(new THREE.CylinderGeometry(obs.halfExtents.x * 0.96, obs.halfExtents.x * 1.0, 0.85, 8));
        const rimMesh = new THREE.Mesh(rimGeo, stoneMat);
        rimMesh.position.y = 0.65;
        rimMesh.castShadow = true;
        rimMesh.receiveShadow = true;
        fGroup.add(rimMesh);

        // Animated shimmering magical water surface
        const waterTex = atlas.getEnvironmentTexture('magic_water').clone();
        waterTex.needsUpdate = true;
        waterTex.repeat.set(2, 2);
        trackTex(waterTex);

        const waterGeo = trackGeo(new THREE.CylinderGeometry(obs.halfExtents.x * 0.82, obs.halfExtents.x * 0.82, 0.08, 8));
        const waterMat = trackMat(
          new THREE.MeshStandardMaterial({
            map: waterTex,
            emissive: new THREE.Color(0x1d7ab8),
            emissiveIntensity: 0.38,
            roughness: 0.18,
            metalness: 0.15,
          }),
        );
        const waterMesh = new THREE.Mesh(waterGeo, waterMat);
        waterMesh.position.y = 1.06;
        fGroup.add(waterMesh);

        // Central carved spire & floating hovering sapphire mana crystal!
        const spireGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.58, 1.9, 8));
        const spireMesh = new THREE.Mesh(spireGeo, pillarMat);
        spireMesh.position.y = 1.65;
        spireMesh.castShadow = true;
        fGroup.add(spireMesh);

        const crystalGeo = trackGeo(new THREE.OctahedronGeometry(0.45, 0));
        const crystalMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: 0x7dd3fc,
            emissive: new THREE.Color(0x38bdf8),
            emissiveIntensity: 1.15,
            roughness: 0.15,
            metalness: 0.2,
          }),
        );
        const crystalMesh = new THREE.Mesh(crystalGeo, crystalMat);
        crystalMesh.position.y = 3.2;
        fGroup.add(crystalMesh);

        const fLight = new THREE.PointLight(0x52c8ff, 1.6, 12, 1.5);
        fLight.position.set(0, 3.0, 0);
        fGroup.add(fLight);
        pointLightCount += 1;

        // Rising blue arcane fountain droplets
        const dropCount = 26;
        const dropPositions = new Float32Array(dropCount * 3);
        const dropOffsets = new Float32Array(dropCount);
        const rand = createSeededRandom(991);
        for (let k = 0; k < dropCount; k += 1) {
          const ang = rand() * Math.PI * 2;
          const r = 0.25 + rand() * 1.1;
          dropPositions[k * 3] = Math.cos(ang) * r;
          dropPositions[k * 3 + 1] = 1.1 + rand() * 2.2;
          dropPositions[k * 3 + 2] = Math.sin(ang) * r;
          dropOffsets[k] = rand();
        }
        const dropGeo = trackGeo(new THREE.BufferGeometry());
        dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPositions, 3));
        const dropMat = trackMat(
          new THREE.PointsMaterial({
            map: atlas.getEnvironmentTexture('particle_spark'),
            color: 0x9be7ff,
            size: 0.34,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        const droplets = new THREE.Points(dropGeo, dropMat);
        fGroup.add(droplets);

        root.add(fGroup);
        fountains.push({
          waterMaterial: waterMat,
          crystal: crystalMesh,
          light: fLight,
          droplets,
          dropletOffsets: dropOffsets,
        });
        break;
      }

      case 'pillar': {
        const isRuin = obs.id.includes('ruina');
        const pHeight = isRuin ? 3.5 : 4.2;
        const mat = isRuin ? ruinPillarMat : pillarMat;

        const colGroup = new THREE.Group();
        colGroup.position.set(ox, 0, oz);

        // Plinth, fluted shaft, and carved capital
        const plinthGeo = trackGeo(new THREE.BoxGeometry(w * 0.96, 0.55, d * 0.96));
        const plinth = new THREE.Mesh(plinthGeo, mat);
        plinth.position.y = 0.275;
        plinth.castShadow = true;
        plinth.receiveShadow = true;
        colGroup.add(plinth);

        const shaftGeo = trackGeo(new THREE.BoxGeometry(w * 0.72, pHeight, d * 0.72));
        const shaft = new THREE.Mesh(shaftGeo, mat);
        shaft.position.y = 0.55 + pHeight / 2;
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        colGroup.add(shaft);

        const capGeo = trackGeo(new THREE.BoxGeometry(w * 0.94, 0.45, d * 0.94));
        const cap = new THREE.Mesh(capGeo, mat);
        cap.position.y = 0.55 + pHeight + 0.22;
        cap.castShadow = true;
        colGroup.add(cap);

        root.add(colGroup);

        // Floating glowing lantern above pillars (warm gold in College, mystical emerald-violet on ruins!)
        const lanternColor = isRuin ? 0x5eead4 : 0xffbc4d;
        const canAddLight = pointLightCount < MAX_MAP_POINT_LIGHTS;
        if (canAddLight) pointLightCount += 1;
        addFloatingLantern(ox, pHeight + 1.45, oz, i * 1.15, canAddLight, lanternColor);
        break;
      }

      case 'archway': {
        const aGroup = new THREE.Group();
        aGroup.position.set(ox, 0, oz);
        const colW = 1.6;
        const archH = 5.6;

        // Left & right monumental columns
        const sideGeo = trackGeo(new THREE.BoxGeometry(colW, archH, d));
        const leftCol = new THREE.Mesh(sideGeo, pillarMat);
        leftCol.position.set(-obs.halfExtents.x + colW / 2, archH / 2, 0);
        leftCol.castShadow = true;
        leftCol.receiveShadow = true;
        aGroup.add(leftCol);

        const rightCol = new THREE.Mesh(sideGeo, pillarMat);
        rightCol.position.set(obs.halfExtents.x - colW / 2, archH / 2, 0);
        rightCol.castShadow = true;
        rightCol.receiveShadow = true;
        aGroup.add(rightCol);

        // Vaulted upper gothic lintel & gable crest
        const lintelGeo = trackGeo(new THREE.BoxGeometry(w + 0.6, 1.8, d + 0.3));
        const lintel = new THREE.Mesh(lintelGeo, wallMat);
        lintel.position.set(0, archH + 0.6, 0);
        lintel.castShadow = true;
        lintel.receiveShadow = true;
        aGroup.add(lintel);

        // Stained glass rose emblem inset on archway front
        const crestGeo = trackGeo(new THREE.PlaneGeometry(2.1, 2.2));
        const crest = new THREE.Mesh(crestGeo, wallWindowMat);
        crest.position.set(0, archH + 0.55, d / 2 + 0.18);
        aGroup.add(crest);

        // Twin wall torches flanking the archway
        for (const side of [-1, 1]) {
          const torch = new THREE.Sprite(torchSpriteMat);
          torch.position.set(side * (obs.halfExtents.x - 0.8), 3.3, d / 2 + 0.25);
          torch.scale.set(0.85, 1.1, 1);
          aGroup.add(torch);
          torches.push(torch);
        }

        root.add(aGroup);
        break;
      }

      case 'wall': {
        const wallH = 5.0;
        const wGroup = new THREE.Group();
        wGroup.position.set(ox, 0, oz);

        const bodyGeo = trackGeo(new THREE.BoxGeometry(w, wallH, d));
        const body = new THREE.Mesh(bodyGeo, wallMat);
        body.position.y = wallH / 2;
        body.castShadow = true;
        body.receiveShadow = true;
        wGroup.add(body);

        // Medieval castle crenelations / battlements on top
        const merlonCount = Math.max(2, Math.floor(w / 2.2));
        const merlonGeo = trackGeo(new THREE.BoxGeometry(1.1, 0.75, d * 1.04));
        for (let m = 0; m < merlonCount; m += 1) {
          const mx = -w / 2 + 0.9 + (m * (w - 1.8)) / Math.max(1, merlonCount - 1);
          const merlon = new THREE.Mesh(merlonGeo, wallMat);
          merlon.position.set(mx, wallH + 0.375, 0);
          merlon.castShadow = true;
          wGroup.add(merlon);
        }

        // Illuminated gothic stained-glass windows along the front wall face!
        const winCount = Math.max(1, Math.floor(w / 5));
        const winGeo = trackGeo(new THREE.PlaneGeometry(1.75, 2.4));
        for (let k = 0; k < winCount; k += 1) {
          const wx = -w / 2 + ((k + 0.5) * w) / winCount;
          const win = new THREE.Mesh(winGeo, wallWindowMat);
          win.position.set(wx, 3.0, d / 2 + 0.04);
          wGroup.add(win);
        }

        // Warm wall torch sconce
        const torch = new THREE.Sprite(torchSpriteMat);
        torch.position.set(0, 2.6, d / 2 + 0.22);
        torch.scale.set(0.8, 1.05, 1);
        wGroup.add(torch);
        torches.push(torch);

        root.add(wGroup);
        break;
      }

      case 'tree': {
        const scale = Math.max(0.95, Math.min(1.45, (obs.halfExtents.x + obs.halfExtents.y) * 0.36));
        addPixelTree(ox, oz, scale, i * 1.37);
        break;
      }

      case 'rock': {
        const rGroup = new THREE.Group();
        rGroup.position.set(ox, 0, oz);

        // Multi-faceted sculpted runic boulder + side stones
        const mainGeo = trackGeo(new THREE.DodecahedronGeometry(Math.max(obs.halfExtents.x, obs.halfExtents.y) * 0.88, 0));
        const mainRock = new THREE.Mesh(mainGeo, rockMat);
        mainRock.scale.set(1.05, 0.78, 0.92);
        mainRock.position.y = obs.halfExtents.y * 0.55;
        mainRock.rotation.y = i * 0.9;
        mainRock.castShadow = true;
        mainRock.receiveShadow = true;
        rGroup.add(mainRock);

        const subGeo = trackGeo(new THREE.DodecahedronGeometry(obs.halfExtents.x * 0.45, 0));
        const subRock = new THREE.Mesh(subGeo, rockMat);
        subRock.position.set(obs.halfExtents.x * 0.55, obs.halfExtents.y * 0.25, obs.halfExtents.y * 0.35);
        subRock.castShadow = true;
        rGroup.add(subRock);

        root.add(rGroup);
        break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 5. Meadow Lush Wildflowers, Dandelions, Tall Grass & Outer Valley Treeline
  // -------------------------------------------------------------------------
  if (isMeadow) {
    const rand = createSeededRandom(4242);
    const dandelionMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('prop_dandelion'),
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9,
      }),
    );
    const flowerMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('prop_wildflower'),
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9,
      }),
    );
    const grassMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('prop_tall_grass'),
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9,
      }),
    );
    const propGeo = trackGeo(new THREE.PlaneGeometry(1.15, 1.15));

    for (let k = 0; k < 92; k += 1) {
      const fx = (rand() - 0.5) * (map.width - 4);
      const fz = (rand() - 0.5) * (map.height - 4);
      // Avoid main central walkway & obstacles
      if (Math.abs(fx) < 2.8 && fz < -4) continue;
      if (pointNearAnyObstacle(fx, fz, map.obstacles, 1.4)) continue;

      const roll = rand();
      const mat = roll < 0.44 ? dandelionMat : roll < 0.74 ? flowerMat : grassMat;
      const scale = 0.78 + rand() * 0.55;
      const mesh = new THREE.Mesh(propGeo, mat);
      mesh.scale.set(scale, scale, 1);
      mesh.position.set(fx, 0.52 * scale, fz);
      root.add(mesh);
      swayProps.push({
        mesh,
        phase: rand() * Math.PI * 2,
        amplitude: 0.08,
        billboard: true,
      });
    }

    // Lush framing treeline just beyond the playable meadow borders
    const halfW = map.width / 2;
    const halfH = map.height / 2;
    for (let x = -halfW - 2; x <= halfW + 2; x += 6.5) {
      // Leave open gap behind north College Gate portal
      if (Math.abs(x) > 7.5) {
        addPixelTree(x + (rand() - 0.5) * 1.6, -halfH - 3.2 - rand() * 2, 1.15 + rand() * 0.35, rand() * 6);
      }
      addPixelTree(x + (rand() - 0.5) * 1.6, halfH + 3.2 + rand() * 2, 1.15 + rand() * 0.35, rand() * 6);
    }
    for (let z = -halfH + 2; z <= halfH - 2; z += 6.8) {
      addPixelTree(-halfW - 3.4 - rand() * 2, z + (rand() - 0.5) * 1.4, 1.15 + rand() * 0.35, rand() * 6);
      addPixelTree(halfW + 3.4 + rand() * 2, z + (rand() - 0.5) * 1.4, 1.15 + rand() * 0.35, rand() * 6);
    }
  } else if (isCourtyard) {
    // Charming enchanted dandelion/flower planters tucked neatly near courtyard corners
    const flowerMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: atlas.getEnvironmentTexture('prop_wildflower'),
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9,
      }),
    );
    const propGeo = trackGeo(new THREE.PlaneGeometry(1.05, 1.05));
    const flowerSpots: ReadonlyArray<Vec2> = [
      { x: -14.5, y: -11 },
      { x: 14.5, y: -11 },
      { x: -14.5, y: 11 },
      { x: 14.5, y: 11 },
      { x: -6.2, y: 12.2 },
      { x: 6.2, y: 12.2 },
    ];
    for (let i = 0; i < flowerSpots.length; i += 1) {
      const pt = flowerSpots[i];
      if (!pt) continue;
      const mesh = new THREE.Mesh(propGeo, flowerMat);
      mesh.position.set(pt.x, 0.5, pt.y);
      root.add(mesh);
      swayProps.push({ mesh, phase: i * 1.2, amplitude: 0.05, billboard: true });
    }
  }

  // -------------------------------------------------------------------------
  // 6. Spinning Arcane Portals with Readable Floating Labels
  // -------------------------------------------------------------------------
  const portalVortexTex = atlas.getEnvironmentTexture('portal_vortex');
  const magicCircleTex = atlas.getEnvironmentTexture('magic_circle');

  for (const portal of map.portals) {
    const pGroup = new THREE.Group();
    pGroup.position.set(portal.position.x, 0, portal.position.y);

    const outerGeo = trackGeo(new THREE.PlaneGeometry(portal.radius * 2.1, portal.radius * 2.1));
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: portalVortexTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.9,
      }),
    );
    const outerDisc = new THREE.Mesh(outerGeo, outerMat);
    outerDisc.position.y = 0.05;
    pGroup.add(outerDisc);

    const innerGeo = trackGeo(new THREE.PlaneGeometry(portal.radius * 1.45, portal.radius * 1.45));
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: magicCircleTex,
        color: 0xfde68a,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.85,
      }),
    );
    const innerDisc = new THREE.Mesh(innerGeo, innerMat);
    innerDisc.position.y = 0.24;
    pGroup.add(innerDisc);

    const pLight = new THREE.PointLight(0x60a5fa, 2.0, 11, 1.5);
    pLight.position.set(0, 1.4, 0);
    pGroup.add(pLight);

    // Readable floating pixel-framed destination label
    const labelTex = trackTex(makePortalLabelTexture(portal.label));
    const labelMat = trackMat(
      new THREE.SpriteMaterial({
        map: labelTex,
        transparent: true,
        depthTest: false,
      }),
    );
    const label = new THREE.Sprite(labelMat);
    label.scale.set(5.4, 1.0, 1);
    label.position.set(0, 2.4, 0);
    label.renderOrder = 15;
    pGroup.add(label);

    root.add(pGroup);
    portals.push({ outerDisc, innerDisc, light: pLight, label, baseY: 2.4 });
  }

  // -------------------------------------------------------------------------
  // 7. Ambient Atmospheric Particles (Sun Dust / Fireflies / Dandelion Spores)
  // -------------------------------------------------------------------------
  const moteCount = isMeadow ? 85 : 55;
  const moteRand = createSeededRandom(isMeadow ? 777 : 555);
  const motePos = new Float32Array(moteCount * 3);
  const moteBase = new Float32Array(moteCount * 3);
  const motePhases = new Float32Array(moteCount);
  const moteSpeeds = new Float32Array(moteCount);

  for (let k = 0; k < moteCount; k += 1) {
    const x = (moteRand() - 0.5) * map.width;
    const y = 0.7 + moteRand() * 4.2;
    const z = (moteRand() - 0.5) * map.height;
    motePos[k * 3] = x;
    motePos[k * 3 + 1] = y;
    motePos[k * 3 + 2] = z;
    moteBase[k * 3] = x;
    moteBase[k * 3 + 1] = y;
    moteBase[k * 3 + 2] = z;
    motePhases[k] = moteRand() * Math.PI * 2;
    moteSpeeds[k] = 0.45 + moteRand() * 0.85;
  }

  const moteGeo = trackGeo(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = trackMat(
    new THREE.PointsMaterial({
      map: atlas.getEnvironmentTexture('particle_glow'),
      color: isMeadow ? 0xfef08a : 0xffd67a,
      size: isMeadow ? 0.38 : 0.34,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const motePoints = new THREE.Points(moteGeo, moteMat);
  root.add(motePoints);

  const motes: AmbientMoteSystem = {
    points: motePoints,
    material: moteMat,
    basePositions: moteBase,
    phases: motePhases,
    speeds: moteSpeeds,
  };

  // -------------------------------------------------------------------------
  // Per-Frame Update Loop (Zero Allocations)
  // -------------------------------------------------------------------------
  const update = (
    elapsedSec: number,
    dtSec: number,
    cameraYaw: number,
    lighting: LightingSample,
  ): void => {
    // 1. Floating golden lanterns bob & brighten dramatically at twilight/night
    for (const lan of lanterns) {
      const bob = Math.sin(elapsedSec * 1.9 + lan.phase) * 0.14;
      const sway = Math.cos(elapsedSec * 1.3 + lan.phase) * 0.06;
      lan.group.position.y = lan.baseY + bob;
      lan.halo.position.x = sway;
      const flicker = 0.92 + Math.sin(elapsedSec * 6.5 + lan.phase * 3) * 0.08;
      if (lan.light) {
        lan.light.intensity = lan.baseIntensity * lighting.lanternGlow * flicker;
      }
      const haloScale = 1.6 + lighting.lanternGlow * 0.65;
      lan.halo.scale.set(haloScale, haloScale, 1);
      (lan.halo.material as THREE.SpriteMaterial).opacity = Math.min(
        0.92,
        0.25 + lighting.lanternGlow * 0.32,
      );
    }

    // 2. Gothic stained-glass windows warm glow at dusk & night
    for (const wm of glowingWindows) {
      wm.emissiveIntensity = 0.08 + lighting.windowGlow * 1.45;
    }

    // 3. Subtle flame flicker on castle wall torches
    for (let i = 0; i < torches.length; i += 1) {
      const tSprite = torches[i];
      if (!tSprite) continue;
      const f = 0.94 + Math.sin(elapsedSec * 11 + i * 2.1) * 0.07;
      tSprite.scale.set(0.82 * f, 1.06 * f, 1);
    }

    // 4. Magical Fountain water shimmer, spinning crystal, rising blue sparkles
    for (const f of fountains) {
      if (f.waterMaterial.map) {
        f.waterMaterial.map.offset.x = (f.waterMaterial.map.offset.x + dtSec * 0.08) % 1;
        f.waterMaterial.map.offset.y = (f.waterMaterial.map.offset.y + dtSec * 0.05) % 1;
      }
      f.waterMaterial.emissiveIntensity = 0.32 + lighting.lanternGlow * 0.28;
      f.crystal.rotation.y += dtSec * 1.1;
      f.crystal.position.y = 3.15 + Math.sin(elapsedSec * 2.2) * 0.16;
      f.light.intensity = 1.2 + lighting.lanternGlow * 0.95;

      const posAttr = f.droplets.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let k = 0; k < f.dropletOffsets.length; k += 1) {
        const life = ((elapsedSec * 0.55 + (f.dropletOffsets[k] ?? 0)) % 1);
        const ang = k * 2.3999 + elapsedSec * 0.7;
        const r = 0.35 + (1 - life) * 0.85;
        arr[k * 3] = Math.cos(ang) * r;
        arr[k * 3 + 1] = 1.1 + life * 2.5;
        arr[k * 3 + 2] = Math.sin(ang) * r;
      }
      posAttr.needsUpdate = true;
    }

    // 5. Spinning portals & gentle bobbing labels
    for (let i = 0; i < portals.length; i += 1) {
      const p = portals[i];
      if (!p) continue;
      p.outerDisc.rotation.y += dtSec * 0.85;
      p.innerDisc.rotation.y -= dtSec * 1.35;
      p.innerDisc.position.y = 0.24 + Math.sin(elapsedSec * 2.6 + i) * 0.06;
      p.light.intensity = 1.6 + lighting.lanternGlow * 0.75 + Math.sin(elapsedSec * 3.5) * 0.3;
      p.label.position.y = p.baseY + Math.sin(elapsedSec * 2.0 + i) * 0.1;
    }

    // 6. Gentle meadow wind sway + camera-aligned flower billboards
    for (const sp of swayProps) {
      const wind = Math.sin(elapsedSec * 1.8 + sp.phase) * sp.amplitude;
      if (sp.billboard) {
        sp.mesh.rotation.y = cameraYaw;
        sp.mesh.rotation.z = wind;
      } else {
        sp.mesh.rotation.z = wind;
      }
    }

    // 7. Ambient golden dust / glowing fireflies
    const posAttr = motes.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let k = 0; k < motes.phases.length; k += 1) {
      const ph = motes.phases[k] ?? 0;
      const spd = motes.speeds[k] ?? 0.6;
      const bx = motes.basePositions[k * 3] ?? 0;
      const by = motes.basePositions[k * 3 + 1] ?? 1.5;
      const bz = motes.basePositions[k * 3 + 2] ?? 0;
      arr[k * 3] = bx + Math.sin(elapsedSec * spd + ph) * 1.1;
      arr[k * 3 + 1] = by + Math.sin(elapsedSec * spd * 1.3 + ph * 1.7) * 0.45;
      arr[k * 3 + 2] = bz + Math.cos(elapsedSec * spd * 0.9 + ph) * 1.1;
    }
    posAttr.needsUpdate = true;
    motes.material.opacity = 0.28 + lighting.fireflyOpacity * 0.68;
  };

  const dispose = (): void => {
    for (const g of ownedGeometries) g.dispose();
    for (const m of ownedMaterials) m.dispose();
    for (const t of ownedTextures) t.dispose();
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    ownedTextures.length = 0;
  };

  return {
    map,
    root,
    groundPlane,
    update,
    dispose,
  };
}
