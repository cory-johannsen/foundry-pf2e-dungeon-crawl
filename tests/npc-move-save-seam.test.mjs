import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { movementBlockedEdges } from "../scripts/combat-leaves-3.mjs";
import { setNpcAbilityImmunityUntil } from "../scripts/combat-leaves-2.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2380 Task 2 seam: the move executor rolls the move-save set after the walk (the real executeNpcMoveCandidate, the real
// #915 roller and applier), a Stride may pass through creatures up to the entry's size and not beyond, and a defeated or
// disrupted mover rolls nothing for cells it never reached.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const itemOf = (name, holder) => { const f = slice.find((s) => s.name === name && s.actor === holder); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }); };
const withSave = (c, degree, type = "reflex") => { c.actor.saves = { [type]: { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } }; return c; };
const foe = (id, gx, gy, size = "med", cells = 1) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.actor.system.traits.size.value = size; c.token.width = cells; c.token.height = cells; c.token.elevation = 0; return c; };
const candidate = (targetId = "far") => ({ itemId: "ab1", posture: "approach", targetId, cost: 2 });

// `rows`: the board's height; a one-row board is a corridor, so every route to the target passes through whoever stands in it.
function setup(item, foes, { speed = 30, rows = 8, gy = 3 } = {}) {
  const mover = makeCombatant({ id: "npc", gx: 1, gy, disposition: -1, action: [item], speed });
  mover.actor.system.movement.speeds = { land: { value: speed }, fly: { value: speed } };
  const combat = makeCombat(mover, foes, { picks: [], width: 14, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = rows * G;
  combat.turns = [mover, ...foes];
  return { mover, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  setMoveSaveTable(entries);
});
afterEach(() => { setMoveSaveTable(null); });

describe("a Stride passes through creatures up to the entry's size (movementBlockedEdges)", () => {
  const edges = (foes, passThroughHostiles) => {
    const mover = makeCombatant({ id: "m", gx: 0, gy: 0, disposition: -1 });
    const combat = makeCombat(mover, foes, { picks: [], width: 10 });
    return movementBlockedEdges(combat, mover, null, { passThroughHostiles });
  };
  const into = (blocked, gx, gy) => blocked({ gx: gx - 1, gy }, { gx, gy });
  it("false blocks every hostile and true none, as before", () => {
    const f = [foe("med", 3, 0), foe("big", 6, 0, "lg", 2)];
    expect(into(edges(f, false), 3, 0)).toBe(true);
    expect(into(edges(f, false), 6, 0)).toBe(true);
    expect(into(edges(f, true), 3, 0)).toBe(false);
    expect(into(edges(f, true), 6, 0)).toBe(false);
  });
  it("a size limit passes a creature at or below it and still blocks a larger one", () => {
    const f = [foe("med", 3, 0), foe("big", 6, 0, "lg", 2), foe("huge", 9, 0, "huge", 3)];
    const b = edges(f, "med");
    expect(into(b, 3, 0)).toBe(false);
    expect(into(b, 6, 0)).toBe(true);
    expect(into(b, 9, 0)).toBe(true);
    const h = edges(f, "huge");
    expect(into(h, 6, 0)).toBe(false);
    expect(into(h, 9, 0)).toBe(false);
  });
});

describe("the move executor's move-save seam", () => {
  it("Heavy Stride: walks through the Medium creature on the way, rolls its Reflex save once and not a creature the walk never reaches", async () => {
    const item = itemOf("Heavy Stride", "Clay Effigy");
    const mid = withSave(foe("mid", 3, 0), 1), unreached = withSave(foe("unreached", 11, 0), 1), far = withSave(foe("far", 8, 0), 1);
    const { mover, combat } = setup(item, [mid, unreached, far], { rows: 1, gy: 0 });
    const result = await executeNpcMoveCandidate(combat, mover, candidate());
    expect(result.performed).toBe(true);
    expect(mover.token.move).toHaveBeenCalled();
    expect(mid.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(unreached.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(result.results.map((r) => r.targetId)).toContain("mid");
    expect(result.riders.join(" ")).toMatch(/reflex save: .*mid/);
  });

  it("a Large creature in the way is not passed through: it is never rolled", async () => {
    const item = itemOf("Heavy Stride", "Clay Effigy");
    const big = withSave(foe("big", 3, 0, "lg", 2), 1), far = withSave(foe("far", 8, 0), 1);
    const { mover, combat } = setup(item, [big, far], { rows: 2, gy: 0 });
    await executeNpcMoveCandidate(combat, mover, candidate());
    expect(big.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("a mover defeated by its own walk (a reaction) rolls nothing", async () => {
    const item = itemOf("Heavy Stride", "Clay Effigy");
    const mid = withSave(foe("mid", 3, 0), 1), far = withSave(foe("far", 8, 0), 1);
    const { mover, combat } = setup(item, [mid, far], { rows: 1, gy: 0 });
    mover.token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); mover.isDefeated = true; });
    await executeNpcMoveCandidate(combat, mover, candidate());
    expect(mid.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("Burning Rush: a creature beside the straight line rolls once and a critical failure is knocked Prone; allies are rolled too", async () => {
    const item = itemOf("Burning Rush", "Striding Fire");
    const beside = withSave(foe("beside", 4, 4), 0), far = withSave(foe("far", 10, 3), 1);
    const ally = withSave(makeCombatant({ id: "ally", gx: 5, gy: 2, disposition: -1 }), 1);
    ally.token.elevation = 0;
    const { mover, combat } = setup(item, [beside, far], { speed: 30 });
    combat.combatants.push(ally);
    const result = await executeNpcMoveCandidate(combat, mover, candidate());
    expect(result.performed).toBe(true);
    expect(beside.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(ally.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(result.riders.join(" ")).toMatch(/beside criticalFailure/);
  });

  it("Awful Approach: a living creature that sees the move rolls Fortitude once; an undead one does not", async () => {
    const item = itemOf("Awful Approach", "The Mistake");
    const watcher = withSave(foe("watcher", 4, 2), 1, "fortitude"), skel = withSave(foe("skel", 4, 4), 1, "fortitude"), far = withSave(foe("far", 11, 3), 1, "fortitude");
    skel.actor.system.traits.value = ["undead"];
    const { mover, combat } = setup(item, [watcher, skel, far]);
    const result = await executeNpcMoveCandidate(combat, mover, candidate());
    expect(result.performed).toBe(true);
    expect(watcher.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(skel.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("Choking Swoop: flies through every creature's space, and only a creature that breathes rolls (live shape: items.contents, immunities; compendium: an items array)", async () => {
    const item = itemOf("Choking Swoop", "Smoke Creeper");
    const breather = withSave(foe("breather", 3, 0), 1, "fortitude"), noBreath = withSave(foe("noBreath", 4, 0), 1, "fortitude"), suffocation = withSave(foe("suffocation", 5, 0), 1, "fortitude"), plain = withSave(foe("plain", 6, 0), 1, "fortitude"), far = withSave(foe("far", 11, 0), 1, "fortitude");
    noBreath.actor.items = { contents: [{ slug: "no-breath", name: "No Breath" }] };
    suffocation.actor.system.attributes.immunities = [{ type: "suffocation", label: "Suffocation" }];
    plain.actor.items = [{ slug: "darkvision", name: "Darkvision" }];
    const { mover, combat } = setup(item, [breather, noBreath, suffocation, plain, far], { rows: 1, gy: 0, speed: 40 });
    await executeNpcMoveCandidate(combat, mover, candidate());
    expect(breather.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(plain.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(noBreath.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(suffocation.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("Captivating Dance: within 30 ft of the END by the scene's own grid distance (10 ft squares: 3 squares in, 4 out)", async () => {
    const item = itemOf("Captivating Dance", "Baobhan Sith");
    const near = withSave(foe("near", 7, 1), 1, "will"), out = withSave(foe("out", 8, 1), 1, "will"), far = withSave(foe("far", 12, 0), 1, "will");
    const { mover, combat } = setup(item, [near, out, far], { rows: 2, gy: 0, speed: 30 });
    combat.scene.grid.distance = 10;
    await executeNpcMoveCandidate(combat, mover, candidate());
    expect(near.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(out.actor.saves.will.roll).not.toHaveBeenCalled();
  });
});

describe("the ability's immunity window and the card's names", () => {
  const dive = (windowUntil) => {
    const item = itemOf("Wailing Dive", "Kongamato");
    const mid = withSave(foe("mid", 3, 0), 1, "will"), far = withSave(foe("far", 8, 0), 1, "will");
    mid.name = "Mid Guard";
    const { mover, combat } = setup(item, [mid, far], { rows: 1, gy: 0 });
    combat.combatants.get = (id) => combat.combatants.find((c) => c.id === id); // the live collection answers get(id)
    const flags = {};
    const base = combat.getFlag;
    combat.getFlag = (m, k) => flags[k] ?? base(m, k);
    combat.setFlag = async (_m, k, v) => { flags[k] = v; };
    return { mid, mover, combat, set: () => setNpcAbilityImmunityUntil(combat, "ab1", "mid", windowUntil) };
  };
  it("a creature inside the window (worldTime 1000, window to 4600) takes no save and the card says immune", async () => {
    const { mid, mover, combat, set } = dive(4600);
    await set();
    const result = await executeNpcMoveCandidate(combat, mover, candidate());
    expect(mid.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(result.results.find((r) => r.targetId === "mid").text).toBe("immune");
  });
  it("an expired window (to 500 at worldTime 1000) rolls again, and the card names the creature, not its id", async () => {
    const { mid, mover, combat, set } = dive(500);
    await set();
    const result = await executeNpcMoveCandidate(combat, mover, candidate());
    expect(mid.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(result.riders.join(" ")).toContain("Mid Guard");
  });
});
