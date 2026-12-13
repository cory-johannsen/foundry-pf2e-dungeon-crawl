import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";

// #2023 Task 3: the executor, with every Foundry step stubbed, at the spec's numbers.
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const entryOf = (ability, dc) => TABLE.find((e) => e.ability === ability && (dc === undefined || e.dc === dc));

const actorOf = (hp = 20, max = 50) => ({ name: "Root", system: { attributes: { hp: { value: hp, max } } } });
const mk = ({ outcome = "failure", conditionValue = 0, dealt = 10, damageTotal = 10, applyCondition = true, userHp = 20, userMax = 50, saveNull = false, applyEffect = true } = {}) => {
  const calls = [];
  const deps = {
    rollSave: vi.fn(async (dc) => { calls.push(["save", dc]); return saveNull ? null : { outcome }; }),
    rollDamage: vi.fn(async (formula, type) => { calls.push(["rollDamage", formula, type]); return { total: damageTotal }; }),
    applyDamage: vi.fn(async (roll, target, opts) => { calls.push(["applyDamage", opts]); return { dealt }; }),
    conditionValue: vi.fn(() => conditionValue),
    applyCondition: vi.fn(async (target, slug, value) => { calls.push(["condition", slug, value]); return applyCondition; }),
    kill: vi.fn(async () => { calls.push(["kill"]); }),
    heal: vi.fn(async (amount) => { calls.push(["heal", amount]); return { performed: true, healed: amount }; }),
    applyEffect: vi.fn(async (target, uuid) => { calls.push(["effect", uuid]); return applyEffect; }),
  };
  const combatant = { id: "c1", name: "Corpseroot", actor: actorOf(userHp, userMax) };
  const target = { id: "v1", name: "Hero", actor: { name: "Hero" } };
  return { deps, calls, combatant, target };
};
const run = (entry, opts) => { const m = mk(opts); return applyGrabSave({ combatant: m.combatant, item: { name: entry.name }, entry, target: m.target }, m.deps).then((r) => ({ r, ...m })); };
const names = (calls) => calls.map((c) => c[0]);

describe("Take Root (Corpseroot, DC 30)", () => {
  const entry = entryOf("takeRoot", 30);
  it("a failure on a creature with no Drained: damage at the full multiplier, Drained 1, the user regains 10", async () => {
    const { r, calls, deps } = await run(entry);
    expect(calls).toEqual([["save", 30], ["rollDamage", "1d6+11", "piercing"], ["applyDamage", { multiplier: 1 }], ["condition", "drained", 1], ["heal", 10]]);
    expect(r).toMatchObject({ performed: true, healed: 10 });
    expect(deps.kill).not.toHaveBeenCalled();
  });
  it("a critical failure doubles the damage and still drains once", async () => {
    const { calls } = await run(entry, { outcome: "criticalFailure" });
    expect(calls).toContainEqual(["applyDamage", { multiplier: 2 }]);
    expect(calls).toContainEqual(["condition", "drained", 1]);
    expect(calls).toContainEqual(["heal", 10]);
  });
  it("a failure on Drained 2 raises it to 3 and heals again (every failure heals)", async () => {
    const { calls } = await run(entry, { conditionValue: 2 });
    expect(calls).toContainEqual(["condition", "drained", 3]);
    expect(calls).toContainEqual(["heal", 10]);
  });
  it("a failure on Drained 4 kills with no condition and no heal", async () => {
    const { r, calls, deps } = await run(entry, { conditionValue: 4 });
    expect(deps.kill).toHaveBeenCalledTimes(1);
    expect(names(calls)).not.toContain("heal");
    expect(names(calls)).not.toContain("condition");
    expect(r).toMatchObject({ performed: true, died: true });
  });
  it("a success halves the damage and applies no condition and no heal; a critical success takes no damage", async () => {
    const half = await run(entry, { outcome: "success" });
    expect(half.calls).toContainEqual(["applyDamage", { multiplier: 0.5 }]);
    expect(names(half.calls)).not.toContain("condition");
    expect(names(half.calls)).not.toContain("heal");
    const none = await run(entry, { outcome: "criticalSuccess" });
    expect(names(none.calls)).not.toContain("applyDamage");
    expect(names(none.calls)).not.toContain("condition");
    expect(names(none.calls)).not.toContain("heal");
    expect(none.r.performed).toBe(true);
  });
  it("a condition that is negated heals nothing and adds a GM note", async () => {
    const { r, calls } = await run(entry, { applyCondition: "negated" });
    expect(names(calls)).not.toContain("heal");
    expect(r.gmNote).toMatch(/Drained 1/);
  });
  it("healing stops at maximum HP, and nothing is healed at full HP", async () => {
    expect((await run(entry, { userHp: 45, userMax: 50 })).calls).toContainEqual(["heal", 5]);
    expect(names((await run(entry, { userHp: 50, userMax: 50 })).calls)).not.toContain("heal");
  });
  it("a save that returns null spends nothing", async () => {
    const { r, calls } = await run(entry, { saveNull: true });
    expect(r).toEqual({ performed: false });
    expect(names(calls)).toEqual(["save"]);
  });
});

