/**
 * #1389: the pure rules of a magus's Spellstrike (Player Core 2, remaster):
 * which spells may be channelled into a Strike, what recharges the
 * Spellstrike, how far Lunging Spellstrike reaches, and the reviewed table of
 * Magus feats this module models, each pinned to the item's compendium text.
 * No Foundry API surface; the candidate builder and executor live in
 * dungeon-combat.mjs, the charge itself in agent-feature-state.mjs.
 */
import { renderPlain } from "./npc-self-parse.mjs";

/** Spells the module never channels, by slug (a reviewed list; empty to start). */
export const SPELLSTRIKE_EXCLUDED_SPELLS = new Set();

const traitsOf = (spell) => spell?.system?.traits?.value ?? [];

/** The rank a spell is cast at: its heightened rank when it has one. */
export function spellstrikeSpellRank(spell) {
  const rank = spell?.system?.location?.heightenedLevel ?? spell?.system?.level?.value ?? 0;
  return Number.isFinite(rank) ? rank : 0;
}

/** #1873: Double Spellstrike's combined-rank cap (the real action text: "10 or less"). */
export const DOUBLE_SPELLSTRIKE_MAX_RANK = 10;

/**
 * #1873 (shared with Cascading Ray): the rank a spell is cast at for rank
 * arithmetic. A cantrip is auto-heightened to half the caster's level rounded
 * up, and so is a focus spell (PF2e); any other spell is the `recorded` rank.
 */
export function effectiveSpellRank(spell, actorLevel, recorded) {
  const traits = traitsOf(spell);
  if (!traits.includes("cantrip") && !traits.includes("focus")) return recorded;
  const level = Number(actorLevel);
  return Number.isFinite(level) && level > 0 ? Math.ceil(level / 2) : Math.max(recorded, 1);
}

/**
 * Spellstrike's legal spells: 1 or 2 actions to cast (a "1 to 2" spell is
 * cast at whichever), needing a spell attack roll (the `attack` trait) or a
 * saving throw, and single target -- an area spell is out of scope (the class
 * feature would confine it to the Strike's target; not modeled). Cantrips and
 * focus spells are allowed. Closed world: missing data is not eligible.
 */
export function spellstrikeEligibleSpell(spell) {
  if (!spell?.system) return false;
  if (SPELLSTRIKE_EXCLUDED_SPELLS.has(spell.slug)) return false;
  const time = String(spell.system.time?.value ?? "").trim();
  if (!/^(?:1|2|1 to 2)$/.test(time)) return false;
  const area = spell.system.area;
  if (area && (area.type || area.value)) return false;
  const attack = traitsOf(spell).includes("attack");
  const save = !!spell.system.defense?.save?.statistic;
  return attack || save;
}

/**
 * #2241: the most creatures `spell` can target when cast at `rank`, from its target text, or null when the text cannot be
 * read. A heightened spell's target text changes with rank (Fear: "1 creature", "5 creatures" at rank 3); live, the module reads
 * it through `spell.loadVariant({ castRank })`, else from `system.heightening` (a fixed table or an interval). "1 or 2
 * creatures" is 2 ("up to" and qualifiers like "willing" are skipped); "any number" is unreadable.
 */
export function spellMaxTargets(spell, rank) {
  const text = (() => {
    try {
      const variant = spell?.loadVariant?.({ castRank: rank });
      const fromVariant = variant?.system?.target?.value;
      if (typeof fromVariant === "string" && fromVariant.trim()) return fromVariant;
    } catch {
      // fall through to the table
    }
    const heightening = spell?.system?.heightening;
    let heightened = null;
    if (heightening?.type === "fixed") {
      for (const [at, level] of Object.entries(heightening.levels ?? {})) {
        if (Number(at) <= Number(rank) && typeof level?.target?.value === "string") heightened = level.target.value;
      }
    }
    return heightened ?? spell?.system?.target?.value;
  })();
  if (typeof text !== "string") return null;
  const before = /^(.*?)creatures?\b/i.exec(text);
  if (!before) return null;
  const counts = before[1].match(/\d+/g);
  if (!counts) return null;
  return Math.max(...counts.map(Number));
}

/**
 * #2241: Whirlwind Spell's choice of which foes the spell affects when the Strikes hit more than it can target: the
 * highest creature level first, then the lowest current HP fraction, then id (deterministic, no model call: executeSpellstrike
 * runs for agent-driven turns only). `hitFoes` are combatants; no more than `max` returns them all, in the order given.
 */
export function chooseWhirlwindTargets(hitFoes, max) {
  if (hitFoes.length <= max) return [...hitFoes];
  const level = (c) => Number(c.actor?.system?.details?.level?.value ?? c.actor?.level ?? 0);
  const fraction = (c) => {
    const hp = c.actor?.system?.attributes?.hp;
    return hp?.max > 0 ? hp.value / hp.max : 1;
  };
  return [...hitFoes]
    .sort((x, y) => level(y) - level(x) || fraction(x) - fraction(y) || String(x.id).localeCompare(String(y.id)))
    .slice(0, max);
}

