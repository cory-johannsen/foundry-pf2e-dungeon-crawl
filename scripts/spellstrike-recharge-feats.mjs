/**
 * #3165: four of the Magus's five Spellstrike-recharge feats (spellstrike.mjs MAGUS_FEATS). Whirlpool's Pull is never offered
 * (it needs an unattended improvised-weapon object within 15 feet; the module has no loose-object model).
 *  - Running Recharge (1 action): "You recharge your Spellstrike and either Stride up to half your Speed or Step." The Stride is
 *    modelled (toward a foe); the Step is not.
 *  - Recharging Flurry (2 actions): "Make one Strike with each of your weapons, then recharge your Spellstrike (regardless of whether
 *    the Strikes hit). Your multiple attack penalty increases after each Strike as normal." Both Strikes go at one target; the
 *    different-target penalty ("-4 if it's your second attack") is not modelled (never worse than the rules).
 *  - Spell Crash (2 actions): expend a prepared spell; "1d10 damage per spell rank of the expended spell, with a basic Reflex save
 *    against your spell DC" in a 20-foot emanation or a 30-foot cone (the 60-foot line is not modelled); a weapon with the shove
 *    trait pushes a failure 10 feet, one with the trip trait knocks it Prone; the Spellstrike is no longer charged. A spell that
 *    could deal another damage type changes the explosion to that type (the spell's first one).
 *  - Unsheathing the Sword-Light (2 actions): a melee Spellstrike with a one-handed sword and a spell that is not a cantrip or focus
 *    spell (the Spellstrike executor, kind `swordLight`), then "damage equal to double the spell's rank to each creature within a
 *    10-foot emanation of the target, excluding you and the target", of the Strike's damage type. The cold iron and silver
 *    treatment is not applied.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there arrives as `core`, handed
 * in by the dispatch lines. Every executor re-reads its requirements and returns `{ performed: false }`, spending nothing, when one
 * no longer holds.
 */
import { anySegmentSees, nearestSquares } from "./troop-reach.mjs"; // #4441
import { tokenSquareCentres } from "./area-inclusion.mjs"; // #4256
import { bestConeFacing, conePolygonPx, pointInPolygon } from "./prose-zones.mjs";
import { tokenCenter } from "./combat-primitives.mjs";
import { spellFirstDamageType } from "./spellstrike.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs";

export const RECHARGE_FEAT_KINDS = new Set(["runningRecharge", "rechargingFlurry", "spellCrash"]);
export const SPELL_CRASH_SHAPES = Object.freeze({ emanation: 20, cone: 30 });
export const SPELL_CRASH_PUSH_FEET = 10;
export const SWORD_LIGHT_FEET = 10;
const MOVED = new Set(["moved", "disrupted"]);
const FAILED = new Set(["failure", "criticalFailure"]);
const EPS = 1e-6;

const toArray = (v) => (Array.isArray(v) ? v : v instanceof Set ? [...v] : []);
const gridOf = (combat) => ({ size: combat?.scene?.grid?.size ?? 100, feet: combat?.scene?.grid?.distance ?? 5 });
const slugOf = (a) => a?.item?.slug ?? a?.slug ?? a?.label;
const traitsOf = (item) => [...toArray(item?.system?.traits?.value), ...toArray(item?.traits)];

/** Half the actor's land Speed in feet (live `system.movement.speeds.land.value`, else the legacy `attributes.speed.value`), 0 when unreadable. */
export function halfSpeedFeet(actor) {
  const speed = Number(actor?.system?.movement?.speeds?.land?.value ?? actor?.system?.attributes?.speed?.value);
  return Number.isFinite(speed) && speed > 0 ? Math.floor(speed / 2) : 0;
}

/** "a one-handed weapon in the sword group": live `system.group` "sword" and `system.usage.value` "held-in-one-hand". */
export function isOneHandedSword(item) {
  return item?.system?.group === "sword" && item?.system?.usage?.value === "held-in-one-hand";
}

