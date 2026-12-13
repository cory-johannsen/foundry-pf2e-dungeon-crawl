// tests/dungeon-combat-treasure-dive.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries, planNpcMove, getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { carryActionDescriptor, npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { hoardDiveDescriptor, hoardDiveEntry, isCoveredInRiches, applyHoardDive, finishHoardDive, COVERED_FLAG } from "../scripts/treasure-dive.mjs";
import { rollSaveWithReactions, pushTokenStraight } from "../scripts/dungeon-combat.mjs";
import { MODULE_ID } from "../scripts/combat-primitives.mjs";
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
    getFlag: () => undefined, // RegionDocument: the turn builder reads the hazardous flag of every Region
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
  combat.scene.regions = live ? { contents: regions, filter: (fn) => regions.filter(fn) } : regions; // a Foundry Collection has .contents and Array-like filter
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
    expect(isCoveredInRiches({ getFlag: () => false })).toBe(false); // a flag explicitly false is not covered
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

// ---------------------------------------------------------------------------------------------------------------------
// Execution: the saves, pushes, slot and covered flag (the real applyAgentDecision path).
// ---------------------------------------------------------------------------------------------------------------------

class LiveCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}

/** A creature whose Reflex save rolls `outcome` (it records the DC it was rolled at); `live` gives actor.conditions the Foundry Collection shape. */
function victim({ id, gx, gy, disposition = 1, outcome = "failure", size = 1, live = false, noSave = false }) {
  const c = foe({ id, gx, gy, disposition, size });
  c.actor.conditions = live ? new LiveCollection([]) : [];
  c.actor.hasCondition = vi.fn(function (slug) { return Array.from(this.conditions).some((x) => x.slug === slug); });
  c.actor.increaseCondition = vi.fn(async function (slug) {
    const list = Array.from(this.conditions);
    this.conditions = live ? new LiveCollection([...list, { id: slug, slug }].map((x, i) => [x.id ?? `c${i}`, x])) : [...list, { slug }];
  });
  c.actor.saves = noSave ? {} : {
    reflex: {
      roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
        return { degreeOfSuccess: 1 };
      }),
    },
  };
  return c;
}

/** A spontaneous spellcasting entry in the live (derived) shape: system.slots.slotN.{value,max}; `update` writes the new value back. */
function spontaneous(slots, { prepared = "spontaneous" } = {}) {
  const entry = { system: { prepared: { value: prepared }, slots: Object.fromEntries(Object.entries(slots).map(([k, [value, max]]) => [`slot${k}`, { value, max }])) } };
  entry.update = vi.fn(async (changes) => {
    for (const [path, v] of Object.entries(changes)) {
      const m = /^system\.slots\.(slot\d+)\.value$/.exec(path);
      if (m) entry.system.slots[m[1]].value = v;
    }
  });
  return entry;
}
const withSlots = (dragon, entries, { live = true } = {}) => { dragon.d.actor.spellcasting = live ? { contents: entries } : entries; return entries; };

const record = (combat) => combat.getFlag(MODULE_ID, "agentLog").at(-1);
const cardText = (combat) => JSON.stringify(record(combat));

async function dive(b) {
  b.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "treasure-dive", targetId: "pc" }];
  await getPendingAgentTurn(b.combat);
  return applyAgentDecision(b.combat, "dragon", "npcMove:td1:approach:pc", "r");
}

const hoardBoard = (others = [], opts = {}) => {
  const dragon = dragonOf({ gx: 3, gy: 0, ...(opts.dragon ?? {}) });
  const b = board({ dragon, others, regions: [region({ gx0: 4, gy0: 0 })], rows: 1, ...(opts.board ?? {}) });
  return { ...b, dragonOf: dragon };
};

