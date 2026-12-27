/**
 * #3339: the level a Take Cover would give, derived from the cover calculator (cover-calc.mjs), never picked.
 *
 * Take Cover (pf2e 8.7.2 actions/basic/take-cover): "Requirements: You are benefiting from standard cover, are near a feature that allows you to
 * take cover, or are prone. ... If you would have standard cover, you instead gain greater cover (+4). Otherwise, you gain standard cover (+2).
 * If you're prone, you gain greater cover against ranged attacks. Take Cover lasts until you move from your current space, use an attack action,
 * become unconscious, or end it as a free action."
 *
 * `takeCoverLevel(actor, combat, opts?)` -> "greater" | "greater-prone" | "standard" | null (null: not eligible):
 *  1. STANDARD cover already: "greater". From the surroundings (cover-calc against ANY opposing combatant: cover is attacker-relative and the effect
 *     is one level, so the best one counts), or Shield Wall (`shieldWallCoverLevel`, #3983: its text says the pair "can use it to Take Cover"), or
 *     `opts.extraStandardCover`. Lesser cover (a creature on the line, We Are One's shared space, #3985) is NOT standard: "If you would have
 *     standard cover" does not reach it, so it never steps up, and alone it never makes Take Cover eligible.
 *  2. Prone: "greater-prone". RAW a prone creature gains standard cover and greater cover against ranged attacks; the pack effect's greater-prone
 *     choice gives only the ranged half (its AC FlatModifier needs prone AND a ranged attack), so `takeCoverLevels` turns it into TWO effects, a
 *     standard one (+2, every attack) and a greater-prone one (+4, ranged only; circumstance bonuses do not stack, the highest applies). Standard
 *     cover already standing wins over it: greater covers every attack, so one "greater" effect.
 *  3. Near a feature that allows you to take cover: "standard". Read as a scene wall edge on one of the creature's own squares' four sides, or a
 *     living cover item on a neighbouring square (the text does not define a feature: the specifier's call, recorded on #3339), or
 *     `opts.extraNearFeatures`.
 *  4. Otherwise null. A creature that already wears an Effect: Cover (Take Cover's own, or the system's) is refused: a second Take Cover would
 *     stack under the first, and cover-calc counts an existing effect at its own level, so the surroundings are read WITHOUT it (the level never
 *     steps up its own effect).
 *
 * Barrier Shield (#3984) reads here directly (`barrierShieldFeature`); `opts.extraNearFeatures` is the general extension point: its text ("you can spend an action to Take Cover to gain standard cover from it") makes the
 * barrier a cover FEATURE, not existing standard cover, so it passes `opts.extraNearFeatures` (a count or boolean: eligibility only, never
 * greater by itself; with real standard cover too it is greater as usual). `opts.extraStandardCover` (boolean) is for a source that IS standard
 * cover cover-calc cannot see. Both default to off; neither lets a second Take Cover through.
 *
 * Reads the live combat only through the module's own helpers (coverInputFor, combatantOpponents, actorHasCondition). No Foundry globals, no
 * dungeon-combat.mjs import; it never throws (an unreadable creature is null).
 */
import { coverBetween } from "./cover-calc.mjs";
import { combatantOpponents, livingCoverTokens } from "./combat-leaves.mjs";
import { coverInputFor } from "./combat-leaves-3.mjs";
import { shieldWallCoverLevel } from "./shield-wall.mjs";
import { barrierShieldFeature } from "./barrier-shield.mjs"; // #3984
import { actorHasCondition, sceneWallBlockedEdges, footprintCells, COVER_EFFECT_SLUG } from "./combat-primitives.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
/** The flag on a Take Cover effect (`flags[MODULE_ID].takeCover = { level, group }`; the effects of one Take Cover share `group`): what the ending watch removes, all of them. */
export const TAKE_COVER_FLAG = "takeCover";
const COVER_EFFECT_ID_SUFFIX = "I9lfZUiCwMiGogVi";

const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};

/** Every Effect: Cover on `actor` (the system's own item or Take Cover's): by live slug, or by compendium source id. */
export function coverEffectsOf(actor) {
  return listOf(actor?.items).filter((item) => {
    if (item?.type !== "effect") return false;
    const slug = item.slug ?? item.system?.slug;
    const source = item.sourceId ?? item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
    return slug === COVER_EFFECT_SLUG || String(source ?? "").endsWith(COVER_EFFECT_ID_SUFFIX);
  });
}

