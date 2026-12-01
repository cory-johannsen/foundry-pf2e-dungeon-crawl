/**
 * #979: pure item-durability arithmetic over plain snapshots -- no Foundry
 * API surface in itemDamage/itemBreak. PF2e semantics (pf2e.mjs
 * `isBroken`/`isDestroyed`): an item is broken when `hp.value <=
 * hp.brokenThreshold` (and not destroyed) and destroyed at 0 HP.
 *
 * Snapshot shape: `{ hp, max, hardness, brokenThreshold, broken, destroyed }`.
 * Result shape: `{ dealt, newHp, nowBroken, nowDestroyed, wasBroken }`.
 */

function effectiveHardness(hardness, bypassHardness, hardnessReduction) {
  if (bypassHardness === true) return 0;
  const base = Math.max(0, hardness - hardnessReduction);
  if (typeof bypassHardness === "string" && bypassHardness.startsWith("upTo:")) {
    // "Bypassing any Hardness lower than N, like adamantine": the item's
    // Hardness reduces the damage only by the part above N.
    const limit = Number(bypassHardness.slice(5));
    return Math.max(0, base - limit);
  }
  return base;
}

/** Damage to an item, reduced by its (possibly aura-reduced) Hardness. */
export function itemDamage(item, { amount, bypassHardness = false, hardnessReduction = 0 }) {
  const hardness = effectiveHardness(item.hardness, bypassHardness, hardnessReduction);
  const dealt = Math.max(0, amount - hardness);
  const newHp = Math.max(0, item.hp - dealt);
  const wasBroken = item.broken === true;
  return {
    dealt,
    newHp,
    nowBroken: !wasBroken && newHp > 0 && newHp <= item.brokenThreshold,
    nowDestroyed: !item.destroyed && newHp === 0,
    wasBroken,
  };
}

/** "This Strike doesn't further damage armor that's already broken" -- an
 * already broken (or destroyed) item is returned unchanged. `maxHardness`
 * omitted means no Hardness limit. */
export function itemBreak(item, { maxHardness = Infinity } = {}) {
  const unchanged = { dealt: 0, newHp: item.hp, nowBroken: false, nowDestroyed: false, wasBroken: item.broken === true || item.destroyed === true };
  if (item.broken || item.destroyed) return unchanged;
  if (item.hardness > maxHardness) return unchanged;
  const newHp = Math.min(item.hp, item.brokenThreshold);
  return { dealt: item.hp - newHp, newHp, nowBroken: true, nowDestroyed: false, wasBroken: false };
}

/** A plain snapshot of a LIVE item (post data-preparation: a compendium
 * source item carries placeholder hp/hardness of 0). Null when the item has
 * no readable HP. */
export function snapshotItem(liveItem) {
  if (!liveItem) return null;
  const hp = liveItem.system?.hp;
  if (!hp || !Number.isFinite(hp.value) || !Number.isFinite(hp.max) || hp.max <= 0) return null;
  return {
    live: liveItem,
    hp: hp.value,
    max: hp.max,
    hardness: Number(liveItem.system?.hardness ?? 0) || 0,
    brokenThreshold: hp.brokenThreshold ?? Math.floor(hp.max / 2),
    broken: liveItem.isBroken === true,
    destroyed: liveItem.isDestroyed === true,
  };
}

/** The actor's LIVE worn armor and held shield. The shield is included only
 * when raised (Destructive Strike's "if the target has a shield raised"),
 * unless `anyShield` is set. */
export function resolveEquipmentTarget(actor, { anyShield = false } = {}) {
  const shield = actor?.heldShield;
  return {
    armor: snapshotItem(actor?.wornArmor),
    shield: shield && (anyShield || shield.isRaised) ? snapshotItem(shield) : null,
  };
}
