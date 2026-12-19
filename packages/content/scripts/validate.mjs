import {
  ContentBundleSchema,
  validateContentCrossReferences,
} from '@feporag/shared';
import { contentBundle } from '../index.mjs';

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
  for (const map of bundle.maps.maps) {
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
const allErrors = [...crossRefErrors, ...integrityErrors];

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
