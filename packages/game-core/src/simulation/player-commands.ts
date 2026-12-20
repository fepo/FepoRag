import { SIMULATION_TICK_MS, type ClassId, type ClientCommand, type ContentBundle, type ElementType, type EquipSlot, type HouseId, type Vec2 } from '@feporag/shared';
import { STAT_KEYS } from './formulas.js';
import { clamp, cloneVec2, directionFromDelta, distanceVec2, moveWithCollision } from './math.js';
import { PLAYER_RADIUS, PLAYER_BASE_MOVE_SPEED, COMBAT_REGEN_DELAY_MS, type EngineState, recomputePlayerDerivedStats, addInventoryItem, removeInventoryItem, emitLog, hasStatus, removeStatus, tickStatusList, healPlayer, cancelPlayerCast } from './engine-context.js';
import { getCurrentMap, findSafeZoneMap, checkPortalProximity, transitionToMap } from './world-maps.js';
import { applyDamageToPlayer } from './combat-damage.js';
import { handleCastSpell, resolvePlayerSpell } from './combat-spells.js';

/**
 * Authoritative helper to grant an item defined in ContentBundle (starter kits, quests, tests).
 */
export function grantItem(ctx: EngineState, itemId: string, qty = 1): boolean {
  if (qty <= 0 || !Number.isInteger(qty) || !ctx.itemsById.has(itemId)) {
    return false;
  }
  addInventoryItem(ctx, itemId, qty);
  return true;
}

/**
 * Authoritative helper to grant a Seal defined in ContentBundle.
 */
export function grantSeal(ctx: EngineState, sealId: string): boolean {
  if (!ctx.sealsById.has(sealId)) {
    return false;
  }
  ctx.player.sealsOwned.push(sealId);
  return true;
}

export function processCommand(ctx: EngineState, cmd: ClientCommand): void {
  switch (cmd.type) {
    case 'move_vector':
      handleMoveVector(ctx, cmd.vx, cmd.vy);
      break;
    case 'move_to':
      handleMoveTo(ctx, cmd.target);
      break;
    case 'stop_move':
      ctx.player.moveVector = { x: 0, y: 0 };
      ctx.player.moveTarget = null;
      ctx.player.stuckTicks = 0;
      break;
    case 'cast_spell':
      handleCastSpell(ctx, cmd.spellId, cmd.targetEntityId, cmd.targetPos);
      break;
    case 'select_house':
      handleSelectHouse(ctx, cmd.houseId);
      break;
    case 'select_class':
      handleSelectClass(ctx, cmd.classId);
      break;
    case 'allocate_stat':
      handleAllocateStat(ctx, cmd.stat, cmd.amount);
      break;
    case 'equip_item':
      handleEquipItem(ctx, cmd.itemId, cmd.slot);
      break;
    case 'socket_seal':
      handleSocketSeal(ctx, cmd.sealId, cmd.slot);
      break;
    case 'use_item':
      handleUseItem(ctx, cmd.itemId);
      break;
    case 'craft_recipe':
      handleCraftRecipe(ctx, cmd.recipeId);
      break;
    case 'interact_npc':
      handleInteractNpc(ctx, cmd.npcId);
      break;
    case 'use_portal':
      handleUsePortal(ctx, cmd.portalId);
      break;
  }
}

export function handleMoveVector(ctx: EngineState, vx: number, vy: number): void {
  if (ctx.player.animState === 'ko') return;

  const mag = Math.hypot(vx, vy);
  if (mag > 1e-4) {
    const normX = mag > 1 ? vx / mag : vx;
    const normY = mag > 1 ? vy / mag : vy;
    ctx.player.moveVector = { x: normX, y: normY };
    ctx.player.moveTarget = null;
    ctx.player.stuckTicks = 0;

    if (ctx.player.activeCast && mag > 0.1) {
      cancelPlayerCast(ctx, 'movimento');
    }
  } else {
    ctx.player.moveVector = { x: 0, y: 0 };
  }
}