/**
 * Every prepared, unexpended spell of rank 1 or higher a prepared caster holds: `[{ entry, spell, rank, slotIndex }]`, highest rank
 * first. `slotN.prepared` is `[{ id, expended }]` (pf2e 8.7.2); a spell is the entry's own by id. Flexible and spontaneous casters have
 * no prepared slots and give nothing.
 */
export function preparedSpellSlots(actor) {
  const out = [];
  for (const entry of actor?.spellcasting?.contents ?? []) {
    if (entry?.system?.prepared?.value !== "prepared") continue;
    for (let rank = 1; rank <= 10; rank += 1) {
      toArray(entry.system?.slots?.[`slot${rank}`]?.prepared).forEach((slot, slotIndex) => {
        if (!slot?.id || slot.expended) return;
        const spell = entry.spells?.get?.(slot.id) ?? (entry.spells?.contents ?? []).find((s) => s.id === slot.id);
        if (spell) out.push({ entry, spell, rank, slotIndex });
      });
    }
  }
  return out.sort((a, b) => b.rank - a.rank || a.slotIndex - b.slotIndex);
}

/** The slot choices Spell Crash is offered with: one per distinct rank (the first prepared spell of that rank), highest ranks first, at most `cap`. */
export function spellCrashChoices(actor, cap = 2) {
  const seen = new Set();
  const out = [];
  for (const choice of preparedSpellSlots(actor)) {
    if (seen.has(choice.rank)) continue;
    seen.add(choice.rank);
    out.push(choice);
    if (out.length >= cap) break;
  }
  return out;
}

/** The damage type of the Spell Crash explosion: the expended spell's first damage type, else force. */
export function spellCrashDamageType(spell) {
  return spellFirstDamageType(spell).type ?? "force";
}

/** The weapons the Magus holds (live `system.equipped.handsHeld` above 0), for the shove and trip traits. */
function heldWeapons(actor) {
  const seen = new Map();
  for (const w of [...toArray(actor?.itemTypes?.weapon), ...toArray(actor?.system?.actions).map((a) => a?.item)]) {
    if (w && Number(w?.system?.equipped?.handsHeld ?? w?.handsHeld ?? 0) > 0) seen.set(w.id ?? w, w);
  }
  return [...seen.values()];
}

/** `{ shove, trip }`: whether a held weapon has the trait. */
export function spellCrashWeaponTraits(actor) {
  const held = heldWeapons(actor);
  return { shove: held.some((w) => traitsOf(w).includes("shove")), trip: held.some((w) => traitsOf(w).includes("trip")) };
}

/** The spell DC of a spellcasting entry (live `entry.statistic.dc.value`), or null. */
export function spellDcOf(entry) {
  const dc = Number(entry?.statistic?.dc?.value);
  return Number.isFinite(dc) ? dc : null;
}

/** The creatures a Spell Crash of `shape` reaches from the Magus now: the emanation's, or the cone at the facing that covers the most foes. */
export function spellCrashVictims(combat, combatant, shape, core) {
  const feet = SPELL_CRASH_SHAPES[shape];
  if (!feet) return [];
  const around = core.creaturesInShapeAt(combat, combatant.token, { feet, exclude: [combatant.id], shape: shape === "emanation" ? "emanation" : null });
  if (shape === "emanation") return around;
  const { size, feet: gridFeet } = gridOf(combat);
  const origin = tokenCenter(combatant.token, size);
  const radius = ((combatant.token.width ?? 1) * size) / 2;
  const opts = { gridSize: size, gridDistance: gridFeet, tokenRadiusPx: radius };
  const pointOf = (c) => tokenCenter(c.token, size);
  const foes = around.filter((c) => core.isOpponent(combat, combatant, c));
  const facing = bestConeFacing(origin, foes.map(pointOf), feet, opts);
  const polygon = conePolygonPx({ origin, facingRad: facing, lengthFeet: feet, ...opts });
  return around.filter((c) => tokenSquareCentres(c.token, size).some((pt) => pointInPolygon(pt, polygon))); // #4256: any square of the creature's space is in the cone
}

/**
 * The offers of one feat: `[{ summary, ...fields }]` for the candidate builder. `foes` are the opponents (`id`, `name`, `distanceSquares`,
 * `distanceFeet`, `hasLineOfSight`); `ctx` may carry `canStrideToward(foe, maxFeet)`, `reachSquares(strike)` and `spellCrashVictims(shape)` (the creatures the shape reaches now). Never throws.
 */