/**
 * #2246: Split Spellstrike's weapon-to-foe assignments. `weapons` is the two held melee weapons `[{ slug, reachSquares }]`
 * (first Strike, second Strike), `enemies` is `[{ id, distanceSquares }]`. Each assignment gives weapon A to one enemy and
 * weapon B to a different one, both within that weapon's own reach; ordered by A's enemy then B's (distance, then id).
 */
export function splitAssignments(weapons, enemies) {
  if (!Array.isArray(weapons) || weapons.length !== 2 || weapons[0].slug === weapons[1].slug) return [];
  const [a, b] = weapons;
  const order = [...(enemies ?? [])].sort((x, y) => x.distanceSquares - y.distanceSquares || String(x.id).localeCompare(String(y.id)));
  const out = [];
  for (const x of order) {
    if (x.distanceSquares > a.reachSquares) continue;
    for (const y of order) {
      if (y.id === x.id || y.distanceSquares > b.reachSquares) continue;
      out.push({ weaponA: a.slug, targetA: x.id, weaponB: b.slug, targetB: y.id });
    }
  }
  return out;
}

const MODULE_FLAG_SCOPE = "pf2e-dungeon-crawl";
/** #2227: a module flag on an item, in either shape (`getFlag`, else the nested `flags` object a prepared item carries). */
const moduleFlag = (item, key) => {
  try {
    const viaGetter = item?.getFlag?.(MODULE_FLAG_SCOPE, key);
    if (viaGetter !== undefined) return viaGetter;
  } catch {
    // an item with no such flag scope: fall through to the nested object
  }
  return item?.flags?.[MODULE_FLAG_SCOPE]?.[key];
};
/** #2227: a weapon the GM or its owner flagged `improvised` (the module never sets the flag). */
export const isImprovisedWeapon = (item) => moduleFlag(item, "improvised") === true;
/** #2227: a weapon flagged `unbreakable` (an artifact, a cursed item, anything hard to destroy). */
export const isUnbreakableWeapon = (item) => moduleFlag(item, "unbreakable") === true;

/**
 * #2227: whether Shattering Spellstrike's weapon breaks. Hardness above the Magus's level, or an `unbreakable` flag, means it
 * does not break and no extra damage is dealt; equal still breaks; a missing or non-numeric hardness counts as 0.
 */
export function shatterOutcome({ hardness, level, unbreakable = false } = {}) {
  if (unbreakable === true) return { breaks: false, reason: "marked unbreakable" };
  const h = Number(hardness ?? 0);
  const value = Number.isFinite(h) ? h : 0;
  if (value > Number(level)) return { breaks: false, reason: `Hardness ${value} exceeds level ${Number(level)}` };
  return { breaks: true, reason: null };
}

/** #2227: the extra damage dice, 2d6 plus the spell's rank unless the spell is a cantrip or a focus spell. */
export function shatterExtraDice(spell, rank) {
  const traits = traitsOf(spell);
  const r = Number(rank);
  return { formula: !traits.includes("cantrip") && !traits.includes("focus") && r > 0 ? `2d6+${r}` : "2d6" };
}

/**
 * #2227: the break itself, after a Strike hit. Decides with shatterOutcome; on a break rolls the extra force damage (`rollForce(formula)`
 * returns the roll, `applyDamage(target, roll)` applies it, `applyDefeat(target)` handles a foe reduced to 0) and then deletes the weapon.
 * Never throws: a failed damage or delete is a GM line (the weapon still breaks by the rules when only the damage failed).
 * Returns `{ broke, damage, text, gmLines }`.
 */
export async function applyShatteringSpellstrike({ weapon, target, spell, rank, level, unbreakable = false, rollForce, applyDamage, applyDefeat } = {}) {
  const gmLines = [];
  const name = weapon?.name ?? "the weapon";
  const targetName = target?.name ?? target?.id ?? "the target";
  const { breaks, reason } = shatterOutcome({ hardness: weapon?.system?.hardness, level, unbreakable });
  if (!breaks) return { broke: false, damage: null, text: `Shattering Spellstrike: ${name} doesn't break (${reason}), no extra damage`, gmLines };
  const { formula } = shatterExtraDice(spell, rank);
  let damage = null;
  try {
    const roll = await rollForce(formula);
    await applyDamage(target, roll);
    damage = Number(roll?.total ?? 0);
    await applyDefeat?.(target);
  } catch (err) {
    gmLines.push(`Shattering Spellstrike: the extra ${formula} force damage to ${targetName} failed -- apply it by hand (${err?.message ?? err})`);
  }
  try {
    await weapon.delete();
  } catch (err) {
    gmLines.push(`Shattering Spellstrike: ${name} broke but could not be deleted -- remove it by hand (${err?.message ?? err})`);
  }
  return { broke: true, damage, text: `Shattering Spellstrike: ${name} breaks${damage === null ? "" : `, ${damage} extra force damage to ${targetName}`}`, gmLines };
}

/**
 * A conflux spell: a magus's own focus spell (the compendium marks them with
 * the `focus` and `magus` traits; there is no `conflux` trait). Another class's
 * focus spell, or a cantrip, is not.
 */