describe("executing Treasure Dive: saves and pushes (#2217)", () => {
  it("Strides the full Speed (8 squares) past a creature on the route, which rolls Reflex at the row's DC", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "success" });
    const b = hoardBoard([a]);
    await dive(b);
    expect(cellOf(b.dragon)).toEqual({ gx: 11, gy: 0 });
    expect(a.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(a.actor.saves.reflex.roll.mock.calls[0][0].dc).toEqual({ value: ADULT.dc });
    expect(turnState(b.combat).actionsRemaining).toBe(1);
  });

  it.each([
    ["criticalSuccess", { gx: 6, gy: 0 }, false],
    ["success", { gx: 6, gy: 0 }, false],
    ["failure", { gx: 8, gy: 0 }, false],
    ["criticalFailure", { gx: 10, gy: 0 }, true],
  ])("a %s save leaves the creature at %o (Prone: %s)", async (outcome, cell, prone) => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome });
    const b = hoardBoard([a]);
    await dive(b);
    expect(cellOf(a)).toEqual(cell);
    expect(a.actor.increaseCondition).toHaveBeenCalledTimes(prone ? 1 : 0);
    if (prone) expect(a.actor.increaseCondition).toHaveBeenCalledWith("prone");
  });

  it("every creature on the path saves, allies and the dragon's own side included; a creature behind the start does not", async () => {
    const enemy = victim({ id: "enemy", gx: 5, gy: 0, outcome: "failure" });
    const ally = victim({ id: "ally", gx: 8, gy: 0, outcome: "failure", disposition: -1 });
    const beside = victim({ id: "beside", gx: 1, gy: 0, outcome: "failure" }); // west of the start: not on the route
    const b = hoardBoard([enemy, ally, beside]);
    await dive(b);
    expect(enemy.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(ally.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(beside.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(cellOf(enemy)).toEqual({ gx: 7, gy: 0 });
    expect(cellOf(ally)).toEqual({ gx: 10, gy: 0 });
  });

  it("a push stops short against another creature and the card says so", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "criticalFailure" });
    const blocker = victim({ id: "blocker", gx: 8, gy: 0, outcome: "success" });
    const b = hoardBoard([a, blocker]);
    await dive(b);
    expect(cellOf(a)).toEqual({ gx: 7, gy: 0 });
    expect(a.actor.increaseCondition).toHaveBeenCalledWith("prone"); // still knocked Prone
    expect(cardText(b.combat)).toMatch(/stopped by/);
  });

  it("a save that returns no result is a hand-resolve line; the others still resolve and the dive completes", async () => {
    const noSave = victim({ id: "nosave", gx: 5, gy: 0, noSave: true });
    const a = victim({ id: "a", gx: 7, gy: 0, outcome: "failure" });
    const b = hoardBoard([noSave, a]);
    await dive(b);
    expect(cellOf(a)).toEqual({ gx: 9, gy: 0 });
    expect(cardText(b.combat)).toMatch(/nosave.*resolve by hand/);
    expect(b.dragonOf.d.setFlag).toHaveBeenCalledWith(MODULE_ID, COVERED_FLAG, true);
  });

  it("a push that throws is isolated: logged, the other creature is still pushed, the dive completes", async () => {
    const bad = victim({ id: "bad", gx: 5, gy: 0, outcome: "failure" });
    bad.token.move = vi.fn(async () => { throw new Error("boom"); });
    const a = victim({ id: "a", gx: 8, gy: 0, outcome: "failure" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = hoardBoard([bad, a]);
    await dive(b);
    expect(cellOf(a)).toEqual({ gx: 10, gy: 0 });
    expect(cellOf(bad)).toEqual({ gx: 5, gy: 0 });
    expect(cardText(b.combat)).toMatch(/bad.*resolve by hand/);
    expect(b.dragonOf.d.setFlag).toHaveBeenCalled();
    err.mockRestore();
  });

  it("the live Collection shape of actor.conditions is knocked Prone like the plain one", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "criticalFailure", live: true });
    const b = hoardBoard([a]);
    await dive(b);
    expect(Array.from(a.actor.conditions).map((c) => c.slug)).toContain("prone");
  });

  it("a creature that is already Prone is not knocked Prone again", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "criticalFailure" });
    a.actor.conditions = [{ slug: "prone" }];
    const b = hoardBoard([a]);
    await dive(b);
    expect(a.actor.increaseCondition).not.toHaveBeenCalled();
    expect(cellOf(a)).toEqual({ gx: 10, gy: 0 });
  });

  it("no creature along the path: the card says so, the slot is still regained and the dragon is covered", async () => {
    const b = hoardBoard([]);
    const [slotEntry] = withSlots(b.dragonOf, [spontaneous({ 1: [1, 3] })]);
    await dive(b);
    expect(cardText(b.combat)).toContain("no creature along the path");
    expect(slotEntry.update).toHaveBeenCalledTimes(1);
    expect(b.dragonOf.d.flags[COVERED_FLAG]).toBe(true);
  });
});

