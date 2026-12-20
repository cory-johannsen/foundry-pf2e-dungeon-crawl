/**
 * #3161: Escape has the attack trait ("this action still has the attack trait", pf2e 8.7.2 actions/basic/escape.json), so every Escape's
 * check takes the multiple attack penalty of the creature's attacks so far this turn. The one place that turns a `mapIncrement` into the
 * pf2e Modifier list a roll takes (`[]` at the first attack). Shared by escape-grab.mjs and the older Escapes (mist, rune, web, swallow,
 * attach) through `executeEscapeMist`. Never imports dungeon-combat.mjs (#2388).
 */
import { maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The multiple attack penalty of the creature's next attack, as a pf2e Modifier list (`[]` at the first attack or without `game.pf2e.Modifier`). */
export function escapeMapModifiers(mapIncrement) {
  const value = maneuverMapPenalty({ attackNumber: (Number(mapIncrement) || 0) + 1, weaponIsAgile: false });
  if (!value) return [];
  const Modifier = globalThis.game?.pf2e?.Modifier;
  if (typeof Modifier !== "function") {
    console.warn(`${MODULE_ID} | #3161: game.pf2e.Modifier unavailable -- Escape rolled without the multiple attack penalty`);
    return [];
  }
  return [new Modifier({ slug: "multiple-attack-penalty", label: "PF2E.MultipleAttackPenalty", modifier: value, type: "untyped" })];
}