export function handleMoveTo(ctx: EngineState, target: Vec2): void {
  if (ctx.player.animState === 'ko') return;

  ctx.player.moveVector = { x: 0, y: 0 };
  ctx.player.moveTarget = {
    x: clamp(target.x, ctx.currentMapBounds.minX + PLAYER_RADIUS, ctx.currentMapBounds.maxX - PLAYER_RADIUS),
    y: clamp(target.y, ctx.currentMapBounds.minY + PLAYER_RADIUS, ctx.currentMapBounds.maxY - PLAYER_RADIUS),
  };
  ctx.player.stuckTicks = 0;

  if (
    ctx.player.activeCast &&
    distanceVec2(ctx.player.position, ctx.player.moveTarget) > 0.25
  ) {
    cancelPlayerCast(ctx, 'movimento');
  }
}

export function handleSelectHouse(ctx: EngineState, houseId: HouseId): void {
  const house = ctx.housesById.get(houseId);
  if (!house) {
    emitLog(ctx, `Casa desconhecida: ${houseId}.`);
    return;
  }
  ctx.player.houseId = house.id;
  emitLog(ctx, `Você ingressou na casa ${house.name}.`);
}

export function handleSelectClass(ctx: EngineState, classId: ClassId): void {
  const cls = ctx.classesById.get(classId);
  if (!cls) {
    emitLog(ctx, `Disciplina desconhecida: ${classId}.`);
    return;
  }

  const oldMaxHp = Math.max(1, ctx.player.maxHp);
  const oldMaxMana = Math.max(1, ctx.player.maxMana);
  const hpRatio = ctx.player.hp / oldMaxHp;
  const manaRatio = ctx.player.mana / oldMaxMana;

  ctx.player.classId = cls.id;
  ctx.player.activeCast = null;
  ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);

  if (getCurrentMap(ctx).isSafeZone) {
    ctx.player.hp = ctx.player.maxHp;
    ctx.player.mana = ctx.player.maxMana;
  } else {
    ctx.player.hp = clamp(Math.round(hpRatio * ctx.player.maxHp), 1, ctx.player.maxHp);
    ctx.player.mana = clamp(Math.round(manaRatio * ctx.player.maxMana), 0, ctx.player.maxMana);
  }

  emitLog(ctx, `Disciplina alterada para ${cls.name}.`);
}

export function handleAllocateStat(ctx: EngineState, stat: (typeof STAT_KEYS)[number], amount: number): void {
  if (amount < 1 || ctx.player.statPointsAvailable < amount) {
    emitLog(ctx, 'Pontos de atributo insuficientes.');
    return;
  }

  const prevMaxHp = ctx.player.maxHp;
  const prevMaxMana = ctx.player.maxMana;

  ctx.player.allocatedStats[stat] += amount;
  ctx.player.statPointsAvailable -= amount;
  ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);

  const hpGain = Math.max(0, ctx.player.maxHp - prevMaxHp);
  const manaGain = Math.max(0, ctx.player.maxMana - prevMaxMana);
  ctx.player.hp = Math.min(ctx.player.maxHp, ctx.player.hp + hpGain);
  ctx.player.mana = Math.min(ctx.player.maxMana, ctx.player.mana + manaGain);

  emitLog(ctx, `+${amount} em ${stat.toUpperCase()} aplicado.`);
}

export function handleEquipItem(ctx: EngineState, itemId: string, slot: EquipSlot): void {
  const item = ctx.itemsById.get(itemId);
  if (!item || item.category !== 'equipment' || item.slot !== slot) {
    emitLog(ctx, `Não é possível equipar "${itemId}" no slot ${slot}.`);
    return;
  }
  if ((ctx.player.inventory.get(itemId) ?? 0) < 1) {
    emitLog(ctx, `Item "${item.name}" não encontrado no inventário.`);
    return;
  }

  removeInventoryItem(ctx, itemId, 1);

  const existing = ctx.player.equipped[slot];
  if (existing) {
    addInventoryItem(ctx, existing.itemId, 1);
    for (const oldSeal of existing.seals) {
      ctx.player.sealsOwned.push(oldSeal);
    }
  }

  ctx.player.equipped[slot] = { itemId, seals: [] };
  ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);
  ctx.player.hp = Math.min(ctx.player.hp, ctx.player.maxHp);
  ctx.player.mana = Math.min(ctx.player.mana, ctx.player.maxMana);
  emitLog(ctx, `${item.name} equipado em ${slot}.`);
}

