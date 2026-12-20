import {
  GameEngine,
  computeEffectiveCastTimeMs,
  computeMapBounds,
  distanceVec2,
} from '../../packages/game-core/dist/index.js';
import { WorldSnapshotSchema } from '../../packages/shared/dist/index.js';

export const PLAYER_RADIUS = 0.4;
export const MONSTER_RADIUS = 0.45;
export const TICK_MS = 50;
export const DEFAULT_SESSION_TICKS = 1600; // 80s at 20 Hz per class

const SEVERITY_WEIGHT = {
  critical: 30,
  high: 12,
  medium: 5,
  low: 2,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function overlapsObstacle(x, y, radius, obsPos, obsHalf) {
  const eps = 1e-6;
  return (
    Math.abs(x - obsPos.x) < radius + obsHalf.x - eps &&
    Math.abs(y - obsPos.y) < radius + obsHalf.y - eps
  );
}

function overlapsAnyObstacle(x, y, radius, map) {
  for (const obs of map.obstacles) {
    if (overlapsObstacle(x, y, radius, obs.position, obs.halfExtents)) {
      return obs;
    }
  }
  return null;
}

function findPlayer(snapshot) {
  return snapshot.entities.find((e) => e.id === snapshot.selfPlayerId) ?? null;
}

function findAliveMonsters(snapshot) {
  return snapshot.entities.filter((e) => e.kind === 'monster' && e.hp > 0);
}

function nearestEntity(origin, list) {
  let best = null;
  let bestDist = Infinity;
  for (const item of list) {
    const d = distanceVec2(origin, item.position);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best ? { entity: best, distance: bestDist } : null;
}

function makeFinding({
  id,
  pillar,
  severity,
  ownerDepartment,
  mapId,
  position = null,
  seed = null,
  repro,
  observed,
  expected,
  roSuggestion,
}) {
  return {
    id,
    pillar,
    severity,
    ownerDepartment,
    mapId,
    position: position ? { x: round2(position.x), y: round2(position.y) } : null,
    seed,
    repro,
    observed,
    expected,
    roSuggestion,
  };
}

function isInsideBounds(pos, bounds, margin = 0) {
  return (
    pos.x >= bounds.minX + margin - 1e-4 &&
    pos.x <= bounds.maxX - margin + 1e-4 &&
    pos.y >= bounds.minY + margin - 1e-4 &&
    pos.y <= bounds.maxY - margin + 1e-4
  );
}

function estimateBlockedArea(map) {
  let sum = 0;
  for (const obs of map.obstacles) {
    sum += obs.halfExtents.x * 2 * (obs.halfExtents.y * 2);
  }
  return sum;
}

function checkCardinalEdgeOpen(map, bounds, edge) {
  const depth = 3.0;
  const clearanceNeeded = PLAYER_RADIUS * 2 + 1.2;
  const spanMin = edge === 'north' || edge === 'south' ? bounds.minX + clearanceNeeded : bounds.minY + clearanceNeeded;
  const spanMax = edge === 'north' || edge === 'south' ? bounds.maxX - clearanceNeeded : bounds.maxY - clearanceNeeded;
  for (let sample = spanMin; sample <= spanMax; sample += 2.0) {
    let pos;
    if (edge === 'north') pos = { x: sample, y: bounds.minY + depth };
    else if (edge === 'south') pos = { x: sample, y: bounds.maxY - depth };
    else if (edge === 'west') pos = { x: bounds.minX + depth, y: sample };
    else pos = { x: bounds.maxX - depth, y: sample };

    const nearPortal = map.portals.some((p) => distanceVec2(p.position, pos) < p.radius + 2.0);
    if (!nearPortal && !overlapsAnyObstacle(pos.x, pos.y, clearanceNeeded / 2, map)) {
      return { open: true, candidatePortalPos: { x: round2(pos.x), y: round2(pos.y) } };
    }
  }
  return { open: false, candidatePortalPos: null };
}

/**
 * 1. Map topology, portal safety, and Ragnarok-style world expansion readiness audit.
 */
export function auditMapTopologyAndExpansion(content) {
  const findings = [];
  const maps = content.maps.maps;
  const mapById = new Map(maps.map((m) => [m.id, m]));
  const mapMetrics = [];
  const ringCounts = {};

  for (const map of maps) {
    const bounds = computeMapBounds(map);
    const totalArea = map.width * map.height;
    const blockedArea = Math.min(totalArea, estimateBlockedArea(map));
    const walkableArea = Math.max(1, totalArea - blockedArea);
    const walkableRatio = walkableArea / totalArea;
    const totalMaxMonsters = map.spawnZones.reduce((acc, z) => acc + z.maxCount, 0);
    const monsterDensity = totalMaxMonsters / walkableArea;

    ringCounts[map.ring] = (ringCounts[map.ring] ?? 0) + 1;

    const openEdges = {};
    for (const edge of ['north', 'south', 'east', 'west']) {
      openEdges[edge] = checkCardinalEdgeOpen(map, bounds, edge);
    }

    const emptyQuadrants = [];
    if (!map.isSafeZone) {
      const midX = (bounds.minX + bounds.maxX) / 2;
      const midY = (bounds.minY + bounds.maxY) / 2;
      const quadrants = [
        { name: 'NW', test: (p) => p.x <= midX && p.y <= midY },
        { name: 'NE', test: (p) => p.x > midX && p.y <= midY },
        { name: 'SW', test: (p) => p.x <= midX && p.y > midY },
        { name: 'SE', test: (p) => p.x > midX && p.y > midY },
      ];
      for (const q of quadrants) {
        const hasSpawn = map.spawnZones.some((z) => q.test(z.center));
        const hasPortal = map.portals.some((p) => q.test(p.position));
        const hasNpc = map.npcs.some((n) => q.test(n.position));
        if (!hasSpawn && !hasPortal && !hasNpc) {
          emptyQuadrants.push(q.name);
        }
      }
      if (emptyQuadrants.length > 0) {
        findings.push(
          makeFinding({
            id: `map_empty_quadrant_${map.id}`,
            pillar: 'map_expansion',
            severity: emptyQuadrants.length >= 2 ? 'medium' : 'low',
            ownerDepartment: 'game-designer',
            mapId: map.id,
            repro: `Inspecionar spawnZones/portals/npcs nos 4 quadrantes de ${map.id}.`,
            observed: `Quadrante(s) sem pontos de interesse ou caça: ${emptyQuadrants.join(', ')}.`,
            expected: 'Campos de caça estilo RO distribuem mobs, marcos ou saídas pelos quadrantes.',
            roSuggestion: 'Preencher os quadrantes vazios com mobs secundários, NPC errante/placa ou portal para o próximo mapa do Anel.',
          }),
        );
      }
    }

    for (const portal of map.portals) {
      const targetMap = mapById.get(portal.targetMapId);
      if (!targetMap) {
        findings.push(
          makeFinding({
            id: `map_broken_portal_${map.id}_${portal.id}`,
            pillar: 'map_expansion',
            severity: 'critical',
            ownerDepartment: 'game-designer',
            mapId: map.id,
            position: portal.position,
            repro: `Usar portal "${portal.id}" em ${map.id}.`,
            observed: `targetMapId "${portal.targetMapId}" não existe em maps.json.`,
            expected: 'Todo portal deve apontar para um mapa válido.',
            roSuggestion: 'Corrigir o destino do portal ou registrar o novo mapa no conteúdo.',
          }),
        );
        continue;
      }

      const targetBounds = computeMapBounds(targetMap);
      if (!isInsideBounds(portal.targetSpawn, targetBounds, PLAYER_RADIUS)) {
        findings.push(
          makeFinding({
            id: `map_portal_spawn_oob_${map.id}_${portal.id}`,
            pillar: 'map_expansion',
            severity: 'high',
            ownerDepartment: 'game-designer',
            mapId: targetMap.id,
            position: portal.targetSpawn,
            repro: `Entrar em "${portal.id}" vindo de ${map.id} e verificar targetSpawn (${portal.targetSpawn.x}, ${portal.targetSpawn.y}).`,
            observed: 'targetSpawn cai fora dos limites úteis do mapa de destino.',
            expected: `Dentro de x=[${targetBounds.minX + PLAYER_RADIUS}, ${targetBounds.maxX - PLAYER_RADIUS}], y=[${targetBounds.minY + PLAYER_RADIUS}, ${targetBounds.maxY - PLAYER_RADIUS}].`,
            roSuggestion: 'Reposicionar o ponto de chegada com margem de segurança longe das bordas.',
          }),
        );
      }

      const hitObs = overlapsAnyObstacle(portal.targetSpawn.x, portal.targetSpawn.y, PLAYER_RADIUS, targetMap);
      if (hitObs) {
        findings.push(
          makeFinding({
            id: `map_portal_spawn_blocked_${map.id}_${portal.id}`,
            pillar: 'map_expansion',
            severity: 'high',
            ownerDepartment: 'game-designer',
            mapId: targetMap.id,
            position: portal.targetSpawn,
            repro: `Entrar em "${portal.id}" vindo de ${map.id}.`,
            observed: `targetSpawn sobrepõe obstáculo "${hitObs.id}".`,
            expected: 'Chegada de portal livre de colisão.',
            roSuggestion: 'Afastar o targetSpawn pelo menos 1.5 unidade do obstáculo mais próximo.',
          }),
        );
      }

      const hasReturn = targetMap.portals.some((p) => p.targetMapId === map.id);
      if (!hasReturn) {
        findings.push(
          makeFinding({
            id: `map_one_way_portal_${map.id}_${portal.id}`,
            pillar: 'map_expansion',
            severity: 'medium',
            ownerDepartment: 'game-designer',
            mapId: map.id,
            position: portal.position,
            repro: `Cruzar "${portal.id}" (${map.id} → ${targetMap.id}) e procurar portal de volta.`,
            observed: `${targetMap.id} não possui portal de retorno para ${map.id}.`,
            expected: 'Navegação bidirecional estilo campos interligados de Ragnarok Online.',
            roSuggestion: `Adicionar portal de retorno em ${targetMap.id} apontando para ${map.id}.`,
          }),
        );
      }

      if (!targetMap.isSafeZone) {
        let minEdgeDist = Infinity;
        let closestZone = null;
        for (const zone of targetMap.spawnZones) {
          const edgeDist = distanceVec2(portal.targetSpawn, zone.center) - zone.radius;
          if (edgeDist < minEdgeDist) {
            minEdgeDist = edgeDist;
            closestZone = zone;
          }
        }
        if (closestZone && minEdgeDist < 4.0) {
          findings.push(
            makeFinding({
              id: `map_spawn_camp_risk_${map.id}_${portal.id}`,
              pillar: 'map_expansion',
              severity: 'high',
              ownerDepartment: 'game-designer',
              mapId: targetMap.id,
              position: portal.targetSpawn,
              repro: `Entrar em "${portal.id}" vindo de ${map.id} e medir distância até "${closestZone.id}".`,
              observed: `Distância da chegada até a borda da zona de spawn "${closestZone.id}" é ${round2(minEdgeDist)}u (< 4.0u).`,
              expected: 'Margem mínima de 4.0u livre de monstros na chegada do portal (anti spawn-camp).',
              roSuggestion: 'Criar um vestíbulo seguro na entrada do campo como nos warps clássicos do RO.',
            }),
          );
        }
      }
    }

    mapMetrics.push({
      id: map.id,
      ring: map.ring,
      isSafeZone: map.isSafeZone,
      width: map.width,
      height: map.height,
      totalArea,
      blockedArea: round2(blockedArea),
      walkableRatio: round2(walkableRatio),
      obstacleCount: map.obstacles.length,
      npcCount: map.npcs.length,
      portalCount: map.portals.length,
      spawnZoneCount: map.spawnZones.length,
      totalMaxMonsters,
      monsterDensity: round2(monsterDensity * 100),
      emptyQuadrants,
      openEdges,
    });
  }

  const maxRing = Math.max(...maps.map((m) => m.ring));
  if (maxRing < 2) {
    const outerMap = mapMetrics.find((m) => m.ring === maxRing);
    const edgeSuggestions = outerMap
      ? Object.entries(outerMap.openEdges)
          .filter(([, info]) => info.open)
          .map(([edge, info]) => `${edge} (${info.candidatePortalPos.x}, ${info.candidatePortalPos.y})`)
      : [];
    findings.push(
      makeFinding({
        id: 'map_expansion_ring2_missing',
        pillar: 'map_expansion',
        severity: 'medium',
        ownerDepartment: 'game-designer',
        mapId: outerMap?.id ?? maps[0]?.id ?? 'unknown',
        position: outerMap?.openEdges?.south?.candidatePortalPos ?? null,
        repro: 'Verificar maior anel conectado em packages/content/maps.json.',
        observed: `Apenas ${maps.length} mapa(s) conectados até o Anel ${maxRing}.`,
        expected: 'Expansão estilo RO prevê progressão contínua entre campos vizinhos (Anel 1 → Anel 2+).',
        roSuggestion: `Conectar bordas livres de ${outerMap?.id ?? 'mapa atual'} [${edgeSuggestions.join(', ') || 'nenhuma'}] para um campo/masmorra do Anel ${maxRing + 1}.`,
      }),
    );
  }

  return {
    metrics: { mapCount: maps.length, maxRing, ringCounts, maps: mapMetrics },
    findings,
  };
}

/**
 * 2. Hitbox, obstacle gap, wall-sliding, click-to-move stuck, and spell range/AoE probes.
 */
export function auditHitboxesAndCollision(content) {
  const findings = [];
  const maps = content.maps.maps;
  const probeMetrics = {
    tightGapsCount: 0,
    wallSlideViolations: 0,
    clickToMoveTests: [],
    spellRangeProbe: null,
    groundAoeProbe: null,
  };

  for (const map of maps) {
    const bounds = computeMapBounds(map);

    // Static spawn/NPC/portal vs obstacle overlap checks
    const anchors = [
      { kind: 'defaultSpawn', id: 'defaultSpawn', position: map.defaultSpawn, radius: PLAYER_RADIUS },
      ...map.npcs.map((n) => ({ kind: 'npc', id: n.id, position: n.position, radius: PLAYER_RADIUS })),
      ...map.portals.map((p) => ({ kind: 'portal', id: p.id, position: p.position, radius: PLAYER_RADIUS })),
    ];
    for (const anchor of anchors) {
      const obs = overlapsAnyObstacle(anchor.position.x, anchor.position.y, anchor.radius, map);
      if (obs) {
        findings.push(
          makeFinding({
            id: `hitbox_anchor_overlap_${map.id}_${anchor.id}`,
            pillar: 'hitbox',
            severity: 'high',
            ownerDepartment: 'game-designer',
            mapId: map.id,
            position: anchor.position,
            repro: `Verificar ${anchor.kind} "${anchor.id}" em (${anchor.position.x}, ${anchor.position.y}) contra obstáculos de ${map.id}.`,
            observed: `Posição sobrepõe obstáculo "${obs.id}".`,
            expected: 'Spawns, NPCs e portais devem ficar fora de qualquer AABB de obstáculo.',
            roSuggestion: 'Mover o ponto ou reduzir halfExtents do obstáculo para garantir circulação livre.',
          }),
        );
      }
    }

    // Obstacle pair gap trap scan (< 2 * PLAYER_RADIUS + 0.15)
    const minPassableGap = PLAYER_RADIUS * 2 + 0.15;
    for (let i = 0; i < map.obstacles.length; i++) {
      for (let j = i + 1; j < map.obstacles.length; j++) {
        const a = map.obstacles[i];
        const b = map.obstacles[j];
        const overlapX = Math.abs(a.position.x - b.position.x) < a.halfExtents.x + b.halfExtents.x;
        const overlapY = Math.abs(a.position.y - b.position.y) < a.halfExtents.y + b.halfExtents.y;
        const gapX = Math.abs(a.position.x - b.position.x) - (a.halfExtents.x + b.halfExtents.x);
        const gapY = Math.abs(a.position.y - b.position.y) - (a.halfExtents.y + b.halfExtents.y);

        if (overlapY && gapX > 0 && gapX < minPassableGap) {
          probeMetrics.tightGapsCount += 1;
          findings.push(
            makeFinding({
              id: `hitbox_tight_gap_${map.id}_${a.id}_${b.id}`,
              pillar: 'hitbox',
              severity: 'medium',
              ownerDepartment: 'game-designer',
              mapId: map.id,
              position: { x: (a.position.x + b.position.x) / 2, y: (a.position.y + b.position.y) / 2 },
              repro: `Medir vão horizontal entre "${a.id}" e "${b.id}" em ${map.id}.`,
              observed: `Vão X de ${round2(gapX)}u (menor que ${round2(minPassableGap)}u necessário para hitbox ${PLAYER_RADIUS * 2}u).`,
              expected: `Vão >= ${round2(minPassableGap)}u ou fechamento total (= 0).`,
              roSuggestion: 'Alargar a passagem para evitar sensação de hitbox "agarrando" como em paredes mal ajustadas.',
            }),
          );
        }
        if (overlapX && gapY > 0 && gapY < minPassableGap) {
          probeMetrics.tightGapsCount += 1;
          findings.push(
            makeFinding({
              id: `hitbox_tight_gap_${map.id}_${a.id}_${b.id}_y`,
              pillar: 'hitbox',
              severity: 'medium',
              ownerDepartment: 'game-designer',
              mapId: map.id,
              position: { x: (a.position.x + b.position.x) / 2, y: (a.position.y + b.position.y) / 2 },
              repro: `Medir vão vertical entre "${a.id}" e "${b.id}" em ${map.id}.`,
              observed: `Vão Y de ${round2(gapY)}u (menor que ${round2(minPassableGap)}u).`,
              expected: `Vão >= ${round2(minPassableGap)}u ou fechamento total (= 0).`,
              roSuggestion: 'Ajustar halfExtents ou espaçamento vertical entre os obstáculos.',
            }),
          );
        }
      }
    }

    // Active WASD wall-sliding & boundary stress test
    const vectors = [
      { vx: 1, vy: 0 },
      { vx: -1, vy: 0 },
      { vx: 0, vy: 1 },
      { vx: 0, vy: -1 },
      { vx: 0.707, vy: 0.707 },
      { vx: -0.707, vy: -0.707 },
    ];
    for (const vec of vectors) {
      const slideEngine = new GameEngine(content, { seed: 901, startingMapId: map.id, startingClassId: 'elementalista' });
      slideEngine.sendCommand({ type: 'move_vector', vx: vec.vx, vy: vec.vy });
      for (let t = 0; t < 40; t++) {
        const snap = slideEngine.step(TICK_MS);
        const p = findPlayer(snap);
        const activeMap = slideEngine.getCurrentMap();
        const activeBounds = computeMapBounds(activeMap);
        if (snap.mapId !== map.id) {
          // Portal transition occurred legitimately; validate player is inside destination map bounds.
          if (!p || !isInsideBounds(p.position, activeBounds, PLAYER_RADIUS - 0.01)) {
            probeMetrics.wallSlideViolations += 1;
            findings.push(
              makeFinding({
                id: `hitbox_oob_${activeMap.id}_${vec.vx}_${vec.vy}`,
                pillar: 'hitbox',
                severity: 'critical',
                ownerDepartment: 'core-engineer',
                mapId: activeMap.id,
                position: p?.position ?? null,
                seed: 901,
                repro: `Em ${map.id}, enviar move_vector(${vec.vx}, ${vec.vy}) atravessando portal para ${activeMap.id}.`,
                observed: 'Jogador saiu dos limites válidos do mapa de destino.',
                expected: 'Posição sempre contida nos bounds do mapa ativo.',
                roSuggestion: 'Corrigir clamp de targetSpawn/moveWithCollision.',
              }),
            );
          }
          break;
        }
        if (!p || !isInsideBounds(p.position, bounds, PLAYER_RADIUS - 0.01)) {
          probeMetrics.wallSlideViolations += 1;
          findings.push(
            makeFinding({
              id: `hitbox_oob_${map.id}_${vec.vx}_${vec.vy}`,
              pillar: 'hitbox',
              severity: 'critical',
              ownerDepartment: 'core-engineer',
              mapId: map.id,
              position: p?.position ?? null,
              seed: 901,
              repro: `Em ${map.id}, enviar move_vector(${vec.vx}, ${vec.vy}) por 40 ticks.`,
              observed: 'Jogador saiu dos limites válidos do mapa.',
              expected: 'Posição sempre contida nos bounds do mapa.',
              roSuggestion: 'Corrigir clamp em moveWithCollision.',
            }),
          );
          break;
        }
        const hit = overlapsAnyObstacle(p.position.x, p.position.y, PLAYER_RADIUS - 0.01, map);
        if (hit) {
          probeMetrics.wallSlideViolations += 1;
          findings.push(
            makeFinding({
              id: `hitbox_penetration_${map.id}_${hit.id}`,
              pillar: 'hitbox',
              severity: 'critical',
              ownerDepartment: 'core-engineer',
              mapId: map.id,
              position: p.position,
              seed: 901,
              repro: `Em ${map.id}, pressionar move_vector(${vec.vx}, ${vec.vy}) contra "${hit.id}".`,
              observed: `Jogador penetrou a AABB de "${hit.id}".`,
              expected: 'Zero penetração em obstáculos.',
              roSuggestion: 'Revisar resolução de colisão por eixo em math.ts.',
            }),
          );
          break;
        }
      }
    }

    // Active click-to-move (move_to) across a central obstacle test
    const centralObs = map.obstacles.find((o) => Math.abs(o.position.x) <= 2 && Math.abs(o.position.y) <= 4);
    if (centralObs) {
      const clickEngine = new GameEngine(content, { seed: 902, startingMapId: map.id, startingClassId: 'elementalista' });
      const target = {
        x: centralObs.position.x,
        y: clamp(centralObs.position.y - (centralObs.halfExtents.y + 4.5), bounds.minY + 1, bounds.maxY - 1),
      };
      const startSnap = clickEngine.getSnapshot();
      const startPos = findPlayer(startSnap).position;
      // Ensure we are actually testing crossing the obstacle
      if (startPos.y > centralObs.position.y) {
        clickEngine.sendCommand({ type: 'move_to', target });
        let finalSnap = startSnap;
        for (let t = 0; t < 100; t++) {
          finalSnap = clickEngine.step(TICK_MS);
        }
        const endPos = findPlayer(finalSnap).position;
        const remainingDist = distanceVec2(endPos, target);
        const stuck = remainingDist > 1.0 && finalSnap.mapId === map.id;
        probeMetrics.clickToMoveTests.push({
          mapId: map.id,
          obstacleId: centralObs.id,
          startPos: { x: round2(startPos.x), y: round2(startPos.y) },
          target,
          endPos: { x: round2(endPos.x), y: round2(endPos.y) },
          remainingDist: round2(remainingDist),
          stuck,
        });
        if (stuck) {
          findings.push(
            makeFinding({
              id: `hitbox_click_move_stuck_${map.id}_${centralObs.id}`,
              pillar: 'hitbox',
              severity: 'medium',
              ownerDepartment: 'core-engineer',
              mapId: map.id,
              position: endPos,
              seed: 902,
              repro: `Em ${map.id} (seed 902), enviar move_to(${round2(target.x)}, ${round2(target.y)}) atravessando "${centralObs.id}" a partir de (${round2(startPos.x)}, ${round2(startPos.y)}).`,
              observed: `Após 100 ticks (5s), jogador parou a ${round2(remainingDist)}u do destino sem contornar "${centralObs.id}".`,
              expected: 'No clique-para-mover estilo Ragnarok Online, o personagem desvia de fontes, rochas e pilares automaticamente (pathfinding A* / steering).',
              roSuggestion: 'Implementar pathfinding em grade (A*) ou steering de contorno no comando move_to em packages/game-core.',
            }),
          );
        }
      }
    }
  }

  // Spell range & ground AoE hitbox probe in hunting map
  const huntMap = maps.find((m) => !m.isSafeZone);
  const elemSpells = content.spells.spells.filter((s) => s.classId === 'elementalista');
  const singleSpell = elemSpells.find((s) => s.targetMode === 'single_target');
  const aoeSpell = elemSpells.find((s) => s.targetMode === 'ground_aoe' && s.durationMs > 0) ?? elemSpells.find((s) => s.targetMode === 'ground_aoe');

  if (huntMap && singleSpell) {
    const probe = new GameEngine(content, { seed: 903, startingMapId: huntMap.id, startingClassId: 'elementalista' });
    let snap = probe.step(TICK_MS);
    const p = findPlayer(snap);
    const nearest = nearestEntity(p.position, findAliveMonsters(snap));
    if (nearest) {
      const outOfRangeCast = nearest.distance > singleSpell.range + MONSTER_RADIUS;
      probe.sendCommand({ type: 'cast_spell', spellId: singleSpell.id, targetEntityId: nearest.entity.id });
      snap = probe.step(TICK_MS);
      const castAcceptedWhileFar = Boolean(findPlayer(snap)?.activeCast?.spellId === singleSpell.id);
      if (outOfRangeCast && castAcceptedWhileFar) {
        findings.push(
          makeFinding({
            id: 'hitbox_single_target_range_bypass',
            pillar: 'hitbox',
            severity: 'high',
            ownerDepartment: 'core-engineer',
            mapId: huntMap.id,
            position: p.position,
            seed: 903,
            repro: `Lançar "${singleSpell.id}" (range=${singleSpell.range}) em alvo a ${round2(nearest.distance)}u.`,
            observed: 'Conjuração foi aceita mesmo fora do alcance.',
            expected: 'Rejeitar cast quando distância > range + MONSTER_RADIUS.',
            roSuggestion: 'Validar alcance no início e fim do cast (ou auto-andar até o alcance, estilo RO).',
          }),
        );
      }

      // Move within range and verify cast executes and deals damage
      for (let t = 0; t < 180; t++) {
        const curP = findPlayer(snap);
        const curTarget = snap.entities.find((e) => e.id === nearest.entity.id && e.hp > 0);
        if (!curTarget) break;
        const dist = distanceVec2(curP.position, curTarget.position);
        if (dist <= singleSpell.range - 0.5) {
          probe.sendCommand({ type: 'stop_move' });
          probe.sendCommand({ type: 'cast_spell', spellId: singleSpell.id, targetEntityId: curTarget.id });
          break;
        }
        probe.sendCommand({ type: 'move_to', target: curTarget.position });
        snap = probe.step(TICK_MS);
      }
      let singleDamageSeen = false;
      for (let t = 0; t < 40; t++) {
        snap = probe.step(TICK_MS);
        if (snap.events.some((e) => e.type === 'damage')) singleDamageSeen = true;
      }
      probeMetrics.spellRangeProbe = {
        spellId: singleSpell.id,
        range: singleSpell.range,
        initialDistance: round2(nearest.distance),
        outOfRangeRejected: outOfRangeCast ? !castAcceptedWhileFar : null,
        inRangeDamageSeen: singleDamageSeen,
      };
      if (!singleDamageSeen) {
        findings.push(
          makeFinding({
            id: 'hitbox_single_target_no_hit',
            pillar: 'hitbox',
            severity: 'high',
            ownerDepartment: 'core-engineer',
            mapId: huntMap.id,
            position: findPlayer(snap)?.position ?? null,
            seed: 903,
            repro: `Aproximar do monstro e lançar "${singleSpell.id}" em ${huntMap.id}.`,
            observed: 'Nenhum evento de dano foi registrado em 40 ticks após entrar no alcance.',
            expected: 'Feitiço single_target dentro do alcance deve acertar e emitir evento damage.',
            roSuggestion: 'Checar cálculo de distância/execução de cast em engine.ts.',
          }),
        );
      }
    }
  }

  if (huntMap && aoeSpell) {
    const aoeProbe = new GameEngine(content, { seed: 904, startingMapId: huntMap.id, startingClassId: 'elementalista' });
    let snap = aoeProbe.step(TICK_MS);
    let target = nearestEntity(findPlayer(snap).position, findAliveMonsters(snap));
    for (let t = 0; t < 180 && target; t++) {
      const curP = findPlayer(snap);
      if (target.distance <= aoeSpell.range - 1.0) break;
      aoeProbe.sendCommand({ type: 'move_to', target: target.entity.position });
      snap = aoeProbe.step(TICK_MS);
      target = nearestEntity(findPlayer(snap).position, findAliveMonsters(snap));
    }
    let sawGroundZone = false;
    let sawAoeDamage = false;
    if (target) {
      aoeProbe.sendCommand({ type: 'stop_move' });
      aoeProbe.sendCommand({ type: 'cast_spell', spellId: aoeSpell.id, targetPos: target.entity.position });
      for (let t = 0; t < 80; t++) {
        snap = aoeProbe.step(TICK_MS);
        if (snap.groundZones.some((z) => z.spellId === aoeSpell.id)) sawGroundZone = true;
        if (snap.events.some((e) => e.type === 'damage')) sawAoeDamage = true;
      }
    }
    probeMetrics.groundAoeProbe = {
      spellId: aoeSpell.id,
      radius: aoeSpell.radius,
      sawGroundZone,
      sawAoeDamage,
    };
    if (target && !sawAoeDamage) {
      findings.push(
        makeFinding({
          id: 'hitbox_aoe_no_damage',
          pillar: 'hitbox',
          severity: 'high',
          ownerDepartment: 'core-engineer',
          mapId: huntMap.id,
          position: target.entity.position,
          seed: 904,
          repro: `Lançar AoE "${aoeSpell.id}" (radius=${aoeSpell.radius}) sobre alvo em ${huntMap.id}.`,
          observed: `sawGroundZone=${sawGroundZone}, sawAoeDamage=${sawAoeDamage}.`,
          expected: 'AoE deve registrar zona no chão (quando persistente) e causar dano dentro de radius + MONSTER_RADIUS.',
          roSuggestion: 'Revisar resolução de hitbox circular em pulseGroundZone / finishPlayerCast.',
        }),
      );
    }
  }

  return { metrics: probeMetrics, findings };
}

function checkSnapshotInvariants(snap, bounds, seenErrors) {
  const issues = [];
  const p = findPlayer(snap);
  if (!p) {
    issues.push('Jogador ausente no snapshot.');
    return issues;
  }
  const nums = [p.position.x, p.position.y, p.hp, p.maxHp, p.mana, p.maxMana, p.shield];
  if (nums.some((n) => !Number.isFinite(n))) {
    issues.push('Valores não-finitos (NaN/Infinity) encontrados no jogador.');
  }
  if (p.hp < 0 || p.hp > p.maxHp + 0.01) {
    issues.push(`HP fora do intervalo válido: ${p.hp}/${p.maxHp}.`);
  }
  if (p.mana < 0 || p.mana > p.maxMana + 0.01) {
    issues.push(`Mana fora do intervalo válido: ${p.mana}/${p.maxMana}.`);
  }
  if (p.shield < 0) {
    issues.push(`Shield negativo: ${p.shield}.`);
  }
  if (!isInsideBounds(p.position, bounds, -0.05)) {
    issues.push(`Jogador fora dos limites de ${snap.mapId}: (${round2(p.position.x)}, ${round2(p.position.y)}).`);
  }
  if (snap.tick % 20 === 0) {
    const parsed = WorldSnapshotSchema.safeParse(snap);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? 'Schema inválido';
      if (!seenErrors.has(msg)) {
        seenErrors.add(msg);
        issues.push(`WorldSnapshotSchema falhou: ${msg}`);
      }
    }
  }
  return issues;
}

/**
 * 3. Active deterministic 20 Hz gameplay sessions for every Slice 1 playable class.
 */
export function runActiveGameplaySessions(content, options = {}) {
  const ticksPerClass = options.ticksPerClass ?? DEFAULT_SESSION_TICKS;
  const slice1Classes = content.classes.classes.filter((c) => c.enabledInSlice1);
  const spellsById = new Map(content.spells.spells.map((s) => [s.id, s]));
  const townMap = content.maps.maps.find((m) => m.isSafeZone) ?? content.maps.maps[0];
  const huntMap = content.maps.maps.find((m) => !m.isSafeZone);
  const townToHuntPortal = townMap?.portals.find((p) => p.targetMapId === huntMap?.id);
  const huntToTownPortal = huntMap?.portals.find((p) => p.targetMapId === townMap?.id);

  const findings = [];
  const sessions = [];

  for (let idx = 0; idx < slice1Classes.length; idx++) {
    const cls = slice1Classes[idx];
    const seed = 1001 + idx;
    const engine = new GameEngine(content, {
      seed,
      startingMapId: townMap.id,
      startingClassId: cls.id,
      startingHouseId: 'coruja-cinza',
    });

    const classSpells = cls.startingSpells.map((id) => spellsById.get(id)).filter(Boolean);
    const offensiveSpells = classSpells.filter((s) => s.basePower > 0 && s.targetMode !== 'summon');
    const shieldSpell = classSpells.find((s) => s.shieldRatio > 0 && s.targetMode !== 'single_target');
    const summonSpells = classSpells.filter((s) => s.targetMode === 'summon');
    const commandSpell = classSpells.find((s) => s.targetMode === 'command');
    const iceSpell = classSpells.find((s) => s.element === 'ice' && s.basePower > 0);
    const lightningSpell = classSpells.find((s) => s.element === 'lightning' && s.basePower > 0);
    const primarySpell = offensiveSpells[0] ?? classSpells[0];

    const session = {
      classId: cls.id,
      seed,
      ticks: ticksPerClass,
      enteredHuntMap: false,
      returnedToTown: false,
      npcInteracted: false,
      desReducesCastTime: false,
      castCancelWorked: false,
      kills: 0,
      damageEvents: 0,
      combos: 0,
      crits: 0,
      lootCount: 0,
      levelUps: 0,
      koCount: 0,
      stuckEvents: 0,
      manaStarvationTicks: 0,
      summonsSeen: 0,
      shieldActiveTicks: 0,
      invariantErrors: 0,
      finalBaseLevel: 1,
      finalJobLevel: 1,
      baseXpGained: 0,
    };

    const seenSchemaErrors = new Set();
    let invariantReported = false;

    const recordInvariantIssues = (snap) => {
      const bounds = computeMapBounds(engine.getCurrentMap());
      const issues = checkSnapshotInvariants(snap, bounds, seenSchemaErrors);
      if (issues.length > 0) {
        session.invariantErrors += issues.length;
        if (!invariantReported) {
          invariantReported = true;
          findings.push(
            makeFinding({
              id: `bug_invariant_${cls.id}`,
              pillar: 'bugs',
              severity: 'critical',
              ownerDepartment: 'core-engineer',
              mapId: snap.mapId,
              position: findPlayer(snap)?.position ?? null,
              seed,
              repro: `Sessão ativa de ${cls.id} (seed ${seed}, tick ${snap.tick}).`,
              observed: issues.join(' | '),
              expected: 'Todos os invariantes de HP/Mana/Shield/Bounds/Schema preservados.',
              roSuggestion: 'Corrigir a violação de estado no motor autoritativo.',
            }),
          );
        }
      }
    };

    // Phase A: Town checks (house, class, DES cast-time reduction, NPC interaction, portal walk)
    engine.sendCommand({ type: 'select_house', houseId: 'brasa-viva' });
    engine.sendCommand({ type: 'select_class', classId: cls.id });
    let snap = engine.step(TICK_MS);
    recordInvariantIssues(snap);

    const desBefore = snap.progression.stats.des;
    const castBefore = primarySpell
      ? computeEffectiveCastTimeMs(primarySpell.castTimeMs, Math.min(0.85, Math.max(0, (desBefore - 1) / (desBefore + 35))))
      : 0;
    if (snap.progression.statPointsAvailable >= 3) {
      engine.sendCommand({ type: 'allocate_stat', stat: 'des', amount: 3 });
      snap = engine.step(TICK_MS);
    }
    const desAfter = snap.progression.stats.des;
    const castAfter = primarySpell
      ? computeEffectiveCastTimeMs(primarySpell.castTimeMs, Math.min(0.85, Math.max(0, (desAfter - 1) / (desAfter + 35))))
      : 0;
    session.desReducesCastTime = primarySpell && primarySpell.castTimeMs > 0 ? castAfter < castBefore : true;

    // NPC interaction
    if (townMap.npcs.length > 0) {
      const npc = townMap.npcs[0];
      engine.sendCommand({ type: 'interact_npc', npcId: npc.id });
      snap = engine.step(TICK_MS);
      session.npcInteracted = snap.events.some((e) => e.type === 'system_log');
    }

    // Walk into portal to hunting field
    if (townToHuntPortal) {
      for (let t = 0; t < 160 && snap.mapId === townMap.id; t++) {
        engine.sendCommand({ type: 'move_to', target: townToHuntPortal.position });
        snap = engine.step(TICK_MS);
        recordInvariantIssues(snap);
      }
      if (snap.mapId === huntMap.id) {
        session.enteredHuntMap = true;
      } else {
        engine.sendCommand({ type: 'use_portal', portalId: townToHuntPortal.id });
        snap = engine.step(TICK_MS);
        if (snap.mapId === huntMap.id) session.enteredHuntMap = true;
      }
    }

    // Phase B: Active hunting loop
    let lastPos = findPlayer(snap)?.position ?? { x: 0, y: 0 };
    let stallTicks = 0;
    let sidestepTicks = 0;
    let sidestepSign = 1;
    let castCancelTested = false;
    let wasKo = false;
    let lastMonsterIds = new Set(findAliveMonsters(snap).map((m) => m.id));
    let castFrozenTicks = 0;
    let lastCastRemaining = null;
    const huntTicks = Math.max(400, ticksPerClass - 220);

    for (let t = 0; t < huntTicks; t++) {
      const p = findPlayer(snap);
      if (!p) break;

      if (p.animState === 'ko') {
        wasKo = true;
      } else if (wasKo) {
        session.koCount += 1;
        wasKo = false;
      }

      if (p.shield > 0) session.shieldActiveTicks += 1;
      const aliveSummons = snap.entities.filter((e) => e.kind === 'summon' && e.hp > 0).length;
      if (aliveSummons > session.summonsSeen) session.summonsSeen = aliveSummons;

      // Cast freeze bug detector
      if (p.activeCast) {
        if (lastCastRemaining !== null && p.activeCast.remainingMs >= lastCastRemaining && p.animState !== 'ko') {
          castFrozenTicks += 1;
          if (castFrozenTicks >= 10) {
            session.invariantErrors += 1;
            findings.push(
              makeFinding({
                id: `bug_cast_frozen_${cls.id}`,
                pillar: 'bugs',
                severity: 'critical',
                ownerDepartment: 'core-engineer',
                mapId: snap.mapId,
                position: p.position,
                seed,
                repro: `Sessão ativa ${cls.id}, tick ${snap.tick}, cast=${p.activeCast.spellId}.`,
                observed: `remainingMs ficou travado em ${p.activeCast.remainingMs}ms por 10+ ticks.`,
                expected: 'Barra de conjuração deve avançar ou cancelar.',
                roSuggestion: 'Corrigir atualização de activeCast em tickPlayerCastAndMovement.',
              }),
            );
            castFrozenTicks = 0;
          }
        } else {
          castFrozenTicks = 0;
        }
        lastCastRemaining = p.activeCast.remainingMs;
      } else {
        castFrozenTicks = 0;
        lastCastRemaining = null;
      }

      // Deliberate mid-cast movement cancel test (once per class)
      if (!castCancelTested && p.activeCast && p.activeCast.remainingMs > 150) {
        engine.sendCommand({ type: 'move_vector', vx: 1, vy: 0 });
        snap = engine.step(TICK_MS);
        const afterCancel = findPlayer(snap);
        if (afterCancel && !afterCancel.activeCast) {
          session.castCancelWorked = true;
        }
        castCancelTested = true;
        engine.sendCommand({ type: 'stop_move' });
        continue;
      }

      const aliveMonsters = findAliveMonsters(snap);
      const nearest = nearestEntity(p.position, aliveMonsters);

      // Re-enter hunt map if KO respawned player in town
      if (snap.mapId === townMap.id && townToHuntPortal) {
        engine.sendCommand({ type: 'move_to', target: townToHuntPortal.position });
      } else if (sidestepTicks > 0) {
        sidestepTicks -= 1;
        engine.sendCommand({ type: 'move_vector', vx: sidestepSign * 0.85, vy: 0.5 });
      } else if (p.animState !== 'ko' && nearest) {
        const minManaNeeded = Math.min(...classSpells.map((s) => s.manaCost));
        if (p.mana < minManaNeeded) {
          session.manaStarvationTicks += 1;
        }

        // Kiting when HP < 45%
        if (p.hp < p.maxHp * 0.45 && nearest.distance < 4.5 && !p.activeCast) {
          const dx = p.position.x - nearest.entity.position.x;
          const dy = p.position.y - nearest.entity.position.y;
          const mag = Math.hypot(dx, dy) || 1;
          engine.sendCommand({ type: 'move_vector', vx: dx / mag, vy: dy / mag });
        } else if (!p.activeCast) {
          const cds = snap.progression.cooldownsRemainingMs;
          const isReady = (s) => s && (cds[s.id] ?? 0) <= 0 && p.mana >= s.manaCost;
          const desiredRange = primarySpell?.range ? Math.max(2.5, primarySpell.range - 1.5) : 6;

          if (nearest.distance > desiredRange) {
            engine.sendCommand({ type: 'move_to', target: nearest.entity.position });
          } else {
            engine.sendCommand({ type: 'stop_move' });
            const targetHasChilled = nearest.entity.statuses.some((st) => st.id === 'soaked_chilled');
            let chosen = null;

            if (shieldSpell && p.shield <= 0 && isReady(shieldSpell)) {
              chosen = shieldSpell;
            } else if (summonSpells.length > 0 && aliveSummons < summonSpells.length) {
              chosen = summonSpells.find((s) => isReady(s)) ?? null;
            } else if (commandSpell && aliveSummons > 0 && isReady(commandSpell)) {
              chosen = commandSpell;
            } else if (lightningSpell && targetHasChilled && isReady(lightningSpell)) {
              chosen = lightningSpell;
            } else if (iceSpell && !targetHasChilled && isReady(iceSpell)) {
              chosen = iceSpell;
            } else {
              chosen = offensiveSpells.find((s) => isReady(s)) ?? null;
            }

            if (chosen) {
              engine.sendCommand({
                type: 'cast_spell',
                spellId: chosen.id,
                targetEntityId: nearest.entity.id,
                targetPos: nearest.entity.position,
              });
            }
          }
        }
      }

      snap = engine.step(TICK_MS);
      recordInvariantIssues(snap);

      // Events & kills tracking
      for (const ev of snap.events) {
        if (ev.type === 'damage') {
          session.damageEvents += 1;
          if (ev.isCrit) session.crits += 1;
          if (ev.comboName) session.combos += 1;
        } else if (ev.type === 'loot_gained') {
          session.lootCount += ev.qty;
        } else if (ev.type === 'level_up') {
          session.levelUps += 1;
        }
      }
      const curMonsterIds = new Set(findAliveMonsters(snap).map((m) => m.id));
      for (const oldId of lastMonsterIds) {
        if (!curMonsterIds.has(oldId)) {
          session.kills += 1;
        }
      }
      lastMonsterIds = curMonsterIds;

      // Stuck detector while trying to move
      const curPos = findPlayer(snap)?.position ?? lastPos;
      const moved = distanceVec2(curPos, lastPos);
      const curPlayer = findPlayer(snap);
      if (curPlayer && !curPlayer.activeCast && curPlayer.animState === 'walk' && moved < 0.03) {
        stallTicks += 1;
        if (stallTicks >= 12) {
          session.stuckEvents += 1;
          sidestepTicks = 12;
          sidestepSign *= -1;
          stallTicks = 0;
        }
      } else {
        stallTicks = 0;
      }
      lastPos = curPos;
    }

    // Phase C: Return to town check
    if (snap.mapId === huntMap.id && huntToTownPortal) {
      engine.sendCommand({ type: 'use_portal', portalId: huntToTownPortal.id });
      snap = engine.step(TICK_MS);
      recordInvariantIssues(snap);
      session.returnedToTown = snap.mapId === townMap.id;
    } else if (snap.mapId === townMap.id) {
      session.returnedToTown = true;
    }

    session.finalBaseLevel = snap.progression.baseLevel;
    session.finalJobLevel = snap.progression.jobLevel;
    session.baseXpGained = snap.progression.xpBase;
    sessions.push(session);

    // RO Gameplay quality findings
    if (!session.enteredHuntMap || !session.returnedToTown) {
      findings.push(
        makeFinding({
          id: `ro_loop_portal_${cls.id}`,
          pillar: 'ro_gameplay',
          severity: 'high',
          ownerDepartment: 'core-engineer',
          mapId: snap.mapId,
          seed,
          repro: `Sessão ativa de ${cls.id} tentando ${townMap.id} → ${huntMap.id} → ${townMap.id}.`,
          observed: `enteredHuntMap=${session.enteredHuntMap}, returnedToTown=${session.returnedToTown}.`,
          expected: 'Ciclo completo cidade ↔ campo funcionando sem travamento.',
          roSuggestion: 'Revisar área de ativação e supressão de portais.',
        }),
      );
    }
    if (!session.desReducesCastTime) {
      findings.push(
        makeFinding({
          id: `ro_des_cast_${cls.id}`,
          pillar: 'ro_gameplay',
          severity: 'medium',
          ownerDepartment: 'core-engineer',
          mapId: townMap.id,
          seed,
          repro: `Alocar +3 DES para ${cls.id} e comparar tempo de cast de ${primarySpell?.id ?? 'skill'}.`,
          observed: `castBefore=${castBefore}ms, castAfter=${castAfter}ms.`,
          expected: 'Investir em DES deve reduzir perceptivelmente o tempo de conjuração (pilar clássico de RO).',
          roSuggestion: 'Conferir curva de redução por DES em formulas.ts.',
        }),
      );
    }
    if (castCancelTested && !session.castCancelWorked) {
      findings.push(
        makeFinding({
          id: `ro_cast_cancel_${cls.id}`,
          pillar: 'ro_gameplay',
          severity: 'medium',
          ownerDepartment: 'core-engineer',
          mapId: huntMap.id,
          seed,
          repro: `Mover personagem durante conjuração ativa de ${cls.id}.`,
          observed: 'Conjuração não foi cancelada imediatamente ao mover.',
          expected: 'Movimento cancela cast de forma responsiva.',
          roSuggestion: 'Revisar cancelPlayerCast em handleMoveVector.',
        }),
      );
    }
    if (session.kills === 0) {
      findings.push(
        makeFinding({
          id: `ro_zero_kills_${cls.id}`,
          pillar: 'ro_gameplay',
          severity: 'high',
          ownerDepartment: 'game-designer',
          mapId: huntMap.id,
          seed,
          repro: `Rodar ${huntTicks} ticks de caça ativa com ${cls.id} (seed ${seed}).`,
          observed: `0 abates (${session.damageEvents} hits, ${session.koCount} KOs, ${session.manaStarvationTicks} ticks sem mana).`,
          expected: 'Todas as classes jogáveis devem abater monstros solo no Anel 1 (doc 03).',
          roSuggestion: 'Ajustar dano/mana/sustentação solo da classe ou densidade do mapa.',
        }),
      );
    }
    if (session.manaStarvationTicks > huntTicks * 0.35) {
      findings.push(
        makeFinding({
          id: `ro_mana_starvation_${cls.id}`,
          pillar: 'ro_gameplay',
          severity: 'low',
          ownerDepartment: 'game-designer',
          mapId: huntMap.id,
          seed,
          repro: `Caçar com ${cls.id} por ${huntTicks} ticks sem poções.`,
          observed: `Sem mana suficiente por ${session.manaStarvationTicks}/${huntTicks} ticks (${Math.round((session.manaStarvationTicks / huntTicks) * 100)}%).`,
          expected: 'Ritmo sustentável no Anel 1 ou uso claro de poções/ataque básico de varinha estilo RO.',
          roSuggestion: 'Avaliar regeneração de mana, custo de skills iniciais ou ataque mágico básico sem custo.',
        }),
      );
    }
    if (session.koCount >= 2) {
      findings.push(
        makeFinding({
          id: `ro_high_ko_${cls.id}`,
          pillar: 'ro_gameplay',
          severity: 'medium',
          ownerDepartment: 'game-designer',
          mapId: huntMap.id,
          seed,
          repro: `Caçar solo no Anel 1 com ${cls.id} (seed ${seed}, ${huntTicks} ticks).`,
          observed: `Jogador sofreu ${session.koCount} KOs durante o farm inicial.`,
          expected: 'No máximo 0–1 KO no Anel 1 para experiência acessível de início.',
          roSuggestion: 'Revisar aggro/dano de monstros iniciais ou conceder poção inicial de HP.',
        }),
      );
    }
    if (cls.id === 'elementalista' && session.combos === 0 && session.kills > 0) {
      findings.push(
        makeFinding({
          id: 'ro_no_combo_elementalista',
          pillar: 'ro_gameplay',
          severity: 'low',
          ownerDepartment: 'game-designer',
          mapId: huntMap.id,
          seed,
          repro: `Executar rotação Lança Gélida → Raio Voltaico com Elementalista (seed ${seed}).`,
          observed: 'Nenhum combo elemental detonado na sessão.',
          expected: 'Sinergia Gelo → Raio (Sobrecarga) deve disparar com frequência perceptível.',
          roSuggestion: 'Aumentar duração/chance de soaked_chilled ou ajustar cooldowns.',
        }),
      );
    }
  }

  return { sessions, findings };
}

/**
 * 4. Deterministic 0-100 rubric scorecard across the 4 Ragnarok playtest pillars.
 */
export function computeScorecard(findings) {
  const pillars = {
    bugs: 100,
    hitbox: 100,
    map_expansion: 100,
    ro_gameplay: 100,
  };
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };

  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    if (f.pillar in pillars) {
      pillars[f.pillar] = Math.max(0, pillars[f.pillar] - (SEVERITY_WEIGHT[f.severity] ?? 0));
    }
  }

  const overallScore = Math.round(
    (pillars.bugs * 0.3 + pillars.hitbox * 0.25 + pillars.map_expansion * 0.2 + pillars.ro_gameplay * 0.25),
  );

  return {
    bugsScore: pillars.bugs,
    hitboxScore: pillars.hitbox,
    mapExpansionScore: pillars.map_expansion,
    roGameplayScore: pillars.ro_gameplay,
    overallScore,
    totalFindings: findings.length,
    bySeverity,
  };
}
