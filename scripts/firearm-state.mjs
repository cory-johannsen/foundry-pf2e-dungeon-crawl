/**
 * #1390: firearm and crossbow state for AI characters, read from a LIVE weapon
 * item on the actor. Pure: no Foundry globals, everything arrives on the item.
 *
 * The pf2e 8.7.2 data model (read from the installed system, not guessed):
 *  - `system.ammo` is `{ baseType, builtIn, capacity }` (capacity = the weapon's
 *    chambers: 1, `capacity-N` trait, 2 for double-barrel, 1 for a magazine);
 *    `null` for a weapon that uses no ammunition. There is NO `system.ammo.value`.
 *  - The rounds in the weapon are its `subitems` (ammo items, or a weapon that
 *    `canBeAmmo`) with a `quantity`; a magazine counts while `system.uses.value`
 *    is above 0. A weapon with `reload` "0" that is not `repeating` (bows, thrown
 *    weapons) instead reads its selected ammo through the item's `ammo` getter.
 *  - `system.reload.value` is the reload cost in actions ("0" none, "-" or empty
 *    cannot be reloaded); the system treats a repeating weapon's magazine as 3.
 *  - Held state: `system.equipped.carryType === "held"` plus `handsHeld` (the
 *    item's `handsHeld` getter is 0 unless held).
 *
 * A compendium weapon carries no live ammunition at all, so it is never loaded:
 * unknown state is false (closed world, #992).
 */

import { renderPlain } from "./npc-self-parse.mjs";

const FIREARM_GROUPS = new Set(["firearm", "crossbow"]);

/** The weapon's group is `firearm` or `crossbow`. */
export function isRangedFirearm(weapon) {
  return FIREARM_GROUPS.has(weapon?.system?.group);
}

/** The weapon's chambers (`system.ammo.capacity`); 0 when it has no ammo model. */
export function ammoCapacity(weapon) {
  const capacity = Number(weapon?.system?.ammo?.capacity);
  return Number.isFinite(capacity) && capacity > 0 ? capacity : 0;
}

/** A firearm or crossbow whose loaded state the module tracks: it has an ammo
 * model with chambers and does not carry its own ammunition (`builtIn`). */
export function isLoadable(weapon) {
  const ammo = weapon?.system?.ammo;
  return isRangedFirearm(weapon) && !!ammo && ammo.builtIn !== true && ammoCapacity(weapon) > 0;
}

/** How many rounds one ammo item (a weapon subitem, or the selected ammo) provides. */
function roundsIn(item) {
  if (!item) return 0;
  const quantity = Number(item.quantity);
  if (!(quantity > 0)) return 0;
  const uses = item.system?.uses;
  const magazine = item.isMagazine ?? Number(uses?.max) > 1;
  if (item.type === "ammo" && magazine) return Number(uses?.value) > 0 ? 1 : 0;
  return quantity;
}

/** The rounds currently in `weapon` (0 when unloaded or unknown). */
export function loadedRounds(weapon) {
  const system = weapon?.system;
  if (!system?.ammo) return 0;
  const repeating = (system.traits?.value ?? []).includes("repeating");
  if (String(system.reload?.value ?? "") === "0" && !repeating) return roundsIn(weapon.ammo);
  let total = 0;
  for (const sub of Array.from(weapon.subitems ?? [])) {
    if (sub?.type === "ammo" || sub?.type === "weapon") total += roundsIn(sub);
  }
  return total;
}

/** At least one round is in the weapon. */
export function ammoLoaded(weapon) {
  return loadedRounds(weapon) > 0;
}

/** Actions to reload one chamber/magazine: the weapon's own `system.reload.value`
 * (`0` is free), 3 for a repeating weapon's magazine; null when it cannot be reloaded. */
export function reloadCost(weapon) {
  const system = weapon?.system;
  if (!system?.ammo) return null;
  if ((system.traits?.value ?? []).includes("repeating")) return 3;
  const raw = system.reload?.value;
  if (raw === null || raw === undefined || raw === "" || raw === "-") return null;
  const cost = Number(raw);
  return Number.isInteger(cost) && cost >= 0 ? cost : null;
}

/** Hands the weapon needs (1 or 2), from its own usage -- a one-handed pistol held in two hands is still one-handed. */
export function handsOf(weapon) {
  return weapon?.system?.usage?.value === "held-in-two-hands" ? 2 : 1;
}

export function handsHeldOf(item) {
  if (typeof item?.handsHeld === "number") return item.handsHeld;
  const equipped = item?.system?.equipped;
  return equipped?.carryType === "held" ? Number(equipped.handsHeld ?? 1) : 0;
}

