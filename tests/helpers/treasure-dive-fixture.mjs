// tests/helpers/treasure-dive-fixture.mjs
// #2217: fixtures for the Treasure Dive path tests -- the real pf2e 8.7.2 item text, a `hoard` Scene marker Region in the live shape
// (a Collection with `.contents`, `region.shapes`, `testPoint`), a Fortune Dragon combatant and a walled board.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { SCENE_MARKER_BEHAVIOR_TYPE } from "../../scripts/scene-marker.mjs";
import { COVERED_FLAG } from "../../scripts/treasure-dive.mjs";
import { G, makeCombatant, makeCombat } from "./feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
export const CARRY_FIXTURE = load("tests/fixtures/npc-carry-ability-slice.json");
export const CARRY_TABLE_DATA = load("data/npc-carry-abilities.json");
const ADULT_TEXT = CARRY_FIXTURE.entries.filter((e) => e.name === "Treasure Dive").find((f) => f.actors.includes("Fortune Dragon (Adult)")).item.system.description.value;
export const ADULT_DC = Number(/reflex\|dc:(\d+)/.exec(ADULT_TEXT)[1]);

export const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

export function diveItem(text = ADULT_TEXT) {
  return {
    id: "td1", name: "Treasure Dive", slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: text } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

/** A `hoard` Region over grid cells [gx0..gx1] x [gy0..gy1], live shape: `shapes` rectangles, behaviors as a Collection, testPoint from the shapes. */
export function hoardRegion({ gx0, gy0, gx1 = gx0, gy1 = gy0, slug = "hoard", name = "Dragon's hoard" }) {
  const shapes = [{ type: "rectangle", x: gx0 * G, y: gy0 * G, width: (gx1 - gx0 + 1) * G, height: (gy1 - gy0 + 1) * G, rotation: 0, hole: false }];
  return {
    name, shapes,
    getFlag: () => undefined,
    behaviors: { contents: [{ type: SCENE_MARKER_BEHAVIOR_TYPE, disabled: false, system: { slug } }] },
    testPoint: ({ x, y }) => shapes.some((s) => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height),
  };
}

export function dragonOf({ gx, gy, speed = 40, size = 1 } = {}) {
  const item = diveItem();
  const d = makeCombatant({ id: "dragon", gx, gy, disposition: -1, action: [item], speed });
  d.token.width = size; d.token.height = size; d.token.elevation = 0;
  d.actor.name = "Fortune Dragon (Adult)";
  d.actor.items = [item];
  d.actor.conditions = [];
  const flags = { agentControlled: true };
  d.getFlag = vi.fn((_m, key) => flags[key]);
  d.setFlag = vi.fn(async (_m, key, value) => { flags[key] = value; return value; });
  d.flags = flags;
  return { d, item };
}

export function foe({ id, gx, gy, disposition = 1 }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.token.width = 1; c.token.height = 1; c.token.elevation = 0;
  c.actor.conditions = [];
  return c;
}

/** A creature whose Reflex save rolls `outcome`. */
export function victim({ id, gx, gy, disposition = 1, outcome = "failure" }) {
  const c = foe({ id, gx, gy, disposition });
  c.actor.hasCondition = vi.fn(() => false);
  c.actor.increaseCondition = vi.fn(async () => {});
  c.actor.saves = {
    reflex: {
      roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
        return { degreeOfSuccess: 1 };
      }),
    },
  };
  return c;
}

/** A vertical wall on the line x = gx (between columns gx-1 and gx), rows [gy0, gy1], and a horizontal one on y = gy over columns [gx0, gx1]. */
export const vWall = (gx, gy0, gy1) => ({ c: [gx * G, gy0 * G, gx * G, (gy1 + 1) * G], move: 20, door: 0, ds: 0 });
export const hWall = (gy, gx0, gx1) => ({ c: [gx0 * G, gy * G, (gx1 + 1) * G, gy * G], move: 20, door: 0, ds: 0 });

/** A board: the dragon, the approach target `pc`, `others`, the scene's `regions` (a live Collection) and `walls`. */
export function diveBoard({ dragon, pc = { gx: 14, gy: null }, others = [], regions = [], walls = [], rows = 3, width = 20 }) {
  const target = foe({ id: "pc", gx: pc.gx, gy: pc.gy ?? dragon.d.token.y / G });
  const all = [target, ...others];
  const combat = makeCombat(dragon.d, all, { picks: [], width, actionsRemaining: 3 });
  combat.scene.height = rows * G;
  combat.scene.regions = { contents: regions, filter: (fn) => regions.filter(fn) };
  combat.scene.walls = { contents: walls };
  combat.turns = [dragon.d, ...all];
  combat.combatants = Object.assign([dragon.d, ...all], { get: (id) => [dragon.d, ...all].find((c) => c.id === id) });
  combat.round = 1;
  return { combat, dragon: dragon.d, item: dragon.item, pc: target };
}
export { G, COVERED_FLAG };