/** The Take Cover effects on `actor`: an Effect: Cover this module flagged `takeCover`. */
export function takeCoverEffectsOf(actor) {
  return coverEffectsOf(actor).filter((item) => !!(item.flags?.[MODULE_ID]?.[TAKE_COVER_FLAG] ?? item.getFlag?.(MODULE_ID, TAKE_COVER_FLAG)));
}

/** The combatant of `combat` that is `actor`: the same object, else its unlinked token's, else the one with its id. */
export function combatantOfActor(combat, actor) {
  if (!actor) return null;
  const all = listOf(combat?.combatants);
  return (
    all.find((c) => c.actor === actor) ??
    (actor.token?.id ? all.find((c) => c.tokenId === actor.token.id || c.token?.id === actor.token.id) : null) ??
    (actor.isToken ? null : all.find((c) => c.actor?.id === actor.id)) ??
    null
  );
}

/**
 * Whether the creature has standard (or greater) cover from its surroundings against some opposing combatant, with its OWN Effect: Cover left
 * out (cover-calc counts an existing effect at its own level, so Take Cover would step itself up). A wall on the line (no line of effect) is
 * none. Never throws; an unreadable pair is skipped.
 */
export function standardCoverFromSurroundings(actor, combat) {
  try {
    const combatant = combatantOfActor(combat, actor);
    if (!combatant?.token) return false;
    for (const opponent of combatantOpponents(combat, combatant)) {
      if (!opponent?.token) continue;
      try {
        const level = coverBetween({ ...coverInputFor(combat, opponent, combatant), targetEffectLevel: null }).level;
        if (level === "standard" || level === "greater") return true;
      } catch {
        // one unreadable pair never decides the others
      }
    }
  } catch {
    // unreadable: no cover read
  }
  return false;
}

const ORTHOGONAL = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);

/** Whether a scene wall edge touches one of the creature's squares, or a living cover item stands on a square next to its space. */
export function nearCoverFeature(combat, combatant) {
  try {
    const grid = combat?.scene?.grid?.size ?? 100;
    const own = footprintCells(combatant.token, grid);
    const ownKeys = new Set(own.map((c) => `${c.gx},${c.gy}`));
    const isBlocked = sceneWallBlockedEdges(combat);
    for (const c of own) {
      for (const [dx, dy] of ORTHOGONAL) {
        const next = { gx: c.gx + dx, gy: c.gy + dy };
        if (ownKeys.has(`${next.gx},${next.gy}`)) continue;
        if (isBlocked(c, next)) return true;
      }
    }
    for (const item of livingCoverTokens(combat)) {
      if (item.id === combatant.token.id) continue;
      for (const cell of footprintCells(item, grid)) {
        if (own.some((c) => Math.max(Math.abs(c.gx - cell.gx), Math.abs(c.gy - cell.gy)) <= 1) && !ownKeys.has(`${cell.gx},${cell.gy}`)) return true;
      }
    }
  } catch {
    // unreadable: no feature
  }
  return false;
}

/** The Effect: Cover levels one Take Cover creates for `level`: ["standard", "greater-prone"] when prone (RAW: standard cover, and greater against ranged attacks), else [level]. */
export function takeCoverLevels(level) {
  return level === "greater-prone" ? ["standard", "greater-prone"] : level ? [level] : [];
}

const wanted = (v) => (typeof v === "number" ? v > 0 : v === true);

/** The level a Take Cover would give `actor` now, or null (not eligible). See the header for the rules and `opts`. */
export function takeCoverLevel(actor, combat, opts = {}) {
  try {
    const combatant = combatantOfActor(combat, actor);
    if (!combatant?.token) return null;
    if (coverEffectsOf(actor).length > 0) return null;
    if (opts?.extraStandardCover === true || shieldWallCoverLevel(actor) === "standard" || standardCoverFromSurroundings(actor, combat)) return "greater";
    if (actorHasCondition(actor, "prone")) return "greater-prone";
    // #3984: the caster's Barrier Shield is such a feature (standard only; `opts.ignoreBarrier` asks what the level would be without it).
    if (wanted(opts?.extraNearFeatures) || (opts?.ignoreBarrier !== true && barrierShieldFeature(actor)) || nearCoverFeature(combat, combatant)) return "standard";
    return null;
  } catch {
    return null;
  }
}