export function handleSocketSeal(ctx: EngineState, sealId: string, slot: EquipSlot): void {
  const seal = ctx.sealsById.get(sealId);
  if (!seal) {
    emitLog(ctx, `Selo desconhecido: ${sealId}.`);
    return;
  }

  const ownedIndex = ctx.player.sealsOwned.indexOf(sealId);
  if (ownedIndex === -1) {
    emitLog(ctx, `Você não possui o Selo "${seal.name}".`);
    return;
  }

  const equipped = ctx.player.equipped[slot];
  if (!equipped) {
    emitLog(ctx, `Nenhum equipamento no slot ${slot} para encaixar o Selo.`);
    return;
  }

  const item = ctx.itemsById.get(equipped.itemId);
  if (!item || equipped.seals.length >= item.sealSlots) {
    emitLog(ctx, `"${item?.name ?? equipped.itemId}" não possui engaste de Selo livre.`);
    return;
  }

  if (!seal.allowedSlots.includes(slot)) {
    emitLog(ctx, `O Selo "${seal.name}" não pode ser encaixado em ${slot}.`);
    return;
  }

  ctx.player.sealsOwned.splice(ownedIndex, 1);
  equipped.seals.push(sealId);
  ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);
  emitLog(ctx, `Selo "${seal.name}" encaixado em ${item.name}!`);
}

export function handleUseItem(ctx: EngineState, itemId: string): void {
  if (ctx.player.animState === 'ko') return;

  const item = ctx.itemsById.get(itemId);
  if (!item || item.category !== 'consumable' || !item.consumableEffect) {
    emitLog(ctx, `"${itemId}" não é um consumível válido.`);
    return;
  }
  if ((ctx.player.inventory.get(itemId) ?? 0) < 1) {
    emitLog(ctx, `Sem unidades de "${item.name}" no inventário.`);
    return;
  }

  removeInventoryItem(ctx, itemId, 1);
  const fx = item.consumableEffect;

  if (fx.restoreHp > 0) {
    const before = ctx.player.hp;
    ctx.player.hp = Math.min(ctx.player.maxHp, ctx.player.hp + fx.restoreHp);
    const healed = Math.round(ctx.player.hp - before);
    if (healed > 0) {
      ctx.lastTickEvents.push({
        type: 'heal',
        targetId: ctx.player.id,
        amount: healed,
        position: cloneVec2(ctx.player.position),
      });
    }
  }

  if (fx.restoreMana > 0) {
    ctx.player.mana = Math.min(ctx.player.maxMana, ctx.player.mana + fx.restoreMana);
  }

  if (fx.castSpeedBuffPercent > 0 && fx.buffDurationMs > 0) {
    ctx.player.castSpeedBuffPercent = Math.max(
      ctx.player.castSpeedBuffPercent,
      fx.castSpeedBuffPercent,
    );
    ctx.player.castSpeedBuffRemainingMs = Math.max(
      ctx.player.castSpeedBuffRemainingMs,
      fx.buffDurationMs,
    );
    ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);
  }

  emitLog(ctx, `Você usou ${item.name}.`);
}

export function handleCraftRecipe(ctx: EngineState, recipeId: string): void {
  const recipe = ctx.recipesById.get(recipeId);
  if (!recipe) {
    emitLog(ctx, `Receita desconhecida: ${recipeId}.`);
    return;
  }

  for (const ing of recipe.ingredients) {
    if ((ctx.player.inventory.get(ing.itemId) ?? 0) < ing.qty) {
      emitLog(ctx, `Ingredientes insuficientes para preparar ${recipe.name}.`);
      return;
    }
  }

  for (const ing of recipe.ingredients) {
    removeInventoryItem(ctx, ing.itemId, ing.qty);
  }

  addInventoryItem(ctx, recipe.outputItemId, recipe.outputQty);
  ctx.lastTickEvents.push({
    type: 'loot_gained',
    itemId: recipe.outputItemId,
    qty: recipe.outputQty,
    isSeal: false,
  });
  emitLog(ctx, `Alquimia concluída: ${recipe.outputQty}x ${recipe.name}!`);
}

export function handleInteractNpc(ctx: EngineState, npcId: string): void {
  const map = getCurrentMap(ctx);
  const npc = map.npcs.find((n) => n.id === npcId || `npc-${n.id}` === npcId);
  if (!npc) {
    emitLog(ctx, `NPC "${npcId}" não encontrado neste mapa.`);
    return;
  }

  const dist = distanceVec2(ctx.player.position, npc.position);
  if (dist > 5.5) {
    emitLog(ctx, `Aproxime-se de ${npc.name} para conversar.`);
    return;
  }

  ctx.player.facing = directionFromDelta(
    npc.position.x - ctx.player.position.x,
    npc.position.y - ctx.player.position.y,
    ctx.player.facing,
  );
  emitLog(ctx, `${npc.name}: "${npc.greeting}"`);
}

