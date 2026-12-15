/**
 * #979: pure item-durability arithmetic over plain snapshots -- no Foundry
 * API surface in itemDamage/itemBreak. PF2e semantics (pf2e.mjs
 * `isBroken`/`isDestroyed`): an item is broken when `hp.value <=
 * hp.brokenThreshold` (and not destroyed) and destroyed at 0 HP.
 *
 * Snapshot shape: `{ hp, max, hardness, brokenThreshold, broken, destroyed }`.
 * Result shape: `{ dealt, newHp, nowBroken, nowDestroyed, wasBroken }`.
 */

import { weaponBackfill } from "./weapon-material.mjs";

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
  if (!hp || !Number.isFinite(hp.value) || !Number.isFinite(hp.max)) return null;
  if (hp.max <= 0) {
    // #2829: a pack weapon is 0/0. A metal one gets its GM Core use-time stats;
    // `backfill` tells the applier to persist max/hardness with the first damage.
    const fill = weaponBackfill(liveItem);
    if (!fill) return null;
    return {
      live: liveItem,
      hp: fill.max,
      max: fill.max,
      hardness: fill.hardness,
      brokenThreshold: fill.brokenThreshold,
      broken: false,
      destroyed: false,
      backfill: { max: fill.max, hardness: fill.hardness },
    };
  }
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

const ROLE_ORDER = { armor: 0, shield: 1, weapon: 2, other: 3 };
const PHYSICAL_TYPES = new Set(["equipment", "weapon", "armor", "shield"]);

/** #1051: every item the actor is wearing or holding that has readable HP,
 * as `{ role, snapshot }` candidates (role: armor | shield | weapon | other).
 * Items merely carried/stowed (backpack) are not attended and never listed.
 * A broken or destroyed item is still listed (the applier reports it). */
export function resolveEquipmentTargets(actor) {
  if (!actor) return [];
  const out = [];
  const seen = new Set();
  const add = (role, live) => {
    if (!live || seen.has(live)) return;
    const snapshot = snapshotItem(live);
    if (!snapshot) return;
    seen.add(live);
    out.push({ role, snapshot });
  };
  add("armor", actor.wornArmor);
  add("shield", actor.heldShield);
  const items = [...(actor.items ?? [])];
  const attended = (i) => {
    const carry = i?.system?.equipped?.carryType;
    return carry === "worn" || carry === "held";
  };
  for (const i of items) if (i?.type === "weapon" && i.system?.equipped?.carryType === "held") add("weapon", i);
  for (const i of items) if (PHYSICAL_TYPES.has(i?.type) && attended(i)) add("other", i);
  return out;
}

/** #1051: pick one candidate. `targeting`: "metalItem" (metal only, priority
 * armor > shield > weapon > other), "armor" (the armor candidate only) or
 * "weapon" (best held weapon, metal-agnostic). Ties inside a role: highest
 * max HP, then name ascending. `isMetal` is injected (no imports here). */
export function chooseEquipmentTarget(candidates, { targeting = "metalItem", isMetal = () => false } = {}) {
  let pool = (candidates ?? []).filter(Boolean);
  if (targeting === "armor") pool = pool.filter((c) => c.role === "armor");
  else if (targeting === "weapon") pool = pool.filter((c) => c.role === "weapon");
  else pool = pool.filter((c) => isMetal(c.snapshot?.live));
  pool.sort(
    (a, b) =>
      (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) ||
      (b.snapshot.max ?? 0) - (a.snapshot.max ?? 0) ||
      String(a.snapshot.live?.name ?? "").localeCompare(String(b.snapshot.live?.name ?? "")),
  );
  return pool[0] ?? null;
}

/** #1051: the metal items on loot-type actors (corpse/loot tokens) as
 * unattended candidates `{ role: "other", snapshot, unattended: true }`,
 * ordered by max HP desc then name asc. Items without readable HP and
 * non-metal items are dropped. */
export function unattendedCandidates(lootActors, { isMetal = () => false } = {}) {
  const out = [];
  for (const actor of lootActors ?? []) {
    for (const live of Array.from(actor?.items ?? [])) {
      if (!PHYSICAL_TYPES.has(live?.type) || !isMetal(live)) continue;
      const snapshot = snapshotItem(live);
      if (snapshot) out.push({ role: "other", snapshot, unattended: true });
    }
  }
  return out.sort(
    (a, b) => b.snapshot.max - a.snapshot.max || String(a.snapshot.live.name ?? "").localeCompare(String(b.snapshot.live.name ?? "")),
  );
}