function actorWeapons(actor) {
  if (Array.isArray(actor?.itemTypes?.weapon)) return actor.itemTypes.weapon;
  return Array.from(actor?.items ?? []).filter((i) => i?.type === "weapon");
}

/** Weapons the actor is wielding: held with at least the hands the weapon needs. */
export function wieldedWeapons(actor) {
  return actorWeapons(actor).filter((w) => handsHeldOf(w) > 0 && handsHeldOf(w) >= handsOf(w));
}

const isMeleeWeapon = (w) => !(w?.isRanged ?? !!w?.system?.range);

/**
 * What the actor holds in the hand(s) other than `weapon`'s: `{ held: [items] }`
 * and `meleeOrEmpty` -- the weapon is held in one hand and nothing else is held,
 * or the one other thing held is a one-handed melee weapon (a shield or a second
 * ranged weapon is not); `meleeWeapon` is that melee weapon, null when the hand is empty.
 */
function otherHandOf(actor, weapon, wielded = wieldedWeapons(actor)) {
  const otherHeld = Array.from(actor?.items ?? []).filter((i) => i?.type !== "weapon" && handsHeldOf(i) > 0);
  const others = [...wielded.filter((o) => o !== weapon), ...otherHeld];
  const only = others.length === 1 ? others[0] : null;
  const meleeWeapon = only?.type === "weapon" && isMeleeWeapon(only) && handsOf(only) === 1 && handsHeldOf(only) === 1 ? only : null;
  const meleeOrEmpty = handsHeldOf(weapon) === 1 && (others.length === 0 || meleeWeapon !== null);
  return { meleeOrEmpty, meleeWeapon };
}

/**
 * The firearm facts `buildFeatureContext` hands the Requirements predicates:
 * `{ wielded: [{ id, slug, group, loaded, hands, handsHeld, rangedFirearm, melee,
 * otherHandMeleeOrEmpty }] }`, one record per wielded weapon.
 */
export function firearmFacts(actor) {
  try {
    const wielded = wieldedWeapons(actor);
    return {
      wielded: wielded.map((w) => ({
        id: w.id,
        slug: w.slug ?? w.system?.slug ?? null,
        group: w.system?.group ?? null,
        loaded: ammoLoaded(w),
        hands: handsOf(w),
        handsHeld: handsHeldOf(w),
        rangedFirearm: isRangedFirearm(w),
        melee: isMeleeWeapon(w),
        otherHandMeleeOrEmpty: otherHandOf(actor, w, wielded).meleeOrEmpty,
      })),
    };
  } catch {
    return { wielded: [] };
  }
}

/**
 * Reloading Strike's setups: each wielded firearm or crossbow held in one hand
 * whose other hand is empty or wields a one-handed melee weapon, as
 * `{ firearm, melee }` (`melee` null for an empty hand, which strikes unarmed).
 */
export function reloadingStrikeSetups(actor) {
  try {
    const wielded = wieldedWeapons(actor);
    return wielded
      .filter((w) => isRangedFirearm(w) && handsOf(w) === 1)
      .flatMap((firearm) => {
        const other = otherHandOf(actor, firearm, wielded);
        return other.meleeOrEmpty ? [{ firearm, melee: other.meleeWeapon }] : [];
      });
  } catch {
    return [];
  }
}

/** The weapon's first range increment in feet (`system.range`, or an NPC thrown Strike's `{ increment }` / `thrown-N` trait, #1402); null for a melee weapon. */
export function rangeIncrementFeet(weapon) {
  const range = weapon?.system?.range;
  // A weapon item stores a bare number; a live NPC thrown Strike (a melee-type item) can carry `{ increment }`.
  const increment = Number(range !== null && typeof range === "object" ? range.increment : range);
  if (Number.isFinite(increment) && increment > 0) return increment;
  // #1402: the pack's NPC thrown attack has `range: null` and names its increment in a `thrown-N` trait.
  for (const trait of weapon?.system?.traits?.value ?? []) {
    const thrown = /^thrown-(\d+)$/.exec(String(trait));
    if (thrown) return Number(thrown[1]);
  }
  return null;
}

/** The weapon's maximum range in feet: a `system.maxRange` it names, else six range increments (PF2e's own rule); null for a melee weapon. */
export function maxRangeFeet(weapon) {
  const named = Number(weapon?.system?.maxRange);
  if (Number.isFinite(named) && named > 0) return named;
  const increment = rangeIncrementFeet(weapon);
  return increment === null ? null : increment * 6;
}

/**
 * The ammunition the actor would load into `weapon`: an ammo item (or a weapon
 * that can be ammunition) the system says is ammo for it (`isAmmoFor`), not
 * stowed, with quantity left and, for a magazine, uses left -- the same filter
 * the system's own reload dialog applies. Null when there is none.
 */