export function rechargeFeatOffers(kind, { actor, itemName, foes = [], pair = null, ctx = {} }) {
  try {
    const label = (o) => o.name ?? o.id;
    const sighted = foes.filter((o) => o.hasLineOfSight !== false);
    if (kind === "runningRecharge") {
      const maxFeet = halfSpeedFeet(actor);
      if (!(maxFeet > 0)) return [];
      return sighted
        .filter((o) => o.distanceSquares > 1 + EPS && ctx.canStrideToward?.(o, maxFeet) === true)
        .map((foe) => ({ foe, summary: `${itemName} (1 action): Stride up to ${maxFeet} feet toward ${label(foe)} and recharge your Spellstrike` }));
    }
    if (kind === "rechargingFlurry") {
      if (!pair) return [];
      const [a, b] = pair;
      const reach = Math.min(ctx.reachSquares?.(a) ?? 1, ctx.reachSquares?.(b) ?? 1);
      return sighted
        .filter((o) => o.distanceSquares <= reach + EPS)
        .map((foe) => ({ foe, weaponSlug: slugOf(a), secondWeaponSlug: slugOf(b), summary: `${itemName} (2 actions): Strike ${label(foe)} with your ${slugOf(a)}, then your ${slugOf(b)}, then recharge your Spellstrike whether or not they hit` }));
    }
    if (kind === "spellCrash") {
      const out = [];
      for (const { entry, spell, rank } of spellCrashChoices(actor)) {
        if (spellDcOf(entry) === null) continue;
        for (const shape of Object.keys(SPELL_CRASH_SHAPES)) {
          const victims = ctx.spellCrashVictims?.(shape) ?? [];
          const foeIds = new Set(sighted.map((o) => o.id));
          const hitFoes = victims.filter((c) => foeIds.has(c.id)).length;
          const hitOthers = victims.length - hitFoes;
          if (!hitFoes || hitOthers >= hitFoes) continue; // it hits allies too: offered only while it reaches more foes than others
          out.push({
            entryId: entry.id, spellId: spell.id, spellRank: rank, area: shape,
            summary: `${itemName} (2 actions): expend ${spell.name} (rank ${rank}) in a ${SPELL_CRASH_SHAPES[shape]}-foot ${shape}: ${rank}d10 ${spellCrashDamageType(spell)} to ${hitFoes} foe${hitFoes === 1 ? "" : "s"}${hitOthers ? ` and ${hitOthers} other${hitOthers === 1 ? "" : "s"}` : ""} (basic Reflex), and your Spellstrike is spent`,
          });
        }
      }
      return out;
    }
    return [];
  } catch {
    return [];
  }
}

/** Running Recharge: the Stride first (a Stride that cannot be made spends nothing), then the recharge. */
async function executeRunningRecharge(combat, combatant, candidate, now, core) {
  const noop = { performed: false };
  if (core.isSpellstrikeCharged(combat, combatant.id)) return noop;
  const maxFeet = halfSpeedFeet(combatant.actor);
  const target = core.resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!(maxFeet > 0) || !target || target.isDefeated) return noop;
  const squares = nearestSquares(combatant, target, gridOf(combat).size, core.chebyshevSquares);
  const moved = await core.stepToward(combat, combatant, target, squares, { maxFeet });
  if (!MOVED.has(moved)) return noop;
  await core.recordSpellstrikeCharge(combat, combatant.id, true);
  return {
    performed: true, attacks: 0,
    text: `${now.item.name}: strides up to ${maxFeet} feet toward ${target.name ?? target.id}${moved === "disrupted" ? " (movement disrupted)" : ""}, Spellstrike recharged`,
    tone: "success",
  };
}