export function isConfluxSpell(spell) {
  const traits = traitsOf(spell);
  return traits.includes("focus") && traits.includes("magus");
}

/** "You also recharge your Spellstrike when you cast a conflux spell that
 * takes at least 1 action to cast": `cost` is the actions the cast took. */
export function rechargesSpellstrike({ spell, cost }) {
  return isConfluxSpell(spell) && Number(cost) >= 1;
}

/** #1871: does this damage entry's `kinds` hold "damage"? On a live prepared spell `kinds` is a Set (its
 * `_source` is the Array the compendium JSON and the unit fixtures use), so both are read. Closed world: any
 * other shape is not counted. */
function kindsHaveDamage(kinds) {
  if (Array.isArray(kinds)) return kinds.includes("damage");
  if (kinds instanceof Set) return kinds.has("damage");
  return false;
}

/**
 * #1871: the damage entries of a spell that can deal damage, in the spell's own
 * order. pf2e 8.7.2 spell damage entries carry `kinds` (an array in the data, a
 * Set on a live item, holding "damage" and/or "healing"; Heal holds both), not a
 * single `kind`. Closed world: an entry without readable `kinds` is not counted.
 */
function spellDamageEntries(spell) {
  const damage = spell?.system?.damage;
  if (!damage || typeof damage !== "object") return [];
  return Object.values(damage).filter((d) => kindsHaveDamage(d?.kinds));
}

/** #1871: "a spell that can deal damage" (Devastating Spellstrike): at least
 * one damage entry whose `kinds` includes "damage". A healing-only or utility
 * spell cannot. */
export function spellCanDealDamage(spell) {
  return spellDamageEntries(spell).length > 0;
}

/** #1871: the damage type of the spell's first damage entry ("the same damage
 * type your spell could deal"; a spell with several types uses the first), plus
 * every type the spell could deal. `{ type: null, all: [] }` when none. */
export function spellFirstDamageType(spell) {
  const all = [...new Set(spellDamageEntries(spell).map((d) => d.type).filter((t) => typeof t === "string" && t))];
  return { type: all[0] ?? null, all };
}

/** #1871: Devastating Spellstrike's fixed emanation damage: 2, 3 at 9th level,
 * 4 at 14th, 5 at 19th (the item text). A non-finite level is the base 2. */
export function devastatingDamage(level) {
  const n = Number(level);
  if (!Number.isFinite(n)) return 2;
  return n >= 19 ? 5 : n >= 14 ? 4 : n >= 9 ? 3 : 2;
}

/** #1871: the energy types Overwhelming Spellstrike ignores resistance to (the item text). */
const OVERWHELMING_TYPES = ["acid", "cold", "electricity", "fire", "sonic"];

/**
 * #1871: Overwhelming Spellstrike's `bypass` for the spell's DamageRoll, in the exact shape pf2e 8.7.2 reads
 * (applyIWR, pf2e.mjs ~32807: `roll.options.bypass?.resistance.ignore.map((e) => new Resistance({ type: e.type,
 * value: e.max }))`, `roll.options.bypass?.immunity.redirect`): five `{ type, max }` entries and empty immunity
 * lists, so a creature's immunities are unaffected. The system tests an ignore entry against the DAMAGE only and
 * never compares `max` with a resistance's value, so every resistance that applies to the five types is ignored
 * whole; the module therefore offers the feat only where that equals "ignore an amount equal to your level"
 * (`resistancesWithinLevel`). A fresh object per call: the roll is mutated.
 */
export function overwhelmingBypass(level) {
  return {
    resistance: { ignore: OVERWHELMING_TYPES.map((type) => ({ type, max: level })), redirect: [] },
    immunity: { ignore: [], downgrade: [], redirect: [] },
  };
}

/**
 * #1871: may the bypass ride on this spell's damage? Not for a spell with persistent damage (a persistent condition
 * rolls later and carries no bypass), a sustained spell or one with an ongoing-effect duration (a spell with a
 * non-empty duration), and only for a spell that can deal damage. Live shape (pf2e.mjs 54765, 122458): a damage
 * entry is `{ formula, type, category: "persistent" | "splash" | null, kinds: Set }`; `system.duration` is
 * `{ value: string, sustained: boolean }`. A missing duration is unreadable and fails closed.
 */
export function overwhelmingSafe(spell) {
  if (!spellCanDealDamage(spell)) return false;
  const duration = spell?.system?.duration;
  if (!duration || typeof duration !== "object") return false;
  if (duration.sustained !== false && duration.sustained !== undefined) return false;
  if (String(duration.value ?? "").trim() !== "") return false;
  const damage = spell.system.damage;
  return !Object.values(damage).some((d) => d?.category === "persistent" || d?.kind === "persistent");
}

