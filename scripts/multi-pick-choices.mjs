/**
 * #3334: the live facts behind the allow-list entries of Mineral Deposits, Shielding Wave and Exploding Bullet (Mutate Weapon needs none:
 * its ChoiceSet choices carry `living-weapon:<attack>` predicates that `legalChoices` already tests against `actor.getRollOptions()`).
 * `multiPickCtx` returns the extra `restrictChoices` context for an entry's `choicesFrom`:
 *
 * - `ownedUnarmed` (Mineral Deposits, "a claw, jaws, or tail unarmed attack that you have"): `ownedAttacks`, the base types of the unarmed
 *   Strikes in `actor.system.actions` (the pack's AdjustStrike matches `item:base:<choice>`, so the base type decides, not the slug).
 * - `waterDivisor` (Shielding Wave, "equal to your level instead if you're submerged in water, if you already Cast a Spell with the water
 *   trait, or if you used another ability with the water trait this turn"): `waterDivisor`, 1 when the actor's token is in a submerged terrain
 *   Region (and does not walk on the surface) or the turn state records a water-trait action, else 2; absent when the token cannot be read
 *   (the entry's `allowedChoices` then keeps the dry value 2).
 * - `unloadedFirearm` (Exploding Bullet, "You're wielding an unloaded firearm", one Interact to reload): `reloadableFirearms`, the item ids of
 *   the wielded firearms (group `firearm`) with no round loaded that one Interact can reload (a multi-action reload is not offered).
 * - `skillGain` (#3335, Memory of Skill): `skillGains`, per-skill modifier gain of one proficiency rank step (`skillGainsFor`); restrictChoices keeps the best.
 *
 * - `castRank` / `castInstead` (#3337, Energy Ward / Bespell Strikes): `castRank` or `insteadTypes` from the turn state's `lastAction.spellCast`
 *   (cast-derived-choices.mjs `castDerivedCtx`); no stamp, nothing.
 *
 * Never imports dungeon-combat.mjs or the combat leaves (#2388). Never throws: an unreadable fact is left out of the context.
 */
import { ammoLoaded, isLoadable, wieldedWeapons } from "./firearm-state.mjs";
import { reloadsWithOneInteract } from "./combat-primitives.mjs";
import { submergedAt } from "./submerged-regions.mjs";
import { walksOnWater } from "./water-walking.mjs";
import { castDerivedCtx } from "./cast-derived-choices.mjs"; // #3337

export const MINERAL_DEPOSITS_ATTACKS = Object.freeze(["claw", "jaws", "tail"]);
const toArray = (v) => (Array.isArray(v) ? v : v instanceof Set ? [...v] : v && typeof v[Symbol.iterator] === "function" ? [...v] : []);

/** An unarmed Strike's item: category `unarmed` or the `unarmed` trait (live: `system.traits.value` Array and the derived `traits` Set). */
function isUnarmedItem(item) {
  if (item?.system?.category === "unarmed") return true;
  return [...toArray(item?.system?.traits?.value), ...toArray(item?.traits)].includes("unarmed");
}

/** The base types (`claw`, `jaws`, `tail`) of the unarmed Strikes the actor has, from `actor.system.actions` (live: an Array of strike data, each with `.item`). */
export function ownedUnarmedBases(actor) {
  const found = new Set();
  for (const action of toArray(actor?.system?.actions)) {
    if (action?.type !== undefined && action.type !== "strike") continue;
    const item = action?.item;
    if (!item || !isUnarmedItem(item)) continue;
    const base = item.system?.baseItem ?? item.baseType;
    if (typeof base === "string" && MINERAL_DEPOSITS_ATTACKS.includes(base)) found.add(base);
  }
  return [...found];
}

/** The ids of the wielded firearms that are empty and reload with one Interact. */
export function reloadableFirearmIds(actor) {
  return wieldedWeapons(actor)
    .filter((w) => w?.system?.group === "firearm" && isLoadable(w) && !ammoLoaded(w) && reloadsWithOneInteract(actor, w))
    .map((w) => w.id);
}

/** The token document of `actor` (the combatant's, else its first active token), or null. */
function tokenDocOf(actor, combat) {
  const own = actor?.combatant?.token ?? null;
  const fromCombat = Array.from(combat?.combatants ?? []).find((c) => c?.actor?.id === actor?.id)?.token ?? null;
  const t = own ?? fromCombat ?? actor?.getActiveTokens?.()?.[0] ?? actor?.token ?? null;
  return t?.document ?? t;
}

/** 1 (level) when submerged or a water action was taken this turn, 2 (half level) otherwise; undefined when the token's position is unreadable and no water action is recorded. */
export function waterDivisorFor(actor, { combat = null, waterActionThisTurn = false } = {}) {
  if (waterActionThisTurn === true) return 1;
  const token = tokenDocOf(actor, combat);
  const scene = token?.parent;
  if (!token || !scene || !Number.isFinite(Number(token.x)) || !Number.isFinite(Number(token.y))) return undefined;
  const grid = scene.grid?.size ?? 100;
  const point = { x: token.x + ((token.width ?? 1) * grid) / 2, y: token.y + ((token.height ?? 1) * grid) / 2, elevation: token.elevation ?? 0 };
  return submergedAt(scene, point) && !walksOnWater(actor) ? 1 : 2;
}

/**
 * #3335: Memory of Skill's per-skill modifier gain, `{[slug]: {gain, mod}}` for every skill the actor has at rank 0-2 (a master or legendary skill
 * cannot rise: "can't increase a skill's proficiency rank beyond master"). One rank step adds 2 to the proficiency bonus, and untrained to trained
 * also adds the level (untrained is 0, trained is level + 2). `mod` is the current modifier (the tie-break). Live: `actor.skills[slug].rank` 0-4
 * and `.mod`; an NPC's rank is null, so it has no gain.
 */
export function skillGainsFor(actor) {
  const level = Number(actor?.level ?? actor?.system?.details?.level?.value) || 0;
  const out = {};
  for (const [slug, skill] of Object.entries(actor?.skills ?? {})) {
    const rank = skill?.rank;
    if (typeof rank !== "number" || rank < 0 || rank > 2) continue;
    out[slug] = { gain: rank === 0 ? level + 2 : 2, mod: Number(skill.mod ?? skill.totalModifier) || 0 };
  }
  return out;
}

/** The extra `restrictChoices` context for `config.choicesFrom` (see the file comment); `{}` for any other entry. */
export function multiPickCtx(actor, config, { combat = null, waterActionThisTurn = false, turnState = null } = {}) {
  try {
    switch (config?.choicesFrom) {
      case "ownedUnarmed":
        return { ownedAttacks: ownedUnarmedBases(actor) };
      case "waterDivisor": {
        const waterDivisor = waterDivisorFor(actor, { combat, waterActionThisTurn });
        return waterDivisor === undefined ? {} : { waterDivisor };
      }
      case "skillGain":
        return { skillGains: skillGainsFor(actor) };
      case "unloadedFirearm":
        return { reloadableFirearms: reloadableFirearmIds(actor) };
      case "castRank":
      case "castInstead":
        return castDerivedCtx(config, turnState);
      default:
        return {};
    }
  } catch {
    return {};
  }
}
