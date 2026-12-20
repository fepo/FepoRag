import * as THREE from 'three';
import type { MapDef } from '@feporag/shared';

export interface LightingSample {
  readonly skyColor: THREE.Color;
  readonly fogColor: THREE.Color;
  readonly sunColor: THREE.Color;
  readonly sunIntensity: number;
  readonly hemiSkyColor: THREE.Color;
  readonly hemiGroundColor: THREE.Color;
  readonly hemiIntensity: number;
  readonly lanternGlow: number;
  readonly windowGlow: number;
  readonly wandGlow: number;
  readonly fireflyOpacity: number;
  readonly sunDirection: THREE.Vector3;
}

interface DayStop {
  readonly t: number;
  readonly sky: number;
  readonly fog: number;
  readonly sun: number;
  readonly sunIntensity: number;
  readonly hemiSky: number;
  readonly hemiGround: number;
  readonly hemiIntensity: number;
  readonly lanternGlow: number;
  readonly windowGlow: number;
  readonly wandGlow: number;
  readonly fireflyOpacity: number;
}

const DAY_STOPS: readonly DayStop[] = [
  {
    // Deep Midnight — starry sapphire moonlit sanctuary, lanterns blazing warmly
    t: 0.0,
    sky: 0x0f1833,
    fog: 0x131d3b,
    sun: 0x6f96e8,
    sunIntensity: 0.62,
    hemiSky: 0x2d437d,
    hemiGround: 0x1c172b,
    hemiIntensity: 0.65,
    lanternGlow: 2.35,
    windowGlow: 1.0,
    wandGlow: 1.55,
    fireflyOpacity: 0.95,
  },
  {
    // Dawn — rosy apricot & lilac mist awakening
    t: 0.22,
    sky: 0xd9927a,
    fog: 0xc98a7a,
    sun: 0xffb36b,
    sunIntensity: 1.15,
    hemiSky: 0xf7bfa0,
    hemiGround: 0x5c4b59,
    hemiIntensity: 0.85,
    lanternGlow: 1.15,
    windowGlow: 0.55,
    wandGlow: 0.75,
    fireflyOpacity: 0.45,
  },
  {
    // Radiant Morning (default initialDayTime = 0.35!) — crisp solar warmth
    t: 0.35,
    sky: 0x8bc9f2,
    fog: 0xbfe2f5,
    sun: 0xfff3d4,
    sunIntensity: 1.85,
    hemiSky: 0xdaf0ff,
    hemiGround: 0x736954,
    hemiIntensity: 1.05,
    lanternGlow: 0.42,
    windowGlow: 0.14,
    wandGlow: 0.35,
    fireflyOpacity: 0.24,
  },
  {
    // High Noon — crystal clear fairytale light
    t: 0.52,
    sky: 0x7dc2f0,
    fog: 0xc8e7f7,
    sun: 0xfff8e6,
    sunIntensity: 1.95,
    hemiSky: 0xe3f4ff,
    hemiGround: 0x78735b,
    hemiIntensity: 1.1,
    lanternGlow: 0.32,
    windowGlow: 0.1,
    wandGlow: 0.28,
    fireflyOpacity: 0.2,
  },
  {
    // Golden Hour / Sunset — painterly Octopath amber & lavender twilight
    t: 0.70,
    sky: 0xe08053,
    fog: 0xc46b5c,
    sun: 0xff9447,
    sunIntensity: 1.45,
    hemiSky: 0xf09c75,
    hemiGround: 0x543a59,
    hemiIntensity: 0.88,
    lanternGlow: 1.45,
    windowGlow: 0.72,
    wandGlow: 0.9,
    fireflyOpacity: 0.65,
  },
  {
    // Blue Hour / Dusk — violet horizon, golden lanterns taking center stage
    t: 0.82,
    sky: 0x242a59,
    fog: 0x282d5e,
    sun: 0x7a8ee0,
    sunIntensity: 0.72,
    hemiSky: 0x3b4885,
    hemiGround: 0x261f3b,
    hemiIntensity: 0.7,
    lanternGlow: 2.15,
    windowGlow: 0.96,
    wandGlow: 1.4,
    fireflyOpacity: 0.92,
  },
  {
    // Wrap back to Midnight
    t: 1.0,
    sky: 0x0f1833,
    fog: 0x131d3b,
    sun: 0x6f96e8,
    sunIntensity: 0.62,
    hemiSky: 0x2d437d,
    hemiGround: 0x1c172b,
    hemiIntensity: 0.65,
    lanternGlow: 2.35,
    windowGlow: 1.0,
    wandGlow: 1.55,
    fireflyOpacity: 0.95,
  },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

const MEADOW_GROUND_TINT = new THREE.Color(0x4a6b38);
const TWILIGHT_SKY_TINT = new THREE.Color(0x281e42);
const TWILIGHT_FOG_TINT = new THREE.Color(0x30244d);
const VEIL_SKY_TINT = new THREE.Color(0x0c081a);
const VEIL_FOG_TINT = new THREE.Color(0x160d2b);

export class DayNightController {
  private readonly sample: LightingSample = {
    skyColor: new THREE.Color(),
    fogColor: new THREE.Color(),
    sunColor: new THREE.Color(),
    sunIntensity: 1.6,
    hemiSkyColor: new THREE.Color(),
    hemiGroundColor: new THREE.Color(),
    hemiIntensity: 1.0,
    lanternGlow: 0.5,
    windowGlow: 0.2,
    wandGlow: 0.4,
    fireflyOpacity: 0.3,
    sunDirection: new THREE.Vector3(14, 24, 10),
  };

  private readonly tmpA = new THREE.Color();
  private readonly tmpB = new THREE.Color();
  private readonly mapAmbientTint = new THREE.Color();

  evaluate(dayTimeNormalized: number, map: MapDef): LightingSample {
    const t = map.atmosphere.dayNightCycle
      ? ((dayTimeNormalized % 1) + 1) % 1
      : 0.38;

    let a: DayStop = DAY_STOPS[0]!;
    let b: DayStop = DAY_STOPS[DAY_STOPS.length - 1]!;
    for (let i = 0; i < DAY_STOPS.length - 1; i += 1) {
      const s0 = DAY_STOPS[i];
      const s1 = DAY_STOPS[i + 1];
      if (s0 && s1 && t >= s0.t && t <= s1.t) {
        a = s0;
        b = s1;
        break;
      }
    }

    const span = Math.max(1e-5, b.t - a.t);
    const k = smoothstep((t - a.t) / span);

    this.tmpA.setHex(a.sky);
    this.tmpB.setHex(b.sky);
    this.sample.skyColor.copy(this.tmpA).lerp(this.tmpB, k);

    this.tmpA.setHex(a.fog);
    this.tmpB.setHex(b.fog);
    this.sample.fogColor.copy(this.tmpA).lerp(this.tmpB, k);

    this.tmpA.setHex(a.sun);
    this.tmpB.setHex(b.sun);
    this.sample.sunColor.copy(this.tmpA).lerp(this.tmpB, k);

    this.tmpA.setHex(a.hemiSky);
    this.tmpB.setHex(b.hemiSky);
    this.sample.hemiSkyColor.copy(this.tmpA).lerp(this.tmpB, k);

    this.tmpA.setHex(a.hemiGround);
    this.tmpB.setHex(b.hemiGround);
    this.sample.hemiGroundColor.copy(this.tmpA).lerp(this.tmpB, k);

    // Subtle biome nuance from map atmosphere theme
    this.mapAmbientTint.set(map.atmosphere.ambientColor);
    if (map.atmosphere.theme === 'meadow_sunny') {
      this.sample.fogColor.lerp(this.mapAmbientTint, 0.12);
      this.sample.hemiGroundColor.lerp(MEADOW_GROUND_TINT, 0.25);
    } else if (map.atmosphere.theme === 'courtyard_magic') {
      this.sample.hemiSkyColor.lerp(this.mapAmbientTint, 0.1);
    } else if (map.atmosphere.theme === 'twilight_ruins') {
      this.sample.skyColor.lerp(TWILIGHT_SKY_TINT, 0.35);
      this.sample.fogColor.lerp(TWILIGHT_FOG_TINT, 0.35);
    } else if (map.atmosphere.theme === 'veil_abyss') {
      this.sample.skyColor.lerp(VEIL_SKY_TINT, 0.65);
      this.sample.fogColor.lerp(VEIL_FOG_TINT, 0.65);
    }

    const writable = this.sample as {
      sunIntensity: number;
      hemiIntensity: number;
      lanternGlow: number;
      windowGlow: number;
      wandGlow: number;
      fireflyOpacity: number;
    };
    writable.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, k);
    writable.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, k);
    writable.lanternGlow = lerp(a.lanternGlow, b.lanternGlow, k);
    writable.windowGlow = lerp(a.windowGlow, b.windowGlow, k);
    writable.wandGlow = lerp(a.wandGlow, b.wandGlow, k);
    writable.fireflyOpacity = lerp(a.fireflyOpacity, b.fireflyOpacity, k);

const smooth = (edge0: number, edge1: number, x: number) => { const u = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0))); return u * u * (3 - 2 * u); };
const nightWeight = (1 - smooth(0.16, 0.24, t)) + smooth(0.74, 0.82, t);
const dayDir = new THREE.Vector3(this.sample.sunDirection.x, Math.max(0.42, Math.abs(Math.sin(this.sample.sunDirection.x)) * 0.92 + 0.32), 12 + Math.sin(this.sample.sunDirection.x * 0.5) * 6);
const nightAngle = this.sample.sunDirection.x + Math.PI;
const nightDir = new THREE.Vector3(Math.cos(nightAngle), Math.max(0.42, Math.abs(Math.sin(nightAngle)) * 0.92 + 0.32), 12 + Math.sin(nightAngle * 0.5) * 6);
const effAngle = lerp(dayDir.x * 24, nightDir.x * 24, nightWeight);
const elev = lerp(dayDir.y * 28, nightDir.y * 28, nightWeight);
const effDir = new THREE.Vector3(effAngle, elev, 12 + Math.sin(effAngle * 0.5) * 6);

    return this.sample;
  }
}
