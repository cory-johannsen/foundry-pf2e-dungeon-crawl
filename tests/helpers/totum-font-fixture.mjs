import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { validateFireTable } from "../../scripts/npc-fire-abilities.mjs";
import { makeCombatant, makeCombat, makeStrike, makeWeapon } from "./feat-execution-fixture.mjs";

// #1980: shared fixtures for the Totum Font attunement-family tests: the real compendium items (pf2e 8.7.2, the
// slice generated from pathfinder-monster-core-2) and a font combatant wired like the NPC move tests.
const load = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
export const SLICE = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
export const TABLE = validateFireTable(load("data/npc-fire-abilities.json")).entries;
export const dataOf = (name) => SLICE.find((e) => e.name === name).item;

/** A font ability item: the real compendium data with the spy methods an executed ability needs. */
export function fontItem(name, id, { cost } = {}) {
  const data = structuredClone(dataOf(name));
  return {
    ...data,
    id,
    slug: null,
    type: "action",
    system: { ...data.system, frequency: data.system.frequency ?? null, ...(cost ? { actions: { value: cost } } : {}) },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A tendril Strike (reach 10) whose attack roll posts a chat message with `outcome`. */
export function tendril(outcome = "success", slug = "tendril") {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }), { reach: 10 });
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  }
  return strike;
}

/** The font as a combatant: `items` are its action items; roll options as the live `getRollOptions()` Array
 * (null leaves the method off, an unreadable list). */
export function makeFont({ items, options = [], flySpeed = 60, strikes = [tendril()], gx = 0 } = {}) {
  const mover = makeCombatant({ id: "npc", gx, gy: 1, disposition: -1, action: items, actions: strikes, speed: 25 });
  if (flySpeed) mover.actor.system.movement.speeds.fly = { value: flySpeed };
  if (options !== null) mover.actor.getRollOptions = () => options;
  mover.actor.items = Object.assign([...items], { get: (id) => items.find((i) => i.id === id) });
  return mover;
}

export function setupFont({ items, foes, picks, options, flySpeed, strikes, gx, width = 24, actionsRemaining = 3 }) {
  const mover = makeFont({ items, options, flySpeed, strikes, gx });
  const combat = makeCombat(mover, foes, { picks, width, actionsRemaining, mapIncrement: 0 });
  combat.turns = [mover, ...foes];
  return { mover, combat };
}

export const foeOf = (id, gx, gy = 1) => makeCombatant({ id, gx, gy, disposition: 1 });

/** The turn's Strike log as #933 stores it on the combat (a plain flag object; `records` an Array). */
export const setStrikeLog = (combat, records, combatantId = "npc") => combat.setFlag("pf2e-dungeon-crawl", "agentStrikeLog", { combatantId, round: combat.round, records });
