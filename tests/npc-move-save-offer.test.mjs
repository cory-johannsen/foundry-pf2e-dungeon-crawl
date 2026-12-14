import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries, executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { validateMoveSaveTable, setMoveSaveTable, moveSaveDescriptor } from "../scripts/npc-move-save.mjs";
import { describeNpcMove } from "../scripts/npc-move-parse.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2380 Task 4: the AI is offered a move-through-save ability only when its planned path catches an enemy; each (posture, target)
// option carries the advisory { enemies, allies } tally the agent already ranks by (enemies minus allies). Flying Wheel is never
// offered (Devour Tail is not tracked). Frequency and recharge are enforced; the two reaction-free moves say so.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const itemOf = (name, holder, extra = {}) => {
  const f = slice.find((s) => s.name === name && s.actor === holder);
  const item = Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
  Object.assign(item.system, extra);
  return item;
};
const unit = (id, gx, gy, disposition, { size = "med", cells = 1 } = {}) => {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.actor.system.traits.size.value = size; c.token.width = cells; c.token.height = cells; c.token.elevation = 0;
  return c;
};
const foe = (id, gx, gy, o) => unit(id, gx, gy, 1, o);
const ally = (id, gx, gy, o) => unit(id, gx, gy, -1, o);

function setup(item, others, { speeds = { land: { value: 30 }, fly: { value: 30 }, swim: { value: 30 } }, rows = 5, gy = 2, gx = 1, strikes = [] } = {}) {
  const mover = makeCombatant({ id: "npc", gx, gy, disposition: -1, action: [item], actions: strikes });
  mover.actor.system.movement.speeds = speeds;
  const combat = makeCombat(mover, others, { picks: [], width: 16, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = rows * 100;
  combat.turns = [mover, ...others];
  combat.combatants = Object.assign([mover, ...others], { get: (id) => [mover, ...others].find((c) => c.id === id) });
  return { mover, combat };
}
const offered = (combat, mover) => computeNpcMoveEntries(combat, mover, combat.combatants.filter((c) => c.id !== mover.id && c.token.disposition === 1), 3).filter((e) => e.itemId === "ab1");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  setMoveSaveTable(entries);
});
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); });

describe("an entry is offered only when its planned path catches an enemy", () => {
  it("Heavy Stride: an enemy in the way is caught (hits 1/0) and offered; a target with nobody on the way is not offered", () => {
    const mid = foe("mid", 3, 2), far = foe("far", 9, 2);
    const s = setup(itemOf("Heavy Stride", "Clay Effigy"), [mid, far], { rows: 1, gy: 0 });
    mid.token.y = 0; far.token.y = 0;
    const [entry] = offered(s.combat, s.mover);
    expect(entry.kind).toBe("move");
    expect(entry.validPostures.find((v) => v.posture === "approach" && v.targetId === "far").hits).toEqual({ enemies: 1, allies: 0 });
    const empty = setup(itemOf("Heavy Stride", "Clay Effigy"), [foe("alone", 9, 2)]);
    expect(offered(empty.combat, empty.mover)).toEqual([]);
  });

  it("the tally counts enemies and allies separately: an enemy and the target beside the line are 2 enemies, an ally beside it is 1 ally", () => {
    const item = itemOf("Burning Rush", "Striding Fire");
    const withAlly = setup(item, [foe("e", 4, 1), foe("t", 12, 2), ally("a", 6, 3)], { speeds: { land: { value: 40 } } });
    const [e1] = offered(withAlly.combat, withAlly.mover);
    expect(e1.validPostures.find((v) => v.posture === "approach" && v.targetId === "t").hits).toEqual({ enemies: 2, allies: 1 });
    const noAlly = setup(item, [foe("e", 4, 1), foe("t", 12, 2)], { speeds: { land: { value: 40 } } });
    const [e2] = offered(noAlly.combat, noAlly.mover);
    expect(e2.validPostures.find((v) => v.posture === "approach" && v.targetId === "t").hits).toEqual({ enemies: 2, allies: 0 });
  });

  it("a creature adjacent only at the START of the move is counted (the start cell is part of the path)", () => {
    const s = setup(itemOf("Burning Rush", "Striding Fire"), [foe("atStart", 0, 1), foe("t", 12, 2)], { speeds: { land: { value: 40 } } });
    const [entry] = offered(s.combat, s.mover);
    expect(entry.validPostures.find((v) => v.posture === "approach" && v.targetId === "t").hits).toEqual({ enemies: 2, allies: 0 });
  });

  it("Burning Rush counts a creature adjacent only at the END, and a Captivating Dance counts only creatures near the end", () => {
    const rush = setup(itemOf("Burning Rush", "Striding Fire"), [foe("end", 9, 3)], { speeds: { land: { value: 40 } } });
    expect(offered(rush.combat, rush.mover)).toHaveLength(1);
    const dance = setup(itemOf("Captivating Dance", "Baobhan Sith"), [foe("near", 6, 3)], { speeds: { land: { value: 30 } } });
    expect(offered(dance.combat, dance.mover)).toHaveLength(1);
    const farDance = setup(itemOf("Captivating Dance", "Baobhan Sith"), [foe("far", 14, 4)], { speeds: { land: { value: 30 } } });
    expect(offered(farDance.combat, farDance.mover)).toEqual([]);
  });
});

