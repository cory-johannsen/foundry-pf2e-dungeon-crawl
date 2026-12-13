/**
 * #2744: an NPC's stat-block firearm (the Rocketeer's Slide Pistol).
 *
 * A pack NPC's weapon carries no loaded rounds: its ammunition is a loose `ammo` item in the inventory (Rounds (Slide Pistol) x20)
 * and the weapon has no `subitems`, which is where the module (firearm-state.mjs `loadedRounds`) and the system keep a loaded round.
 * So the module read the stock Rocketeer's pistol as never loaded and never offered its Rocketing Strafe pistol option (#2317).
 *
 * The model, as a stat block is written: the pistol starts the encounter loaded to its capacity (the prepared `system.ammo.capacity`:
 * pf2e reads the `capacity-5` trait, ~53295, though the pack source says 1). Each shot spends one loaded round, kept as a count in the
 * actor flag `statBlockRounds` (`{ [weaponId]: n }`, unset = full). Reload (an Interact, the weapon's own `reload` cost) loads one
 * round and takes it off the matching ammo item's stack, so the stack is spent only on a reload. A weapon that carries real
 * `subitems` is in the system's own model and is untouched here (firearm-state.mjs).
 *
 * Leaf layer: imports firearm-state.mjs only.
 */
import { ammoCapacity, findReloadAmmo, firearmFunctional, isLoadable, loadedRounds, reloadCost } from "./firearm-state.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const STAT_BLOCK_ROUNDS_FLAG = "statBlockRounds";

const weaponsOf = (actor) => (Array.isArray(actor?.itemTypes?.weapon) ? actor.itemTypes.weapon : Array.from(actor?.items ?? []).filter((i) => i?.type === "weapon"));

/**
 * Whether `weapon` is `actor`'s stat-block firearm: an NPC's loadable firearm with no loaded `subitems` and an ammo item in the
 * inventory that fits it (`isAmmoFor`, the system's own match; stack quantity not needed: the stat block is written loaded).
 */
export function isStatBlockFirearm(actor, weapon) {
  if (actor?.type !== "npc" || !isLoadable(weapon)) return false;
  if (Array.from(weapon.subitems ?? []).length > 0) return false;
  const pool = [...Array.from(actor.itemTypes?.ammo ?? []), ...Array.from(actor.items ?? []).filter((i) => i?.type === "ammo")];
  return pool.some((a) => a?.isAmmoFor?.(weapon) === true);
}

/** The rounds a stat-block firearm holds now (flag, else its capacity, clamped to 0..capacity); null when it is not one. */
export function statBlockRounds(actor, weapon) {
  if (!isStatBlockFirearm(actor, weapon)) return null;
  const capacity = ammoCapacity(weapon);
  const stored = Number(actor.getFlag?.(MODULE_ID, STAT_BLOCK_ROUNDS_FLAG)?.[weapon.id]);
  return Number.isFinite(stored) ? Math.max(0, Math.min(capacity, Math.floor(stored))) : capacity;
}

/** The loaded rounds of `weapon` in whichever model it is in. */
export function roundsLoaded(actor, weapon) {
  return statBlockRounds(actor, weapon) ?? loadedRounds(weapon);
}

async function writeRounds(actor, weapon, n) {
  await actor.setFlag(MODULE_ID, STAT_BLOCK_ROUNDS_FLAG, { [weapon.id]: n });
}

/** Spends one loaded round of a stat-block firearm; true when one was spent. Never throws. */
export async function spendStatBlockRound(actor, weapon) {
  try {
    const rounds = statBlockRounds(actor, weapon);
    if (rounds === null || rounds < 1) return false;
    await writeRounds(actor, weapon, rounds - 1);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2744: could not spend a stat-block round:`, err?.message ?? err);
    return false;
  }
}

/** Whether `weapon` can take one more round now: a working stat-block firearm below capacity with ammo in the inventory and a reload of 1+ actions. */
export function canReloadStatBlock(actor, weapon) {
  const rounds = statBlockRounds(actor, weapon);
  const cost = reloadCost(weapon);
  return rounds !== null && rounds < ammoCapacity(weapon) && firearmFunctional(weapon) && weapon.isBroken !== true && cost !== null && cost >= 1 && !!findReloadAmmo(actor, weapon);
}

/** Reloads one round: the ammo item loses one from its stack and the weapon gains one loaded round. True when it happened. Never throws. */
export async function reloadStatBlock(actor, weapon) {
  try {
    if (!canReloadStatBlock(actor, weapon)) return false;
    const ammo = findReloadAmmo(actor, weapon);
    const rounds = statBlockRounds(actor, weapon);
    await ammo.update({ "system.quantity": Number(ammo.quantity) - 1 });
    await writeRounds(actor, weapon, rounds + 1);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2744: could not reload a stat-block firearm:`, err?.message ?? err);
    return false;
  }
}

/** The Reload vocabulary entries (computeReloadVocabularyEntries' shape) for an NPC's stat-block firearms that have room and ammunition. */
export function statBlockReloadEntries(actor, actionsRemaining) {
  const used = new Set();
  const entries = [];
  for (const weapon of weaponsOf(actor)) {
    if (!canReloadStatBlock(actor, weapon)) continue;
    const cost = reloadCost(weapon);
    if (cost > actionsRemaining) continue;
    const base = `reload:${weapon.slug ?? weapon.system?.slug ?? weapon.id}`;
    const slug = used.has(base) ? `${base}:${weapon.id}` : base;
    used.add(slug);
    entries.push({
      kind: "reload", itemId: weapon.id, weaponId: weapon.id, slug, baseSlug: "reload",
      name: `Reload ${weapon.name}`, cost, targetId: null,
      summary: `Reload (${cost} ${cost === 1 ? "action" : "actions"}, manipulate): load a round into your ${weapon.name} so it can be fired`,
    });
  }
  return entries;
}

/** The actor's stat-block firearm with `weaponId`, or null. */
export function statBlockWeaponById(actor, weaponId) {
  return weaponsOf(actor).find((w) => w.id === weaponId && isStatBlockFirearm(actor, w)) ?? null;
}
