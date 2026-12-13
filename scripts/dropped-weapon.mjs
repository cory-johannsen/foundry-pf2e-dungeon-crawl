/**
 * #2277: the loot token a dropped firearm becomes (Ostentatious Reload, ostentatious-reload.mjs) and what picks it up again.
 *
 * "You drop one of the required firearms and a round of ammunition on the ground in your space." The module has no item on the
 * battlefield, so a dropped firearm is one PF2e `loot` actor holding the weapon (and the round), with one token in the dropper's
 * space showing the weapon's own image: the loot-prop pattern of room-feature-tokens.mjs and npc-ambush.mjs (`type: "loot"`,
 * `img`, `prototypeToken.texture`, module flags). Players can loot it from the sheet (ownership 3); the AI picks it up with
 * the `pickUpDroppedWeapon` Interact (Task 3 of the plan, at the end of this file).
 *
 * Never imports dungeon-combat.mjs (#2388). The first half is pure over plain weapon and token snapshots; the Foundry-touching
 * half (dropWeaponsAt) never throws, rolls back what it created on a failure and says so in its notes.
 */
import { ammoLoaded, findReloadAmmo, hasEmptyChamber, loadedRounds, wieldedWeapons } from "./firearm-state.mjs";
import { withActorFolder } from "./module-actor-folder.mjs";
import { createSceneTokens } from "./scene-level.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
/** The flag on the dropped-weapon TOKEN (`true`) and, as an object `{ ownerActorId, weaponId, weaponSlug }`, on its loot actor. */
export const DROPPED_WEAPON_FLAG = "droppedWeapon";
const TAG = `${MODULE_ID} | #2277:`;
const FALLBACK_IMG = "icons/svg/item-bag.svg";

// ---- the plan (pure) ----

const EMPTY_PLAN = Object.freeze({ reload: [], drop: [] });

/**
 * What a degree does with the two wielded firearms `pair`: `{ reload: [weaponId], drop: [{ weaponId, rounds }] }`.
 *  - critical success: every firearm that `canReload` (default: has an empty chamber), up to two;
 *  - success: one such firearm, the one with the fewest rounds loaded, then the first;
 *  - failure: drops ONE firearm, the one with a round in it (so the drop costs something), else the first, and one round;
 *  - critical failure: drops both firearms and a round for each (two rounds).
 */
export function dropPlan(degree, pair, { canReload = hasEmptyChamber } = {}) {
  if (!Array.isArray(pair) || pair.length !== 2) return EMPTY_PLAN;
  if (degree === "criticalSuccess") return { reload: pair.filter((w) => canReload(w)).map((w) => w.id), drop: [] };
  if (degree === "success") {
    const fewest = pair.filter((w) => canReload(w)).sort((a, b) => loadedRounds(a) - loadedRounds(b))[0];
    return { reload: fewest ? [fewest.id] : [], drop: [] };
  }
  if (degree === "failure") {
    const loaded = pair.find((w) => ammoLoaded(w)) ?? pair[0];
    return { reload: [], drop: [{ weaponId: loaded.id, rounds: 1 }] };
  }
  if (degree === "criticalFailure") return { reload: [], drop: pair.map((w) => ({ weaponId: w.id, rounds: 1 })) };
  return EMPTY_PLAN;
}

// ---- the loot actor and its token (pure) ----

const slugOf = (weapon) => weapon?.slug ?? weapon?.system?.slug ?? null;

/** The data of the loot actor a dropped firearm is moved onto: the weapon's own image, players owning it, flagged with its origin. */
export function buildDroppedWeaponActorData(weapon, { ownerActorId = null } = {}) {
  const img = weapon?.img || FALLBACK_IMG;
  return {
    name: `${weapon?.name ?? "Weapon"} (dropped)`,
    type: "loot",
    img,
    ownership: { default: 3 },
    prototypeToken: { name: weapon?.name ?? "Weapon", texture: { src: img }, disposition: 0, width: 1, height: 1, actorLink: true },
    flags: { [MODULE_ID]: { [DROPPED_WEAPON_FLAG]: { ownerActorId, weaponId: weapon?.id ?? null, weaponSlug: slugOf(weapon) } } },
  };
}

/**
 * The token source for the dropped weapon at `position` `{ x, y, elevation, level }` (the dropper's own): linked to the loot actor,
 * neutral, one square, the weapon's image, and the token flag (token documents do not inherit actor flags).
 */
export function droppedTokenSource(actorId, weapon, position = {}) {
  const img = weapon?.img || FALLBACK_IMG;
  return {
    name: `${weapon?.name ?? "Weapon"} (dropped)`,
    actorId,
    actorLink: true,
    x: position.x ?? 0,
    y: position.y ?? 0,
    elevation: position.elevation ?? 0,
    ...(position.level ? { level: position.level } : {}),
    width: 1,
    height: 1,
    disposition: 0,
    texture: { src: img },
    flags: { [MODULE_ID]: { [DROPPED_WEAPON_FLAG]: true } },
  };
}