export function handleUsePortal(ctx: EngineState, portalId: string): void {
  if (ctx.player.animState === 'ko') return;

  const map = getCurrentMap(ctx);
  const portal = map.portals.find((p) => p.id === portalId);
  if (!portal) {
    emitLog(ctx, `Portal "${portalId}" não encontrado em ${map.name}.`);
    return;
  }

  transitionToMap(ctx, portal.targetMapId, portal.targetSpawn);
}

export function tickPlayerTimersAndRegen(ctx: EngineState): void {
  // Cooldowns
  for (const [spellId, rem] of ctx.player.cooldownsRemainingMs.entries()) {
    const next = rem - SIMULATION_TICK_MS;
    if (next <= 0) {
      ctx.player.cooldownsRemainingMs.delete(spellId);
    } else {
      ctx.player.cooldownsRemainingMs.set(spellId, next);
    }
  }

  if (ctx.player.portalCooldownMs > 0) {
    ctx.player.portalCooldownMs = Math.max(0, ctx.player.portalCooldownMs - SIMULATION_TICK_MS);
  }

  if (ctx.player.hitTimerMs > 0) {
    ctx.player.hitTimerMs = Math.max(0, ctx.player.hitTimerMs - SIMULATION_TICK_MS);
  }

  if (ctx.player.castSpeedBuffRemainingMs > 0) {
    ctx.player.castSpeedBuffRemainingMs -= SIMULATION_TICK_MS;
    if (ctx.player.castSpeedBuffRemainingMs <= 0) {
      ctx.player.castSpeedBuffRemainingMs = 0;
      ctx.player.castSpeedBuffPercent = 0;
      ctx.derivedStats = recomputePlayerDerivedStats(ctx, false);
    }
  }

  // Handle KO respawn countdown
  if (ctx.player.animState === 'ko') {
    ctx.player.koRespawnMs -= SIMULATION_TICK_MS;
    if (ctx.player.koRespawnMs <= 0) {
      const safeMap = findSafeZoneMap(ctx) ?? getCurrentMap(ctx);
      ctx.player.hp = ctx.player.maxHp;
      ctx.player.mana = ctx.player.maxMana;
      ctx.player.animState = 'idle';
      ctx.player.statuses = [];
      transitionToMap(ctx, safeMap.id, safeMap.defaultSpawn);
      emitLog(ctx, 'Você recuperou as forças no santuário.');
    }
    return;
  }

  // Tick statuses (DoT, Sanctuary heal, Shield expiry)
  const hadShieldStatus = hasStatus(ctx, ctx.player.statuses, 'shielded');
  tickStatusList(ctx, ctx.player.statuses, (status) => {
    if (status.id === 'burning' || status.id === 'cursed') {
      const element: ElementType = status.id === 'burning' ? 'fire' : 'shadow';
      applyDamageToPlayer(ctx, status.potency, element, undefined);
    } else if (status.id === 'sanctuary') {
      if (hasStatus(ctx, ctx.player.statuses, 'cursed')) {
        removeStatus(ctx, ctx.player.statuses, 'cursed');
      }
      healPlayer(ctx, Math.max(4, Math.round(ctx.player.maxHp * 0.04)));
    }
  });
  if (hadShieldStatus && !hasStatus(ctx, ctx.player.statuses, 'shielded')) {
    ctx.player.shield = 0;
    ctx.player.reflectPercent = 0;
  }

  // Natural HP & Mana regeneration
  const map = getCurrentMap(ctx);
  const dtSec = SIMULATION_TICK_MS / 1000;
  const inCombat = ctx.serverTimeMs - ctx.player.lastCombatMs < COMBAT_REGEN_DELAY_MS;
  const hpMult = map.isSafeZone ? 3.0 : inCombat ? 0.25 : 1.0;
  const manaMult = map.isSafeZone ? 2.5 : 1.0;

  if (ctx.player.hp < ctx.player.maxHp) {
    ctx.player.hp = Math.min(
      ctx.player.maxHp,
      ctx.player.hp + ctx.derivedStats.hpRegenPerSec * hpMult * dtSec,
    );
  }
  if (ctx.player.mana < ctx.player.maxMana) {
    ctx.player.mana = Math.min(
      ctx.player.maxMana,
      ctx.player.mana + ctx.derivedStats.manaRegenPerSec * manaMult * dtSec,
    );
  }
}