// Resistance types that cannot apply to acid/cold/electricity/fire/sonic damage from a spell: physical damage types,
// the other non-energy types, the damage components and the materials. Any type NOT listed here (all-damage, energy,
// the five types, magical, spells, area-damage, custom, critical-hits, unknown ones) is judged, so it fails closed.
const NON_ENERGY_RESISTANCE_TYPES = new Set([
  "bludgeoning", "piercing", "slashing", "physical", "bleed", "poison", "mental", "spirit", "vitality", "void", "force",
  "precision", "splash-damage", "persistent-damage",
  "adamantine", "cold-iron", "silver", "duskwood", "noqual", "orichalcum", "siccatite", "inubrix", "abysium", "djezet", "sisterstone", "keep-stone", "dawnsilver", "sovereign-steel", "peachwood",
]);

/**
 * #1871 (owner decision, option 1): is every resistance the target has that could apply to acid, cold, electricity,
 * fire or sonic damage at or below `level`? Then the system's whole-resistance ignore (see `overwhelmingBypass`)
 * removes exactly "an amount equal to your level" and the module deviates from no rule. Read against pf2e 8.7.2:
 * a live actor's `system.attributes.resistances` is an Array of `Resistance` instances (pf2e.mjs 33726) with
 * `type`, `value` (number), `exceptions` (Array), `doubleVs` (Array); the source NPC JSON holds plain objects with
 * the same fields. Judged conservatively (fail closed): a resistance's FULL value counts whatever its
 * `exceptions` (an exception only narrows when it applies), a non-empty `doubleVs` doubles it, and every type
 * not known to be irrelevant counts. Immunities are not resistances and are not read (they stay in force).
 * Anything unreadable (no actor, no array, a non-numeric value, a non-finite level) returns false.
 */
export function resistancesWithinLevel(actor, level) {
  const cap = Number(level);
  if (!Number.isFinite(cap)) return false;
  const list = actor?.system?.attributes?.resistances;
  if (list === null || typeof list !== "object" || typeof list[Symbol.iterator] !== "function") return false;
  for (const r of list) {
    if (!r || typeof r !== "object" || typeof r.type !== "string" || !r.type) return false;
    if (NON_ENERGY_RESISTANCE_TYPES.has(r.type)) continue;
    const value = typeof r.value === "number" ? r.value : typeof r.value === "string" && r.value.trim() !== "" ? Number(r.value) : Number.NaN;
    if (!Number.isFinite(value)) return false;
    const effective = Array.isArray(r.doubleVs) && r.doubleVs.length > 0 ? value * 2 : value;
    if (effective > cap) return false;
  }
  return true;
}

/** #1871: is Overwhelming Spellstrike offered for this spell against this target now (the vocabulary and the
 * executor's re-check both ask this)? */
export function overwhelmingAvailable(spell, targetActor, level) {
  return overwhelmingSafe(spell) && resistancesWithinLevel(targetActor, level);
}

export const ARCANE_CASCADE_STANCE_SLUG = "stance-arcane-cascade";

/**
 * #1871: the extra damage Arcane Cascade gives, which Devastating Spellstrike's
 * emanation gains as a status bonus. Read against pf2e 8.7.2: the stance is the
 * effect "Stance: Arcane Cascade" (feat-effects/stance-arcane-cascade.json). It
 * has no `system.slug`, so the item's slug is sluggify(name) =
 * "stance-arcane-cascade". Its FlatModifier "arcane-cascade-extra-damage" is 1,
 * upgraded to 2 under the roll option `feature:weapon-specialization` and to 3
 * under `feature:greater-weapon-specialization` (the system builds `feature:<slug>`
 * roll options for class-feature feats, pf2e.mjs ~46960). Returns
 * `{ bonus, readable }`: no stance effect is `{ 0, true }`; the stance with
 * unreadable roll options is `{ 0, false }` (the caller says so in a GM note).
 * Never throws.
 */
export function arcaneCascadeBonus(actor) {
  const effects = actor?.itemTypes?.effect ?? [];
  const inStance = [...effects].some((i) => i?.slug === ARCANE_CASCADE_STANCE_SLUG || (!i?.slug && String(i?.name ?? "").trim().toLowerCase() === "stance: arcane cascade"));
  if (!inStance) return { bonus: 0, readable: true };
  try {
    if (typeof actor.getRollOptions !== "function") return { bonus: 0, readable: false };
    const options = new Set(actor.getRollOptions());
    if (options.has("feature:greater-weapon-specialization")) return { bonus: 3, readable: true };
    if (options.has("feature:weapon-specialization")) return { bonus: 2, readable: true };
    return { bonus: 1, readable: true };
  } catch {
    return { bonus: 0, readable: false };
  }
}

const isStaff = (weapon) => weapon?.baseItem === "staff" || weapon?.slug === "staff";

/**
 * The reach (feet) a Spellstrike Strike has. `weapon` is `{ reachFeet,
 * baseItem?, slug? }`; `feat` is the Magus feat kind (or `{ kind }`).
 * Lunging Spellstrike with a staff and a spell that is neither a cantrip nor
 * a focus spell adds 5 feet x the spell's rank.
 */
export function spellstrikeReach(weapon, spell, feat) {
  const base = Number(weapon?.reachFeet ?? 5);
  const kind = typeof feat === "string" ? feat : feat?.kind;
  if (kind !== "lunging" || !isStaff(weapon)) return base;
  const traits = traitsOf(spell);
  if (traits.includes("cantrip") || traits.includes("focus")) return base;
  return base + 5 * spellstrikeSpellRank(spell);
}

