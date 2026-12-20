import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContentBundleSchema,
  SIMULATION_TICK_MS,
  WorldSnapshotSchema,
} from '../../packages/shared/dist/index.js';
import { GameEngine } from '../../packages/game-core/dist/index.js';
import { contentBundle } from '../../packages/content/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const writeReport = process.argv.includes('--write-report');
const jsonOutput = process.argv.includes('--json');

const SEED = 20261219;
const findings = [];

function addFinding({ pillar, severity, mapId = null, classId = null, message, expected, observed }) {
  findings.push({ pillar, severity, mapId, classId, seed: SEED, message, expected, observed });
}

function getSelf(snap) {
  return snap.entities.find((e) => e.id === snap.selfPlayerId) ?? null;
}

function stepTicks(engine, ticks) {
  let snap = engine.getSnapshot();
  for (let i = 0; i < ticks; i += 1) {
    snap = engine.step(SIMULATION_TICK_MS);
  }
  return snap;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function checkSnapshotInvariants(snap, label) {
  const parsed = WorldSnapshotSchema.safeParse(snap);
  if (!parsed.success) {
    addFinding({
      pillar: 'bugs',
      severity: 'critical',
      mapId: snap?.mapId ?? null,
      message: `WorldSnapshotSchema inválido em ${label}`,
      expected: 'Snapshot válido',
      observed: parsed.error.issues[0]?.message ?? 'erro de schema',
    });
    return false;
  }
  const self = getSelf(snap);
  if (!self) {
    addFinding({
      pillar: 'bugs',
      severity: 'critical',
      mapId: snap.mapId,
      message: `Jogador ausente do snapshot em ${label}`,
      expected: 'selfPlayerId presente em entities',
      observed: 'null',
    });
    return false;
  }
  for (const entity of snap.entities) {
    const nums = [entity.position.x, entity.position.y, entity.hp, entity.maxHp, entity.mana, entity.maxMana, entity.shield];
    if (nums.some((n) => !Number.isFinite(n))) {
      addFinding({
        pillar: 'bugs',
        severity: 'critical',
        mapId: snap.mapId,
        message: `Valor NaN/Infinito em ${entity.id} (${label})`,
        expected: 'Todos os números finitos',
        observed: JSON.stringify(nums),
      });
      return false;
    }
    if (entity.hp > entity.maxHp + 0.01 || entity.mana > entity.maxMana + 0.01) {
      addFinding({
        pillar: 'bugs',
        severity: 'critical',
        mapId: snap.mapId,
        message: `HP/Mana acima do máximo em ${entity.id} (${label})`,
        expected: `hp<=${entity.maxHp}, mana<=${entity.maxMana}`,
        observed: `hp=${entity.hp}, mana=${entity.mana}`,
      });
      return false;
    }
  }
  return true;
}

function runMapExpansionAudit(bundle) {
  let score = 100;
  const mapsById = new Map(bundle.maps.maps.map((m) => [m.id, m]));
  const rings = new Set(bundle.maps.maps.map((m) => m.ring));

  if (!rings.has(2)) {
    score -= 10;
    addFinding({
      pillar: 'map_expansion',
      severity: 'info',
      message: 'Mundo ainda não possui mapa do Anel 2 (expansão prevista na Milestone 2).',
      expected: 'Ao menos um mapa com ring >= 2',
      observed: `Anéis presentes: ${[...rings].sort().join(', ')}`,
    });
  }

  for (const map of bundle.maps.maps) {
    const halfW = map.width / 2;
    const halfH = map.height / 2;

    for (const portal of map.portals) {
      const targetMap = mapsById.get(portal.targetMapId);
      if (!targetMap) {
        score -= 30;
        addFinding({
          pillar: 'map_expansion',
          severity: 'critical',
          mapId: map.id,
          message: `Portal ${portal.id} aponta para mapa inexistente`,
          expected: 'targetMapId válido',
          observed: portal.targetMapId,
        });
        continue;
      }
      const hasReturn = targetMap.portals.some((p) => p.targetMapId === map.id);
      if (!hasReturn) {
        score -= 20;
        addFinding({
          pillar: 'map_expansion',
          severity: 'warning',
          mapId: map.id,
          message: `Portal ${portal.id} (${map.id} → ${targetMap.id}) é unidirecional`,
          expected: 'Portal de retorno existente',
          observed: 'Sem portal apontando de volta',
        });
      }
      if (Math.abs(portal.position.x) > halfW || Math.abs(portal.position.y) > halfH) {
        score -= 25;
        addFinding({
          pillar: 'map_expansion',
          severity: 'critical',
          mapId: map.id,
          message: `Portal ${portal.id} fora dos limites do mapa`,
          expected: `|x|<=${halfW}, |y|<=${halfH}`,
          observed: `(${portal.position.x}, ${portal.position.y})`,
        });
      }
    }

    for (const zone of map.spawnZones ?? []) {
      const d = dist(map.defaultSpawn, zone.center);
      if (!map.isSafeZone && d < zone.radius + 2) {
        score -= 10;
        addFinding({
          pillar: 'map_expansion',
          severity: 'warning',
          mapId: map.id,
          message: `Zona de spawn ${zone.id ?? zone.monsterId} muito próxima do defaultSpawn`,
          expected: `distância >= ${zone.radius + 2}`,
          observed: `distância = ${d.toFixed(2)}`,
        });
      }
    }
  }
  return clampScore(score);
}

function runHitboxAndNavigationAudit(bundle) {
  let score = 100;
  const engine = new GameEngine(bundle, { seed: SEED });
  let snap = engine.step(SIMULATION_TICK_MS);
  checkSnapshotInvariants(snap, 'hitbox-init');

  // Test movement responsiveness and obstacle bounds in courtyard
  const start = { ...getSelf(snap).position };
  engine.sendCommand({ type: 'move_vector', vx: 0, vy: 1 });
  snap = stepTicks(engine, 25);
  engine.sendCommand({ type: 'stop_move' });
  snap = stepTicks(engine, 2);
  const afterWalk = getSelf(snap).position;
  if (dist(start, afterWalk) < 1.0) {
    score -= 25;
    addFinding({
      pillar: 'hitbox',
      severity: 'critical',
      mapId: snap.mapId,
      message: 'Movimento WASD insuficiente no Pátio das Lanternas',
      expected: 'deslocamento >= 1.0m em 25 ticks',
      observed: `${dist(start, afterWalk).toFixed(2)}m`,
    });
  }

  // Test portal traversal Pátio -> Prados
  const courtyard = bundle.maps.maps.find((m) => m.id === 'patio_das_lanternas');
  const portal = courtyard?.portals?.[0];
  if (portal) {
    engine.sendCommand({ type: 'move_to', target: { x: portal.position.x, y: portal.position.y } });
    for (let i = 0; i < 60; i += 1) {
      snap = engine.step(SIMULATION_TICK_MS);
      if (snap.mapId === portal.targetMapId) break;
    }
    if (snap.mapId !== portal.targetMapId) {
      engine.sendCommand({ type: 'use_portal', portalId: portal.id });
      snap = stepTicks(engine, 4);
    }
    if (snap.mapId !== portal.targetMapId) {
      score -= 20;
      addFinding({
        pillar: 'hitbox',
        severity: 'warning',
        mapId: snap.mapId,
        message: 'Jogador não atravessou o portal Pátio → Prados na janela de playtest',
        expected: portal.targetMapId,
        observed: snap.mapId,
      });
    } else {
      checkSnapshotInvariants(snap, 'hitbox-after-portal');
    }
  }

  // Verify no obstacle overlaps defaultSpawn across all maps
  for (const map of bundle.maps.maps) {
    for (const obs of map.obstacles ?? []) {
      const halfW = obs.width / 2 + 0.4;
      const halfH = obs.height / 2 + 0.4;
      if (
        Math.abs(map.defaultSpawn.x - obs.x) < halfW &&
        Math.abs(map.defaultSpawn.y - obs.y) < halfH
      ) {
        score -= 25;
        addFinding({
          pillar: 'hitbox',
          severity: 'critical',
          mapId: map.id,
          message: `defaultSpawn colide com obstáculo ${obs.id}`,
          expected: 'Spawn livre de colisão',
          observed: `spawn=(${map.defaultSpawn.x},${map.defaultSpawn.y}), obs=(${obs.x},${obs.y})`,
        });
      }
    }
  }
  return clampScore(score);
}

function runRoGameplayAudit(bundle) {
  let score = 100;
  let bugsOk = true;
  const meadow = bundle.maps.maps.find((m) => m.id === 'prados_dente_de_leao');
  if (!meadow) {
    addFinding({
      pillar: 'ro_gameplay',
      severity: 'critical',
      message: 'Mapa prados_dente_de_leao ausente para playtest de combate',
      expected: 'Mapa existente',
      observed: 'null',
    });
    return { roScore: 0, bugsScore: 0 };
  }

  // 1. Elementalista: cast cancel on move + DEX cast-time check + combo
  const ele = new GameEngine(bundle, { seed: SEED, startingMapId: meadow.id });
  ele.sendCommand({ type: 'select_class', classId: 'elementalista' });
  let snap = stepTicks(ele, 2);
  bugsOk = checkSnapshotInvariants(snap, 'ele-init') && bugsOk;
  const monster = snap.entities.find((e) => e.kind === 'monster');
  if (!monster) {
    score -= 25;
    addFinding({
      pillar: 'ro_gameplay',
      severity: 'critical',
      mapId: meadow.id,
      classId: 'elementalista',
      message: 'Nenhum monstro spawnou nos Prados',
      expected: 'Ao menos 1 monstro vivo',
      observed: '0 monstros',
    });
  } else {
    // Move within range of the first monster
    ele.sendCommand({ type: 'move_to', target: { x: monster.position.x, y: monster.position.y - 4 } });
    snap = stepTicks(ele, 40);
    ele.sendCommand({ type: 'stop_move' });
    const target = snap.entities.find((e) => e.kind === 'monster');
    if (target) {
      ele.sendCommand({ type: 'cast_spell', spellId: 'lanca_gelida', targetEntityId: target.id });
      snap = stepTicks(ele, 2);
      const castBeforeMove = getSelf(snap)?.activeCast;
      if (castBeforeMove) {
        ele.sendCommand({ type: 'move_vector', vx: 1, vy: 0 });
        snap = stepTicks(ele, 2);
        const castAfterMove = getSelf(snap)?.activeCast;
        if (castAfterMove) {
          score -= 15;
          addFinding({
            pillar: 'ro_gameplay',
            severity: 'warning',
            mapId: meadow.id,
            classId: 'elementalista',
            message: 'Cast não cancelou ao mover',
            expected: 'activeCast null após move_vector',
            observed: castAfterMove.spellId,
          });
        }
        ele.sendCommand({ type: 'stop_move' });
      }
      // Full cast completion check (never gets stuck)
      ele.sendCommand({ type: 'cast_spell', spellId: 'lanca_gelida', targetEntityId: target.id });
      snap = stepTicks(ele, 80);
      bugsOk = checkSnapshotInvariants(snap, 'ele-after-cast') && bugsOk;
      if (getSelf(snap)?.activeCast) {
        bugsOk = false;
        score -= 20;
        addFinding({
          pillar: 'bugs',
          severity: 'critical',
          mapId: meadow.id,
          classId: 'elementalista',
          message: 'Cast ficou travado após 80 ticks (4s)',
          expected: 'activeCast null',
          observed: getSelf(snap).activeCast.spellId,
        });
      }
    }
  }

  // 2. Guardião de Égide: shield application
  const tank = new GameEngine(bundle, { seed: SEED, startingMapId: meadow.id });
  tank.sendCommand({ type: 'select_class', classId: 'guardiao-egide' });
  snap = stepTicks(tank, 2);
  tank.sendCommand({ type: 'cast_spell', spellId: 'manto_de_egide' });
  snap = stepTicks(tank, 30);
  bugsOk = checkSnapshotInvariants(snap, 'tank-shield') && bugsOk;
  if ((getSelf(snap)?.shield ?? 0) <= 0) {
    score -= 15;
    addFinding({
      pillar: 'ro_gameplay',
      severity: 'warning',
      mapId: meadow.id,
      classId: 'guardiao-egide',
      message: 'Manto de Égide não aplicou escudo no playtest',
      expected: 'shield > 0',
      observed: `shield=${getSelf(snap)?.shield ?? 0}`,
    });
  }

  // 3. Invocador: summon spawns cleanly
  const summoner = new GameEngine(bundle, { seed: SEED, startingMapId: meadow.id });
  summoner.sendCommand({ type: 'select_class', classId: 'invocador' });
  snap = stepTicks(summoner, 2);
  summoner.sendCommand({ type: 'cast_spell', spellId: 'invocar_golem_quartzo' });
  snap = stepTicks(summoner, 50);
  bugsOk = checkSnapshotInvariants(snap, 'summoner-golem') && bugsOk;
  const summons = snap.entities.filter((e) => e.kind === 'summon');
  if (summons.length === 0) {
    score -= 15;
    addFinding({
      pillar: 'ro_gameplay',
      severity: 'warning',
      mapId: meadow.id,
      classId: 'invocador',
      message: 'Invocar Golem de Quartzo não gerou entidade summon',
      expected: 'summons.length >= 1',
      observed: '0',
    });
  }

  const criticalBugs = findings.filter((f) => f.pillar === 'bugs' && f.severity === 'critical').length;
  const warningBugs = findings.filter((f) => f.pillar === 'bugs' && f.severity === 'warning').length;
  const bugsScore = clampScore(100 - criticalBugs * 35 - warningBugs * 10 - (bugsOk ? 0 : 15));

  return { roScore: clampScore(score), bugsScore };
}

function formatMarkdownReport(result) {
  const lines = [
    '# Relatório de Playtest Determinístico (20 Hz)',
    '',
    `- **Data:** ${result.ranAt}`,
    `- **Seed:** \`${result.seed}\``,
    `- **Mapas testados:** ${result.mapsCount}`,
    `- **Críticos:** ${result.summary.critical} | **Avisos:** ${result.summary.warning} | **Info:** ${result.summary.info}`,
    '',
    '## Notas dos 4 Pilares',
    '',
    '| Pilar | Nota |',
    '| :--- | :---: |',
    `| Bugs / Invariantes (\`bugs\`) | **${result.scores.bugs}** |`,
    `| Hitbox / Colisão (\`hitbox\`) | **${result.scores.hitbox}** |`,
    `| Expansão do Mapa (\`map_expansion\`) | **${result.scores.map_expansion}** |`,
    `| Jogabilidade RO (\`ro_gameplay\`) | **${result.scores.ro_gameplay}** |`,
    '',
    '## Achados',
    '',
  ];

  if (result.findings.length === 0) {
    lines.push('Nenhum achado nesta rodada.');
  } else {
    for (const f of result.findings) {
      lines.push(
        `- **[${f.severity.toUpperCase()}]** (\`${f.pillar}\`${f.mapId ? ` · ${f.mapId}` : ''}${f.classId ? ` · ${f.classId}` : ''}): ${f.message} — Esperado: ${f.expected} | Obtido: ${f.observed}`,
      );
    }
  }
  return lines.join('\n') + '\n';
}

async function main() {
  const bundle = ContentBundleSchema.parse(contentBundle);
  const mapScore = runMapExpansionAudit(bundle);
  const hitboxScore = runHitboxAndNavigationAudit(bundle);
  const { roScore, bugsScore } = runRoGameplayAudit(bundle);

  const summary = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
  };

  const result = {
    ok: summary.critical === 0,
    ranAt: new Date().toISOString(),
    seed: SEED,
    mapsCount: bundle.maps.maps.length,
    scores: {
      bugs: bugsScore,
      hitbox: hitboxScore,
      map_expansion: mapScore,
      ro_gameplay: roScore,
    },
    summary,
    findings,
  };

  if (writeReport) {
    const dir = path.join(repoRoot, 'docs', 'playtests');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'latest-report.md'), formatMarkdownReport(result), 'utf8');
    const baselinePath = path.join(dir, 'baseline.json');
    try {
      await fs.access(baselinePath);
    } catch {
      await fs.writeFile(
        baselinePath,
        JSON.stringify({ createdAt: result.ranAt, seed: SEED, scores: result.scores }, null, 2) + '\n',
        'utf8',
      );
    }
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `[playtest] ${result.ok ? 'PASS' : 'FAIL'} | bugs=${bugsScore} hitbox=${hitboxScore} map_expansion=${mapScore} ro_gameplay=${roScore} | critical=${summary.critical} warning=${summary.warning} info=${summary.info}`,
    );
    for (const f of findings) {
      console.log(`  - [${f.severity}] (${f.pillar}) ${f.message}: esperado=${f.expected}, obtido=${f.observed}`);
    }
  }

  process.exitCode = result.ok ? 0 : 1;
}

main().catch((err) => {
  console.error('[playtest] Erro fatal:', err);
  process.exit(1);
});