export function tickPlayerCastAndMovement(ctx: EngineState): void {
  if (ctx.player.animState === 'ko') return;

  if (hasStatus(ctx, ctx.player.statuses, 'stunned')) {
    if (ctx.player.activeCast) {
      cancelPlayerCast(ctx, 'atordoamento');
    }
    ctx.player.velocity = { x: 0, y: 0 };
    ctx.player.animState = 'hit';
    return;
  }

  // Advance active cast
  if (ctx.player.activeCast) {
    ctx.player.activeCast.elapsedMs += SIMULATION_TICK_MS;
    ctx.player.velocity = { x: 0, y: 0 };
    ctx.player.animState = 'cast';

    if (ctx.player.activeCast.elapsedMs >= ctx.player.activeCast.totalMs) {
      const finished = ctx.player.activeCast;
      ctx.player.activeCast = null;
      const spell = ctx.spellsById.get(finished.spellId);
      if (spell) {
        resolvePlayerSpell(ctx, spell, finished.targetEntityId, finished.targetPos);
      }
      ctx.player.animState = ctx.player.hitTimerMs > 0 ? 'hit' : 'idle';
    }
    return;
  }

  // Hybrid Movement: WASD vector or click-to-move target
  const dtSec = SIMULATION_TICK_MS / 1000;
  const speed =
    PLAYER_BASE_MOVE_SPEED * (hasStatus(ctx, ctx.player.statuses, 'slowed') ? 0.6 : 1.0);
  const map = getCurrentMap(ctx);

  let desiredDx = 0;
  let desiredDy = 0;

  const vecMag = Math.hypot(ctx.player.moveVector.x, ctx.player.moveVector.y);
  if (vecMag > 1e-4) {
    desiredDx = ctx.player.moveVector.x * speed * dtSec;
    desiredDy = ctx.player.moveVector.y * speed * dtSec;
  } else if (ctx.player.moveTarget) {
    const toX = ctx.player.moveTarget.x - ctx.player.position.x;
    const toY = ctx.player.moveTarget.y - ctx.player.position.y;
    const dist = Math.hypot(toX, toY);
    const stepDist = speed * dtSec;

    if (dist <= Math.max(0.06, stepDist)) {
      desiredDx = toX;
      desiredDy = toY;
      ctx.player.moveTarget = null;
    } else {
      desiredDx = (toX / dist) * stepDist;
      desiredDy = (toY / dist) * stepDist;
    }
  }

  if (Math.abs(desiredDx) > 1e-5 || Math.abs(desiredDy) > 1e-5) {
    ctx.player.facing = directionFromDelta(desiredDx, desiredDy, ctx.player.facing);

    const prevPos = ctx.player.position;
    const nextPos = moveWithCollision(
      prevPos,
      desiredDx,
      desiredDy,
      PLAYER_RADIUS,
      map,
      ctx.currentMapBounds,
    );

    const actualDx = nextPos.x - prevPos.x;
    const actualDy = nextPos.y - prevPos.y;
    ctx.player.position = nextPos;
    ctx.player.velocity = { x: actualDx / dtSec, y: actualDy / dtSec };

    const movedDist = Math.hypot(actualDx, actualDy);
    if (ctx.player.moveTarget) {
      if (movedDist < 0.01) {
        ctx.player.stuckTicks += 1;
        if (ctx.player.stuckTicks >= 4) {
          ctx.player.moveTarget = null;
          ctx.player.stuckTicks = 0;
        }
      } else {
        ctx.player.stuckTicks = 0;
      }
    }

    ctx.player.animState =
      ctx.player.hitTimerMs > 0 ? 'hit' : movedDist > 1e-4 ? 'walk' : 'idle';
  } else {
    ctx.player.velocity = { x: 0, y: 0 };
    ctx.player.animState = ctx.player.hitTimerMs > 0 ? 'hit' : 'idle';
  }

  // Automatic portal entry detection
  checkPortalProximity(ctx, map);
}
