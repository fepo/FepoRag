import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..', '..');

const TICK_MS = 50; // 20 Hz, aligned with SIMULATION_TICK_HZ in @feporag/shared
const MAX_SIM_MS = 120_000;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function readJsonOptional(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, data: null, error: null };
  }
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return { exists: true, data, error: null };
  } catch (err) {
    return { exists: true, data: null, error: err.message };
  }
}

/**
 * Computes Level 1 unarmed derived stats matching packages/game-core/src/simulation/formulas.ts.
 */
export function computeLevel1DerivedStats(classDef) {
  const stats = {
    int: Math.max(1, classDef.baseStats.int),
    vig: Math.max(1, classDef.baseStats.vig),
    des: Math.max(1, classDef.baseStats.des),
    sab: Math.max(1, classDef.baseStats.sab),
    sor: Math.max(1, classDef.baseStats.sor),
  };

  const maxHp = Math.max(1, Math.round(classDef.baseHp + stats.vig * 14));
  const maxMana = Math.max(0, Math.round(classDef.baseMana + stats.sab * 10));
  const magicDefense = stats.vig * 1.2 + stats.sab * 0.6;
  const castSpeedReduction = clamp((stats.des - 1) / (stats.des + 35), 0, 0.85);
  const critChance = clamp(0.05 + stats.sor * 0.008, 0, 0.75);
  const critMultiplier = 1.5 + Math.min(0.5, stats.sor * 0.005);
  const expectedCritFactor = 1 + critChance * (critMultiplier - 1);
  const hpRegenPerSec = 2.0 + stats.vig * 0.25;
  const manaRegenPerSec = 3.0 + stats.sab * 0.55;

  return {
    stats,
    maxHp,
    maxMana,
    magicDefense,
    castSpeedReduction,
    critChance,
    critMultiplier,
    expectedCritFactor,
    hpRegenPerSec,
    manaRegenPerSec,
  };
}

export function computeEffectiveCastTimeMs(baseCastTimeMs, castSpeedReduction) {
  if (baseCastTimeMs <= 0) return 0;
  return Math.max(100, Math.round(baseCastTimeMs * (1 - clamp(castSpeedReduction, 0, 0.85))));
}

function computeSpellRawPower(spell, stats) {
  const primary = stats[spell.scalingStat] ?? 0;
  const secondary = spell.secondaryStat ? (stats[spell.secondaryStat] ?? 0) : 0;
  return (
    spell.basePower +
    primary * spell.scalingRatio +
    secondary * (spell.secondaryRatio ?? 0)
  );
}

function computeElementMultiplier(attackElement, monsterDef) {
  if (!monsterDef || attackElement === 'neutral') return 1.0;
  if (Array.isArray(monsterDef.weakTo) && monsterDef.weakTo.includes(attackElement)) {
    return 1.35;
  }
  if (Array.isArray(monsterDef.resists) && monsterDef.resists.includes(attackElement)) {
    return 0.65;
  }
  return 1.0;
}

function applyDefenseMitigation(rawDamage, magicDefense) {
  const mitigation = 100 / (100 + Math.max(0, magicDefense));
  return Math.max(1, rawDamage * mitigation);
}

function classifySpell(spell) {
  const isSummon = spell.targetMode === 'summon' && Boolean(spell.summonSpec);
  const isPureDefensive =
    !isSummon &&
    spell.targetMode !== 'single_target' &&
    spell.targetMode !== 'command' &&
    ((spell.shieldRatio ?? 0) > 0 || (spell.healRatio ?? 0) > 0) &&
    !spell.elementalCombo;
  const isOffensive = !isSummon && !isPureDefensive && (spell.basePower > 0 || spell.scalingRatio > 0);
  return { isSummon, isPureDefensive, isOffensive };
}