/**
 * slug -> `{ kind, verifiedText: string[], reviewer }`. Same pin/drift rule as
 * feat-action-overrides.mjs's table: every `verifiedText` string must occur in
 * the item's plain text (links as their labels, whitespace collapsed) or the
 * entry is disabled. These feats need machinery #1118's step kinds do not
 * have (a spell step), so the table is its own. Pins checked against pf2e
 * 8.7.2 (feats-srd).
 */
export const MAGUS_FEATS = new Map([
  [
    "spell-swipe",
    {
      kind: "spellSwipe",
      verifiedText: [
        "Make a Spellstrike, but roll separate Strikes to attack two creatures, each of whom must be within your melee reach and adjacent to each other.",
        "otherwise, choose one target to affect with the spell.",
        "the penalty doesn't increase until after you make both attacks.",
      ],
      reviewer: "#1389 worker, read against pf2e 8.7.2 spell-swipe",
    },
  ],
  [
    "cascading-ray",
    {
      kind: "cascadingRay",
      verifiedText: [
        "Your last action was a successful Spellstrike, and the spell you cast dealt energy damage",
        "a ray with a range of 120 feet originating from the creature you damaged.",
        "You can't target any of the creatures you damaged with your Spellstrike with the ray.",
        "Make a spell attack against the new target's AC, at the same multiple attack penalty as the Strike.",
        "1d4 damage per spell rank of the spell you used for Spellstrike, or 1d8 damage per rank if you cast the spell from a spell slot.",
      ],
      reviewer: "#1389 worker, read against pf2e 8.7.2 cascading-ray",
    },
  ],
  [
    "lunging-spellstrike",
    {
      kind: "lunging",
      verifiedText: [
        "Make a Spellstrike with a staff, with a spell that isn’t a cantrip or focus spell.",
        "Increase the staff’s reach by 5 feet × the spell’s rank.",
      ],
      reviewer: "#1389 worker, read against pf2e 8.7.2 lunging-spellstrike",
    },
  ],
  [
    "distracting-spellstrike",
    {
      kind: "distracting",
      verifiedText: [
        "You have a hand free, and your Spellstrike is charged.",
        "Make a Spellstrike and [[/act feint traits=arcane,visual]] against the target of your Strike.",
        "Execute your Feint immediately before making the Strike, but after choosing your target.",
      ],
      reviewer: "#1389 worker, read against pf2e 8.7.2 distracting-spellstrike",
    },
  ],
  [
    // #1871: the emanation damage and the Arcane Cascade bonus are modelled by
    // devastatingDamage / applyDevastatingEmanation; the Spellstrike itself is
    // the plain executor. Pins are the real 8.7.2 sentences ("5-foot emanation"
    // is the item's @Template[type:emanation|distance:5] link).
    "devastating-spellstrike",
    {
      kind: "devastating",
      verifiedText: [
        "Make a Spellstrike with a spell that can deal damage.",
        "Enemies in a @Template[type:emanation|distance:5] around the target (not including the target) take 2 damage of the same damage type your spell could deal.",
        "This damage increases to 3 at 9th level, 4 at 14th level, and 5 at 19th level.",
        "If you're in the Arcane Cascade stance, the emanation's damage gains a status bonus to damage equal to the extra damage from your Arcane Cascade.",
      ],
      reviewer: "#1871 worker, read against pf2e 8.7.2 devastating-spellstrike",
    },
  ],
  [
    // #1871: owner decision (option 1): the system's `bypass.resistance.ignore` ignores a matching resistance whole
    // (it tests the damage type only, never `max`), so the feat is offered only against a target whose resistances
    // are all at or below the Magus's level (resistancesWithinLevel) and never for persistent/ongoing spells
    // (overwhelmingSafe). The bypass is `overwhelmingBypass(level)`, set on the spell's DamageRoll.
    "overwhelming-spellstrike",
    {
      kind: "overwhelming",
      verifiedText: [
        "Your Spellstrike is charged.",
        "Make a Spellstrike. The spell you cast as part of the Spellstrike ignores an amount of the target's resistance to acid, cold, electricity, fire, or sonic damage equal to your level.",
        "This applies to all damage the spell deals, including",
        "and damage caused by an ongoing effect of the spell.",
        "A creature's immunities are unaffected.",
      ],
      reviewer: "#1871 worker, read against pf2e 8.7.2 overwhelming-spellstrike",
    },
  ],
  [
    // #2226: the counteract is dispelling-spellstrike.mjs (the system's own `counteraction` statistic, #1047's dispelEffect); the
    // Spellstrike itself is the plain executor. Pins are the real 8.7.2 sentences.
    "dispelling-spellstrike",
    {
      kind: "dispelling",
      verifiedText: [
        "Your Spellstrike is charged.",
        "Make a Spellstrike. If it hits, you also attempt to counteract a single spell of your choice that is active on the target.",
        "The counteract rank is half your level rounded up",
        "the counteract check modifier is the standard modifier for counteracting with a spell",
      ],
      reviewer: "#2226 worker, read against pf2e 8.7.2 dispelling-spellstrike",
    },
  ],
  [
    // #2225: a ranged Spellstrike (meteoric-spellstrike.mjs); the Strike is the plain executor, the line damage is the trail.
    // Pins are the real 8.7.2 sentences. The Requirements line is pinned too, but the entry is built from the ranged Strike read
    // off the actor, not from `parseFeatRequirements` (see the vocabulary).
    "meteoric-spellstrike",
    {
      kind: "meteoric",
      verifiedText: [
        "You're wielding a ranged or thrown weapon, or have a ranged unarmed attack.",
        "against a target within the ranged weapon or unarmed attack's first range increment.",
        "The spell you cast for the Spellstrike can't be a cantrip or focus spell.",
        "Each creature in a line between you and the target, excluding you and the target, takes damage equal to double the spell's rank.",
      ],
      reviewer: "#2225 worker, read against pf2e 8.7.2 meteoric-spellstrike",
    },
  ],
  [
    // #1873: the 2-action level-19 activity (an `action` item). The class-feature
    // `feat` of the same slug is passive text and is not this entry (itemType).
    "double-spellstrike",
    {
      kind: "doubleSpellstrike",
      itemType: "action",
      verifiedText: [
        "Frequency once per day",
        "You Spellstrike, but you cast two spells instead of one.",
        "The combined rank of the spells must be 10 or less",
        "they must both meet the normal criteria for spells you can cast in a Spellstrike.",
      ],
      reviewer: "#1873 worker, read against pf2e 8.7.2 double-spellstrike (action)",
    },
  ],
  [
    // #1874: the check is the system's own Recall Knowledge action (dungeon-combat.mjs runRecallKnowledge); the +1 circumstance
    // bonus is the item's own FlatModifier, applied by the system under the roll option "maguss-analysis"; the recharge is
    // recordSpellstrikeCharge; the 1-day immunity is the #1817 actor flag. Pins are four real 8.7.2 sentences (the action is
    // an @UUID link, so the text is pinned either side of it).
    "maguss-analysis",
    {
      kind: "magusAnalysis",
      verifiedText: [
        "Attempt a check to",
        "about a creature, then recharge your Spellstrike.",
        "+1 circumstance bonus to your check if you previously hit the creature with a Strike this turn.",
        "is temporarily immune to Magus's Analysis for 1 day.",
      ],
      reviewer: "#1874 worker, read against pf2e 8.7.2 maguss-analysis",
    },
  ],
  [
    // #2242: the level 10 1-action, once-per-hour activity: an improvised weapon gains a property rune for 1 minute, then it is destroyed.
    // The effect, the destroy and the once-per-hour use are maelstrom-flow.mjs; the module's `improvised`/`unbreakable` flags and
    // shatterOutcome are #2227's. Description hash recorded from the spec: 0a1757ed1da4fa.
    "maelstrom-flow",
    {
      kind: "maelstromFlow",
      verifiedText: [
        "You're wielding an improvised weapon.",
        "The overloaded energy grants your improvised weapon the effect of the astral, corrosive, extending, or frost rune for 1 minute, after which the item is destroyed.",
        "it is not destroyed, and this ability only lasts until the end of your turn.",
        "a given weapon can only have one application of Maelstrom Flow at a time.",
      ],
      reviewer: "#2242 worker, read against pf2e 8.7.2 maelstrom-flow (description hash 0a1757ed1da4fa)",
    },
  ],
  [
    // #2227: the level 4 2-action activity (an `action`-type feat). A Spellstrike with an improvised weapon (the module's `improvised`
    // item flag) in Arcane Cascade stance; on a hit the weapon breaks for 2d6 force (+ the spell's rank unless a cantrip or focus spell).
    "shattering-spellstrike",
    {
      kind: "shattering",
      verifiedText: [
        "You're in Arcane Cascade stance and wielding an improvised weapon.",
        "Make a Spellstrike against a target with your improvised weapon.",
        "it deals an additional @Damage[2d6[force]] damage as your improvised weapon breaks.",
        "increase this additional damage by the spell's rank.",
        "If the item has a Hardness greater than your level",
      ],
      reviewer: "#2227 worker, read against pf2e 8.7.2 shattering-spellstrike",
    },
  ],
  [
    // #2246: the level 10 2-action activity (an `action`-type feat): two melee Strikes with two different weapons at two different
    // creatures, the penalty rising after each, one cast. Twofold tine's extra benefit is a GM note only.
    "split-spellstrike",
    {
      kind: "split",
      verifiedText: [
        "You're wielding two melee weapons, each in a different hand, and your Spellstrike is charged.",
        "Make a Spellstrike with a spell that can target at least 2 creatures or that has an area.",
        "each must be made with a different weapon and target a different creature.",
        "Increase your multiple attack penalty normally after each Strike rather than increasing it for Spellstrike as a whole.",
      ],
      reviewer: "#2246 worker, read against pf2e 8.7.2 split-spellstrike",
    },
  ],
  [
    // #2241: the level 20 3-action activity (an `action`-type feat). The Strikes (one per enemy in reach, one penalty) and the
    // per-foe spell application are dungeon-combat.mjs's executeSpellstrike; spellMaxTargets caps the foes the spell affects.
    "whirlwind-spell",
    {
      kind: "whirlwind",
      verifiedText: [
        "Your Spellstrike is charged.",
        "You use Spellstrike, making a melee Strike against each enemy within your reach instead of against one enemy.",
        "your spell affects all foes you hit, not just the first target, up to the spell's normal maximum targets.",
        "If you Strike more enemies than the spell could target, choose which foes are affected by the spell.",
        "Each attack counts toward your multiple attack penalty but doesn't increase your penalty until you've made all your attacks.",
      ],
      reviewer: "#2241 worker, read against pf2e 8.7.2 whirlwind-spell",
    },
  ],
  // #3165: four of the five Spellstrike-recharge feats (spellstrike-recharge-feats.mjs). Whirlpool's Pull is never offered (it needs an
  // unattended improvised-weapon object within 15 feet; the module has no loose-object model).
  [
    "running-recharge",
    {
      kind: "runningRecharge",
      verifiedText: ["You recharge your Spellstrike and either Stride up to half your Speed or Step."],
      reviewer: "#3165 worker, read against pf2e 8.7.2 running-recharge (the Stride only; the Step is not modelled)",
    },
  ],
  [
    "recharging-flurry",
    {
      kind: "rechargingFlurry",
      verifiedText: [
        "You're wielding two melee weapons, each in a different hand.",
        "Make one Strike with each of your weapons, then recharge your Spellstrike (regardless of whether the Strikes hit).",
        "Your multiple attack penalty increases after each Strike as normal.",
      ],
      reviewer: "#3165 worker, read against pf2e 8.7.2 recharging-flurry (both Strikes at one target; the different-target penalty is not modelled)",
    },
  ],
  [
    "spell-crash",
    {
      kind: "spellCrash",
      verifiedText: [
        "Your Spellstrike is charged, and you have at least one spell prepared in a spell slot.",
        "You smash your weapon or fist into the ground and expend a spell prepared in one of your spell slots.",
        "Each creature in the area takes",
        "damage per spell rank of the expended spell, with a basic",
        "save against your spell DC.",
        "If your weapon has the shove trait, you push any creature that fails its save 10 feet; if your weapon has the trip trait, any creature that fails its save falls Prone.",
        "Your Spellstrike is no longer charged.",
        "If the spell you expended could deal a type of damage other than force, you can change the explosion's damage to that type",
      ],
      reviewer: "#3165 worker, read against pf2e 8.7.2 spell-crash (the emanation and the cone; the 60-foot line is not modelled)",
    },
  ],
  [
    "unsheathing-the-sword-light",
    {
      kind: "swordLight",
      verifiedText: [
        "and you're wielding a one-handed weapon in the sword group.",
        "Make a melee Spellstrike with a sword, with a spell that isn't a cantrip or focus spell.",
        "dealing damage equal to double the spell's rank to each creature within a",
        "of the target, excluding you and the target of the Spellstrike.",
        "The damage is of the same type dealt by your sword Strike and is treated as cold iron and silver.",
      ],
      reviewer: "#3165 worker, read against pf2e 8.7.2 unsheathing-the-sword-light (the cold iron and silver treatment is not applied)",
    },
  ],
  [
    "rapid-recharge",
    {
      kind: "rapidRecharge",
      verifiedText: ["Frequency once per day", "You recharge your Spellstrike."],
      reviewer: "#1389 worker, read against pf2e 8.7.2 rapid-recharge",
    },
  ],
]);