describe("executing Treasure Dive: the slot, the covered flag and one dive per combat (#2217)", () => {
  it.each([
    ["the live Collection", true],
    ["a plain array", false],
  ])("regains one expended spontaneous slot, the highest rank short, once (%s)", async (_label, live) => {
    const b = hoardBoard([]);
    const [entry] = withSlots(b.dragonOf, [spontaneous({ 1: [1, 3], 2: [2, 2], 3: [0, 1] })], { live });
    await dive(b);
    expect(entry.update).toHaveBeenCalledTimes(1);
    expect(entry.update).toHaveBeenCalledWith({ "system.slots.slot3.value": 1 });
    expect(entry.system.slots.slot1.value).toBe(1);
    expect(cardText(b.combat)).toMatch(/regain/i);
  });

  it("ignores a prepared entry and regains nothing without an expended spontaneous slot: a card note, not an error, and still covered", async () => {
    const b = hoardBoard([]);
    const [prep, full] = withSlots(b.dragonOf, [spontaneous({ 1: [0, 3] }, { prepared: "prepared" }), spontaneous({ 1: [3, 3] })]);
    await dive(b);
    expect(prep.update).not.toHaveBeenCalled();
    expect(full.update).not.toHaveBeenCalled();
    expect(cardText(b.combat)).toMatch(/no expended spontaneous slot/i);
    expect(b.dragonOf.d.setFlag).toHaveBeenCalledWith(MODULE_ID, COVERED_FLAG, true);
  });

  it("a dragon with no spellcasting at all dives, notes no slot and is covered", async () => {
    const b = hoardBoard([]);
    await dive(b);
    expect(cardText(b.combat)).toMatch(/no expended spontaneous slot/i);
    expect(b.dragonOf.d.flags[COVERED_FLAG]).toBe(true);
  });

  it("a slot update that throws is a note, not a failed dive", async () => {
    const b = hoardBoard([]);
    const [entry] = withSlots(b.dragonOf, [spontaneous({ 1: [0, 3] })]);
    entry.update = vi.fn(async () => { throw new Error("locked"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await dive(b);
    expect(b.dragonOf.d.flags[COVERED_FLAG]).toBe(true);
    expect(cardText(b.combat)).toMatch(/slot/i);
    err.mockRestore();
  });

  it("after the dive the dragon is covered: the row is refused in the same combat, and a fresh combatant of a new combat is offered it", async () => {
    const b = hoardBoard([]);
    await dive(b);
    expect(isCoveredInRiches(b.dragon)).toBe(true);
    const again = computeNpcMoveEntries(b.combat, b.dragon, [b.pc], 3).find((e) => e.slug === "treasure-dive");
    expect(again).toBeUndefined();
    const fresh = board({ dragon: dragonOf({ gx: 3, gy: 0 }), regions: [region({ gx0: 4, gy0: 0 })] });
    expect(diveEntry(fresh)).toBeDefined();
  });

  it("a covered dragon picking Treasure Dive anyway spends nothing and does not move", async () => {
    const b = hoardBoard([]);
    b.dragonOf.d.flags[COVERED_FLAG] = true;
    await dive(b);
    expect(cellOf(b.dragon)).toEqual({ gx: 3, gy: 0 });
    expect(b.item.toMessage).not.toHaveBeenCalled();
    expect(turnState(b.combat).actionsRemaining).toBe(3);
  });

  it("names the hoard on the card", async () => {
    const b = hoardBoard([]);
    await dive(b);
    expect(cardText(b.combat)).toContain("Dragon's hoard");
  });

  it("a dragon defeated mid-Stride neither rolls saves nor is flagged", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "failure" });
    const b = hoardBoard([a]);
    b.dragon.token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); b.dragon.isDefeated = true; });
    await dive(b);
    expect(a.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(b.dragonOf.d.setFlag).not.toHaveBeenCalled();
  });
});

