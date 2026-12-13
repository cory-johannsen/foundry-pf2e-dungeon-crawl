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
 * round and takes it off the matching ammo item's stack, so the stack is spent only on a reload.
 *
 * Two models, told apart ONCE and recorded: the first time the module sees an NPC's loadable firearm (`initNpcFirearms`, at the top of
 * its agent turn) the flag entry is set from live data: a weapon that already carries `subitems` is in the system's own model and is
 * recorded `"real"` (its rounds are its subitems from then on, however many are spent, so it can never read as a fresh full pistol);
 * a weapon with no subitems and a fitting ammo item is a genuine stat-block pistol and is recorded as a count (its capacity).
 * The entry is authoritative afterwards. Reload on a `"real"` weapon loads a real round (`attach`), never the stat-block capacity.
 *
 * Leaf layer: imports firearm-state.mjs only.
 */
import { ammoCapacity, findReloadAmmo, firearmFunctional, hasEmptyChamber, isLoadable, loadedRounds, reloadCost } from "./firearm-state.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const STAT_BLOCK_ROUNDS_FLAG = "statBlockRounds";

const weaponsOf = (actor) => (Array.isArray(actor?.itemTypes?.weapon) ? actor.itemTypes.weapon : Array.from(actor?.items ?? []).filter((i) => i?.type === "weapon"));

/**
 * Whether `weapon` is `actor`'s stat-block firearm: an NPC's loadable firearm with no loaded `subitems` and an ammo item in the
 * inventory that fits it (`isAmmoFor`, the system's own match; stack quantity not needed: the stat block is written loaded).
 */
export function isStatBlockFirearm(actor, weapon) {
  if (actor?.type !== "npc" || !isLoadable(weapon)) return false;
  if (recordOf(actor, weapon) === REAL) return false; // recorded: the system's own model, whatever its subitems are now
  if (Array.from(weapon.subitems ?? []).length > 0) return false;
  const pool = [...Array.from(actor.itemTypes?.ammo ?? []), ...Array.from(actor.items ?? []).filter((i) => i?.type === "ammo")];
  return pool.some((a) => a?.isAmmoFor?.(weapon) === true);
}

/** The recorded model of `weapon`: `"real"`, a number of stat-block rounds, or undefined (not yet seen). */
const REAL = "real";
const recordOf = (actor, weapon) => actor?.getFlag?.(MODULE_ID, STAT_BLOCK_ROUNDS_FLAG)?.[weapon?.id];

/** The rounds a stat-block firearm holds now (flag, else its capacity, clamped to 0..capacity); null when it is not one. */
export function statBlockRounds(actor, weapon) {
  if (!isStatBlockFirearm(actor, weapon)) return null;
  const capacity = ammoCapacity(weapon);
  const stored = Number(recordOf(actor, weapon));
  return Number.isFinite(stored) ? Math.max(0, Math.min(capacity, Math.floor(stored))) : capacity;
}

/**
 * Records which model each of an NPC's loadable firearms is in, the first time it is seen (see the header). Idempotent: an entry
 * that exists is never rewritten. Never throws.
 */
export async function initNpcFirearms(actor) {
  try {
    if (actor?.type !== "npc" || typeof actor.setFlag !== "function") return;
    const record = {};
    for (const weapon of weaponsOf(actor)) {
      if (!isLoadable(weapon) || recordOf(actor, weapon) !== undefined) continue;
      if (Array.from(weapon.subitems ?? []).length > 0) record[weapon.id] = REAL;
      else if (isStatBlockFirearm(actor, weapon)) record[weapon.id] = ammoCapacity(weapon);
    }
    if (Object.keys(record).length) await actor.setFlag(MODULE_ID, STAT_BLOCK_ROUNDS_FLAG, record);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2744: could not record the NPC firearm model:`, err?.message ?? err);
  }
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

/**
 * Whether an NPC's `weapon` can take one more round now: a working loadable firearm below capacity (the module's count for a stat-block
 * pistol, the system's own subitems for a recorded-real one) with ammo in the inventory and a reload of 1+ actions.
 */
export function canReloadNpcFirearm(actor, weapon) {
  if (actor?.type !== "npc" || !isLoadable(weapon)) return false;
  const rounds = statBlockRounds(actor, weapon);
  const cost = reloadCost(weapon);
  const room = rounds !== null ? rounds < ammoCapacity(weapon) : recordOf(actor, weapon) === REAL && hasEmptyChamber(weapon);
  return room && firearmFunctional(weapon) && weapon.isBroken !== true && cost !== null && cost >= 1 && !!findReloadAmmo(actor, weapon);
}

/**
 * Reloads one round. A stat-block pistol: the ammo item loses one from its stack and the module's count rises. A recorded-real
 * weapon: the round goes in through the weapon's own `attach` (as a character's Reload does). True when it happened. Never throws.
 */
export async function reloadNpcFirearm(actor, weapon) {
  try {
    if (!canReloadNpcFirearm(actor, weapon)) return false;
    const ammo = findReloadAmmo(actor, weapon);
    const rounds = statBlockRounds(actor, weapon);
    if (rounds === null) {
      await weapon.attach(ammo, { quantity: 1, stack: true });
      return true;
    }
    await ammo.update({ "system.quantity": Number(ammo.quantity) - 1 });
    await writeRounds(actor, weapon, rounds + 1);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2744: could not reload a stat-block firearm:`, err?.message ?? err);
    return false;
  }
}

/** The Reload vocabulary entries (computeReloadVocabularyEntries' shape) for an NPC's firearms that have room and ammunition. */
export function npcReloadEntries(actor, actionsRemaining) {
  const used = new Set();
  const entries = [];
  for (const weapon of weaponsOf(actor)) {
    if (!canReloadNpcFirearm(actor, weapon)) continue;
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

/** The NPC's reloadable firearm with `weaponId` (either model), or null. */
export function npcFirearmById(actor, weaponId) {
  return weaponsOf(actor).find((w) => w.id === weaponId && isLoadable(w) && (isStatBlockFirearm(actor, w) || recordOf(actor, w) === REAL)) ?? null;
}