function analyzeSpell(spell, classDef, derived) {
  const { isSummon, isPureDefensive, isOffensive } = classifySpell(spell);
  const effectiveCastMs = computeEffectiveCastTimeMs(spell.castTimeMs, derived.castSpeedReduction);
  const cycleMs = Math.max(100, effectiveCastMs + spell.cooldownMs);
  const cycleSec = cycleMs / 1000;
  const rawPower = computeSpellRawPower(spell, derived.stats);
  const pulses =
    spell.durationMs > 0 && spell.tickIntervalMs > 0
      ? Math.max(1, Math.floor(spell.durationMs / spell.tickIntervalMs))
      : 1;

  let expectedDamagePerCast = 0;
  let theoreticalDps = 0;
  let comboDps = null;
  let summonDps = 0;
  let shieldAmount = 0;
  let healAmount = 0;

  if (isSummon && spell.summonSpec) {
    summonDps = spell.summonSpec.attackPowerBase / (spell.summonSpec.attackIntervalMs / 1000);
    theoreticalDps = summonDps;
  } else if (isPureDefensive) {
    shieldAmount = (spell.shieldRatio ?? 0) > 0 ? Math.max(1, Math.round(rawPower * spell.shieldRatio)) : 0;
    healAmount = (spell.healRatio ?? 0) > 0 ? Math.max(1, Math.round(rawPower * spell.healRatio)) : 0;
  } else if (isOffensive) {
    expectedDamagePerCast = rawPower * pulses * derived.expectedCritFactor;
    theoreticalDps = expectedDamagePerCast / cycleSec;
    if (spell.elementalCombo) {
      comboDps = theoreticalDps * spell.elementalCombo.bonusDamageMultiplier;
    }
  }

  const dmgPerMana =
    spell.manaCost > 0 && expectedDamagePerCast > 0 ? expectedDamagePerCast / spell.manaCost : null;

  return {
    id: spell.id,
    name: spell.name,
    classId: spell.classId,
    className: classDef.name,
    element: spell.element,
    targetMode: spell.targetMode,
    kind: isSummon ? 'summon' : isPureDefensive ? 'defensive' : isOffensive ? 'offensive' : 'utility',
    manaCost: spell.manaCost,
    manaPctOfBase: classDef.baseMana > 0 ? (spell.manaCost / classDef.baseMana) * 100 : Infinity,
    baseCastMs: spell.castTimeMs,
    effectiveCastMs,
    cooldownMs: spell.cooldownMs,
    cycleMs,
    pulses,
    rawPower,
    expectedDamagePerCast,
    theoreticalDps,
    comboDps,
    summonDps,
    shieldAmount,
    healAmount,
    dmgPerMana,
  };
}

/**
 * Deterministic 20 Hz priority-rotation simulation for a Lv 1 class fighting a single monster.
 * Evaluates pure TTK (even if facetanking would kill the player) AND Lv 1 facetank survival.
 */