describe("finishHoardDive and applyHoardDive directly (#2217)", () => {
  const core = Object.freeze({ rollSaveWithReactions, pushTokenStraight });
  const plan = { hoardDive: { save: "reflex", dc: 33, pushFeet: 10, criticalPushFeet: 20 } };
  const cells = (from, to, gy = 0) => Array.from({ length: to - from + 1 }, (_, i) => ({ gx: from + i, gy }));

  function setup({ walls = [], others = [], width = 20 } = {}) {
    const dragon = dragonOf({ gx: 3, gy: 0 });
    const b = board({ dragon, others, regions: [region({ gx0: 4, gy0: 0 })], width, rows: 1 });
    b.combat.scene.walls = { contents: walls };
    return { ...b, dragonOf: dragon };
  }
  const walled = (gx) => ({ c: [gx * G, 0, gx * G, 1 * G], move: 20, door: 0, ds: 0 });

  it("a push into a wall stops short and reports the wall", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "failure" });
    const b = setup({ others: [a], walls: [walled(8)] }); // a wall on the east side of cell 7
    const out = await applyHoardDive(b.combat, b.dragon, plan, cells(3, 11), core);
    expect(cellOf(a)).toEqual({ gx: 7, gy: 0 });
    expect(out.results[0]).toMatchObject({ targetId: "a", outcome: "failure" });
    expect(out.results[0].text).toMatch(/wall/);
    expect(out.pushed).toEqual(["a"]);
  });

  it("a push off the map edge stops short", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "criticalFailure" });
    const b = setup({ others: [a], width: 8 });
    const out = await applyHoardDive(b.combat, b.dragon, plan, cells(3, 6), core);
    expect(cellOf(a)).toEqual({ gx: 7, gy: 0 });
    expect(out.results[0].text).toMatch(/pushed 5 ft/);
  });

  it("with no walked step (disrupted before moving, or no room to Stride) there are no saves and no flag", async () => {
    const a = victim({ id: "a", gx: 4, gy: 0, outcome: "failure" });
    const b = setup({ others: [a] });
    const planned = { walk: { start: { gx: 3, gy: 0 }, waypoint: { steps: cells(4, 8) } } };
    const result = { riders: [] };
    await finishHoardDive(b.combat, b.dragon, b.item, plan, planned, { disrupted: true }, result, { gridSize: G, gridDistanceFt: 5 }, core); // the token is still at the start
    expect(a.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(b.dragonOf.d.setFlag).not.toHaveBeenCalled();
    expect(result.riders ?? []).toEqual([]);
    expect(result.gmNote).toMatch(/disrupted before moving.*not covered in riches/);
    const stood = { walk: { start: { gx: 3, gy: 0 }, waypoint: { steps: [] } } };
    await finishHoardDive(b.combat, b.dragon, b.item, plan, stood, { disrupted: false }, { riders: [] }, { gridSize: G, gridDistanceFt: 5 }, core);
    expect(b.dragonOf.d.setFlag).not.toHaveBeenCalled();
  });

  it("a Stride disrupted part-way saves only the creatures along the squares actually walked", async () => {
    const near = victim({ id: "near", gx: 5, gy: 0, outcome: "failure" });
    const far = victim({ id: "far", gx: 9, gy: 0, outcome: "failure" });
    const b = setup({ others: [near, far] });
    b.dragon.token.x = 6 * G; // the Stride was stopped on cell 6
    const planned = { walk: { start: { gx: 3, gy: 0 }, waypoint: { steps: cells(4, 11) } } };
    const result = { riders: [] };
    await finishHoardDive(b.combat, b.dragon, b.item, plan, planned, { disrupted: true }, result, { gridSize: G, gridDistanceFt: 5 }, core);
    expect(near.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(b.dragonOf.d.setFlag).toHaveBeenCalledWith(MODULE_ID, COVERED_FLAG, true);
  });

  it("never throws, even without a combatant flag API, a broken path or a missing save", async () => {
    const b = setup({ others: [victim({ id: "a", gx: 6, gy: 0, noSave: true })] });
    delete b.dragon.setFlag;
    const out = await applyHoardDive(b.combat, b.dragon, plan, cells(3, 11), core);
    expect(out.lines.join(" ")).toMatch(/resolve by hand/);
    await expect(applyHoardDive(b.combat, b.dragon, plan, null, core)).resolves.toBeTruthy();
    await expect(applyHoardDive(b.combat, null, plan, cells(3, 4), core)).resolves.toBeTruthy();
  });

  it("only creatures whose squares the path crosses save: one beside the route (not overlapped) does not", async () => {
    const dragon = dragonOf({ gx: 3, gy: 0 });
    const beside = victim({ id: "beside", gx: 6, gy: 1, outcome: "failure" });
    const on = victim({ id: "on", gx: 7, gy: 0, outcome: "failure" });
    const b = board({ dragon, others: [beside, on], regions: [region({ gx0: 4, gy0: 0 })], rows: 3 });
    await applyHoardDive(b.combat, b.dragon, plan, cells(3, 11, 0), core);
    expect(beside.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(on.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });

  it("a save roller that returns nothing is a hand-resolve line and the creature is not pushed", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "failure" });
    const b = setup({ others: [a] });
    const out = await applyHoardDive(b.combat, b.dragon, plan, cells(3, 11, 0), { ...core, rollSaveWithReactions: async () => null });
    expect(out.lines.join(" ")).toMatch(/a: no save result -- resolve by hand/);
    expect(cellOf(a)).toEqual({ gx: 6, gy: 0 });
    expect(out.results).toEqual([]);
  });

  it("rolls the saves with the check dialogs off and restores the setting", async () => {
    const a = victim({ id: "a", gx: 6, gy: 0, outcome: "success" });
    const b = setup({ others: [a] });
    globalThis.game.user.flags.pf2e.settings.showCheckDialogs = true;
    await applyHoardDive(b.combat, b.dragon, plan, cells(3, 11, 0), core);
    const values = globalThis.game.user.update.mock.calls.map(([u]) => u["flags.pf2e.settings.showCheckDialogs"]);
    expect(values).toEqual([false, true]);
  });
});
