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

/** #2290: `dice * die` of a weapon's `system.damage` (`die` "d6" or a number), 0 when unreadable. */
function damageScore(weapon) {
  const damage = weapon?.system?.damage;
  const dice = Number(damage?.dice);
  const die = Number(String(damage?.die ?? "").replace(/^d/i, ""));
  return { total: Number.isFinite(dice) && Number.isFinite(die) ? dice * die : 0, die: Number.isFinite(die) ? die : 0 };
}

/** The first of `list` with the highest damage (ties: the higher die, then the earlier). */
function bestByDamage(list) {
  let best = null;
  let bestScore = null;
  for (const w of list) {
    const score = damageScore(w);
    if (!best || score.total > bestScore.total || (score.total === bestScore.total && score.die > bestScore.die)) {
      best = w;
      bestScore = score;
    }
  }
  return best;
}

/**
 * #2290: the weapon Instant Backup draws after `released` (the firearm that just misfired): a different weapon the actor
 * carries (not held, not dropped, not in a container: `system.equipped.carryType` worn, or stowed with no `containerId`),
 * working (not jammed, broken or destroyed) and needing no more hands than `released`. A loaded firearm or crossbow comes
 * first (best by damage), then the best melee weapon. Null when none qualifies.
 */
export function chooseBackupWeapon(actor, released) {
  if (!actor || !released) return null;
  const maxHands = handsOf(released);
  const candidates = actorWeapons(actor).filter((w) => {
    if (!w || w === released || (w.id !== undefined && w.id === released.id)) return false;
    const equipped = w.system?.equipped;
    if (equipped?.carryType !== "worn" && equipped?.carryType !== "stowed") return false;
    if (w.system?.containerId) return false;
    if (isJammed(w) || isFlaggedBroken(w) || w.isBroken === true || w.isDestroyed === true) return false;
    return handsOf(w) <= maxHands;
  });
  const loaded = candidates.filter((w) => isRangedFirearm(w) && ammoLoaded(w));
  if (loaded.length) return bestByDamage(loaded);
  return bestByDamage(candidates.filter((w) => !isRangedFirearm(w) && isMeleeWeapon(w)));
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

/**
 * #1880: the weapon Deflecting Shot's Requirements ("You're wielding a loaded firearm or crossbow") and its trigger
 * ("within the first range increment of your firearm or crossbow") point at: the first wielded, loaded, working firearm
 * or crossbow whose first range increment reaches `distanceFeet`; null when there is none.
 */
export function deflectingShotWeapon(actor, distanceFeet) {
  try {
    return (
      wieldedWeapons(actor).find((w) => {
        const increment = rangeIncrementFeet(w);
        return isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w) && increment !== null && distanceFeet <= increment;
      }) ?? null
    );
  } catch {
    return null;
  }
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
    "nightwave-springing-reload",
    {
      kind: "nightwaveSpringingReload",
      verifiedText: ["You Leap and then Interact to reload, or Interact to reload and then Leap."],
      reviewer: "#1880 worker, read against pf2e 8.7.2 nightwave-springing-reload (the 2-action High/Long Jump variant is out of scope)",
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
  // #1878: Cover Fire -- a firearm or crossbow Strike after the target decides whether to duck (cover-fire.mjs).
  [
    "cover-fire",
    {
      kind: "coverFire",
      verifiedText: [
        "Make a firearm or crossbow Strike; the target must decide before you roll your attack whether it will duck out of the way.",
        "If the target ducks, it gains a +2 circumstance bonus to AC against your attack, or a +4 circumstance bonus to AC if it has cover.",
        "It also takes a -2 circumstance penalty to ranged attack rolls until the end of its next turn.",
        "If the target chooses not to duck, you gain a +1 circumstance bonus to your attack roll for that Strike.",
      ],
      reviewer: "#1878 planner, read against pf2e 8.7.2 cover-fire",
    },
  ],
  // #1879: the shot-modifier feats. Sniper's Aim and Vital Shot carry their own toggleable RollOption rule elements
  // (`snipers-aim`, `vital-shot`), so the module only switches the option on for the one Strike and pf2e applies the
  // +2, the extra die and the bleed. Siegebreaker and Blast Tackle, cut from the same
  // ticket, are not modelled (#2284; the audit lists them). Called Shot (#2281) is modelled at the end of the table. Penetrating Fire (#2283) is modelled at the end of the table. Smoke Curtain and Alchemical Shot (#2285) are
  // modelled below the misfire feats.
  [
    "snipers-aim",
    {
      kind: "snipersAim",
      verifiedText: [
        "Make a ranged weapon Strike. You gain a +2 circumstance bonus to this Strike's attack roll and ignore the target's concealment.",
      ],
      reviewer: "#1879 planner, read against pf2e 8.7.2 snipers-aim",
    },
  ],
  [
    "vital-shot",
    {
      kind: "vitalShot",
      verifiedText: [
        "Make a ranged Strike. If the target is Off-Guard, the Strike deals an extra die of weapon damage,",
        "persistent bleed damage equal to the amount of precision damage from your One Shot, One Kill.",
      ],
      reviewer: "#1879 planner, read against pf2e 8.7.2 vital-shot",
    },
  ],
  [
    "headshot",
    {
      kind: "headshot",
      verifiedText: [
        "Make a crossbow or firearm Strike. If you've damaged the target within the last minute with the same weapon and you get a critical success on your attack roll,",
        "save against your class DC or die; this is a death and incapacitation effect. A creature that survives is temporarily immune for 1 day.",
        "Creatures with no head (such as dullahans or oozes) are immune to this ability",
      ],
      reviewer: "#1879 planner, read against pf2e 8.7.2 headshot",
    },
  ],
  [
    "twin-shot-knockdown",
    {
      kind: "twinShotKnockdown",
      verifiedText: [
        "Make two Strikes against the same target, one with each of the required weapons. If both Strikes are successful, the target is also knocked Prone.",
      ],
      reviewer: "#1879 planner, read against pf2e 8.7.2 twin-shot-knockdown",
    },
  ],
  // #1877: Pistol Twirl -- a Feint from the required weapon's first range increment, with the Off-Guard widened to
  // melee and ranged attacks (feint-off-guard-effect.mjs, `attacks: "any"`). Ostentatious Reload (#2277), cut from the same
  // ticket, is modelled at the end of the table (ostentatious-reload.mjs). Paired Shots (#2276) is modelled there too
  // (paired-shots.mjs).
  [
    "pistol-twirl",
    {
      kind: "pistolTwirl",
      verifiedText: [
        "You Feint against an opponent within the required weapon's first range increment, rather than an opponent within melee reach.",
        "If you succeed, the foe is Off-Guard against your melee and ranged attacks, rather than only your melee attacks.",
        "On a critical failure, you're off-guard against the target's melee and ranged attacks, rather than only its melee attacks.",
      ],
      reviewer: "#1877 planner, read against pf2e 8.7.2 pistol-twirl",
    },
  ],
  // #1876: the misfire feats. Each is offered only while MISFIRE_RULE is pinned (misfireRulePinned).
  [
    "risky-reload",
    {
      kind: "riskyReload",
      verifiedText: ["Interact to reload a firearm, then make a Strike with that firearm. If the Strike fails, the firearm misfires."],
      reviewer: "#1876 worker, read against pf2e 8.7.2 risky-reload",
    },
  ],
  [
    "final-shot",
    {
      kind: "finalShot",
      verifiedText: [
        "expending three doses of black powder in addition to your normal black powder or ammunition",
        "If you roll a success, the attack is instead a critical success, but if you roll a failure, the weapon misfires.",
        "Regardless of your roll, after the attack you're",
        "until the start of your next turn and",
      ],
      reviewer: "#1876 worker, read against pf2e 8.7.2 final-shot",
    },
  ],
  [
    "scatter-blast",
    {
      kind: "scatterBlast",
      verifiedText: [
        "The firearm's range increment increases by 20 feet and the radius of its scatter increases by 20 feet.",
        "The firearm misfires, but it doesn't cause the other critical failure effects listed below.",
        "It becomes broken, and it deals its normal weapon damage to all creatures in a",
      ],
      reviewer: "#1876 worker, read against pf2e 8.7.2 scatter-blast",
    },
  ],
  // #2285: Smoke Curtain and Alchemical Shot. Each misfires, so each is offered only while MISFIRE_RULE is pinned. Their
  // Requirements (a loaded firearm and black powder; a bomb and a firearm or crossbow) are read from the actor's items by
  // gunslinger-shot-feats.mjs, not by the closed-set parser, and are pinned here too.
  [
    "smoke-curtain",
    {
      kind: "smokeCurtain",
      verifiedText: [
        "wielding a loaded firearm and are wearing or holding a dose of black powder",
        "You make a Strike with your firearm and create a cloud of smoke in a",
        "centered on your location.",
        "Creatures are",
        "while within the smoke, and creatures outside the area are concealed to creatures within the smoke.",
        "The smoke dissipates at the start of your next turn.",
        "If your Strike is a critical failure, your firearm misfires.",
      ],
      reviewer: "#2285 planner, read against pf2e 8.7.2 smoke-curtain",
    },
  ],
  [
    "alchemical-shot",
    {
      kind: "alchemicalShot",
      verifiedText: [
        "You have an alchemical bomb worn or in one hand, and are wielding a firearm or crossbow.",
        "You Interact to retrieve the bomb (if it's not already in your hand) and pour its contents onto your ammunition, consuming the bomb",
        "The Strike deals damage of the same type as the bomb",
        "an additional 1d6 persistent damage of the same type as the bomb",
        "If the Strike is a failure, you take 1d6 damage of the same type as the bomb you used, and the firearm misfires.",
        "The persistent damage increases to 2d6 if the bomb is 11th level or higher, or 3d6 if it's 17th level or higher.",
      ],
      reviewer: "#2285 planner, read against pf2e 8.7.2 alchemical-shot",
    },
  ],
  // #2283: Penetrating Fire. One Strike, one attack roll against two foes' ACs, damage rolled once (penetrating-fire.mjs). The
  // feat text has no misfire, so it is not gated on the owner-pinned misfire rule.
  [
    "penetrating-fire",
    {
      kind: "penetratingFire",
      verifiedText: [
        "You're wielding a loaded firearm or crossbow.",
        "Choose two targets, one of which would give the other lesser cover against your ranged attacks.",
        "Make a single ranged Strike with the required weapon against both targets.",
        "This attack ignores any lesser cover the nearer target provides the other.",
        "Roll damage only once and apply it to each creature you hit.",
        "counts as two attacks for your multiple attack penalty",
      ],
      reviewer: "#2283 planner, read against pf2e 8.7.2 penetrating-fire",
    },
  ],
  // #2276: Paired Shots. Two Strikes, one per weapon, each at the turn's current penalty; both hits' damage is combined once
  // (resistances and weaknesses once, precision once) and the activity counts as two attacks (paired-shots.mjs). The Requirements
  // ("two weapons, each of which can be either a loaded one-handed firearm or loaded one-handed crossbow") are outside the
  // closed-set parser, so the offer checks them (twinShotPair) and the sentence is pinned here too.
  [
    "paired-shots",
    {
      kind: "pairedShots",
      verifiedText: [
        "You're wielding two weapons, each of which can be either a loaded one-handed firearm or loaded one-handed crossbow.",
        "Make two Strikes, one with each of your two ranged weapons, each using your current multiple attack penalty.",
        "Both Strikes must have the same target.",
        "If both attacks hit, combine their damage and then add any applicable effects from both weapons.",
        "You add any precision damage, only once, to the attack of your choice.",
        "Combine the damage from both Strikes and apply resistances and weaknesses only once.",
        "This counts as two attacks when calculating your multiple attack penalty.",
      ],
      reviewer: "#2276 planner, read against pf2e 8.7.2 paired-shots",
    },
  ],
  // #2281: Called Shot. A ranged Strike at a declared body part; a hit that deals damage applies that part's effect (called-shot.mjs).
  // The text has no Requirements sentence, so there is none to pin or to bypass; the pins cover the declaration, the
  // damage gate, every part's effect and its critical-hit addition. The pack effect is not used (two interactive ChoiceSets, no wings).
  [
    "called-shot",
    {
      kind: "calledShot",
      verifiedText: [
        "Declare a part of your foe's anatomy to target and make a ranged weapon Strike.",
        "If you hit and deal damage, the target takes one of the following effects, based on the body part you targeted.",
        "Enfeebled 2 until the end of your next turn",
        "On a critical hit, it's also",
        "Enfeebled 1 for 1 minute",
        "Stupefied 2 until the end of your next turn",
        "Stupefied 1 for 1 minute",
        "status penalty to its Speeds until the end of your next turn",
        "penalty to its Speeds for 1 minute",
        "it immediately falls 20 feet, or 40 feet on a critical hit",
        "it takes no damage from the fall",
      ],
      reviewer: "#2281 planner, read against pf2e 8.7.2 called-shot",
    },
  ],
  // #2284: Siegebreaker (a class action) and Blast Tackle (a level 14 feat), the heavy Gunslinger Strikes (siegebreaker.mjs). The extra
  // dice are the items' own rule elements, switched on around the Strike; the Requirements text parses to a `wielding` predicate nothing can
  // evaluate (shotFeatRequirements bypasses it; siegebreakerWeapons checks it). The pack's Effect: Siegebreaker is not used (a ChoiceSet).
  [
    "siegebreaker",
    {
      kind: "siegebreaker",
      verifiedText: [
        "or Stride, then make a Strike with the required firearm or crossbow against an adjacent target.",
        "This Strike deals an additional 3d8 bludgeoning damage and ignores 10 points of the target's Hardness",
        "you become",
        "Immobilized",
        "a +1 circumstance bonus to AC, or a +2 circumstance bonus if the chosen weapon has the parry trait",
        "Both effects last until the start of your next turn.",
      ],
      limitations: [
        "Leap is not modelled: the move is a Stride.",
        "The Hardness bypass (10 points, or the shield's) only matters against objects and shields, which the module does not resolve: it is a card note.",
        "A force that would move the Gunslinger while Immobilized needs a check against its class DC: a card note.",
      ],
      reviewer: "#2284 planner, read against pf2e 8.7.2 siegebreaker",
    },
  ],
  [
    "blast-tackle",
    {
      kind: "blastTackle",
      verifiedText: [
        "Attempt to",
        "Grapple; if you're wielding your weapon in both hands, you Release one hand to do so.",
        "If your Grapple succeeds, you can immediately Strike the target of the Grapple with the required weapon",
        "This Strike deals an additional 3d6 precision damage.",
      ],
      limitations: [
        "Releasing a hand is a card note (hands are not tracked), and the one-hand reload and Strike while the creature stays Grabbed or Restrained is left out.",
      ],
      reviewer: "#2284 planner, read against pf2e 8.7.2 blast-tackle",
    },
  ],
  // #2277: Ostentatious Reload. A Performance check against an easy DC for the Gunslinger's level; a critical success reloads up
  // to two of the two wielded firearms, a success one, a failure drops one firearm and a round and a critical failure drops both
  // and two rounds, as loot tokens (ostentatious-reload.mjs, dropped-weapon.mjs). Its text has no misfire, so it is not gated on
  // the owner-pinned misfire rule. The Requirements text parses to a "wielding" predicate the generic check cannot read
  // (shotFeatRequirements bypasses it); ostentatiousPair checks it.
  [
    "ostentatious-reload",
    {
      kind: "ostentatiousReload",
      verifiedText: [
        "You're wielding two one-handed firearms.",
        "Make a",
        "check against an easy DC for your level",
        "You Interact to reload up to two firearms you are currently wielding.",
        "You Interact to reload a single firearm you are currently wielding.",
        "You drop one of the required firearms and a round of ammunition on the ground in your space.",
        "You drop both firearms and two rounds on the ground in your space.",
      ],
      reviewer: "#2277 planner, read against pf2e 8.7.2 ostentatious-reload",
    },
  ],
  // #3164: the reload-composition feats modelled as their own kinds (reload-composition-feats.mjs). Covered Reload is not offered: the
  // module has no Hide executor (and none for Take Cover). Clear a Path and Spinning Crush's Requirements parse to a `wielding`
  // predicate nothing can evaluate; the leaf checks them (shotFeatRequirements bypasses the generic check).
  [
    "clear-a-path",
    {
      kind: "clearAPath",
      verifiedText: [
        "You're wielding a two-handed firearm or two-handed crossbow.",
        "You make an Athletics check to",
        "an opponent within your reach using your weapon, then Interact to reload.",
        "you don't need a free hand, and you add the weapon's item bonus on attack rolls (if any) to the Athletics check.",
        "If your last action or activity this round included a ranged Strike with the weapon, use the same multiple attack penalty as the last Strike you attempted with the weapon for the Shove; the Shove still counts toward your multiple attack penalty on further attacks.",
      ],
      reviewer: "#3164 worker, read against pf2e 8.7.2 clear-a-path",
    },
  ],
  [
    "raconteurs-reload",
    {
      kind: "raconteursReload",
      verifiedText: [
        "Interact to reload and then attempt a Deception check to",
        "or an Intimidation check to",
      ],
      reviewer: "#3164 worker, read against pf2e 8.7.2 raconteurs-reload (Demoralize only; no Create a Diversion executor)",
    },
  ],
  [
    "spinning-crush",
    {
      kind: "spinningCrush",
      verifiedText: [
        "You're wielding a loaded firearm or loaded crossbow.",
        "All creatures adjacent to you take",
        "if your firearm has a striking rune,",
        "if it has a greater striking rune, and",
        "if it has a major striking rune. This ability does not apply other effects that increase damage with your firearm Strikes such as weapon specialization.",
        "Creatures affected by this attack must attempt a",
        "save. A creature that fails its save is also pushed 10 feet directly away from you.",
      ],
      reviewer: "#3164 worker, read against pf2e 8.7.2 spinning-crush",
    },
  ],
  // #2251: Trick Shot. A Strike at an object, against an easy DC for the Gunslinger's level; on a success the object (a barrel cover
  // item or an `explosive` Scene Marker Region) explodes in a 20-foot burst (trick-shot.mjs). Dislodge Object has no trackable
  // result and is not offered. The text has no misfire, so the entry is not gated on the owner-pinned misfire rule. The reviewer
  // note records the sha256 prefix of the pack's description (tests compare it with the pack).
  [
    "trick-shot",
    {
      kind: "trickShot",
      verifiedText: [
        "You're wielding a loaded crossbow or firearm.",
        "Make a Strike with your firearm against an AC equal to an easy DC for your level.",
        "On a success, instead of hitting your foe, your attack hits an object behind or to the side of your target",
        "Explosive Barrel",
        "The object explodes in a",
        "creatures in the area take",
        "damage type is chosen by the GM",
      ],
      reviewer: "#2251 planner, read against pf2e 8.7.2 trick-shot (description sha256:e216a38eca02c6)",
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

// ---- #2281: Called Shot ----

/**
 * The part Called Shot declares against a target, by what it does: wings only against a creature that is flying; head against a
 * caster that has a head (not on the headless list, isHeadless); arms against a creature whose best Strike is melee; legs
 * otherwise. The order is the plan's chain (wings, head, arms, legs): a caster whose best Strike is melee still gets head.
 * Pure over plain facts `{ flying, caster, headless, meleeBest }`.
 */
export function scoreCalledShotPart({ flying = false, caster = false, headless = false, meleeBest = false } = {}) {
  if (flying) return "wings";
  if (caster && !headless) return "head";
  if (meleeBest) return "arms";
  return "legs";
}

/** The parts Called Shot may declare against a target with these facts: arms and legs always, head unless it is headless,
 * wings only when it is flying. (Where a creature plainly lacks a part it is not offered; stranger anatomy is the GM's call.) */
export function calledShotParts({ flying = false, headless = false } = {}) {
  return ["arms", ...(headless ? [] : ["head"]), "legs", ...(flying ? ["wings"] : [])];
}

/**
 * #2277: "You're wielding two one-handed firearms": exactly two weapons held, one per hand, each a one-handed firearm (the
 * `firearm` weapon group: a crossbow is not a firearm) that works. Loaded or not, unlike twinShotPair: the feat exists to
 * reload them. Returns `[weaponA, weaponB]` or null.
 */
export function ostentatiousPair(actor) {
  try {
    const held = wieldedWeapons(actor);
    if (held.length !== 2) return null;
    const ok = (w) => w.system?.group === "firearm" && handsOf(w) === 1 && handsHeldOf(w) === 1 && firearmFunctional(w);
    return held.every(ok) ? [held[0], held[1]] : null;
  } catch {
    return null;
  }
}

// ---- #1879: Twin Shot Knockdown ----

/**
 * "You're wielding a loaded crossbow or loaded firearm in each hand": exactly two weapons held, one per hand, each a
 * one-handed crossbow or firearm that is loaded and working. Returns `[weaponA, weaponB]` or null. A pistol held in
 * both hands is one weapon in two hands, and three held weapons are not one per hand.
 */
export function twinShotPair(actor) {
  try {
    const held = wieldedWeapons(actor);
    if (held.length !== 2) return null;
    const ok = (w) => isRangedFirearm(w) && handsOf(w) === 1 && handsHeldOf(w) === 1 && ammoLoaded(w) && firearmFunctional(w);
    return held.every(ok) ? [held[0], held[1]] : null;
  } catch {
    return null;
  }
}

// ---- #1879: Headshot ----

/** "Within the last minute": ten rounds of world time. */
export const HEADSHOT_WINDOW_SECONDS = 60;
/** "A creature that survives is temporarily immune for 1 day." */
export const HEADSHOT_IMMUNITY_SECONDS = 86400;

const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isTime = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * The Gunslinger's record of who it has damaged and with which weapon: `{ [targetId]: { [weaponKey]: worldTime } }`
 * (an actor flag, because the creature event log keeps only two turns and a minute is ten rounds). Returns a NEW
 * memory with the hit written and every entry older than the window dropped; a malformed `memory` is treated as
 * empty and a hit with no target, weapon or time writes nothing. Pure.
 */
export function rememberDamage(memory, { targetId, weaponKey, worldTime } = {}) {
  const out = {};
  if (isRecord(memory)) {
    for (const [target, weapons] of Object.entries(memory)) {
      if (!isRecord(weapons)) continue;
      for (const [weapon, at] of Object.entries(weapons)) {
        if (!isTime(at) || (isTime(worldTime) && worldTime - at > HEADSHOT_WINDOW_SECONDS)) continue;
        (out[target] ??= {})[weapon] = at;
      }
    }
  }
  if (targetId && weaponKey && isTime(worldTime)) (out[targetId] ??= {})[weaponKey] = worldTime;
  return out;
}

/** The actor flag the memory is stored in. */
export const HEADSHOT_MEMORY_FLAG = "headshotMemory";

/** The memory as it is stored: an Array of `{ targetId, weaponKey, at }`. Foundry's `setFlag` MERGES nested objects, so a
 * pruned entry would never leave a stored object; an array is replaced whole. */
export function headshotMemoryToFlag(memory) {
  const out = [];
  if (isRecord(memory)) {
    for (const [targetId, weapons] of Object.entries(memory)) {
      if (!isRecord(weapons)) continue;
      for (const [weaponKey, at] of Object.entries(weapons)) if (isTime(at)) out.push({ targetId, weaponKey, at });
    }
  }
  return out;
}

/** The stored array back as a memory map; anything malformed reads as empty. */
export function headshotMemoryFromFlag(flag) {
  const out = {};
  if (!Array.isArray(flag)) return out;
  for (const e of flag) {
    if (isRecord(e) && typeof e.targetId === "string" && e.targetId && typeof e.weaponKey === "string" && e.weaponKey && isTime(e.at)) (out[e.targetId] ??= {})[e.weaponKey] = e.at;
  }
  return out;
}

/** Whether the Gunslinger damaged `targetId` with `weaponKey` in the last minute of world time (a hit stamped in the future never counts). */
export function damagedWithinMinute(memory, { targetId, weaponKey, worldTime } = {}) {
  if (!targetId || !weaponKey || !isTime(worldTime) || !isRecord(memory) || !isRecord(memory[targetId])) return false;
  const at = memory[targetId][weaponKey];
  return isTime(at) && at <= worldTime && worldTime - at <= HEADSHOT_WINDOW_SECONDS;
}

/**
 * "Creatures with no head (such as dullahans or oozes) are immune to this ability." The module has no marker for a
 * missing head, so this is a small reviewed list (#1879 owner-review point): by trait, or by the actor's name
 * (an NPC actor has no slug of its own). Any other headless creature is offered the feat. A creature with redundant
 * heads (an ettin) is not headless.
 */
export const HEADLESS_CREATURES = Object.freeze([
  Object.freeze({ trait: "ooze", reason: "an ooze has no head" }),
  Object.freeze({ slug: "dullahan", reason: "the dullahan is named in Headshot's own text as having no head" }),
  Object.freeze({ slug: "headless-rustler", reason: "the headless rustler has no head by its name and entry" }),
]);

const nameSlug = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(?:elite|weak)-|-(?:elite|weak)$/g, "");

/** Whether `actor` is on the headless list. Reads both live trait shapes (the `system.traits.value` Array and the `actor.traits` Set). */
export function isHeadless(actor) {
  try {
    const traits = new Set([
      ...(Array.isArray(actor?.system?.traits?.value) ? actor.system.traits.value : []),
      ...Array.from(actor?.traits ?? []),
    ]);
    const slug = nameSlug(actor?.name);
    return HEADLESS_CREATURES.some((entry) => (entry.trait ? traits.has(entry.trait) : slug === entry.slug));
  } catch {
    return false;
  }
}

// ---- #1876: misfires, jams and black powder ----

/**
 * The base misfire rule (Guns & Gears (Remastered) pg. 150, "Misfires"; https://2e.aonprd.com/Rules.aspx?ID=1649),
 * supplied verbatim by the owner on 2026-12-12 because it is not in the pf2e 8.7.2 data. A misfire JAMS the
 * firearm: the attack is an automatic critical failure (retroactively when it comes from an attack) and an
 * Interact must clear the jam before the weapon can be reloaded or fired. Only Scatter Blast's explosion breaks
 * a firearm. `flatCheckDc` is null: the feats' misfires are direct. The DC 5 flat check for a firearm not
 * cleaned since the previous day, and cleaning, are not modelled (the module has no maintenance state).
 */
export const MISFIRE_RULE = Object.freeze({
  pinned: true,
  text:
    "Firearms that are improperly maintained or subjected to unusual strain can misfire. If you attempt to fire a firearm that was fired the previous day or earlier and hasn't been cleaned since then, roll a DC 5 flat check before making your attack roll. If you fail this misfire check, the weapon misfires and jams. The attack is an automatic critical failure, and you must use an Interact action to clear the jam before you can reload the weapon and fire again. Once you have spent at least an hour cleaning a weapon, you don't need to roll for a misfire until the next day unless an effect says otherwise. You can clean multiple firearms during this hour, up to a reasonable limit as determined by the GM (typically no more than five).\n" +
    "Some abilities cause a weapon to misfire as part of their effects. If such a misfire happens as a result of an attack (due to an action that causes a misfire on a failed attack, for example), it retroactively makes the attack a critical failure.",
  reviewer: "owner",
  flatCheckDc: null,
  effect: "jam",
});

const MISFIRE_EFFECTS = new Set(["jam"]);

/** The rule in force: the shipped one, unless a test injects another (the unpinned-rule cases). */
let activeRule = MISFIRE_RULE;
export function setMisfireRule(rule) {
  activeRule = rule ?? MISFIRE_RULE;
}
export const currentMisfireRule = () => activeRule;

/** Problems with a misfire rule: an unpinned rule has none (it is simply off); a pinned rule needs its text, its
 * reviewer and a known effect (`jam`; anything else needs a plan amendment). */
export function validateMisfireRule(rule) {
  const problems = [];
  if (!rule || typeof rule !== "object") return ["the misfire rule is missing"];
  if (rule.pinned !== true) return problems;
  if (typeof rule.text !== "string" || !normalize(rule.text)) problems.push("a pinned misfire rule needs its verbatim text");
  if (typeof rule.reviewer !== "string" || !rule.reviewer.trim()) problems.push("a pinned misfire rule needs a reviewer");
  if (!MISFIRE_EFFECTS.has(rule.effect)) problems.push(`unknown misfire effect ${JSON.stringify(rule.effect)}`);
  return problems;
}

/** Whether the misfire rule is pinned and valid: the three misfire feats are offered only then. */
export function misfireRulePinned(rule = activeRule) {
  return rule?.pinned === true && validateMisfireRule(rule).length === 0;
}

/** What a misfire does: `{ misfired, jammed, autoCriticalFailure, text }`, or null while the rule is not pinned. */
export function misfireOutcome(rule = activeRule) {
  if (!misfireRulePinned(rule)) return null;
  return {
    misfired: true,
    jammed: true,
    autoCriticalFailure: true,
    text: "the firearm misfires and jams: the attack is a critical failure, and an Interact is needed to clear the jam before it can be reloaded or fired",
  };
}

/** The flag (under the module's namespace) a jammed firearm carries. */
export const JAMMED_FLAG = "jammed";

/** Whether `weapon` is jammed by a misfire (read live from the item's module flag). */
export function isJammed(weapon) {
  return weapon?.getFlag?.("pf2e-dungeon-crawl", JAMMED_FLAG) === true || weapon?.flags?.["pf2e-dungeon-crawl"]?.[JAMMED_FLAG] === true;
}

/** #2341: the flag a firearm with no hit points carries once it is Broken. pf2e's own broken state is
 * `hp.value <= hp.brokenThreshold` on an item with hit points, so the compendium Blunderbuss (hp 0/0, hardness 0)
 * can never reach it; this module records the break itself, as it does for Vool's stake pick (`pickBroken`). */
export const FIREARM_BROKEN_FLAG = "firearmBroken";

/** Whether `item` carries the module's broken marker (read live from the item's module flag). */
export function isFlaggedBroken(item) {
  return item?.getFlag?.("pf2e-dungeon-crawl", FIREARM_BROKEN_FLAG) === true || item?.flags?.["pf2e-dungeon-crawl"]?.[FIREARM_BROKEN_FLAG] === true;
}

/** Marks a firearm with no hit points Broken (it cannot be fired or reloaded until repaired). */
export async function markFirearmBroken(item) {
  await item.setFlag("pf2e-dungeon-crawl", FIREARM_BROKEN_FLAG, true);
}

/** Clears the broken marker: the firearm has been repaired. */
export async function clearFirearmBroken(item) {
  await item.unsetFlag("pf2e-dungeon-crawl", FIREARM_BROKEN_FLAG);
}

/** Whether `weapon` can be reloaded or fired at all: not jammed, not broken, not destroyed. */
export function firearmFunctional(weapon) {
  return !!weapon && !isJammed(weapon) && !isFlaggedBroken(weapon) && weapon.isBroken !== true && weapon.isDestroyed !== true;
}

const BLACK_POWDER_SLUG = "black-powder-dose";

/** The actor's black powder dose items (consumables, quantity-stacked). */
export function blackPowderItems(actor) {
  const pool = [...Array.from(actor?.itemTypes?.consumable ?? []), ...Array.from(actor?.items ?? [])];
  const seen = new Set();
  return pool.filter((i) => {
    if ((i?.slug ?? i?.system?.slug) !== BLACK_POWDER_SLUG || seen.has(i)) return false;
    seen.add(i);
    return Number(i.quantity ?? i.system?.quantity) > 0;
  });
}

/** How many black powder doses the actor carries in all. */
export function blackPowderCount(actor) {
  return blackPowderItems(actor).reduce((sum, i) => sum + Number(i.quantity ?? i.system?.quantity), 0);
}

/** Whether `weapon` has the `scatter-N` trait (its N in feet), or null. */
export function scatterFeet(weapon) {
  for (const trait of weapon?.system?.traits?.value ?? []) {
    const m = /^scatter-(\d+)$/.exec(String(trait));
    if (m) return Number(m[1]);
  }
  return null;
}

// ---- #2285: Alchemical Shot's bomb ----

const traitsOf = (item) => Array.from(item?.traits ?? item?.system?.traits?.value ?? []);

/** #2285: an alchemical bomb `item`: a weapon in the bomb group (or with the bomb trait) that is alchemical. `traits` is a
 * Set on a prepared item and `system.traits.value` an Array on both, so both are read. */
export function isAlchemicalBomb(item) {
  if (item?.type !== "weapon") return false;
  const traits = traitsOf(item);
  return (item.system?.group === "bomb" || traits.includes("bomb")) && traits.includes("alchemical");
}

const CARRY_RANK = { held: 0, worn: 1, stowed: 2 };

/**
 * #2285: the alchemical bomb Alchemical Shot consumes ("worn or in one hand"): the first bomb with at least one left,
 * held before worn before stowed. A stowed bomb is accepted (the module does not tell a bandolier from a pack); a dropped
 * one is not carried. Null when there is none.
 */
export function alchemicalBombOf(actor) {
  const pool = Array.isArray(actor?.itemTypes?.weapon) ? actor.itemTypes.weapon : Array.from(actor?.items ?? []);
  const rank = (b) => CARRY_RANK[b.system?.equipped?.carryType ?? b.carryType ?? "worn"];
  return (
    pool
      .filter((i) => isAlchemicalBomb(i) && Number(i.quantity ?? i.system?.quantity) >= 1 && rank(i) !== undefined)
      .sort((a, b) => rank(a) - rank(b))[0] ?? null
  );
}

/** #2285: the bomb's damage type (`system.damage.damageType`, a string on the source and the prepared item), or null. */
export function bombDamageType(bomb) {
  const type = bomb?.system?.damage?.damageType;
  return typeof type === "string" && type ? type : null;
}

/** #2285: Alchemical Shot's persistent dice by the bomb's level: 1d6, 2d6 at level 11 or higher, 3d6 at level 17 or higher. */
export function persistentDiceForBombLevel(level) {
  const n = Number(level);
  return n >= 17 ? "3d6" : n >= 11 ? "2d6" : "1d6";
}

/**
 * #2283: the (near, far) pairs Penetrating Fire can target. Pure: `foes` are `{ id, isDefeated?, hasLineOfSight? }`,
 * `distanceFeet(foe)` the shooter's distance to it, `gives(near, far)` whether `near` gives `far` lesser cover against the
 * shooter (penetrating-fire.mjs reads it off the real cover input), `scoreOf(foe)` a score. A pair is a living foe with line
 * of effect strictly nearer than another, both within `maxRangeFeet`; ranked by combined value (stable), at most `cap`.
 */
export function penetratingFirePairs({ foes, distanceFeet, maxRangeFeet: range, gives, scoreOf = () => 1, cap = Infinity }) {
  const live = (foes ?? []).filter((f) => f && !f.isDefeated && f.hasLineOfSight !== false && distanceFeet(f) <= range + 1e-6);
  const pairs = [];
  for (const near of live) {
    for (const far of live) {
      if (near === far || !(distanceFeet(near) < distanceFeet(far))) continue;
      if (gives(near, far)) pairs.push({ nearId: near.id, farId: far.id, value: scoreOf(near) + scoreOf(far) });
    }
  }
  return pairs.sort((a, b) => b.value - a.value).slice(0, cap);
}