/** #1874: the statistics of the system's own Recall Knowledge action (pf2e 8.7.2, RecallKnowledgeAction, pf2e.mjs 116796);
 * a Lore is not among them, so a Lore is never used. */
export const RECALL_KNOWLEDGE_SKILLS = ["arcana", "crafting", "medicine", "nature", "occultism", "religion", "society"];

const finiteMod = (statistic) => {
  const mod = statistic?.mod ?? statistic?.check?.mod;
  return typeof mod === "number" && Number.isFinite(mod) ? mod : null;
};

/**
 * #1874: the knowledge skill Magus's Analysis rolls: the highest modifier among the skills the target's identification
 * DCs allow (intersected with the action's seven), else the highest of the seven. `target` is `{ actor }`.
 * Live shapes (pf2e 8.7.2): `target.actor.identificationDCs` is an NPC-only getter returning `{ skills: Array<slug>, standard,
 * lore }` (pf2e.mjs 37826, 37790; a Set is accepted too, a character has none); `actor.skills[slug]` is a Statistic whose `mod`
 * is a getter (pf2e.mjs 14872). A skill whose modifier cannot be read counts as -Infinity but is still chosen when nothing
 * is readable (an untrained skill rolls), so the result is a slug whenever the actor has a skills object; ties go to the
 * action's own order. Null when the actor has no skills object.
 */
