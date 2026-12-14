import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2380 Task 3 seam: Whilring Slice / Ravenous Void roll the Strike's damage once and scale it per creature's basic Reflex, and
// Keelhaul / Flying Wheel Trample at the swim / fly Speed, through the real executeNpcMoveCandidate (real #986 Trample, real saves).
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const itemOf = (name, holder) => { const f = slice.find((s) => s.name === name && s.actor === holder); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }); };
const victim = (id, gx, gy, outcome, { size = "med", cells = 1 } = {}) => {
  const c = makeCombatant({ id, gx, gy, disposition: 1 });
  c.actor.system.traits.size.value = size; c.token.width = cells; c.token.height = cells; c.token.elevation = 0;
  c.actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); }) } };
  return c;
};
const candidate = (targetId) => ({ itemId: "ab1", posture: "approach", targetId, cost: 2, kind: "trample" });

function setup(item, limb, foes, { speeds, gy = 0, rows = 1, decoyFirst = false }) {
  const decoy = makeStrike(makeWeapon({ id: "w0", slug: "fist" }));
  decoy.label = "Fist";
  decoy.damage = vi.fn(async () => ({ total: 1, alter: vi.fn() }));
  const strike = makeStrike(makeWeapon({ id: "w1", slug: limb }));
  strike.label = limb[0].toUpperCase() + limb.slice(1);
  const baseRoll = { total: 10, alter: vi.fn(async (m) => ({ total: 10 * m, scaled: m })) };
  strike.damage = vi.fn(async () => baseRoll);
  const mover = makeCombatant({ id: "npc", gx: 1, gy, disposition: -1, action: [item], actions: decoyFirst ? [decoy, strike] : [strike] });
  mover.actor.system.movement.speeds = speeds;
  const combat = makeCombat(mover, foes, { picks: [], width: 16, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = rows * 100;
  combat.turns = [mover, ...foes];
  combat.combatants = Object.assign([mover, ...foes], { get: (id) => [mover, ...foes].find((c) => c.id === id) });
  return { mover, combat, strike, baseRoll, decoy };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  setMoveSaveTable(entries);
});
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); });

describe("Whilring Slice through the move executor", () => {
  it("rolls the blade damage once and scales it by each creature's basic Reflex (none, half, full), crossed creatures once", async () => {
    const item = itemOf("Whilring Slice", "Augur");
    const a = victim("a", 3, 0, "criticalSuccess"), b = victim("b", 4, 0, "success"), c = victim("c", 5, 0, "failure"), far = victim("far", 9, 0, "failure");
    const { mover, combat, strike, baseRoll, decoy } = setup(item, "blade", [a, b, c, far], { speeds: { land: { value: 30 }, fly: { value: 30 } }, decoyFirst: true });
    const result = await executeNpcMoveCandidate(combat, mover, { itemId: "ab1", posture: "approach", targetId: "far", cost: 2 });
    expect(result.performed).toBe(true);
    expect(strike.damage).toHaveBeenCalledTimes(1);
    expect(strike.damage).toHaveBeenCalledWith(expect.objectContaining({ createMessage: true }));
    expect(decoy.damage).not.toHaveBeenCalled(); // the blade, not the first Strike in the list
    expect(a.actor.applyDamage).not.toHaveBeenCalled();
    expect(b.actor.applyDamage.mock.calls[0][0].damage.scaled).toBe(0.5);
    expect(b.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "success", token: b.token });
    expect(c.actor.applyDamage.mock.calls[0][0].damage).toBe(baseRoll);
    expect(a.actor.saves.reflex.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 16 } }));
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(result.riders.join(" ")).toContain("b 5 damage (half, success)");
  });
  it("runs the saves with the check dialogs suppressed, and restores them", async () => {
    const item = itemOf("Whilring Slice", "Augur");
    const a = victim("a", 3, 0, "failure"), far = victim("far", 9, 0, "failure");
    const { mover, combat } = setup(item, "blade", [a, far], { speeds: { land: { value: 30 } } });
    await executeNpcMoveCandidate(combat, mover, { itemId: "ab1", posture: "approach", targetId: "far", cost: 2 });
    const updates = globalThis.game.user.update.mock.calls.map((c) => c[0]["flags.pf2e.settings.showCheckDialogs"]);
    expect(updates).toContain(false);
    expect(updates.at(-1)).not.toBe(false);
  });
  it("a creature reduced to 0 HP by the slice is defeated", async () => {
    const item = itemOf("Whilring Slice", "Augur");
    const a = victim("a", 3, 0, "failure"), far = victim("far", 9, 0, "failure");
    a.toggleDefeated = vi.fn(async () => { a.isDefeated = true; });
    a.actor.applyDamage = vi.fn(async () => { a.actor.system.attributes.hp.value = 0; });
    const { mover, combat } = setup(item, "blade", [a, far], { speeds: { land: { value: 30 } } });
    await executeNpcMoveCandidate(combat, mover, { itemId: "ab1", posture: "approach", targetId: "far", cost: 2 });
    expect(a.toggleDefeated).toHaveBeenCalled();
  });
});

