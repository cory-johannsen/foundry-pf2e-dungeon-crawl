/**
 * #3316: the battle-form feats Spirit Guide Form and Worm Form. The pf2e system does the form itself (the effect's `BattleForm` rule
 * elements and plain rule elements replace statistics and Strikes); this leaf holds what the module still has to decide:
 *  - `inBattleForm(actor)`: the system raises the roll option `battle-form` (in `actor.rollOptions.all`, an object of booleans, and in
 *    `getRollOptions()`, an Array) while a BattleForm rule is active; Spirit Guide Form is plain rule elements, so its effect item is
 *    read by slug (derived from the pack name, `effect-spirit-guide-form`). No second form is offered meanwhile (the system itself
 *    ignores a second BattleForm rule).
 *  - `battleFormRestricts(actor)`: `["cast-spell"]` for a battle form whose active BattleForm rule has no `canCast` (the Worm Form
 *    hybrid keeps spellcasting through its own `canCast`); an unreadable rule list fails closed.
 *  - `spiritGuideBlocks(actor, candidate)`: while the Spirit Guide effect is on, the archetype's other action feats are not used
 *    ("you can't use any other actions granted by this archetype").
 *  - `hugeFootprintFits(token, scene)`: Worm Form's "must have enough space to expand into or the ability is lost", read as the 3x3
 *    squares from the token's top-left being free of walls between them, other tokens and the scene's edge.
 * The form-state drop/refusal reads it (form-state.mjs); the offer and the execution check it (combat-leaves-4.mjs, combat-leaves-2.mjs).
 */
import { actorHasEffectSlug } from "./marked-target-requirements.mjs";
import { blockedEdgesFromWalls, wallBlocksMovement } from "./pathfinding.mjs";
import { footprint, overlaps } from "./placement.mjs";

export const BATTLE_FORM_ROLL_OPTION = "battle-form";
/** The applied Spirit Guide Form effect's slug: the pack file has no system.slug, so the name's slug (as Enter Spirit Trance's, #3315). */
export const SPIRIT_GUIDE_EFFECT_SLUG = "effect-spirit-guide-form";
/**
 * The other action feats of the Scions of Domora archetype (reviewed from pf2e 8.7.2's pack folder; tests/battle-form.test.mjs
 * derives the same list from the pack): Spirit Guide Form's text bars them while it lasts.
 */
export const SPIRIT_GUIDE_OTHER_ACTIONS = Object.freeze(["guardians-embrace", "guided-skill", "invigorating-breath", "spiritual-strike"]);
/** Squares per side of a creature's size (PF2e: Large 10 ft = 2, Huge 15 ft = 3, Gargantuan 20 ft = 4); the one source (#4012). */
export const SIZE_SQUARES = Object.freeze({ tiny: 1, sm: 1, med: 1, lg: 2, huge: 3, grg: 4 });
/** The `{ gw, gh }` footprint of a size, or null when it is one square (or unknown). */
export const squaresOfSize = (size) => { const n = SIZE_SQUARES[size] ?? 1; return n > 1 ? { gw: n, gh: n } : null; };
/** Worm Form's Huge size, in squares (3x3, derived from SIZE_SQUARES). */
export const HUGE_SQUARES = Object.freeze(squaresOfSize("huge"));

const hasOption = (actor) => {
  try {
    if (actor?.rollOptions?.all?.[BATTLE_FORM_ROLL_OPTION] === true) return true;
    const list = typeof actor?.getRollOptions === "function" ? actor.getRollOptions() : null;
    return Array.isArray(list) && list.includes(BATTLE_FORM_ROLL_OPTION);
  } catch {
    return false;
  }
};

const hasSpiritGuide = (actor) => actorHasEffectSlug(actor, SPIRIT_GUIDE_EFFECT_SLUG) || actor?.rollOptions?.all?.["self:effect:spirit-guide-form"] === true;

/**
 * The module's own battle-form effects (applied effect items, slug = the pack name's slug; ONE slug whatever the choice, live-confirmed
 * for Worm Form: `effect-worm-form`). The system's BattleForm rule only runs on CHARACTER actors (an NPC with the effect has no
 * `battle-form` roll option and no active rule), so the module reads the effect itself for the rest.
 */
export const BATTLE_FORM_EFFECT_SLUGS = Object.freeze(["effect-worm-form"]);

const battleFormEffects = (actor) => {
  const effects = actor?.itemTypes?.effect;
  return Array.isArray(effects) ? effects.filter((e) => BATTLE_FORM_EFFECT_SLUGS.includes(e?.slug ?? e?.system?.slug)) : [];
};