/** Recharging Flurry: one Strike with each weapon (main hand, then off hand), then the recharge whatever the Strikes did. */
async function executeRechargingFlurry(combat, combatant, candidate, now, core) {
  const noop = { performed: false };
  if (core.isSpellstrikeCharged(combat, combatant.id)) return noop;
  const pair = core.twinStrikePair(combatant.actor);
  if (!pair) return noop;
  const [a, b] = pair;
  if (slugOf(a) !== candidate.weaponSlug || slugOf(b) !== candidate.secondWeaponSlug) return noop;
  const target = core.resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target || target.isDefeated || !anySegmentSees(combatant, target, (a, b) => core.hasLineOfSight(combat, a, b))) return noop;
  const { size, feet } = gridOf(combat);
  const squares = nearestSquares(combatant, target, size, core.chebyshevSquares); // #4441
  if (squares > Math.min(core.actionReachSquares(a, feet), core.actionReachSquares(b, feet)) + EPS) return noop;
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const strikeRecords = [];
  const first = (await core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement)) ?? null;
  if (first === null) return noop; // the first Strike could not be rolled: nothing was spent
  strikeRecords.push({ slug: candidate.weaponSlug, targetId: target.id, outcome: first });
  if (!target.isDefeated && !combatant.isDefeated) {
    const second = (await core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.secondWeaponSlug, mapIncrement + 1)) ?? null;
    if (second !== null) strikeRecords.push({ slug: candidate.secondWeaponSlug, targetId: target.id, outcome: second });
  }
  if (!combatant.isDefeated) await core.recordSpellstrikeCharge(combat, combatant.id, true);
  return {
    performed: true, attacks: strikeRecords.length, strikeRecords,
    results: strikeRecords.map((r) => ({ targetId: target.id, text: `${r.slug}: ${r.outcome}`, tone: r.outcome === "success" || r.outcome === "criticalSuccess" ? "success" : "failure" })),
    gmNote: `${now.item.name}: both Strikes went at ${target.name ?? target.id}; the lower penalty for a second Strike at a different creature is not modelled.`,
  };
}

/** Spell Crash: the slot is expended first, the Spellstrike uncharged, then one shared damage roll and a basic Reflex save per creature. */
async function executeSpellCrash(combat, combatant, candidate, now, core) {
  const noop = { performed: false };
  const actor = combatant.actor;
  if (!core.isSpellstrikeCharged(combat, combatant.id)) return noop;
  const shape = candidate.area;
  if (!SPELL_CRASH_SHAPES[shape]) return noop;
  const choice = preparedSpellSlots(actor).find((c) => c.entry.id === candidate.entryId && c.spell.id === candidate.spellId && c.rank === candidate.spellRank);
  if (!choice) return noop;
  const dc = spellDcOf(choice.entry);
  if (dc === null) return noop;
  const victims = spellCrashVictims(combat, combatant, shape, core);
  if (!victims.length) return noop;
  await choice.entry.cast(choice.spell, { message: false, rank: choice.rank, slotId: choice.slotIndex });
  const slotNow = toArray(choice.entry.system?.slots?.[`slot${choice.rank}`]?.prepared)[choice.slotIndex];
  if (!slotNow?.expended) return noop; // the slot could not be expended: nothing was spent
  await core.recordSpellstrikeCharge(combat, combatant.id, false);
  const type = spellCrashDamageType(choice.spell);
  const traits = spellCrashWeaponTraits(actor);
  const shared = await core.rollSharedDamageAndSaves(combat, combatant, victims, {
    parts: [{ formula: `${choice.rank}d10`, type }], save: "reflex", dc, flavor: `(${now.item.name}: ${choice.spell.name})`, lead: now.item.name,
    rollOptions: areaDamageOptionsFor({ area: shape }), area: shape,
  });
  const { feet } = gridOf(combat);
  const results = [];
  const notes = [...shared.lines];
  for (const r of shared.results) {
    const victim = r.target ?? victims.find((v) => v.id === r.targetId); // #4393: the segment that rolled, not the first view of its troop
    let text = `${victim?.name ?? r.targetId}: ${r.text}`;
    if (victim && FAILED.has(r.outcome) && !victim.isDefeated) {
      if (traits.shove) {
        try {
          await core.pushTokenAway(combat, combatant, victim, SPELL_CRASH_PUSH_FEET / feet);
          text += `; pushed ${SPELL_CRASH_PUSH_FEET} feet`;
        } catch {
          notes.push(`${now.item.name}: could not push ${victim.name} -- move it ${SPELL_CRASH_PUSH_FEET} feet away by hand`);
        }
      }
      if (traits.trip) {
        try {
          await victim.actor.increaseCondition("prone");
          text += "; knocked Prone";
        } catch {
          notes.push(`${now.item.name}: could not knock ${victim.name} Prone -- apply it by hand`);
        }
      }
    }
    results.push({ targetId: r.targetId, text, tone: "neutral" });
  }
  notes.push(`${now.item.name}: ${choice.rank}d10 ${type} from ${choice.spell.name} (rank ${choice.rank}) in a ${SPELL_CRASH_SHAPES[shape]}-foot ${shape}; every creature in the area is hit, allies included.`);
  return { performed: true, attacks: 0, results, gmNote: notes.join("\n") };
}

