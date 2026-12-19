import type { Direction4, MapDef, Vec2 } from '@feporag/shared';

export interface MapBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function distanceVec2(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function cloneVec2(v: Vec2): Vec2 {
  return { x: v.x, y: v.y };
}

/**
 * Computes 4-directional facing from a movement or aim delta.
 * Coordinate convention: +X east, -X west, +Y south, -Y north.
 */
export function directionFromDelta(dx: number, dy: number, fallback: Direction4): Direction4 {
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
    return fallback;
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'east' : 'west';
  }
  return dy >= 0 ? 'south' : 'north';
}

/**
 * Infers map coordinate bounds cleanly for both Three.js centered maps ([-w/2, w/2])
 * and 2D origin-at-top-left maps ([0, w]).
 */
export function computeMapBounds(map: MapDef): MapBounds {
  const halfW = map.width / 2;
  const halfH = map.height / 2;

  const samplePoints: Vec2[] = [
    map.defaultSpawn,
    ...map.portals.map((p) => p.position),
    ...map.npcs.map((n) => n.position),
    ...map.spawnZones.map((z) => z.center),
    ...map.obstacles.map((o) => o.position),
  ];

  let hasNegative = false;
  let exceedsHalf = false;

  for (const pt of samplePoints) {
    if (pt.x < 0 || pt.y < 0) {
      hasNegative = true;
    }
    if (pt.x > halfW || pt.y > halfH) {
      exceedsHalf = true;
    }
  }

  if (hasNegative) {
    return { minX: -halfW, maxX: halfW, minY: -halfH, maxY: halfH };
  }
  if (exceedsHalf) {
    return { minX: 0, maxX: map.width, minY: 0, maxY: map.height };
  }
  if (map.defaultSpawn.x < 1 || map.defaultSpawn.y < 1) {
    return { minX: -halfW, maxX: halfW, minY: -halfH, maxY: halfH };
  }
  return { minX: 0, maxX: map.width, minY: 0, maxY: map.height };
}

/**
 * Tests whether an entity AABB centered at (x, y) with half-extent `radius`
 * strictly overlaps an obstacle AABB.
 */
export function overlapsObstacle(
  x: number,
  y: number,
  radius: number,
  obsPos: Vec2,
  obsHalf: Vec2,
): boolean {
  const eps = 1e-6;
  return (
    Math.abs(x - obsPos.x) < radius + obsHalf.x - eps &&
    Math.abs(y - obsPos.y) < radius + obsHalf.y - eps
  );
}

export function overlapsAnyObstacle(
  x: number,
  y: number,
  radius: number,
  map: MapDef,
): boolean {
  for (const obs of map.obstacles) {
    if (overlapsObstacle(x, y, radius, obs.position, obs.halfExtents)) {
      return true;
    }
  }
  return false;
}

/**
 * Moves an entity from `pos` by `(dx, dy)` using axis-separated AABB collision
 * against map boundaries and `map.obstacles`, enabling smooth sliding along walls.
 */
export function moveWithCollision(
  pos: Vec2,
  dx: number,
  dy: number,
  radius: number,
  map: MapDef,
  bounds: MapBounds,
): Vec2 {
  const minX = bounds.minX + radius;
  const maxX = bounds.maxX - radius;
  const minY = bounds.minY + radius;
  const maxY = bounds.maxY - radius;

  // Sub-step large deltas so fast entities cannot tunnel through thin obstacles.
  const maxStep = Math.max(radius * 0.8, 0.25);
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / maxStep));
  const stepDx = dx / steps;
  const stepDy = dy / steps;

  let curX = clamp(pos.x, minX, maxX);
  let curY = clamp(pos.y, minY, maxY);

  for (let s = 0; s < steps; s++) {
    // Resolve X axis
    if (stepDx !== 0) {
      let nextX = clamp(curX + stepDx, minX, maxX);
      for (const obs of map.obstacles) {
        if (overlapsObstacle(nextX, curY, radius, obs.position, obs.halfExtents)) {
          if (stepDx > 0) {
            nextX = Math.min(nextX, obs.position.x - obs.halfExtents.x - radius);
          } else {
            nextX = Math.max(nextX, obs.position.x + obs.halfExtents.x + radius);
          }
        }
      }
      nextX = clamp(nextX, minX, maxX);
      if (!overlapsAnyObstacle(nextX, curY, radius, map)) {
        curX = nextX;
      }
    }

    // Resolve Y axis
    if (stepDy !== 0) {
      let nextY = clamp(curY + stepDy, minY, maxY);
      for (const obs of map.obstacles) {
        if (overlapsObstacle(curX, nextY, radius, obs.position, obs.halfExtents)) {
          if (stepDy > 0) {
            nextY = Math.min(nextY, obs.position.y - obs.halfExtents.y - radius);
          } else {
            nextY = Math.max(nextY, obs.position.y + obs.halfExtents.y + radius);
          }
        }
      }
      nextY = clamp(nextY, minY, maxY);
      if (!overlapsAnyObstacle(curX, nextY, radius, map)) {
        curY = nextY;
      }
    }
  }

  return { x: curX, y: curY };
}

/**
 * Guarantees a spawn or teleport coordinate is inside map bounds and clear of obstacles.
 */
export function resolveSafePosition(
  desired: Vec2,
  radius: number,
  map: MapDef,
  bounds: MapBounds,
): Vec2 {
  const minX = bounds.minX + radius;
  const maxX = bounds.maxX - radius;
  const minY = bounds.minY + radius;
  const maxY = bounds.maxY - radius;

  const baseX = clamp(desired.x, minX, maxX);
  const baseY = clamp(desired.y, minY, maxY);

  if (!overlapsAnyObstacle(baseX, baseY, radius, map)) {
    return { x: baseX, y: baseY };
  }

  // Spiral search for nearest walkable point
  for (let ring = 1; ring <= 12; ring++) {
    const dist = ring * (radius * 1.25);
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      const candX = clamp(baseX + Math.cos(angle) * dist, minX, maxX);
      const candY = clamp(baseY + Math.sin(angle) * dist, minY, maxY);
      if (!overlapsAnyObstacle(candX, candY, radius, map)) {
        return { x: candX, y: candY };
      }
    }
  }

  return { x: baseX, y: baseY };
}