export function knowledgeSkillFor(actor, target) {
  const skills = actor?.skills;
  if (!skills || typeof skills !== "object") return null;
  const listed = target?.actor?.identificationDCs?.skills;
  const allowed = listed && typeof listed[Symbol.iterator] === "function" ? new Set(listed) : null;
  let pool = allowed ? RECALL_KNOWLEDGE_SKILLS.filter((slug) => allowed.has(slug)) : [];
  if (!pool.length) pool = RECALL_KNOWLEDGE_SKILLS;
  let best = null;
  let bestMod = -Infinity;
  for (const slug of pool) {
    const mod = finiteMod(skills[slug]);
    if (best === null || (mod !== null && mod > bestMod)) {
      best = slug;
      bestMod = mod ?? -Infinity;
    }
  }
  return best;
}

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

/** The table entry for `item` (by its slug), or null: unknown items, an entry
 * with no pinned `verifiedText` (rejected, warned once) and an entry whose
 * pinned text drifted from the item's own (disabled, warned once). */
export function findMagusFeat(item, table = MAGUS_FEATS) {
  if (!item?.slug) return null;
  const entry = table.get(item.slug);
  if (!entry) return null;
  if (entry.itemType && item.type !== entry.itemType) return null;
  const pins = entry.verifiedText;
  if (!Array.isArray(pins) || !pins.length || pins.some((t) => typeof t !== "string" || !normalize(t))) {
    warnOnce(entry, "unpinned", `#1389: rejecting the Magus feat ${item.slug}: it has no verifiedText pinning it to the item's compendium text`);
    return null;
  }
  const text = normalize(renderPlain(item.system?.description?.value ?? ""));
  const missing = pins.find((t) => !text.includes(normalize(t)));
  if (missing !== undefined) {
    warnOnce(entry, "drift", `#1389: the Magus feat ${item.slug} is disabled: the item's text drifted from its verifiedText (${JSON.stringify(normalize(missing).slice(0, 60))})`);
    return null;
  }
  return entry;
}