function simulateClassVsMonster(classDef, derived, classSpells, monster) {
  const spellMeta = classSpells.map((spell) => ({
    spell,
    ...classifySpell(spell),
    effectiveCastMs: computeEffectiveCastTimeMs(spell.castTimeMs, derived.castSpeedReduction),
    rawPower: computeSpellRawPower(spell, derived.stats),
    elemMult: computeElementMultiplier(spell.element, monster),
    pulses:
      spell.durationMs > 0 && spell.tickIntervalMs > 0
        ? Math.max(1, Math.floor(spell.durationMs / spell.tickIntervalMs))
        : 1,
  }));

  const hasAnyDamageSource = spellMeta.some((s) => s.isOffensive || s.isSummon);
  const mitigatedMonsterBasicHit = applyDefenseMitigation(monster.attackPower, derived.magicDefense);
  const monsterBaseDps = mitigatedMonsterBasicHit / (monster.attackIntervalMs / 1000);

  if (!hasAnyDamageSource) {
    return {
      classId: classDef.id,
      className: classDef.name,
      monsterId: monster.id,
      monsterName: monster.name,
      ttkSec: null,
      effectiveDps: 0,
      mitigatedMonsterBasicHit,
      monsterBaseDps,
      facetankSurvived: false,
      firstDeathSec: derived.maxHp / Math.max(0.01, monsterBaseDps),
      remainingHpPct: 0,
      combosTriggered: 0,
      outcome: 'IMPOSSIBLE',
    };
  }

  let monsterHp = monster.maxHp;
  let playerHp = derived.maxHp;
  let playerMana = derived.maxMana;
  let playerShield = 0;
  let playerShieldRemainingMs = 0;
  let playerReflectPercent = 0;
  let firstDeathSec = null;

  const cooldowns = new Map();
  const monsterStatuses = new Map(); // statusId -> remainingMs
  const activeGroundAoes = []; // { spell, elemMult, rawPower, remainingMs, nextTickInMs }
  const activeSummons = new Map(); // summonId -> { role, hp, attackPower, attackIntervalMs, nextAttackInMs, remainingMs, element, appliesStatus }

  let currentCast = null; // { meta, remainingMs }
  let monsterAttackTimerMs = monster.attackIntervalMs;
  let totalDamageDealt = 0;
  let combosTriggered = 0;
  let elapsedMs = 0;

  const chooseNextSpell = () => {
    const ready = spellMeta.filter(
      (m) => (cooldowns.get(m.spell.id) ?? 0) <= 0 && playerMana >= m.spell.manaCost,
    );
    if (ready.length === 0) return null;

    // 1. Activate defensive shield if none active (Guardião de Égide loop)
    if (playerShield <= 0) {
      const shieldSpell = ready.find((m) => m.isPureDefensive && (m.spell.shieldRatio ?? 0) > 0);
      if (shieldSpell) return shieldSpell;
    }

    // 2. Maintain active summons (tank first, then DPS)
    const missingSummons = ready
      .filter((m) => m.isSummon && m.spell.summonSpec && !activeSummons.has(m.spell.summonSpec.summonId))
      .sort((a, b) => {
        const aTank = a.spell.summonSpec.role === 'tank' ? 0 : 1;
        const bTank = b.spell.summonSpec.role === 'tank' ? 0 : 1;
        return aTank - bTank;
      });
    if (missingSummons.length > 0) return missingSummons[0];

    // 3. Fire ready combo finisher if required status is active on monster
    const offensiveReady = ready.filter((m) => m.isOffensive);
    const comboFinisher = offensiveReady
      .filter(
        (m) =>
          m.spell.elementalCombo &&
          (monsterStatuses.get(m.spell.elementalCombo.requiresStatus) ?? 0) > 0,
      )
      .sort((a, b) => {
        const aDmg =
          applyDefenseMitigation(a.rawPower * a.elemMult, monster.magicDefense) *
          a.pulses *
          a.spell.elementalCombo.bonusDamageMultiplier;
        const bDmg =
          applyDefenseMitigation(b.rawPower * b.elemMult, monster.magicDefense) *
          b.pulses *
          b.spell.elementalCombo.bonusDamageMultiplier;
        return bDmg - aDmg;
      });
    if (comboFinisher.length > 0) return comboFinisher[0];

    // 4. Apply missing status needed by another class combo spell
    const neededStatuses = new Set(
      spellMeta
        .filter((m) => m.spell.elementalCombo)
        .map((m) => m.spell.elementalCombo.requiresStatus),
    );
    const statusEnabler = offensiveReady.find(
      (m) =>
        m.spell.appliesStatus &&
        neededStatuses.has(m.spell.appliesStatus.id) &&
        (monsterStatuses.get(m.spell.appliesStatus.id) ?? 0) <= 0,
    );
    if (statusEnabler) return statusEnabler;

    // 5. Highest expected damage ready offensive spell
    offensiveReady.sort((a, b) => {
      const aDmg = applyDefenseMitigation(a.rawPower * a.elemMult, monster.magicDefense) * a.pulses;
      const bDmg = applyDefenseMitigation(b.rawPower * b.elemMult, monster.magicDefense) * b.pulses;
      return bDmg - aDmg;
    });
    return offensiveReady[0] ?? null;
  };

  const resolveSpellHit = (meta, isPulse = false) => {
    const { spell } = meta;
    let comboMult = 1.0;
    let consumedStatus = null;
    if (
      spell.elementalCombo &&
      (monsterStatuses.get(spell.elementalCombo.requiresStatus) ?? 0) > 0
    ) {
      comboMult = spell.elementalCombo.bonusDamageMultiplier;
      consumedStatus = spell.elementalCombo.requiresStatus;
      monsterStatuses.delete(consumedStatus);
      combosTriggered += 1;
      if (spell.elementalCombo.bonusStatus) {
        monsterStatuses.set(
          spell.elementalCombo.bonusStatus,
          Math.max(
            monsterStatuses.get(spell.elementalCombo.bonusStatus) ?? 0,
            spell.elementalCombo.bonusStatusDurationMs ?? 1500,
          ),
        );
      }
    }

    const shockedMult = (monsterStatuses.get('shocked') ?? 0) > 0 ? 1.15 : 1.0;
    let effectiveDef = monster.magicDefense;
    if ((monsterStatuses.get('cursed') ?? 0) > 0) {
      effectiveDef *= 0.8;
    }

    const dmg =
      applyDefenseMitigation(
        meta.rawPower * meta.elemMult * comboMult * shockedMult,
        effectiveDef,
      ) * derived.expectedCritFactor;
    monsterHp -= dmg;
    totalDamageDealt += dmg;

    if (
      monsterHp > 0 &&
      spell.appliesStatus &&
      spell.appliesStatus.id !== consumedStatus &&
      (isPulse || spell.appliesStatus.chance >= 0.35)
    ) {
      monsterStatuses.set(
        spell.appliesStatus.id,
        Math.max(
          monsterStatuses.get(spell.appliesStatus.id) ?? 0,
          spell.appliesStatus.durationMs,
        ),
      );
    }
  };

  const finishCast = (meta) => {
    const { spell } = meta;
    playerMana = Math.max(0, playerMana - spell.manaCost);
    cooldowns.set(spell.id, spell.cooldownMs);

    if (meta.isSummon && spell.summonSpec) {
      const spec = spell.summonSpec;
      activeSummons.set(spec.summonId, {
        role: spec.role,
        hp: spec.maxHpBase,
        attackPower: spec.attackPowerBase,
        attackIntervalMs: spec.attackIntervalMs,
        nextAttackInMs: Math.min(500, spec.attackIntervalMs),
        remainingMs: spec.durationMs,
        element: spell.element,
        appliesStatus: spell.appliesStatus ?? null,
      });
      return;
    }

    if (meta.isPureDefensive) {
      if ((spell.shieldRatio ?? 0) > 0) {
        playerShield = Math.max(playerShield, Math.round(meta.rawPower * spell.shieldRatio));
        playerShieldRemainingMs = Math.max(spell.durationMs || 5000, playerShieldRemainingMs);
        playerReflectPercent = Math.max(playerReflectPercent, spell.reflectPercent ?? 0);
      }
      if ((spell.healRatio ?? 0) > 0 && firstDeathSec === null) {
        playerHp = Math.min(derived.maxHp, playerHp + Math.round(meta.rawPower * spell.healRatio));
      }
      return;
    }

    if (meta.isOffensive) {
      if (spell.durationMs > 0 && spell.tickIntervalMs > 0) {
        // Immediate pulse + periodic ticks
        resolveSpellHit(meta, true);
        if (meta.pulses > 1) {
          activeGroundAoes.push({
            meta,
            pulsesLeft: meta.pulses - 1,
            nextTickInMs: spell.tickIntervalMs,
          });
        }
      } else {
        resolveSpellHit(meta, false);
      }
    }
  };

  while (elapsedMs < MAX_SIM_MS && monsterHp > 0) {
    // Passive regeneration
    playerMana = Math.min(derived.maxMana, playerMana + derived.manaRegenPerSec * (TICK_MS / 1000));
    if (firstDeathSec === null) {
      playerHp = Math.min(derived.maxHp, playerHp + derived.hpRegenPerSec * (TICK_MS / 1000));
    }

    // Tick cooldowns
    for (const [id, rem] of cooldowns.entries()) {
      const next = rem - TICK_MS;
      if (next <= 0) cooldowns.delete(id);
      else cooldowns.set(id, next);
    }

    // Tick monster statuses
    for (const [statusId, rem] of monsterStatuses.entries()) {
      const next = rem - TICK_MS;
      if (next <= 0) monsterStatuses.delete(statusId);
      else monsterStatuses.set(statusId, next);
    }

    // Tick shield expiration
    if (playerShieldRemainingMs > 0) {
      playerShieldRemainingMs -= TICK_MS;
      if (playerShieldRemainingMs <= 0) {
        playerShield = 0;
        playerReflectPercent = 0;
      }
    }

    // Tick active ground AoEs
    for (let i = activeGroundAoes.length - 1; i >= 0; i -= 1) {
      const aoe = activeGroundAoes[i];
      aoe.nextTickInMs -= TICK_MS;
      if (aoe.nextTickInMs <= 0) {
        resolveSpellHit(aoe.meta, true);
        aoe.pulsesLeft -= 1;
        aoe.nextTickInMs += aoe.meta.spell.tickIntervalMs;
        if (aoe.pulsesLeft <= 0) activeGroundAoes.splice(i, 1);
      }
    }

    // Tick active summons
    for (const [summonId, summon] of activeSummons.entries()) {
      summon.remainingMs -= TICK_MS;
      if (summon.remainingMs <= 0 || summon.hp <= 0) {
        activeSummons.delete(summonId);
        continue;
      }
      summon.nextAttackInMs -= TICK_MS;
      if (summon.nextAttackInMs <= 0 && monsterHp > 0) {
        const sElemMult = computeElementMultiplier(summon.element, monster);
        const sDmg = applyDefenseMitigation(summon.attackPower * sElemMult, monster.magicDefense);
        monsterHp -= sDmg;
        totalDamageDealt += sDmg;
        if (summon.appliesStatus && summon.appliesStatus.chance >= 0.4) {
          monsterStatuses.set(
            summon.appliesStatus.id,
            Math.max(
              monsterStatuses.get(summon.appliesStatus.id) ?? 0,
              summon.appliesStatus.durationMs,
            ),
          );
        }
        summon.nextAttackInMs += summon.attackIntervalMs;
      }
    }

    // Advance current cast or pick next spell
    if (currentCast) {
      currentCast.remainingMs -= TICK_MS;
      if (currentCast.remainingMs <= 0) {
        const finished = currentCast.meta;
        currentCast = null;
        finishCast(finished);
      }
    } else if (monsterHp > 0) {
      const next = chooseNextSpell();
      if (next) {
        if (next.effectiveCastMs <= 0) {
          finishCast(next);
        } else {
          currentCast = { meta: next, remainingMs: next.effectiveCastMs };
        }
      }
    }

    // Monster attack tick (skipped if stunned)
    if (monsterHp > 0) {
      const isStunned = (monsterStatuses.get('stunned') ?? 0) > 0;
      const isSlowed = (monsterStatuses.get('slowed') ?? 0) > 0;
      if (!isStunned) {
        monsterAttackTimerMs -= isSlowed ? TICK_MS * 0.75 : TICK_MS;
        if (monsterAttackTimerMs <= 0) {
          monsterAttackTimerMs += monster.attackIntervalMs;

          // If player has an active tank summon, it intercepts the hit first
          let tankSummon = null;
          for (const summon of activeSummons.values()) {
            if (summon.role === 'tank' && summon.hp > 0) {
              tankSummon = summon;
              break;
            }
          }

          if (tankSummon) {
            tankSummon.hp -= monster.attackPower;
          } else {
            let incoming = mitigatedMonsterBasicHit;
            if (playerShield > 0) {
              const absorbed = Math.min(playerShield, incoming);
              playerShield -= absorbed;
              incoming -= absorbed;
              if (playerReflectPercent > 0 && absorbed > 0) {
                const reflected = Math.max(1, absorbed * playerReflectPercent);
                monsterHp -= reflected;
                totalDamageDealt += reflected;
              }
            }
            if (incoming > 0 && firstDeathSec === null) {
              playerHp -= incoming;
              if (playerHp <= 0) {
                playerHp = 0;
                firstDeathSec = (elapsedMs + TICK_MS) / 1000;
              }
            }
          }
        }
      }
    }

    elapsedMs += TICK_MS;
  }

  const killed = monsterHp <= 0;
  const ttkSec = killed ? elapsedMs / 1000 : null;
  const effectiveDps =
    killed && ttkSec > 0
      ? monster.maxHp / ttkSec
      : elapsedMs > 0
        ? totalDamageDealt / (elapsedMs / 1000)
        : 0;
  const facetankSurvived = killed && firstDeathSec === null;
  const remainingHpPct = facetankSurvived ? (playerHp / derived.maxHp) * 100 : 0;

  let outcome;
  if (!killed || mitigatedMonsterBasicHit >= derived.maxHp) {
    outcome = 'IMPOSSIBLE';
  } else if (facetankSurvived && remainingHpPct >= 25) {
    outcome = 'WIN';
  } else if (facetankSurvived) {
    outcome = 'CLOSE';
  } else {
    outcome = 'KITE_NEEDED';
  }

  return {
    classId: classDef.id,
    className: classDef.name,
    monsterId: monster.id,
    monsterName: monster.name,
    ttkSec,
    effectiveDps,
    mitigatedMonsterBasicHit,
    monsterBaseDps,
    facetankSurvived,
    firstDeathSec,
    remainingHpPct,
    combosTriggered,
    outcome,
  };
}