describe("Take Root (Blood-Pear Tree): Enfeebled, heal 15", () => {
  const entry = entryOf("takeRoot", 38);
  it("enfeebles (raising by 1), kills at 5 and heals 15", async () => {
    expect((await run(entry)).calls).toEqual(expect.arrayContaining([["condition", "enfeebled", 1], ["heal", 15]]));
    expect((await run(entry, { conditionValue: 2 })).calls).toContainEqual(["condition", "enfeebled", 3]);
    const dead = await run(entry, { conditionValue: 4 });
    expect(dead.deps.kill).toHaveBeenCalled();
    expect(names(dead.calls)).not.toContain("heal");
  });
});

describe("Crush Chitin (DC 28)", () => {
  const entry = entryOf("crushChitin");
  it("the damage ignores the first 5 of resistance; a failure applies the -2 AC effect", async () => {
    const { calls } = await run(entry);
    expect(calls).toContainEqual(["applyDamage", { multiplier: 1, bypassResistance: 5 }]);
    expect(calls).toContainEqual(["effect", "Compendium.pf2e.bestiary-effects.Item.7OJrBAEah6YFLzcK"]);
  });
  it("a critical failure doubles the damage and applies the effect once", async () => {
    const { calls } = await run(entry, { outcome: "criticalFailure" });
    expect(calls).toContainEqual(["applyDamage", { multiplier: 2, bypassResistance: 5 }]);
    expect(calls.filter((c) => c[0] === "effect")).toHaveLength(1);
  });
  it("a success does not apply the effect; a failed effect is a GM note", async () => {
    expect(names((await run(entry, { outcome: "success" })).calls)).not.toContain("effect");
    const { r } = await run(entry, { applyEffect: false });
    expect(r.gmNote).toMatch(/-2/);
  });
});

describe("Suck Innards (DC 22): heals only at 12 or more damage dealt", () => {
  const entry = entryOf("suckInnards");
  it.each([[12, true], [30, true], [11, false], [0, false]])("dealt %i heals: %s", async (dealt, heals) => {
    const { calls } = await run(entry, { dealt });
    expect(names(calls).includes("heal")).toBe(heals);
    if (heals) expect(calls).toContainEqual(["heal", 10]);
  });
  it("a halved roll below 12 does not heal; a critical success deals nothing and does not heal", async () => {
    expect(names((await run(entry, { outcome: "success", dealt: 6 })).calls)).not.toContain("heal");
    expect(names((await run(entry, { outcome: "criticalSuccess" })).calls)).not.toContain("heal");
  });
  it("no bypass and no condition for this ability", async () => {
    const { calls } = await run(entry, { dealt: 15 });
    expect(calls).toContainEqual(["applyDamage", { multiplier: 1 }]);
    expect(names(calls)).not.toContain("condition");
  });
});

describe("failures never throw", () => {
  it("a damage step that throws is a GM note and the later steps still run", async () => {
    const entry = entryOf("takeRoot", 30);
    const m = mk();
    m.deps.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const r = await applyGrabSave({ combatant: m.combatant, item: { name: "Take Root" }, entry, target: m.target }, m.deps);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/boom/);
    expect(m.calls).toContainEqual(["condition", "drained", 1]);
  });
  it("a kill that throws is a GM note", async () => {
    const entry = entryOf("takeRoot", 30);
    const m = mk({ conditionValue: 4 });
    m.deps.kill = vi.fn(async () => { throw new Error("cannot"); });
    const r = await applyGrabSave({ combatant: m.combatant, item: { name: "Take Root" }, entry, target: m.target }, m.deps);
    expect(r.gmNote).toMatch(/cannot/);
  });
});
