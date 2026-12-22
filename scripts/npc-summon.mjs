/**
 * #983: the Foundry-touching helpers behind NPC summon abilities -- the
 * summon record, spawning a summoned creature as a minion combatant, and
 * stripping its starting loot. Pure recognition lives in
 * npc-summon-parse.mjs; the vocabulary and executors live in
 * dungeon-combat.mjs.
 *
 * A summoned creature is a temporary world actor plus a token, flagged
 * `flags[MODULE_ID].summon` (the record below), added to the combat as a
 * combatant flagged `agentControlled` and `minionOf = <summoner combatant
 * id>` (PF2e minion rules: it acts only when its summoner spends an action to
 * command it).
 */

import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { combatantForToken, combatantCreationData } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";

/** The trait every summoned creature gains (PF2e summoned trait). */
export const SUMMONED_TRAIT = "summoned";

/** The summon record stored on the token's flags. */
export function buildSummonRecord({
  summonerCombatantId,
  summonerActorUuid = null,
  itemId,
  kind = "creature",
  expiresAtWorldTime = null,
  persistsUntil = "untilSlainDismissedReplaced",
  worldTime = globalThis.game?.time?.worldTime ?? 0,
  extras = null,
}) {
  return {
    // #1069: ability-specific fields (a mount's lockoutSeconds) ride along.
    ...(extras ?? {}),
    summonerCombatantId,
    summonerActorUuid,
    itemId,
    kind,
    createdAtWorldTime: worldTime,
    expiresAtWorldTime,
    persistsUntil,
  };
}

/**
 * Spawns `entry` ({pack, id} or {actorId}) beside the summoner and adds it to
 * `combat` as a minion combatant. Returns `{actorId, tokenId, combatantId}`,
 * or `null` when nothing was spawned. A failure after the token exists rolls
 * the token and actor back and rethrows (so the caller spends no action).
 *
 * `api` is a foundry-api (`spawnCreatures`); `combat` the Combat to join.
 * extraFlags is namespaced under the module id -- spawnCreatures merges it
 * straight onto the token's `flags`.
 */
export async function spawnSummonCreature(entry, opts, { api, combat }) {
  const {
    nearActorId,
    disposition,
    summonerCombatantId,
    summonerActorUuid = null,
    itemId,
    kind = "creature",
    expiresAtWorldTime = null,
    persistsUntil = "untilSlainDismissedReplaced",
    summonerInitiative = null,
    recordExtras = null,
    accept = null,
  } = opts;
  const record = buildSummonRecord({
    summonerCombatantId,
    summonerActorUuid,
    itemId,
    kind,
    expiresAtWorldTime,
    persistsUntil,
    extras: recordExtras,
  });
  const created = await api.spawnCreatures([entry], {
    nearActorId,
    disposition,
    place: "beside",
    extraFlags: { [MODULE_ID]: { summon: record } },
    // #1069: a Large steed must land on a spot the caller approved (free 2x2,
    // wall-connected); spawnCreatures forwards this to its free-spot search.
    ...(accept ? { accept } : {}),
  });
  const spawned = created?.[0];
  if (!spawned) return null;
  try {
    // #3495: a second segment of a troop already in the combat adds no combatant.
    const spawnedToken = combat.scene?.tokens?.get?.(spawned.tokenId);
    const existing = spawnedToken ? combatantForToken(combat, spawnedToken) : null;
    if (existing) return { actorId: spawned.actorId, tokenId: spawned.tokenId, combatantId: existing.id };
    const data = spawnedToken
      ? combatantCreationData(spawnedToken, combat.scene?.id, { tokenId: spawned.tokenId, flags: { [MODULE_ID]: { agentControlled: true, minionOf: summonerCombatantId } }, extra: typeof summonerInitiative === "number" ? { initiative: summonerInitiative - 0.01 } : {} })
      : { tokenId: spawned.tokenId, sceneId: combat.scene?.id, ...(typeof summonerInitiative === "number" ? { initiative: summonerInitiative - 0.01 } : {}), flags: { [MODULE_ID]: { agentControlled: true, minionOf: summonerCombatantId } } };
    const [combatant] = await combat.createEmbeddedDocuments("Combatant", [data]);
    if (!combatant) throw new Error("combatant creation returned nothing");
    return { actorId: spawned.actorId, tokenId: spawned.tokenId, combatantId: combatant.id };
  } catch (err) {
    await deleteSummonedTokenAndActor(combat.scene, spawned.tokenId, spawned.actorId);
    throw err;
  }
}

/** Deletes a summon's token and its temporary actor. Never throws (a failed
 * deletion is logged); returns whether both deletions went through. */
