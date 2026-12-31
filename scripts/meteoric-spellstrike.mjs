/**
 * #2225: Meteoric Spellstrike (pf2e 8.7.2, Magus level 10, a 2-action `feat`): "Make a Spellstrike with a ranged weapon or ranged
 * unarmed attack against a target within the ranged weapon or unarmed attack's first range increment. The spell you cast for the
 * Spellstrike can't be a cantrip or focus spell. Each creature in a line between you and the target, excluding you and the target,
 * takes damage equal to double the spell's rank. Determine the damage type as described in Arcane Cascade."
 *
 * The Strike itself is the plain Spellstrike executor (`executeSpellstrike`); this module holds what is particular to the feat:
 *  - `meteoricStrikes` / `meteoricReachFeet`: the ready ranged or thrown Strikes and their first range increment;
 *  - `creaturesOnLine`: who stands on the straight line between the Magus and the target (built on `lineCells`);
 *  - `applyMeteoricTrail`: the flat damage to each of them, through the system's own `applyDamage`;
 *  - `readMeteoricType`: force, or the type the Arcane Cascade record carries.
 * The trail does not depend on the Strike hitting: the text gives the damage to the creatures on the line, not to a hit.
 *
 * Shapes read (pf2e 8.7.2 / the module's own readers): a Strike is an element of `actor.system.actions` (`type: "strike"`, `.item`);
 * `item.system.range` is a bare Number on a weapon, `{ increment }` on a live NPC thrown attack, or null with a `thrown-N` trait
 * (`rangeIncrementFeet`); a token's `x`, `y`, `width`, `height` are pixels / grid units as `footprintCells` reads them.
 * `hasLineOfSight` and `applyDefeat` are passed in by the caller (they live in the combat modules this one must not import).
 */
import { anySegmentSees } from "./troop-reach.mjs"; // #4534
import { isMeleeStrikeAction, strikeUsable, footprintCells, tokenCell } from "./combat-primitives.mjs";
import { lineCells } from "./cover-items.mjs";
import { ARCANE_CASCADE_STANCE_SLUG } from "./spellstrike.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const ARCANE_CASCADE_TYPE_FLAG = "arcaneCascadeType";

/** The damage types a spell can deal (pf2e damage types); a record outside this set is unreadable. */
const DAMAGE_TYPES = new Set([
  "acid", "bleed", "bludgeoning", "cold", "electricity", "fire", "force", "mental", "piercing", "poison", "slashing", "sonic", "spirit", "vitality", "void",
]);

/** Double the spell's rank; 0 for anything but a positive whole rank. */
export function meteoricLineDamage(rank) {
  return Number.isInteger(rank) && rank >= 1 ? 2 * rank : 0;
}

/** The first range increment (feet) of a Strike, from the item's own `system.range` (a Number on a weapon, `{ increment }` on a
 * live NPC attack), or null. The `thrown-N` trait is deliberately not read: a dagger's melee Strike carries it too, and the system
 * gives a thrown weapon a separate Strike whose item has the range set. */
export function meteoricReachFeet(action) {
  const range = action?.item?.system?.range;
  const increment = Number(range !== null && typeof range === "object" ? range?.increment : range);
  return Number.isFinite(increment) && increment > 0 ? increment : null;
}

/** The ready Strikes with a finite first range increment that are not melee Strikes: a ranged weapon, a thrown weapon's own thrown
 * Strike or a ranged unarmed attack. */
export function meteoricStrikes(actor) {
  return (actor?.system?.actions ?? []).filter((a) => strikeUsable(a) && !isMeleeStrikeAction(a) && meteoricReachFeet(a) !== null);
}

/** The centre cell of a token's footprint (the cell `lineCells` starts from and ends on). */
function centreCell(token, gridSize) {
  const cells = footprintCells(token, gridSize);
  if (!cells.length) return tokenCell(token, gridSize);
  const gxs = cells.map((c) => c.gx);
  const gys = cells.map((c) => c.gy);
  return { gx: Math.floor((Math.min(...gxs) + Math.max(...gxs)) / 2), gy: Math.floor((Math.min(...gys) + Math.max(...gys)) / 2) };
}

/**
 * The combatants on the straight line between the Magus and the target: every alive combatant, other than the two, whose footprint
 * covers one of the cells strictly between their centre cells and to whom the Magus has line of effect. Allies, enemies and neutrals
 * alike; each once, in line order. Throws on a malformed combat (the caller catches).
 */