function renderTable(headers, rows, alignments = []) {
  const widths = headers.map((h, colIdx) => {
    let maxW = String(h).length;
    for (const row of rows) {
      const cellLen = String(row[colIdx] ?? '').length;
      if (cellLen > maxW) maxW = cellLen;
    }
    return maxW;
  });

  const formatRow = (cells) =>
    '| ' +
    cells
      .map((cell, i) => {
        const text = String(cell ?? '');
        return alignments[i] === 'right' ? text.padStart(widths[i]) : text.padEnd(widths[i]);
      })
      .join(' | ') +
    ' |';

  const separator =
    '|-' + widths.map((w) => '-'.repeat(w)).join('-|-') + '-|';

  return [formatRow(headers), separator, ...rows.map(formatRow)].join('\n');
}

/**
 * Runs headless balance analysis on packages/content/ (classes, spells, monsters, seals).
 * @param {string} [repoRoot]
 */
export function runBalanceReport(repoRoot = DEFAULT_REPO_ROOT) {
  const resolvedRoot = path.resolve(repoRoot);
  const contentDir = path.join(resolvedRoot, 'packages', 'content');

  const files = {
    classes: readJsonOptional(path.join(contentDir, 'classes.json')),
    spells: readJsonOptional(path.join(contentDir, 'spells.json')),
    monsters: readJsonOptional(path.join(contentDir, 'monsters.json')),
    seals: readJsonOptional(path.join(contentDir, 'seals.json')),
  };

  const errors = [];
  const warnings = [];
  const missingFiles = [];

  for (const [key, res] of Object.entries(files)) {
    if (!res.exists) {
      missingFiles.push(`packages/content/${key}.json`);
    } else if (res.error) {
      errors.push(`[Conteúdo] JSON inválido em packages/content/${key}.json: ${res.error}`);
    }
  }

  const classes = Array.isArray(files.classes.data?.classes) ? files.classes.data.classes : [];
  const spells = Array.isArray(files.spells.data?.spells) ? files.spells.data.spells : [];
  const monsters = Array.isArray(files.monsters.data?.monsters) ? files.monsters.data.monsters : [];
  const seals = Array.isArray(files.seals.data?.seals) ? files.seals.data.seals : [];

  const classById = new Map(classes.map((c) => [c.id, c]));
  const spellById = new Map(spells.map((s) => [s.id, s]));
  const monsterById = new Map(monsters.map((m) => [m.id, m]));

  // 1. Derive Lv 1 class stats
  const classRows = classes.map((cls) => ({
    classDef: cls,
    derived: computeLevel1DerivedStats(cls),
  }));
  const derivedByClassId = new Map(classRows.map((r) => [r.classDef.id, r.derived]));

  // 2. Analyze spells & spell sanity checks
  const spellRows = [];
  for (const spell of spells) {
    const cls = classById.get(spell.classId);
    if (!cls) {
      errors.push(`[Balanceamento] Feitiço "${spell.id}" aponta para classe inexistente "${spell.classId}".`);
      continue;
    }
    const derived = derivedByClassId.get(cls.id);
    const analysis = analyzeSpell(spell, cls, derived);
    spellRows.push(analysis);

    // Hard check: manaCost <= class baseMana
    if (spell.manaCost > cls.baseMana) {
      errors.push(
        `[Balanceamento] Feitiço "${spell.id}" (${cls.name}) custa ${spell.manaCost} mana, acima da mana base da classe (${cls.baseMana}).`,
      );
    } else if (spell.manaCost > cls.baseMana * 0.45) {
      warnings.push(
        `[Balanceamento] Feitiço "${spell.id}" (${cls.name}) consome ${analysis.manaPctOfBase.toFixed(0)}% da mana base (${spell.manaCost}/${cls.baseMana}).`,
      );
    }

    // Cast time / cooldown sanity
    if (spell.castTimeMs < 0 || spell.cooldownMs < 0) {
      errors.push(`[Balanceamento] Feitiço "${spell.id}" possui tempo de cast ou recarga negativo.`);
    }
    if (analysis.effectiveCastMs >= 5000) {
      errors.push(
        `[Balanceamento] Feitiço "${spell.id}" possui cast efetivo excessivo (${analysis.effectiveCastMs}ms >= 5000ms) com DES base ${cls.baseStats.des}.`,
      );
    }
    if (spell.durationMs > 0 && spell.tickIntervalMs > 0 && spell.tickIntervalMs > spell.durationMs) {
      errors.push(
        `[Balanceamento] Feitiço "${spell.id}" tem tickIntervalMs (${spell.tickIntervalMs}) maior que durationMs (${spell.durationMs}).`,
      );
    }
  }

  // 3. Slice 1 playable classes kit checks
  const slice1Classes = classRows.filter((r) => r.classDef.enabledInSlice1);
  for (const row of slice1Classes) {
    const startingSpells = row.classDef.startingSpells
      .map((id) => spellById.get(id))
      .filter(Boolean);
    if (startingSpells.length === 0) {
      errors.push(
        `[Balanceamento] Classe jogável no Slice 1 "${row.classDef.id}" não possui feitiços iniciais válidos.`,
      );
    }
    const hasDamage = startingSpells.some((s) => {
      const k = classifySpell(s);
      return k.isOffensive || k.isSummon;
    });
    if (!hasDamage) {
      errors.push(
        `[Balanceamento] Classe jogável no Slice 1 "${row.classDef.id}" não possui nenhuma fonte de dano.`,
      );
    }
  }

  // 4. Ring 1 monsters TTK & Lv 1 survivability checks
  const ring1Monsters = monsters.filter((m) => m.ring === 1);
  const monsterMatchups = [];

  for (const monster of ring1Monsters) {
    const perClass = [];
    for (const row of slice1Classes) {
      const startingSpells = row.classDef.startingSpells
        .map((id) => spellById.get(id))
        .filter(Boolean);
      const sim = simulateClassVsMonster(row.classDef, row.derived, startingSpells, monster);
      perClass.push(sim);

      if (monster.tier === 'normal') {
        if (sim.mitigatedMonsterBasicHit >= row.derived.maxHp) {
          errors.push(
            `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" mata "${row.classDef.id}" Nv 1 em 1 golpe (${sim.mitigatedMonsterBasicHit.toFixed(1)} dano >= ${row.derived.maxHp} HP).`,
          );
        }
        if (sim.ttkSec === null) {
          errors.push(
            `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" é impossível de derrotar no Nv 1 para "${row.classDef.id}" (TTK > 120s).`,
          );
        } else if (sim.ttkSec > 45) {
          errors.push(
            `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" possui TTK inviável (${sim.ttkSec.toFixed(1)}s > 45s) para "${row.classDef.id}" no Nv 1.`,
          );
        } else if (sim.ttkSec < 1.5) {
          warnings.push(
            `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" morre rápido demais (${sim.ttkSec.toFixed(1)}s) contra "${row.classDef.id}".`,
          );
        } else if (sim.ttkSec > 25) {
          warnings.push(
            `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" tem TTK longo (${sim.ttkSec.toFixed(1)}s) para "${row.classDef.id}" no Nv 1.`,
          );
        }

        if (sim.ttkSec !== null && !sim.facetankSurvived) {
          if (sim.firstDeathSec !== null && sim.firstDeathSec < sim.ttkSec * 0.45) {
            errors.push(
              `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" derrota "${row.classDef.id}" Nv 1 rápido demais (${sim.firstDeathSec.toFixed(1)}s vs TTK ${sim.ttkSec.toFixed(1)}s).`,
            );
          } else {
            warnings.push(
              `[Balanceamento] Monstro normal do Anel 1 "${monster.id}" exige kiting/poção de "${row.classDef.id}" no Nv 1 (morte em ${sim.firstDeathSec?.toFixed(1)}s vs TTK ${sim.ttkSec.toFixed(1)}s).`,
            );
          }
        }
      } else {
        // Elite / Miniboss / MVP in Ring 1
        if (sim.ttkSec === null) {
          errors.push(
            `[Balanceamento] Chefe/Elite "${monster.id}" não pode ser derrotado em 120s por "${row.classDef.id}".`,
          );
        }
        if (sim.mitigatedMonsterBasicHit >= row.derived.maxHp) {
          warnings.push(
            `[Balanceamento] Ataque básico de "${monster.id}" (${monster.tier}) dá one-shot em "${row.classDef.id}" Nv 1 (${sim.mitigatedMonsterBasicHit.toFixed(1)} >= ${row.derived.maxHp} HP).`,
          );
        }
      }
    }

    // Also verify DPS spread on normal Ring 1 monsters across Slice 1 classes
    if (monster.tier === 'normal' && perClass.length >= 2) {
      const validDps = perClass.map((p) => p.effectiveDps).filter((d) => d > 0);
      if (validDps.length >= 2) {
        const minDps = Math.min(...validDps);
        const maxDps = Math.max(...validDps);
        if (maxDps / minDps > 3.5) {
          warnings.push(
            `[Balanceamento] Disparidade de DPS > 3.5x contra "${monster.id}" (${maxDps.toFixed(1)} vs ${minDps.toFixed(1)} DPS).`,
          );
        }
      }
    }

    // Verify boss isn't basic-attack one-shotting every single class
    if (monster.tier !== 'normal' && perClass.length > 0) {
      const allOneShot = perClass.every(
        (p) => p.mitigatedMonsterBasicHit >= derivedByClassId.get(p.classId).maxHp,
      );
      if (allOneShot) {
        errors.push(
          `[Balanceamento] Monstro "${monster.id}" (${monster.tier}) mata TODAS as classes do Slice 1 em um único ataque básico.`,
        );
      }
    }

    monsterMatchups.push({ monster, perClass });
  }

  // 5. Seals & Drop Pacing sanity checks
  const sealRows = [];
  for (const seal of seals) {
    const sourceMonster = monsterById.get(seal.sourceMonsterId);
    const dropChance = sourceMonster?.sealDropChance ?? null;
    const expectedKills = dropChance && dropChance > 0 ? Math.round(1 / dropChance) : null;

    if (seal.fragmentCost <= 0) {
      errors.push(`[Balanceamento] Selo "${seal.id}" possui fragmentCost inválido (${seal.fragmentCost}).`);
    } else if (seal.fragmentCost > 300) {
      warnings.push(`[Balanceamento] Selo "${seal.id}" exige ${seal.fragmentCost} fragmentos (acima do ritmo Médio-Tático).`);
    }

    if (sourceMonster) {
      if (sourceMonster.sealDropChance < 0 || sourceMonster.sealDropChance > 1) {
        errors.push(
          `[Balanceamento] Monstro "${sourceMonster.id}" possui sealDropChance fora de [0,1]: ${sourceMonster.sealDropChance}.`,
        );
      } else if (sourceMonster.sealDropChance === 0) {
        warnings.push(`[Balanceamento] Monstro "${sourceMonster.id}" tem chance 0% de drop direto do Selo "${seal.id}".`);
      }
    }

    sealRows.push({
      id: seal.id,
      name: seal.name,
      rarity: seal.rarity,
      sourceMonsterId: seal.sourceMonsterId,
      sourceMonsterName: sourceMonster?.name ?? '(desconhecido)',
      dropChance,
      expectedKills,
      fragmentCost: seal.fragmentCost,
      trigger: seal.trigger,
    });
  }

  return {
    ok: errors.length === 0,
    incomplete: missingFiles.length > 0,
    repoRoot: resolvedRoot,
    missingFiles,
    classRows,
    spellRows,
    monsterMatchups,
    sealRows,
    errors,
    warnings,
  };
}