export async function deleteSummonedTokenAndActor(scene, tokenId, actorId) {
  let ok = true;
  try {
    if (tokenId && scene?.tokens?.get?.(tokenId)) await scene.deleteEmbeddedDocuments("Token", [tokenId]);
  } catch (err) {
    ok = false;
    console.warn(`${MODULE_ID} | #983: deleting summoned token ${tokenId} failed:`, err?.message);
  }
  try {
    const actor = actorId ? globalThis.game?.actors?.get?.(actorId) : null;
    if (actor) await actor.delete();
  } catch (err) {
    ok = false;
    console.warn(`${MODULE_ID} | #983: deleting summoned actor ${actorId} failed:`, err?.message);
  }
  return ok;
}

/** `type:name` keys of an actor's items -- what a summon's source creature
 * came with, so stripSummonLoot can tell native gear from granted loot. */
export function itemKeys(items) {
  return (items ?? []).map((i) => `${i.type}:${i.name}`);
}

/**
 * Removes the loot spawnCreatures rolled onto a freshly spawned hostile
 * summon (its treasure-granting path has no opt-out): every coin item, and
 * every lootable-typed item that isn't native gear (`keep` is the source
 * creature's own `type:name` keys). The creature's own attacks, actions and
 * spells are never touched. Never throws.
 */
export async function stripSummonLoot(actorId, { keep = [] } = {}) {
  try {
    const actor = globalThis.game?.actors?.get?.(actorId);
    if (!actor) return;
    const native = new Set(keep);
    const doomed = Array.from(actor.items ?? [])
      .filter((i) => {
        if (i.type === "treasure" && i.system?.stackGroup === "coins") return true;
        return LOOTABLE_ITEM_TYPES.includes(i.type) && !native.has(`${i.type}:${i.name}`);
      })
      .map((i) => i.id);
    if (doomed.length) await actor.deleteEmbeddedDocuments("Item", doomed);
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: stripping summon loot failed:`, err?.message);
  }
}

/**
 * Applies the summon's elite/weak adjustment and added traits (always
 * `summoned`) to its actor. PF2e derives the stat changes from
 * `system.attributes.adjustment`; current HP is raised to the new max for
 * an elite summon (the system does the same when its sheet applies elite).
 */
export async function applySummonAdjustments(actorId, { adjustment = null, addTraits = [] } = {}) {
  const actor = globalThis.game?.actors?.get?.(actorId);
  if (!actor) return;
  const traits = [...new Set([...(actor.system?.traits?.value ?? []), SUMMONED_TRAIT, ...addTraits])];
  const update = { "system.traits.value": traits };
  if (adjustment) update["system.attributes.adjustment"] = adjustment;
  await actor.update(update);
  if (adjustment) {
    const max = actor.system?.attributes?.hp?.max;
    if (typeof max === "number") await actor.update({ "system.attributes.hp.value": max });
  }
}

/**
 * #1069: turns a freshly spawned stock creature into a spell-derived summon
 * from `deriveMountStats`'s result. The base values written are the NPC's
 * editable source fields (pf2e 8.5 NPCPF2e: `system.attributes.ac.value`,
 * `system.attributes.hp.max`, `system.saves.<x>.value`, `system.traits.size`)
 * -- `system.movement.speeds` is DERIVED from `system.attributes.speed`
 * (`value` = land, `otherSpeeds: [{type, value}]`), so Speeds are written
 * there. Walk-on-water is recorded as a module flag only (the module has no
 * water terrain). Current HP is set to the new max.
 */
export async function applyDerivedStats(actorId, stats, { name = null } = {}) {
  const actor = globalThis.game?.actors?.get?.(actorId);
  if (!actor) throw new Error(`derived-stats actor ${actorId} not found`);
  const traits = [...new Set([...(actor.system?.traits?.value ?? []), SUMMONED_TRAIT, ...(stats.traits ?? [])])];
  const update = {
    ...(name ? { name } : {}),
    "system.traits.value": traits,
    "system.traits.size.value": stats.size,
    "system.attributes.hp.max": stats.hp.max,
    "system.attributes.hp.value": stats.hp.max,
    "system.attributes.ac.value": stats.ac,
    "system.saves.fortitude.value": stats.saves.fortitude,
    "system.saves.reflex.value": stats.saves.reflex,
    "system.saves.will.value": stats.saves.will,
    "system.attributes.speed.value": stats.speeds.land,
    "system.attributes.speed.otherSpeeds": stats.speeds.fly ? [{ type: "fly", value: stats.speeds.fly }] : [],
    [`flags.${MODULE_ID}.walkOnWater`]: !!stats.walkOnWater,
    // #3471: rank 3 only; mount-sink.mjs sinks the mount when its owner ends a turn on water.
    ...(stats.walkOnWaterEndsOnGround ? { [`flags.${MODULE_ID}.walkOnWaterEndsOnGround`]: true } : {}),
    // #3614: rank 5 only; mount-fall.mjs drops the mount when its owner ends a turn with it airborne.
    ...(stats.flyEndsOnSurface ? { [`flags.${MODULE_ID}.flyEndsOnSurface`]: true } : {}),
  };
  // pf2e's ActorPF2e._preUpdate clamps an incoming hp.value to the CURRENT max (the stock
  // creature's) unless allowHPOverage is set, so without it the steed came out 36/58 (live, #1069).
  await actor.update(update, { allowHPOverage: true });
}

// --- live-minion lookups ---------------------------------------------------

/** Every combatant in `combat` flagged as a minion of `summonerCombatantId`. */
export function minionCombatantsOf(combat, summonerCombatantId) {
  return Array.from(combat?.combatants ?? []).filter(
    (c) => c.getFlag?.(MODULE_ID, "minionOf") === summonerCombatantId,
  );
}

/** The summon record on a minion combatant's token, or null. */
export function summonRecordOf(combatant) {
  return combatant?.token?.getFlag?.(MODULE_ID, "summon") ?? combatant?.token?.flags?.[MODULE_ID]?.summon ?? null;
}

/** A minion that is still on the field: not defeated, above 0 HP, token
 * present (a slain or dismissed one is never commandable). */
export function isLiveMinion(combatant) {
  if (!combatant?.token) return false;
  if (combatant.isDefeated) return false;
  const hp = combatant.actor?.system?.attributes?.hp?.value;
  return typeof hp !== "number" || hp > 0;
}

/** Live minions of the summoner, optionally only those from one ability item. */
export function liveMinionsOf(combat, summonerCombatantId, itemId = null) {
  return minionCombatantsOf(combat, summonerCombatantId).filter(
    (c) => isLiveMinion(c) && (itemId == null || summonRecordOf(c)?.itemId === itemId),
  );
}

// --- creature resolution ---------------------------------------------------

const ACTOR_ID_RE = /^[A-Za-z0-9]{16}$/;

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolves a parsed namedCreature choice ({uuid?, name}) to a compendium
 * index reference `{pack, id, name, level}` through `api.findCreatures`, or
 * `null` when it can't be found (that choice is then dropped). A uuid names
 * its pack and either the actor's id or its name; an unlinked choice is
 * matched by exact name across the creature packs, preferring the Monster
 * Core pack.
 */
export async function resolveSummonChoice(api, choice) {
  try {
    let packs = null;
    let name = choice.name;
    const m = choice.uuid ? /^Compendium\.([^.]+\.[^.]+)\.Actor\.(.+)$/.exec(choice.uuid) : null;
    if (m) {
      packs = [m[1]];
      if (ACTOR_ID_RE.test(m[2])) {
        const all = await api.findCreatures({ packs });
        const hit = all.find((e) => e.id === m[2]);
        return hit ? { pack: hit.pack, id: hit.id, name: hit.name, level: hit.level } : null;
      }
      name = m[2];
    }
    const found = await api.findCreatures({ ...(packs ? { packs } : {}), namePattern: `^${escapeRegExp(name)}$` });
    if (!found.length) return null;
    const best = found.find((e) => /monster-core/.test(e.pack)) ?? found[0];
    return { pack: best.pack, id: best.id, name: best.name, level: best.level };
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: resolving summon choice ${choice?.name} failed:`, err?.message);
    return null;
  }
}