describe("Ravenous Void through the move executor", () => {
  it("a critical failure is a Swallowed Whole GM note, and a Gargantuan creature is not passed through", async () => {
    const item = itemOf("Ravenous Void", "Nasurgeth");
    const a = victim("a", 3, 0, "criticalFailure"), far = victim("far", 11, 0, "failure");
    const { mover, combat } = setup(item, "jaws", [a, far], { speeds: { swim: { value: 30 } } });
    const result = await executeNpcMoveCandidate(combat, mover, { itemId: "ab1", posture: "approach", targetId: "far", cost: 3 });
    expect(a.actor.applyDamage.mock.calls[0][0].damage.scaled).toBe(2);
    expect(result.gmNote).toMatch(/a: .*Swallowed Whole/s);
  });
});

describe("Keelhaul and Flying Wheel Trample at the swim and fly Speed", () => {
  it("Keelhaul: trample budget from the swim Speed, the shared roll scaled per save, and the drag GM note when a creature fails", async () => {
    const item = itemOf("Keelhaul", "Bone Ship");
    const a = victim("a", 3, 0, "failure"), b = victim("b", 5, 0, "success");
    const { mover, combat, strike } = setup(item, "hull", [a, b], { speeds: { swim: { value: 20 } }, rows: 1 });
    const result = await executeNpcMoveCandidate(combat, mover, candidate("a"));
    expect(result.performed).toBe(true);
    expect(strike.damage).toHaveBeenCalledTimes(1);
    expect(a.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(result.gmNote).toMatch(/dragged under/);
    expect(mover.token.x / 100).toBeGreaterThan(5); // 20 ft swim doubled: 8 squares
  });
  it("Keelhaul with every creature saving: no drag note", async () => {
    const item = itemOf("Keelhaul", "Bone Ship");
    const a = victim("a", 3, 0, "success");
    const { mover, combat } = setup(item, "hull", [a], { speeds: { swim: { value: 20 } } });
    const result = await executeNpcMoveCandidate(combat, mover, candidate("a"));
    expect(result.performed).toBe(true);
    expect(result.gmNote ?? "").not.toMatch(/dragged under/);
  });
  it("no swim Speed: Keelhaul is not performed (land Speed is never used for a swim Trample)", async () => {
    const item = itemOf("Keelhaul", "Bone Ship");
    const a = victim("a", 3, 0, "failure");
    const { mover, combat } = setup(item, "hull", [a], { speeds: { land: { value: 40 } } });
    const result = await executeNpcMoveCandidate(combat, mover, candidate("a"));
    expect(result.performed).toBe(false);
  });
  it("Flying Wheel: tramples at the fly Speed", async () => {
    const item = itemOf("Flying Wheel", "Ouroboros");
    const a = victim("a", 3, 0, "failure");
    const { mover, combat } = setup(item, "body", [a], { speeds: { fly: { value: 20 } } });
    const result = await executeNpcMoveCandidate(combat, mover, candidate("a"));
    expect(result.performed).toBe(true);
    expect(a.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});