/**
 * Executes a Running Recharge, Recharging Flurry or Spell Crash pick: `candidate` carries `targetId` (a foe, for the first two),
 * `weaponSlug`/`secondWeaponSlug` (the Flurry) or `entryId`/`spellId`/`spellRank`/`area` (Spell Crash); `now` is `{ item }`, the feat
 * item whose pinned text was re-read; `core` the collaborators from dungeon-combat.mjs.
 */
export function executeRechargeFeat(combat, combatant, candidate, now, core) {
  const kind = candidate.kind;
  if (kind === "runningRecharge") return executeRunningRecharge(combat, combatant, candidate, now, core);
  if (kind === "rechargingFlurry") return executeRechargingFlurry(combat, combatant, candidate, now, core);
  if (kind === "spellCrash") return executeSpellCrash(combat, combatant, candidate, now, core);
  return Promise.resolve({ performed: false });
}

/**
 * Unsheathing the Sword-Light's emanation, after the Spellstrike: every creature within 10 feet of the target (line of effect from it),
 * the Magus and the target excluded, takes `2 x rank` damage of the sword Strike's damage type, no save. Never throws: a creature whose
 * damage fails is named in a GM line. Returns `{ hits, gmLines }`.
 */
export async function applySwordLightEmanation(combat, combatant, target, { rank, type, core }) {
  const hits = [];
  const gmLines = [];
  try {
    const damage = 2 * Number(rank);
    if (!(damage > 0) || !type) {
      gmLines.push("Unsheathing the Sword-Light: the spell rank or the sword's damage type could not be read -- apply the emanation damage (double the spell's rank) by hand");
      return { hits, gmLines };
    }
    const victims = core.creaturesInShapeAt(combat, target.token, { feet: SWORD_LIGHT_FEET, exclude: [combatant.id, target.id], shape: "emanation" });
    for (const victim of victims) {
      try {
        const roll = new core.DamageRoll(`${damage}[${type}]`);
        await roll.evaluate();
        await victim.actor.applyDamage({ damage: roll, token: victim.token }); // dmg-reaction: counter a Spellstrike emanation rider
        await core.applyDefeat(victim);
        hits.push({ targetId: victim.id, damage });
      } catch (err) {
        gmLines.push(`Unsheathing the Sword-Light: the damage to ${victim.name ?? victim.id} failed (${err?.message ?? err}) -- apply ${damage} ${type} by hand`);
      }
    }
    gmLines.push(...(core.shapeGeometryNote?.(combat, combatant, target.token, { kind: "emanation", feet: SWORD_LIGHT_FEET, name: "Unsheathing the Sword-Light", exclude: [combatant.id, target.id] }) ?? [])); // #4306: the #4190 troop geometry, GM-only, none without a troop
    gmLines.push(`Unsheathing the Sword-Light: ${damage} ${type} to ${hits.length} creature${hits.length === 1 ? "" : "s"} within ${SWORD_LIGHT_FEET} feet of the target, allies included; the cold iron and silver treatment is not applied.`);
  } catch (err) {
    gmLines.push(`Unsheathing the Sword-Light: the emanation failed (${err?.message ?? err}) -- apply it by hand`);
  }
  return { hits, gmLines };
}