/** The most creatures a single summon spell ability offers the model. */
export const SUMMON_SPELL_CHOICE_CAP = 6;

/**
 * The creatures a summonSpell ability may summon: common, carrying the
 * spell's trait (and the restriction's), at or below the rank's maximum
 * level -- highest level first (a stronger summon is the better pick), then
 * name; at most SUMMON_SPELL_CHOICE_CAP. `spellTable`/`restrictions` are
 * npc-summon-parse.mjs's reviewed tables, passed in so this file stays free
 * of parser imports. (The compendium index carries no offense/reach data,
 * so level is the only ranking signal.)
 */
export async function summonSpellCreatures(api, params, { spellTable, restrictions }) {
  const spell = spellTable[params.spellSlug];
  if (!spell) return [];
  const restrictionTrait = params.restriction ? restrictions[params.restriction]?.trait : null;
  if (params.restriction && !restrictionTrait) return [];
  const found = await api.findCreatures({
    traits: spell.traitAny ?? [spell.trait],
    ...(restrictionTrait ? { requireTrait: restrictionTrait } : {}),
    maxLevel: params.maxLevel,
    rarity: "common",
  });
  return found
    .filter((e) => e.level <= params.maxLevel)
    .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name))
    .slice(0, SUMMON_SPELL_CHOICE_CAP)
    .map((e) => ({ pack: e.pack, id: e.id, name: e.name, level: e.level }));
}