/** The golden-file rows for the table, sorted by slug. */
export function magusAuditRows(table = MAGUS_FEATS) {
  return [...table.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, entry]) => ({
      slug,
      kind: entry.kind,
      reviewer: entry.reviewer ?? null,
      verifiedTextCount: (entry.verifiedText ?? []).length,
    }));
}

/**
 * #1873: the pairs Double Spellstrike may cast. `choices` are
 * `{ spell, entry, rank }` (rank = the recorded rank); an ineligible spell is
 * ignored. `slotsAvailable(entry, spell, rank)` is how many casts of that spell
 * are left (cantrips and focus spells are not asked); the optional
 * `sharedPool(entry, rank)` is a spontaneous entry's slot count at that rank,
 * shared by every spell of the rank (null/absent: prepared, no shared pool).
 * Two focus spells need 2 focus points, one focus spell 1. The pair's effective
 * ranks (effectiveSpellRank) must total DOUBLE_SPELLSTRIKE_MAX_RANK or less.
 * Each pair is `{ first, second, combinedRank }`, the higher rank first;
 * sorted by combinedRank descending then slugs.
 */
export function doubleSpellstrikePairs(choices, { actorLevel, focusPoints = 0, slotsAvailable, sharedPool = null } = {}) {
  const list = (choices ?? [])
    .filter((c) => spellstrikeEligibleSpell(c?.spell))
    .map((c) => {
      const traits = traitsOf(c.spell);
      const free = traits.includes("cantrip");
      const focus = !free && traits.includes("focus");
      return { choice: c, free, focus, eff: effectiveSpellRank(c.spell, actorLevel, c.rank) };
    });
  const pairs = [];
  const castsLeft = (x) => {
    if (x.free) return Infinity;
    if (x.focus) return Infinity; // priced by focusPoints below
    const own = Number(slotsAvailable?.(x.choice.entry, x.choice.spell, x.choice.rank) ?? 0);
    return own;
  };
  for (let i = 0; i < list.length; i++) {
    for (let j = i; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const combinedRank = a.eff + b.eff;
      if (combinedRank > DOUBLE_SPELLSTRIKE_MAX_RANK) continue;
      const same = i === j;
      if (same && !a.free && !a.focus && castsLeft(a) < 2) continue;
      if (!same && !a.free && !a.focus && castsLeft(a) < 1) continue;
      if (!same && !b.free && !b.focus && castsLeft(b) < 1) continue;
      const slotted = [a, b].filter((x) => !x.free && !x.focus);
      if (slotted.length === 2 && a.choice.entry === b.choice.entry && a.choice.rank === b.choice.rank) {
        const pool = sharedPool?.(a.choice.entry, a.choice.rank);
        if (pool !== null && pool !== undefined && pool < 2) continue;
      }
      if ([a, b].filter((x) => x.focus).length > Number(focusPoints)) continue;
      const [first, second] = a.eff >= b.eff ? [a, b] : [b, a];
      pairs.push({ first: first.choice, second: second.choice, combinedRank });
    }
  }
  const slugOf = (p) => `${p.first.spell.slug}+${p.second.spell.slug}`;
  return pairs.sort((x, y) => y.combinedRank - x.combinedRank || slugOf(x).localeCompare(slugOf(y)));
}