export function findReloadAmmo(actor, weapon) {
  if (!actor || !weapon) return null;
  const pool = [
    ...Array.from(actor.itemTypes?.ammo ?? []),
    ...Array.from(actor.itemTypes?.weapon ?? []).filter((w) => w !== weapon && w.system?.usage?.canBeAmmo === true),
  ];
  return (
    pool.find((item) => {
      if (item === weapon || item?.isAmmoFor?.(weapon) !== true || item.isStowed === true) return false;
      if (!(Number(item.quantity) > 0)) return false;
      const magazine = item.isMagazine ?? Number(item.system?.uses?.max) > 1;
      return !(item.type === "ammo" && magazine && !(Number(item.system?.uses?.value) > 0));
    }) ?? null
  );
}

/** Whether another round can go into `weapon` right now: it is loadable and has an empty chamber. */
export function hasEmptyChamber(weapon) {
  return isLoadable(weapon) && loadedRounds(weapon) < ammoCapacity(weapon);
}

/**
 * slug -> `{ kind, verifiedText: string[], reviewer }`: the Gunslinger feats this module models. Same pin/drift
 * rule as spellstrike.mjs's MAGUS_FEATS: every `verifiedText` string must occur in the item's plain text (links as
 * their labels, whitespace collapsed) or the entry is disabled. Pins checked against pf2e 8.7.2 (feats-srd and
 * actionspf2e).
 */
export const GUNSLINGER_FEATS = new Map([
  [
    "reloading-strike",
    {
      kind: "reloadingStrike",
      verifiedText: [
        "Strike an opponent within reach with your one-handed melee weapon (or, if your other hand is empty, with an unarmed attack), and then Interact to reload.",
        "You don't need a free hand to reload in this way and this reload does not trigger reactions.",
      ],
      reviewer: "#1390 worker, read against pf2e 8.7.2 reloading-strike",
    },
  ],
  [
    "running-reload",
    {
      kind: "runningReload",
      verifiedText: ["You Stride, Step, or Sneak, then Interact to reload."],
      reviewer: "#1390 worker, read against pf2e 8.7.2 running-reload",
    },
  ],
  [
    "phalanx-breaker",
    {
      kind: "phalanxBreaker",
      verifiedText: [
        "Make a ranged Strike with the required weapon against a target within the weapon's first range increment.",
        "The target is pushed directly back 10 feet (20 feet on a critical hit)",
        "the target takes bludgeoning damage equal to half your level.",
      ],
      reviewer: "#1390 worker, read against pf2e 8.7.2 phalanx-breaker",
    },
  ],
  [
    "warning-shot",
    {
      kind: "warningShot",
      verifiedText: [
        "using the firearm's maximum range rather than the usual range of 30 feet.",
        "This check doesn't take the \u20134 circumstance penalty if the target doesn't share a language with you.",
      ],
      reviewer: "#1390 worker, read against pf2e 8.7.2 warning-shot",
    },
  ],
]);

/** Entries already warned about, so a rejected or drifted entry logs once. */
const warned = new WeakMap();

function warnOnce(entry, key, message) {
  const seen = warned.get(entry) ?? new Set();
  if (seen.has(key)) return;
  seen.add(key);
  warned.set(entry, seen);
  console.warn(message);
}

const normalize = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** The table entry for `item` (by its slug), or null: unknown items, an entry with no pinned `verifiedText`
 * (rejected, warned once) and an entry whose pinned text drifted from the item's own (disabled, warned once). */
export function findGunslingerFeat(item, table = GUNSLINGER_FEATS) {
  if (!item?.slug) return null;
  const entry = table.get(item.slug);
  if (!entry) return null;
  const pins = entry.verifiedText;
  if (!Array.isArray(pins) || !pins.length || pins.some((t) => typeof t !== "string" || !normalize(t))) {
    warnOnce(entry, "unpinned", `#1390: rejecting the Gunslinger feat ${item.slug}: it has no verifiedText pinning it to the item's compendium text`);
    return null;
  }
  const text = normalize(renderPlain(item.system?.description?.value ?? ""));
  const missing = pins.find((t) => !text.includes(normalize(t)));
  if (missing !== undefined) {
    warnOnce(entry, "drift", `#1390: the Gunslinger feat ${item.slug} is disabled: the item's text drifted from its verifiedText (${JSON.stringify(normalize(missing).slice(0, 60))})`);
    return null;
  }
  return entry;
}

/** The golden-file rows for the table, sorted by slug. */
export function gunslingerAuditRows(table = GUNSLINGER_FEATS) {
  return [...table.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, entry]) => ({
      slug,
      kind: entry.kind,
      reviewer: entry.reviewer ?? null,
      verifiedTextCount: (entry.verifiedText ?? []).length,
    }));
}
