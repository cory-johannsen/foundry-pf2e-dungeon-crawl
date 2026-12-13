// tests/dungeon-combat-treasure-dive.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries, planNpcMove, getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { carryActionDescriptor, npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { hoardDiveDescriptor, hoardDiveEntry, isCoveredInRiches, COVERED_FLAG } from "../scripts/treasure-dive.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { SCENE_MARKER_BEHAVIOR_TYPE, resetMarkerNotes } from "../scripts/scene-marker.mjs";
import { G, installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #2217: Treasure Dive (Distracted Zaluraak and the Fortune Dragons). Real pf2e 8.7.2 texts (the carry-ability slice) and the reviewed rows.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const FIXTURES = fixture.entries.filter((e) => e.name === "Treasure Dive");
const NAMES = FIXTURES.flatMap((f) => f.actors.map((actor) => ({ actor, text: f.item.system.description.value, dc: Number(/reflex\|dc:(\d+)/.exec(f.item.system.description.value)[1]) })));
const ADULT = NAMES.find((n) => n.actor === "Fortune Dragon (Adult)");
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

export function diveItem(text = ADULT.text, { actions = 2, actionType = "action" } = {}) {
  return {
    id: "td1", name: "Treasure Dive", slug: null, type: "action",
    system: { actionType: { value: actionType }, actions: { value: actions }, traits: { value: [] }, frequency: null, description: { value: text } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

const behavior = (slug, { disabled = false } = {}) => ({ type: SCENE_MARKER_BEHAVIOR_TYPE, disabled, system: { slug } });
/** A Region over grid cells [gx0..gx1] x [gy0..gy1]; `live` gives the Foundry Collection shape (`.contents`) for behaviors. */
export function region({ gx0, gy0, gx1 = gx0, gy1 = gy0, slug = "hoard", live = false, disabled = false, name = "Dragon's hoard" }) {
  const behaviors = [behavior(slug, { disabled })];
  return {
    name,
    behaviors: live ? { contents: behaviors } : behaviors,
    testPoint: ({ x, y }) => x >= gx0 * G && x < (gx1 + 1) * G && y >= gy0 * G && y < (gy1 + 1) * G,
  };
}

/** A Fortune Dragon-style combatant; `covered` seeds the coveredInRiches combatant flag (getFlag/setFlag like a live combatant). */
export function dragonOf({ id = "dragon", gx, gy, size = 1, text = ADULT.text, speed = 40, covered = false, itemOpts = {}, name = ADULT.actor }) {
  const item = diveItem(text, itemOpts);
  const d = makeCombatant({ id, gx, gy, disposition: -1, action: [item], speed });
  d.token.width = size; d.token.height = size; d.token.elevation = 0;
  d.actor.name = name;
  d.actor.items = [item];
  d.actor.conditions = [];
  const flags = { agentControlled: true, ...(covered ? { [COVERED_FLAG]: true } : {}) };
  d.getFlag = vi.fn((_m, key) => flags[key]);
  d.setFlag = vi.fn(async (_m, key, value) => { flags[key] = value; return value; });
  d.flags = flags;
  return { d, item };
}

export function foe({ id, gx, gy, disposition = 1, size = 1 }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.token.width = size; c.token.height = size; c.token.elevation = 0;
  c.actor.conditions = [];
  return c;
}

/** A board: the dragon, a PC far east as the approach target, `others`, and the scene's `regions` (an array, or a `.contents` Collection when live). */
export function board({ dragon, others = [], regions = [], live = false, rows = 3, width = 20, actionsRemaining = 3 }) {
  const pc = foe({ id: "pc", gx: 14, gy: dragon.d.token.y / G });
  const all = [pc, ...others];
  const combat = makeCombat(dragon.d, all, { picks: [], width, actionsRemaining });
  combat.scene.height = rows * G;
  combat.scene.regions = live ? { contents: regions } : regions;
  combat.turns = [dragon.d, ...all];
  combat.combatants = Object.assign([dragon.d, ...all], { get: (id) => [dragon.d, ...all].find((c) => c.id === id) });
  combat.round = 1;
  return { combat, dragon: dragon.d, item: dragon.item, pc };
}

const diveEntry = (b, remaining = 3) => computeNpcMoveEntries(b.combat, b.dragon, [b.pc], remaining).find((e) => e.slug === "treasure-dive");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  resetMarkerNotes();
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

describe("Treasure Dive is offered only beside a hoard Region (#2217)", () => {
  it.each([
    ["inside the Region", 4, 1, { gx0: 4, gy0: 1 }],
    ["adjacent (one square west)", 3, 1, { gx0: 4, gy0: 1 }],
    ["adjacent (diagonal)", 3, 0, { gx0: 4, gy0: 1 }],
    ["standing in a wider Region", 5, 1, { gx0: 4, gy0: 0, gx1: 6, gy1: 2 }],
  ])("%s: offered as a 2-action land move with the hoardDive plan", (_label, gx, gy, area) => {
    const b = board({ dragon: dragonOf({ gx, gy }), regions: [region(area)] });
    const entry = diveEntry(b);
    expect(entry).toMatchObject({ kind: "move", cost: 2, name: "Treasure Dive" });
    expect(entry.plan).toMatchObject({
      kind: "move", modes: ["land"], speedFactor: 1, passThroughEnemies: true, pathDamage: null,
      hoardDive: { save: "reflex", dc: ADULT.dc, pushFeet: 10, criticalPushFeet: 20 },
    });
    expect(entry.carryAction).toBeUndefined();
  });

  it("is not offered two squares from the Region, or with no Region, or with a Region labelled otherwise, or a disabled one", () => {
    expect(diveEntry(board({ dragon: dragonOf({ gx: 2, gy: 1 }), regions: [region({ gx0: 4, gy0: 1 })] }))).toBeUndefined();
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [] }))).toBeUndefined();
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [region({ gx0: 4, gy0: 1, slug: "treasury" })] }))).toBeUndefined();
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [region({ gx0: 4, gy0: 1, disabled: true })] }))).toBeUndefined();
  });

  it("a scene with no hoard Region whispers the GM the missing marker once", () => {
    const b = board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [] });
    b.combat.scene.id = "no-hoard-scene";
    diveEntry(b);
    diveEntry(b);
    const calls = globalThis.ChatMessage.create.mock.calls.filter(([m]) => /hoard/.test(m?.content ?? ""));
    expect(calls).toHaveLength(1);
    expect(calls[0][0].content).toContain("No Scene marker Region");
  });

  it("is not offered to a dragon covered in riches (the combatant flag), and is again once the flag is gone", () => {
    const covered = board({ dragon: dragonOf({ gx: 3, gy: 1, covered: true }), regions: [region({ gx0: 4, gy0: 1 })] });
    expect(isCoveredInRiches(covered.dragon)).toBe(true);
    expect(diveEntry(covered)).toBeUndefined();
    const fresh = board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [region({ gx0: 4, gy0: 1 })] });
    expect(isCoveredInRiches(fresh.dragon)).toBe(false);
    expect(diveEntry(fresh)).toBeDefined();
    // a different combatant of the same combat is its own flag (a new combat's combatant starts unflagged)
    expect(isCoveredInRiches({ getFlag: () => undefined })).toBe(false);
    expect(isCoveredInRiches({})).toBe(false);
  });

  it("the live shapes read the same: Region collections with .contents, behaviors Collections, a 2x2 token", () => {
    const live = board({ dragon: dragonOf({ gx: 2, gy: 1, size: 2 }), regions: [region({ gx0: 4, gy0: 1, live: true })], live: true });
    expect(diveEntry(live)).toBeDefined(); // the footprint (cells 2-3) is adjacent to cell 4
    const far = board({ dragon: dragonOf({ gx: 1, gy: 1, size: 2 }), regions: [region({ gx0: 4, gy0: 1, live: true })], live: true });
    expect(diveEntry(far)).toBeUndefined(); // cells 1-2 are two squares away
    const below = board({ dragon: dragonOf({ gx: 2, gy: 0, size: 2 }), regions: [region({ gx0: 3, gy0: 2, live: true })], live: true, rows: 4 });
    expect(diveEntry(below)).toBeDefined(); // diagonal under a 2x2 footprint
  });

  it("costs the item's own actions: not offered with one action left, offered with two", () => {
    const b = board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [region({ gx0: 4, gy0: 1 })] });
    expect(diveEntry(b, 1)).toBeUndefined();
    expect(diveEntry(b, 2)).toMatchObject({ cost: 2 });
    const three = board({ dragon: dragonOf({ gx: 3, gy: 1, itemOpts: { actions: 3 } }), regions: [region({ gx0: 4, gy0: 1 })] });
    expect(diveEntry(three, 2)).toBeUndefined();
    expect(diveEntry(three, 3)).toMatchObject({ cost: 3 });
  });

  it("is not offered when the text drifted, and not for a passive or reaction item", () => {
    const regions = [region({ gx0: 4, gy0: 1 })];
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1, text: `${ADULT.text}<p>The dragon is also invisible.</p>` }), regions }))).toBeUndefined();
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1, text: ADULT.text.replace("dc:33", "dc:99") }), regions }))).toBeUndefined();
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1, itemOpts: { actionType: "passive" } }), regions }))).toBeUndefined();
    expect(diveEntry(board({ dragon: dragonOf({ gx: 3, gy: 1, itemOpts: { actionType: "reaction" } }), regions }))).toBeUndefined();
  });

  it.each(NAMES.map((n) => [n.actor, n]))("%s is offered with its own text's DC (the nine stat blocks, five rows)", (_name, n) => {
    const b = board({ dragon: dragonOf({ gx: 3, gy: 1, text: n.text, name: n.actor }), regions: [region({ gx0: 4, gy0: 1 })] });
    expect(diveEntry(b).plan.hoardDive).toMatchObject({ save: "reflex", dc: n.dc, pushFeet: 10, criticalPushFeet: 20 });
    expect(hoardDiveEntry(b.dragon, b.item)).toMatchObject({ name: "Treasure Dive", heldBy: expect.arrayContaining([n.actor]) });
  });

  it("the nine names cover the five distinct texts", () => {
    expect(NAMES).toHaveLength(9);
    expect(new Set(NAMES.map((n) => n.dc))).toEqual(new Set([24, 27, 33, 38, 43]));
  });

  it("holding a grab, the row is still its own descriptor: carryActionDescriptor never claims it", async () => {
    const dragon = dragonOf({ gx: 3, gy: 1 });
    const b = board({ dragon, regions: [region({ gx0: 4, gy0: 1 })] });
    const held = foe({ id: "held", gx: 2, gy: 1 });
    held.actor.conditions = [{ slug: "grabbed" }];
    b.combat.combatants.push(held);
    await recordGrab(b.combat, b.dragon, held, { limb: "claw" });
    expect(carryActionDescriptor(b.combat, b.dragon, b.item)).toBeNull();
    const entries = computeNpcMoveEntries(b.combat, b.dragon, [b.pc], 3).filter((e) => e.slug === "treasure-dive");
    expect(entries).toHaveLength(1);
    expect(entries[0].plan.hoardDive).toBeTruthy();
    expect(entries[0].carryAction).toBeUndefined();
  });

  it("the descriptor chain returns the hoard descriptor (and null off the hoard)", () => {
    const at = board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [region({ gx0: 4, gy0: 1 })] });
    expect(npcMoveDescriptorFor(at.combat, at.dragon, at.item)).toMatchObject({ cost: 2, plan: { hoardDive: { dc: ADULT.dc } } });
    expect(hoardDiveDescriptor(at.combat, at.dragon, at.item, () => false)).toBeNull();
    const off = board({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [] });
    expect(npcMoveDescriptorFor(off.combat, off.dragon, off.item)).toBeNull();
  });
});

describe("the Stride passes through enemies and allies (#2217)", () => {
  it("a one-row corridor with an enemy and an ally on the route still gives a walk that ends beside the target", () => {
    const dragon = dragonOf({ gx: 3, gy: 0 });
    const enemy = foe({ id: "enemy", gx: 6, gy: 0, disposition: 1 });
    const ally = foe({ id: "ally", gx: 8, gy: 0, disposition: -1 });
    const b = board({ dragon, others: [enemy, ally], regions: [region({ gx0: 4, gy0: 0 })], rows: 1, width: 20 });
    b.pc.token.x = 12 * G; // the approach target, 8 squares away: the Stride ends beside it
    const d = npcMoveDescriptorFor(b.combat, b.dragon, b.item);
    const planned = planNpcMove(b.combat, b.dragon, d, "approach", b.pc);
    expect(planned.ok).toBe(true);
    const steps = planned.walk.waypoint.steps;
    expect(steps.some((c) => c.gx === 6)).toBe(true);
    expect(steps.some((c) => c.gx === 8)).toBe(true);
    expect(steps.at(-1)).toEqual({ gx: 11, gy: 0 });
  });
});
