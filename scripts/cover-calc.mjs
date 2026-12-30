/**
 * Shared, pure cover calculator (#1441). The attack-roll AC bonus
 * (`withCoverBonus` in dungeon-combat.mjs) and the canvas cover badge
 * (cover-indicator.mjs) both call `coverBetween`, so the number on the canvas
 * and the AC used in the roll can never disagree. No Foundry globals here.
 *
 * Rules, read from the installed pf2e 8.5.0 data packs (not recalled):
 *  - journals/gm-screen "Terrain and Cover" (Player Core pg. 423-424): draw a
 *    line from the center of the attacker's space to the center of the
 *    target's space. Lesser cover: +1 circumstance bonus to AC "if line passes
 *    through creatures but no objects". Standard cover: +2. Greater cover: +4.
 *  - other-effects/effect-cover ("Effect: Cover"): ChoiceSet flag `cover`
 *    with choices lesser (bonus 1) / standard (2) / greater (4) / greater-prone.
 *  - actions/basic/take-cover: "If you would have standard cover, you instead
 *    gain greater cover ... Otherwise, you gain standard cover." Its
 *    selfEffect IS "Effect: Cover", so an Effect: Cover already on the target
 *    is the cover Take Cover granted: its level is a source at its OWN level
 *    here (it is never stepped up a second time).
 *  - NOT in the installed packs: "a creature at least two sizes larger than
 *    both attacker and target gives standard cover"; that wording comes from
 *    the issue #1441 spec (Archives of Nethys summary of Player Core).
 * #1452 (saves and Stealth), same sources: the gm-screen table gives Lesser
 *  Cover only "+1 circumstance bonus to AC" and "Can Hide: No"; Standard
 *  gives +2 to "AC, Reflex saves against area effects, and Stealth checks to
 *  Hide or Sneak", Greater +4. Effect: Cover's `reflex` and `stealth`
 *  FlatModifiers apply at any level, but Player Core says lesser cover "isn't
 *  sufficient" to Hide, and the table lists lesser as AC-only, so for
 *  `forRoll` "save"/"stealth" a lesser result counts as none. The table draws
 *  the line "from the center of the attacker's space or burst".
 * Walls give no bonus; a wall on the line is `noLineOfEffect`.
 */
import { lineCells } from "./cover-items.mjs";

export const COVER_LEVELS = Object.freeze(["none", "lesser", "standard", "greater"]);
export const COVER_BONUS = Object.freeze({ none: 0, lesser: 1, standard: 2, greater: 4 });
const SIZE_ORDER = Object.freeze(["tiny", "sm", "med", "lg", "huge", "grg"]);

const NONE = () => ({ level: "none", bonus: 0, source: "none" });

/** Index of a PF2e size word in tiny..gargantuan, -1 if unknown. */
export function sizeIndex(size) {
  return SIZE_ORDER.indexOf(size);
}

/** The better of two cover levels (none < lesser < standard < greater). */
export function higherCover(a, b) {
  return COVER_LEVELS.indexOf(b) > COVER_LEVELS.indexOf(a) ? b : a;
}

const finiteCell = (c) => !!c && Number.isFinite(c.gx) && Number.isFinite(c.gy);

/**
 * @param {{attacker, target, creatures?, coverCells?, targetEffectLevel?, lineBlocked?, forRoll?}} input
 *   forRoll: "ac" (default) | "save" | "stealth" (#1452: lesser -> none);
 *   for a save `attacker` is the area's origin (`pointOrigin: true`, #4333: it has no size), for Stealth the observer.
 *   attacker/target: {id, gx, gy, size}; creatures: other tokens
 *   {id, gx, gy, size, cells?} (caller drops defeated/removed ones; allies
 *   count; `cells` = every {gx, gy} the creature occupies, #1869);
 *   sharedWith (#3985): truthy when the target's united partner shares the target's own space (Lesser cover; the caller omits the key otherwise).
 * @returns {{level: string, bonus: number, source: string}}
 */
export function coverBetween(input) {
  const result = coverBetweenForAc(input);
  const forRoll = input?.forRoll;
  if ((forRoll === "save" || forRoll === "stealth") && result.level === "lesser") return NONE();
  return result;
}

function coverBetweenForAc(input) {
  try {
    const { attacker, target, creatures, coverCells, targetEffectLevel, lineBlocked, sharedWith } = input ?? {};
    if (!finiteCell(attacker) || !finiteCell(target)) return NONE();
    if (lineBlocked) return { level: "noLineOfEffect", bonus: 0, source: "wall" };

    let level = "none";
    let source = "none";
    const consider = (candidate, why) => {
      if (COVER_LEVELS.indexOf(candidate) > COVER_LEVELS.indexOf(level)) {
        level = candidate;
        source = why;
      }
    };

    // Compute the target's own effect first so an adjacent attacker (no cell
    // strictly between) still faces it.
    if (targetEffectLevel && targetEffectLevel !== "none" && COVER_LEVELS.includes(targetEffectLevel)) {
      consider(targetEffectLevel, "takeCover");
    }

    // #3985: We Are One: the target's united partner shares its space, so it gives Lesser cover. A creature in the target's own cell is never
    // "between" (the path's last cell is the target's), so the caller says so; the attacker's own partner is the caller's to leave out.
    if (sharedWith) consider("lesser", "sharedSpace");

    const path = lineCells(attacker, target);
    if (path.length > 2) {
      const between = new Map(path.slice(1, -1).map((c) => [`${c.gx},${c.gy}`, c]));
      // #4333: an area effect's point of origin is not a creature and has no size (Player Core p. 424 draws the line from the point of origin and is silent on "you"):
      // the caller marks it `pointOrigin`, and then the blocker is compared against the target only. Any other attacker of unknown size stays conservative (lesser).
      const endpointSizes = [...(attacker.pointOrigin === true ? [] : [sizeIndex(attacker.size)]), sizeIndex(target.size)];
      for (const c of Array.isArray(creatures) ? creatures : []) {
        if (!finiteCell(c) || c.id === attacker.id || c.id === target.id) continue;
        // #1869: a multi-cell creature is judged by its whole space, not its
        // top-left cell; `cells` is its footprint, absent for a one-cell one.
        const body = Array.isArray(c.cells) && c.cells.length ? c.cells : [c];
        if (!body.some((cell) => finiteCell(cell) && between.has(`${cell.gx},${cell.gy}`))) continue;
        const idx = sizeIndex(c.size);
        const twoLarger = idx >= 0 && endpointSizes.every((e) => e >= 0 && idx >= e + 2);
        if (twoLarger) consider("standard", "largeCreature");
        else consider("lesser", "creature");
      }
      for (const c of Array.isArray(coverCells) ? coverCells : []) {
        if (finiteCell(c) && between.has(`${c.gx},${c.gy}`)) consider("standard", "coverItem");
      }
    }
    return { level, bonus: COVER_BONUS[level], source };
  } catch {
    return NONE();
  }
}
