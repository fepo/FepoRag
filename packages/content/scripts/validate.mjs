import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContentBundleSchema,
  validateContentCrossReferences,
} from '@feporag/shared';
import { contentBundle } from '../index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const loreBiblePath = path.join(__dirname, '..', 'lore-bible.json');

function validateLoreBible(bundle) {
  const errors = [];
  if (!fs.existsSync(loreBiblePath)) {
    errors.push('Arquivo canônico lore-bible.json não encontrado em packages/content/.');
    return errors;
  }
  const lore = JSON.parse(fs.readFileSync(loreBiblePath, 'utf-8'));
  const houseIds = new Set(bundle.houses.houses.map((h) => h.id));
  for (const requiredId of lore.canonicalHouseIds ?? []) {
    if (!houseIds.has(requiredId)) {
      errors.push(`Lore Bible: Casa canônica ausente em houses.json: "${requiredId}".`);
    }
  }
  const forbidden = (lore.forbiddenTerms ?? []).map((t) => String(t).toLowerCase()).filter(Boolean);
  const scanCollections = [
    ['houses', bundle.houses.houses],
    ['classes', bundle.classes.classes],
    ['spells', bundle.spells.spells],
    ['monsters', bundle.monsters.monsters],
    ['seals', bundle.seals.seals],
    ['items', bundle.items.items],
    ['maps', bundle.maps.maps],
  ];
  for (const [label, entries] of scanCollections) {
    for (const entry of entries) {
      const text = [entry.name, entry.description, entry.lore, entry.spirit, entry.motto]
        .filter((v) => typeof v === 'string')
        .join(' ')
        .toLowerCase();
      for (const term of forbidden) {
        if (text.includes(term)) {
          errors.push(`Lore Bible: termo fora do cânone ("${term}") encontrado em ${label}:"${entry.id}".`);
        }
      }
    }
  }
  return errors;
}

function assertUniqueIds(label, entries, errors) {
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.id)) {
      errors.push(`ID duplicado em ${label}: "${entry.id}".`);
    }
    seen.add(entry.id);
  }
}

function validateIntegrity(bundle) {
  const errors = [];

  assertUniqueIds('houses', bundle.houses.houses, errors);
  assertUniqueIds('classes', bundle.classes.classes, errors);
  assertUniqueIds('spells', bundle.spells.spells, errors);
  assertUniqueIds('monsters', bundle.monsters.monsters, errors);
  assertUniqueIds('seals', bundle.seals.seals, errors);
  assertUniqueIds('items', bundle.items.items, errors);
  assertUniqueIds('alchemyRecipes', bundle.items.alchemyRecipes, errors);
  assertUniqueIds('maps', bundle.maps.maps, errors);

  for (const monster of bundle.monsters.monsters) {
    for (const drop of monster.drops) {
      if (drop.minQty > drop.maxQty) {
        errors.push(
          `Monstro "${monster.id}" possui drop "${drop.itemId}" com minQty (${drop.minQty}) > maxQty (${drop.maxQty}).`,
        );
      }
    }
  }

  const mapsById = new Map(bundle.maps.maps.map((m) => [m.id, m]));
  const PLAYER_SPAWN_PAD = 0.4;
  for (const map of bundle.maps.maps) {
    for (const obs of map.obstacles) {
      if (
        Math.abs(map.defaultSpawn.x - obs.position.x) < obs.halfExtents.x + PLAYER_SPAWN_PAD &&
        Math.abs(map.defaultSpawn.y - obs.position.y) < obs.halfExtents.y + PLAYER_SPAWN_PAD
      ) {
        errors.push(
          `defaultSpawn (${map.defaultSpawn.x}, ${map.defaultSpawn.y}) em "${map.id}" colide com obstáculo "${obs.id}".`,
        );
      }
    }
    for (const portal of map.portals) {
      const targetMap = mapsById.get(portal.targetMapId);
      if (!targetMap) continue;
      for (const returnPortal of targetMap.portals) {
        const dx = portal.targetSpawn.x - returnPortal.position.x;
        const dy = portal.targetSpawn.y - returnPortal.position.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= returnPortal.radius) {
          errors.push(
            `Portal "${portal.id}" em "${map.id}" pousa dentro do portal "${returnPortal.id}" em "${targetMap.id}" (distância ${dist.toFixed(2)} <= raio ${returnPortal.radius}).`,
          );
        }
      }
    }
  }

  // Ensure every map is reachable from the starting safe zone and can exit back to another map.
  const startMap = bundle.maps.maps.find((m) => m.isSafeZone) ?? bundle.maps.maps[0];
  if (startMap && bundle.maps.maps.length > 1) {
    const reachable = new Set([startMap.id]);
    const queue = [startMap];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const portal of current.portals) {
        if (!reachable.has(portal.targetMapId) && mapsById.has(portal.targetMapId)) {
          reachable.add(portal.targetMapId);
          queue.push(mapsById.get(portal.targetMapId));
        }
      }
    }
    for (const map of bundle.maps.maps) {
      if (!reachable.has(map.id)) {
        errors.push(`Mapa "${map.id}" está desconectado: nenhum portal leva até ele a partir de "${startMap.id}".`);
      }
      if (map.id !== startMap.id && !map.portals.some((p) => p.targetMapId !== map.id && mapsById.has(p.targetMapId))) {
        errors.push(`Mapa "${map.id}" é um beco sem saída: não possui portal de retorno para outro mapa.`);
      }
    }
  }

  return errors;
}

const parsed = ContentBundleSchema.safeParse(contentBundle);

if (!parsed.success) {
  console.error('❌ Falha na validação de schema Zod em @feporag/content:');
  for (const issue of parsed.error.issues) {
    console.error(`  - [${issue.path.join('.')}] ${issue.message}`);
  }
  process.exit(1);
}

const bundle = parsed.data;
const crossRefErrors = validateContentCrossReferences(bundle);
const integrityErrors = validateIntegrity(bundle);
const loreErrors = validateLoreBible(bundle);
const allErrors = [...crossRefErrors, ...integrityErrors, ...loreErrors];

if (allErrors.length > 0) {
  console.error('❌ Falha na validação de referências/integridade em @feporag/content:');
  for (const err of allErrors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

const enabledClasses = bundle.classes.classes
  .filter((c) => c.enabledInSlice1)
  .map((c) => c.id);

console.log('✅ @feporag/content validado 100% (Zod + referências cruzadas + integridade)!');
console.log(
  `   Casas: ${bundle.houses.houses.length} | Classes: ${bundle.classes.classes.length} (Slice 1: ${enabledClasses.join(', ')})`,
);
console.log(
  `   Feitiços: ${bundle.spells.spells.length} | Monstros: ${bundle.monsters.monsters.length} | Selos: ${bundle.seals.seals.length}`,
);
console.log(
  `   Itens: ${bundle.items.items.length} | Receitas de Alquimia: ${bundle.items.alchemyRecipes.length} | Mapas: ${bundle.maps.maps.length}`,
);
process.exit(0);