export function creaturesOnLine(combat, magus, target, { hasLineOfSight }) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const line = lineCells(centreCell(magus.token, gridSize), centreCell(target.token, gridSize)).slice(1, -1);
  const key = (c) => `${c.gx},${c.gy}`;
  const onLine = new Set(line.map(key));
  const found = [];
  for (const [index, cell] of line.entries()) {
    for (const c of Array.from(combat.combatants)) {
      if (!c?.token || c.id === magus.id || c.id === target.id || c.isDefeated || found.some((f) => f.c === c)) continue;
      if (!footprintCells(c.token, gridSize).some((fc) => key(fc) === key(cell))) continue;
      if (!onLine.has(key(cell)) || !anySegmentSees(magus, c, (a, b) => hasLineOfSight(combat, a, b))) continue; // #4534: from any segment
      found.push({ c, index });
    }
  }
  return found.map((f) => f.c);
}

/** `{ type, note }`: the damage type the trail uses. Force unless the Magus is in Arcane Cascade with a recorded type; a stance that
 * cannot be read, or one with no readable record (entered before this record existed), is force with a GM note. */
export function readMeteoricType(actor) {
  try {
    const effects = actor?.itemTypes?.effect;
    const inStance = effects && typeof effects[Symbol.iterator] === "function"
      ? [...effects].some((i) => i?.slug === ARCANE_CASCADE_STANCE_SLUG || (!i?.slug && String(i?.name ?? "").trim().toLowerCase() === "stance: arcane cascade"))
      : null;
    if (inStance === false) return { type: "force", note: null };
    const recorded = inStance === true ? actor.getFlag?.(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG) : undefined;
    if (typeof recorded === "string" && DAMAGE_TYPES.has(recorded)) return { type: recorded, note: null };
    return {
      type: "force",
      note: inStance === null
        ? "Meteoric Spellstrike: Arcane Cascade could not be read, force used -- change the type by hand if you cast a spell and then entered the stance this turn"
        : "Meteoric Spellstrike: Arcane Cascade type unreadable, force used -- change the type by hand if you cast a spell and then entered the stance this turn",
    };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2225: reading the Arcane Cascade type failed:`, err?.message ?? err);
    return { type: "force", note: "Meteoric Spellstrike: Arcane Cascade type unreadable, force used" };
  }
}

/**
 * The trail: each creature on the line takes `meteoricLineDamage(rank)` of `type` (no attack roll, no save; resistance and the rest
 * apply through the system's `applyDamage`). Never throws: a victim whose damage fails is named in a GM line and the others still
 * take theirs. Returns `{ hits: [{ targetId, damage }], line, gmLines }`.
 */
export async function applyMeteoricTrail(combat, combatant, target, { spell, rank, type = "force", typeNote = null, hasLineOfSight, applyDefeat, DamageRoll }) {
  const hits = [];
  const gmLines = typeNote ? [typeNote] : [];
  const label = spell?.name ?? "the spell";
  try {
    const damage = meteoricLineDamage(rank);
    if (!damage) {
      gmLines.push(`Meteoric Spellstrike: ${label} has no usable rank (${String(rank)}) -- the trail damage was not applied`);
      return { hits, line: null, gmLines };
    }
    const victims = creaturesOnLine(combat, combatant, target, { hasLineOfSight });
    for (const victim of victims) {
      try {
        const roll = new DamageRoll(`${damage}[${type}]`);
        await roll.evaluate();
        await victim.actor.applyDamage({ damage: roll, token: victim.token }); // dmg-reaction: counter a Spellstrike trail rider
        await applyDefeat(victim);
        hits.push({ targetId: victim.id, damage });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2225: Meteoric Spellstrike trail damage failed:`, err?.message ?? err);
        gmLines.push(`Meteoric Spellstrike: the trail damage to ${victim.name ?? victim.id} failed -- apply ${damage} ${type} by hand`);
      }
    }
    const line = hits.length
      ? `Meteoric Spellstrike (${label}): ${hits.map((h) => `${victims.find((v) => v.id === h.targetId)?.name ?? h.targetId} ${h.damage} ${type}`).join(", ")}`
      : victims.length ? null : "Meteoric Spellstrike: no creature on the line";
    return { hits, line, gmLines };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2225: Meteoric Spellstrike trail failed:`, err?.message ?? err);
    gmLines.push("Meteoric Spellstrike: the trail damage failed -- apply it by hand");
    return { hits, line: null, gmLines };
  }
}