/** Whether the actor is in a battle form (the system's roll option, or one of the module's battle-form effects on an actor the system ignores) or the Spirit Guide Form. */
export function inBattleForm(actor) {
  if (!actor) return false;
  return hasOption(actor) || battleFormEffects(actor).length > 0 || hasSpiritGuide(actor);
}

/** Whether the effect's chosen BattleForm rule carries `canCast`: the rule whose predicate names the ChoiceSet's rollOption with the selection. False when unreadable. */
function effectAllowsCasting(effect) {
  try {
    const rules = effect?.system?.rules ?? [];
    const set = rules.find((r) => r?.key === "ChoiceSet" && typeof r.rollOption === "string");
    if (!set) return false;
    const selection = effect?.flags?.pf2e?.rulesSelections?.[set.flag] ?? set.selection;
    if (typeof selection !== "string" || selection === "") return false;
    const wanted = `${set.rollOption}:${selection}`;
    return rules.some((r) => r?.key === "BattleForm" && r.canCast === true && Array.isArray(r.predicate) && r.predicate.includes(wanted));
  } catch {
    return false;
  }
}

/**
 * `["cast-spell"]` while a battle form without `canCast` is active; `[]` otherwise. On a character the system's active BattleForm
 * rule decides (ONE rule is active, the chosen one); on an actor the system ignores (an NPC), the module's own effect decides, read
 * from the chosen ChoiceSet option's BattleForm rule. Unreadable fails closed (no spells).
 */
export function battleFormRestricts(actor) {
  if (hasOption(actor)) {
    const rules = actor?.rules;
    if (!Array.isArray(rules)) return ["cast-spell"];
    const active = rules.filter((r) => r?.key === "BattleForm" && r.ignored !== true);
    if (!active.length) return ["cast-spell"];
    return active.some((r) => r.canCast === true) ? [] : ["cast-spell"];
  }
  const effects = battleFormEffects(actor);
  if (!effects.length) return [];
  return effects.some(effectAllowsCasting) ? [] : ["cast-spell"];
}

/** Whether `candidate` is one of the archetype's other actions while the Spirit Guide effect is on. */
export function spiritGuideBlocks(actor, candidate) {
  if (!hasSpiritGuide(actor) || !candidate) return false;
  const slugs = [candidate.baseSlug, candidate.slug, typeof candidate.slug === "string" ? candidate.slug.split(":")[0] : null];
  return slugs.some((s) => typeof s === "string" && SPIRIT_GUIDE_OTHER_ACTIONS.includes(s));
}

/**
 * Whether `squares` (default Huge, 3x3) from `token`'s top-left fit on `scene`: inside the scene, no other token (hidden ones too) over
 * any square, and no movement-blocking wall between two squares of the block. Walls on the block's outer edge do not count. False when
 * the token, the scene or its size cannot be read.
 */
export function hugeFootprintFits(token, scene, squares = HUGE_SQUARES) {
  try {
    const grid = scene?.grid?.size;
    if (!token || !scene || !(grid > 0) || !(scene.width > 0) || !(scene.height > 0)) return false;
    const own = footprint(token, grid);
    const block = { gx: own.gx, gy: own.gy, gw: squares.gw, gh: squares.gh };
    if (block.gx < 0 || block.gy < 0 || (block.gx + block.gw) * grid > scene.width || (block.gy + block.gh) * grid > scene.height) return false;
    for (const other of Array.from(scene.tokens ?? [])) {
      if (!other || other.id === token.id) continue;
      if (overlaps(block, footprint(other, grid))) return false;
    }
    const walls = (scene.walls?.contents ?? []).filter(wallBlocksMovement).map((w) => ({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] }));
    const blocked = blockedEdgesFromWalls(walls, grid);
    for (let dy = 0; dy < block.gh; dy += 1) {
      for (let dx = 0; dx < block.gw; dx += 1) {
        const cell = { gx: block.gx + dx, gy: block.gy + dy };
        if (dx + 1 < block.gw && blocked(cell, { gx: cell.gx + 1, gy: cell.gy })) return false;
        if (dy + 1 < block.gh && blocked(cell, { gx: cell.gx, gy: cell.gy + 1 })) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether an entry's battle-form guards refuse the offer (and the execution): `noOtherBattleForm` while any battle form is active,
 * `needsSquares` when that many squares do not fit at the token's top-left. `tokenDoc` is the actor's token document (its scene is
 * `tokenDoc.parent`); a missing one fails closed for a space guard.
 */
export function battleFormGuardRefuses(actor, config, tokenDoc) {
  if (config?.noOtherBattleForm && inBattleForm(actor)) return true;
  if (config?.needsSquares && !hugeFootprintFits(tokenDoc, tokenDoc?.parent, config.needsSquares)) return true;
  return false;
}