describe("Flying Wheel and Keelhaul", () => {
  it("Flying Wheel is never offered (it needs Devour Tail, which the module does not track), even beside a creature it could trample", () => {
    const hull = makeStrike(makeWeapon({ id: "w1", slug: "body" }));
    hull.label = "Body";
    const s = setup(itemOf("Flying Wheel", "Ouroboros"), [foe("a", 3, 2)], { speeds: { fly: { value: 40 } }, strikes: [hull] });
    expect(offered(s.combat, s.mover)).toEqual([]);
  });
  it("Keelhaul is offered as a Trample at the swim Speed", () => {
    const hull = makeStrike(makeWeapon({ id: "w1", slug: "hull" }));
    hull.label = "Hull";
    const s = setup(itemOf("Keelhaul", "Bone Ship"), [foe("a", 3, 2)], { speeds: { swim: { value: 30 } }, strikes: [hull] });
    const [entry] = offered(s.combat, s.mover);
    expect(entry.kind).toBe("trample");
    expect(entry.mode).toBe("swim");
  });
});

describe("reactions, frequency and recharge", () => {
  it("Burning Rush and Rainbow Flight are reaction-free; the others are not", () => {
    const flag = (name, holder) => moveSaveDescriptor({}, itemOf(name, holder)).plan.suppressReactions;
    expect([flag("Burning Rush", "Striding Fire"), flag("Rainbow Flight", "Larabay")]).toEqual([true, true]);
    expect([flag("Heavy Stride", "Clay Effigy"), flag("Awful Approach", "The Mistake"), flag("Captivating Dance", "Baobhan Sith")]).toEqual([false, false, false]);
  });
  it("Burning Rush plans a straight line", () => {
    expect(moveSaveDescriptor({}, itemOf("Burning Rush", "Striding Fire")).plan.straightLine).toBe(true);
  });
  it("Awful Approach: once per 10 minutes (live shape: { max, per, value }) is offered with a use left and not with none", () => {
    const watcher = foe("w", 4, 1), far = foe("far", 9, 2);
    const live = (value) => ({ frequency: { max: 1, per: "PT10M", value } });
    const withUse = setup(itemOf("Awful Approach", "The Mistake", live(1)), [watcher, far]);
    expect(offered(withUse.combat, withUse.mover)).toHaveLength(1);
    const spent = setup(itemOf("Awful Approach", "The Mistake", live(0)), [foe("w", 4, 1), foe("far", 9, 2)]);
    expect(offered(spent.combat, spent.mover)).toEqual([]);
  });
  it("Burning Rush is not offered again until its 1d4-round recharge has elapsed", async () => {
    const f = foe("end", 9, 3);
    const s = setup(itemOf("Burning Rush", "Striding Fire"), [f], { speeds: { land: { value: 40 } } });
    expect(offered(s.combat, s.mover)).toHaveLength(1);
    const result = await executeNpcMoveCandidate(s.combat, s.mover, { itemId: "ab1", posture: "approach", targetId: "end", cost: 2 });
    expect(result.performed).toBe(true);
    expect(offered(s.combat, s.mover)).toEqual([]);
  });
});

describe("Wailing Dive plans as a plain move (its end Strike is optional)", () => {
  it("is offered with no beak Strike at all", () => {
    const under = foe("under", 4, 2);
    const s = setup(itemOf("Wailing Dive", "Kongamato"), [under, foe("far", 9, 2)], { rows: 1, gy: 0 });
    under.token.y = 0; s.combat.combatants.find((c) => c.id === "far").token.y = 0;
    expect(offered(s.combat, s.mover)).toHaveLength(1);
  });
});

describe("what the reasoning model reads (describeNpcMove)", () => {
  const text = (name, holder, ctx = {}) => describeNpcMove(moveSaveDescriptor({}, itemOf(name, holder)).plan, { posture: "approach", targetName: "Goblin", ...ctx });
  it("names the save, who it reaches and what a failure risks, and the tally", () => {
    expect(text("Heavy Stride", "Clay Effigy", { hits: { enemies: 2, allies: 1 } })).toContain("Reflex DC 29 save for every creature whose space it enters: Prone; ≈2 enemies, 1 ally");
    expect(text("Wailing Dive", "Kongamato")).toContain("Will DC 30 save for every creature whose space it enters: Frightened 1 (Frightened 2 on a critical failure)");
    expect(text("Awful Approach", "The Mistake")).toContain("Fortitude DC 29 save for every living creature that sees it move: Sickened 1 (Sickened 2 on a critical failure)");
    expect(text("Captivating Dance", "Baobhan Sith")).toContain("Will DC 25 save for every creature within 30 ft at the end");
    expect(text("Burning Rush", "Striding Fire")).toContain("every creature adjacent at any point: Prone on a critical failure");
  });
  it("a Strike-damage entry names the Strike and its basic save", () => {
    expect(text("Whilring Slice", "Augur")).toContain("Reflex DC 16 save for every creature whose space it enters: damage of its blade Strike (basic)");
  });
});