/** True for a token carrying the dropped-weapon token flag (`true`; the actor's object flag does not count). */
export function isDroppedWeaponToken(token) {
  const flag = token?.flags?.[MODULE_ID]?.[DROPPED_WEAPON_FLAG] ?? token?.getFlag?.(MODULE_ID, DROPPED_WEAPON_FLAG);
  return flag === true;
}

// ---- the drop ----

const positionOf = (token) => ({ x: token?.x, y: token?.y, elevation: token?.elevation, level: token?.level ?? token?._source?.level });

/** A weapon's item source for the loot actor: no id, carried (worn) with no hands, out of any container. Its loaded rounds ride in `system.subitems`. */
function weaponSource(weapon) {
  const source = weapon.toObject();
  delete source._id;
  source.system = { ...source.system, containerId: null, equipped: { ...source.system?.equipped, carryType: "worn", handsHeld: 0 } };
  return source;
}

/** `take` rounds of `ammo` as an item source for the loot actor. */
function roundSource(ammo, take) {
  const source = ammo.toObject();
  delete source._id;
  source.system = { ...source.system, quantity: take, containerId: null };
  return source;
}

/**
 * Drops each of `drops` (`[{ weaponId, rounds }]`) from `combatant` onto the ground in its space: one loot actor and one token
 * per weapon, never more. Order: create the loot actor, create the token, move the weapon and the rounds onto the actor, and
 * only then take them off the dropper (the round first, so the weapon's removal is the last step). A failure at any step
 * rolls back what that drop created and restores what it took, logs, and says "could not drop it; resolve by hand" in the notes
 * (the other drops are unaffected). Never throws. `{ dropped: [{ weaponId, weaponName, actorId, tokenId, rounds }], notes: [string] }`.
 */
export async function dropWeaponsAt(combat, combatant, drops) {
  const dropped = [];
  const notes = [];
  const actor = combatant?.actor;
  for (const drop of drops ?? []) {
    let weapon = null;
    try {
      weapon = wieldedWeapons(actor).find((w) => w.id === drop.weaponId) ?? null;
      if (!weapon) continue;
      const result = await dropOne(combat, combatant, weapon, drop.rounds ?? 0, notes);
      if (result) dropped.push(result);
    } catch (err) {
      console.error(`${TAG} dropping the ${weapon?.name ?? drop?.weaponId} failed:`, err?.message ?? err);
      notes.push(`${weapon?.name ?? "The weapon"}: could not drop it; resolve by hand.`);
    }
  }
  return { dropped, notes };
}

async function dropOne(combat, combatant, weapon, rounds, notes) {
  const actor = combatant.actor;
  const scene = combat.scene;
  const ammo = rounds > 0 ? findReloadAmmo(actor, weapon) : null;
  const take = ammo ? Math.min(rounds, Number(ammo.quantity) || 0) : 0;
  if (rounds > 0 && take < rounds) notes.push(`${weapon.name}: ${take ? `only ${take} of ${rounds} rounds` : "no round of ammunition"} in the pack to drop.`);
  const undo = [];
  try {
    const [lootActor] = await globalThis.Actor.createDocuments([await withActorFolder(buildDroppedWeaponActorData(weapon, { ownerActorId: actor.id }))]);
    if (!lootActor) throw new Error("the loot actor was not created");
    undo.push(() => globalThis.Actor.deleteDocuments([lootActor.id]));
    const [token] = await createSceneTokens(scene, [droppedTokenSource(lootActor.id, weapon, positionOf(combatant.token))]);
    if (!token) throw new Error("the token was not created");
    undo.push(() => scene.deleteEmbeddedDocuments("Token", [token.id]));
    await lootActor.createEmbeddedDocuments("Item", [weaponSource(weapon), ...(take ? [roundSource(ammo, take)] : [])]);
    if (take) {
      const before = Number(ammo.quantity);
      if (before > take) {
        await ammo.update({ "system.quantity": before - take });
        undo.push(() => ammo.update({ "system.quantity": before }));
      } else {
        const source = ammo.toObject();
        await actor.deleteEmbeddedDocuments("Item", [ammo.id]);
        undo.push(() => actor.createEmbeddedDocuments("Item", [source], { keepId: true }));
      }
    }
    await actor.deleteEmbeddedDocuments("Item", [weapon.id]);
    return { weaponId: weapon.id, weaponName: weapon.name, actorId: lootActor.id, tokenId: token.id, rounds: take };
  } catch (err) {
    console.error(`${TAG} dropping the ${weapon.name} failed, rolling back:`, err?.message ?? err);
    for (const step of undo.reverse()) {
      try {
        await step();
      } catch (undoErr) {
        console.error(`${TAG} rolling back a step of the drop failed:`, undoErr?.message ?? undoErr);
      }
    }
    notes.push(`${weapon.name}: could not drop it; resolve by hand.`);
    return null;
  }
}
