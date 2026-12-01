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
}) {
  return {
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
  } = opts;
  const record = buildSummonRecord({
    summonerCombatantId,
    summonerActorUuid,
    itemId,
    kind,
    expiresAtWorldTime,
    persistsUntil,
  });
  const created = await api.spawnCreatures([entry], {
    nearActorId,
    disposition,
    place: "beside",
    extraFlags: { [MODULE_ID]: { summon: record } },
  });
  const spawned = created?.[0];
  if (!spawned) return null;
  try {
    const [combatant] = await combat.createEmbeddedDocuments("Combatant", [
      {
        tokenId: spawned.tokenId,
        sceneId: combat.scene?.id,
        // Just below the summoner so the tracker lists it adjacent.
        ...(typeof summonerInitiative === "number" ? { initiative: summonerInitiative - 0.01 } : {}),
        flags: { [MODULE_ID]: { agentControlled: true, minionOf: summonerCombatantId } },
      },
    ]);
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