export function formatBalanceReport(report) {
  const out = [];
  out.push('========================================================================');
  out.push(' FepoRag QA — Relatório Headless de Balanceamento (Nível 1, Sem Gear)');
  out.push('========================================================================');

  if (report.missingFiles.length > 0) {
    out.push('');
    out.push('Arquivos de conteúdo ainda ausentes:');
    for (const f of report.missingFiles) {
      out.push(`  - ${f}`);
    }
  }

  if (report.classRows.length > 0) {
    out.push('');
    out.push('1) Classes & Atributos Derivados (Nv 1)');
    out.push(
      renderTable(
        ['Classe', 'Papel', 'Slice1', 'HP Nv1', 'Mana Base', 'Mana Nv1', 'DES', 'Cast -%', 'Crit %', 'Mana/s'],
        report.classRows.map(({ classDef, derived }) => [
          classDef.name,
          classDef.role,
          classDef.enabledInSlice1 ? 'SIM' : 'não',
          derived.maxHp,
          classDef.baseMana,
          derived.maxMana,
          derived.stats.des,
          `${(derived.castSpeedReduction * 100).toFixed(1)}%`,
          `${(derived.critChance * 100).toFixed(1)}%`,
          derived.manaRegenPerSec.toFixed(1),
        ]),
        ['left', 'left', 'left', 'right', 'right', 'right', 'right', 'right', 'right', 'right'],
      ),
    );
  }

  if (report.spellRows.length > 0) {
    out.push('');
    out.push('2) Feitiços — Cast Time (DES Base) & DPS Teórico (Alvo Neutro, 0 MDef)');
    out.push(
      renderTable(
        ['Classe', 'Feitiço', 'Elem', 'Tipo', 'Mana', 'Cast (Base->Efet)', 'CD', 'Dano/Escudo', 'DPS Solo', 'DPS Combo', 'Dano/MP'],
        report.spellRows.map((s) => {
          const payload =
            s.kind === 'summon'
              ? `Invoc (${s.summonDps.toFixed(1)}/s)`
              : s.kind === 'defensive'
                ? ([
                    s.shieldAmount > 0 ? `Esc:${s.shieldAmount}` : '',
                    s.healAmount > 0 ? `Cur:${s.healAmount}` : '',
                  ]
                    .filter(Boolean)
                    .join(' ') + (s.pulses > 1 ? ` (${s.pulses}x)` : '')) || '-'
                : `${s.expectedDamagePerCast.toFixed(1)}${s.pulses > 1 ? ` (${s.pulses}x)` : ''}`;

          return [
            s.className,
            s.name,
            s.element,
            s.kind,
            `${s.manaCost}`,
            `${s.baseCastMs}ms->${s.effectiveCastMs}ms`,
            `${s.cooldownMs}ms`,
            payload,
            s.theoreticalDps > 0 ? s.theoreticalDps.toFixed(1) : '-',
            s.comboDps !== null ? s.comboDps.toFixed(1) : '-',
            s.dmgPerMana !== null ? s.dmgPerMana.toFixed(2) : '-',
          ];
        }),
        ['left', 'left', 'left', 'left', 'right', 'right', 'right', 'right', 'right', 'right', 'right'],
      ),
    );
  }

  if (report.monsterMatchups.length > 0) {
    out.push('');
    out.push('3) Anel 1 — TTK & Sobrevivência no Nível 1 (Simulação Determinística 20 Hz)');
    const rows = [];
    for (const { monster, perClass } of report.monsterMatchups) {
      for (const sim of perClass) {
        rows.push([
          monster.name,
          monster.tier,
          `Nv ${monster.level}`,
          monster.maxHp,
          monster.magicDefense,
          sim.className,
          sim.effectiveDps.toFixed(1),
          sim.ttkSec !== null ? `${sim.ttkSec.toFixed(1)}s` : '>120s',
          sim.combosTriggered,
          sim.facetankSurvived
            ? `${sim.remainingHpPct.toFixed(0)}% HP`
            : `cai em ${sim.firstDeathSec?.toFixed(1) ?? '?'}s`,
          sim.outcome,
        ]);
      }
    }
    out.push(
      renderTable(
        ['Monstro', 'Tier', 'Nv', 'HP', 'MDef', 'Classe', 'DPS Efet.', 'TTK', 'Combos', 'Facetank Nv1', 'Status'],
        rows,
        ['left', 'left', 'left', 'right', 'right', 'left', 'right', 'right', 'right', 'right', 'left'],
      ),
    );
  }

  if (report.sealRows.length > 0) {
    out.push('');
    out.push('4) Selos & Ritmo de Drop (Proteção por Fragmentos)');
    out.push(
      renderTable(
        ['Selo', 'Raridade', 'Trigger', 'Origem', 'Drop %', 'Kills Médios', 'Fragmentos'],
        report.sealRows.map((s) => [
          s.name,
          s.rarity,
          s.trigger,
          s.sourceMonsterName,
          s.dropChance !== null ? `${(s.dropChance * 100).toFixed(2)}%` : '-',
          s.expectedKills !== null ? `~${s.expectedKills}` : '-',
          s.fragmentCost,
        ]),
        ['left', 'left', 'left', 'left', 'right', 'right', 'right'],
      ),
    );
  }

  out.push('');
  out.push('5) Checagens de Sanidade de Balanceamento');
  if (report.errors.length === 0 && report.warnings.length === 0) {
    out.push('  [PASS] Nenhuma anomalia de balanceamento detectada.');
  } else {
    for (const err of report.errors) {
      out.push(`  [FAIL] ${err}`);
    }
    for (const warn of report.warnings) {
      out.push(`  [WARN] ${warn}`);
    }
  }

  out.push('');
  const verdict = report.ok ? 'APROVADO' : 'REPROVADO';
  out.push(
    `Veredito de Balanceamento: ${verdict} (${report.errors.length} erros, ${report.warnings.length} avisos${report.incomplete ? ', conteúdo parcial' : ''})`,
  );
  return out.join('\n');
}

function parseCliArgs(argv) {
  let repoRoot = DEFAULT_REPO_ROOT;
  let jsonOutput = false;
  let strict = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') jsonOutput = true;
    else if (arg === '--strict') strict = true;
    else if (arg === '--root' && argv[i + 1]) {
      repoRoot = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { repoRoot, jsonOutput, strict };
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const { repoRoot, jsonOutput, strict } = parseCliArgs(process.argv.slice(2));
  const report = runBalanceReport(repoRoot);
  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatBalanceReport(report));
  }
  const failed = !report.ok || (strict && report.warnings.length > 0);
  process.exitCode = failed ? 1 : 0;
}
