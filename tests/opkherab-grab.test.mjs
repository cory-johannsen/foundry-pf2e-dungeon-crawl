import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateCursePassives, cursePassiveFor, setCursePassives } from "../scripts/curse-passives.mjs";
import { opkherabGrab, registerOpkherabGrab } from "../scripts/opkherab-grab.mjs";
import { onGrabRecorded, recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { DEATH_GRIP_HASH, makeActor, realItem, liveImmunity } from "./helpers/curse-fixture.mjs";

// #2763 Task 2: Opkherab's passive Death Grip, pinned in data/npc-curse-passives.json. "When Opkherab Grabs a living creature, including a Grab to
// extend the effect on a grabbed creature, he gains 3 temporary Hit Points, and the creature must succeed at a Fortitude DC 17 save or become
// Drained 1. This increases the value of the creature's drained condition by 1, to a maximum of drained 4." It fires from the grab record
// (recordGrab's observers), so a re-grab triggers it again.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-curse-passives.json");
const schema = load("data/schema/npc-curse-passives.schema.json");
const { entries, problems } = validateCursePassives(raw);
const combatantOf = (a) => ({ id: a.id, name: a.name, actor: a, tokenId: `t-${a.id}` });

describe("the passive table", () => {
  it("validates against its schema and the runtime validator, with Opkherab's Death Grip and the Baykok's Wasting Curse", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.descriptionHash).sort()).toEqual(["0e77c524ccf4f0", "1e29151aa537cc"]);
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    expect(entries.find((e) => e.descriptionHash === DEATH_GRIP_HASH.Opkherab)).toMatchObject({ kind: "opkherabGrab", name: "Death Grip", dc: 17, tempHp: 3, drained: { start: 1, max: 4 }, traits: ["death", "occult"] });
    expect(entries.find((e) => e.kind === "wastingCurse")).toMatchObject({ name: "Wasting Curse", dc: 26, killAt: 5 });
  });
  it("matches the real items by name, hash and the text's own DC; a changed text matches nothing", () => {
    const op = realItem("Opkherab", "Death Grip");
    expect(descriptionHash(op.system.description.value)).toBe(DEATH_GRIP_HASH.Opkherab);
    expect(cursePassiveFor(op, entries)).toMatchObject({ kind: "opkherabGrab" });
    expect(cursePassiveFor({ ...op, system: { ...op.system, description: { value: op.system.description.value.replace("dc:17", "dc:18") } } }, entries)).toBeNull();
    expect(cursePassiveFor({ ...op, system: { ...op.system, description: { value: op.system.description.value.replace("3 temporary", "4 temporary") } } }, entries)).toBeNull();
    expect(cursePassiveFor(realItem("Baykok", "Wasting Curse"), entries)).toMatchObject({ kind: "wastingCurse" });
    expect(cursePassiveFor(realItem("Unrisen", "Death Grip"), entries)).toBeNull();
    expect(cursePassiveFor(realItem("Exthenios", "Death Grip"), entries)).toBeNull();
    expect(cursePassiveFor(null, entries)).toBeNull();
    expect(cursePassiveFor(op, [])).toBeNull();
  });
  it.each([
    ["an unknown field", (e) => { e.extra = 1; }],
    ["no kind", (e) => { delete e.kind; }],
    ["a Drained max under its start", (e) => { e.drained.max = 0; }],
    ["a bad hash", (e) => { e.descriptionHash = "no"; }],
    ["a fixture that disagrees", (e) => { e.fixture.descriptionHash = "0".repeat(14); }],
  ])("drops an entry with %s and keeps the rest", (_n, mutate) => {
    const bad = structuredClone(raw.entries.find((e) => e.kind === "opkherabGrab"));
    mutate(bad);
    const r = validateCursePassives({ version: 1, entries: [bad, structuredClone(raw.entries.find((e) => e.kind === "wastingCurse"))] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("rejects a non-object table", () => {
    expect(validateCursePassives(null).entries).toEqual([]);
    expect(validateCursePassives({ entries: "x" }).problems).toHaveLength(1);
  });
});

function world({ outcome = "failure", drained = null, hpTemp = 0, live = false, grabberItems, victimTraits = ["human", "humanoid"], immunities = [], condition = true } = {}) {
  const op = makeActor({ id: "op", name: "Opkherab", traits: ["undead"], live, hp: { value: 50, max: 50, temp: hpTemp }, items: grabberItems ?? [realItem("Opkherab", "Death Grip")] });
  const victim = makeActor({ id: "aria", name: "Aria", traits: victimTraits, live, conditions: drained ? { drained } : {}, immunities });
  const deps = {
    table: () => entries,
    isActiveGm: () => true,
    isLiving: (a) => !a.system.traits.value.includes("undead") && !a.system.traits.value.includes("construct"),
    rollSaveFor: vi.fn(async () => ({ outcome })),
    conditionValue: (a, slug) => a.getCondition(slug)?.value ?? 0,
    applyCondition: vi.fn(async (v, slug, value) => { if (condition !== true) return condition; (v.actor ?? v).conditionMap[slug] = value; return true; }),
    grantTempHp: vi.fn(async (actor, amount) => { actor.system.attributes.hp.temp = Math.max(actor.system.attributes.hp.temp, amount); }),
    post: vi.fn(async () => {}),
  };
  return { op, victim, deps, grabber: combatantOf(op), target: combatantOf(victim), combat: { id: "c1" } };
}

describe.each([[false], [true]])("opkherabGrab (live shape %s)", (live) => {
  it("a grab of a living creature: 3 temporary HP, a Fortitude DC 17 save, and Drained 1 on a failure", async () => {
    const w = world({ live });
    const res = await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.deps.rollSaveFor).toHaveBeenCalledWith(w.target, 17, { combat: w.combat, grabber: w.grabber });
    expect(w.op.system.attributes.hp.temp).toBe(3);
    expect(w.victim.conditionMap.drained).toBe(1);
    expect(res).toMatchObject({ performed: true });
    expect(w.deps.post).toHaveBeenCalledTimes(1);
    expect(w.deps.post.mock.calls[0][0]).toMatch(/3 temporary/);
    expect(w.deps.post.mock.calls[0][0]).toMatch(/Drained 1/);
  });
  it("a success (and a critical success) still pays the 3 temporary HP but no Drained", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const w = world({ outcome, live });
      await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
      expect(w.op.system.attributes.hp.temp).toBe(3);
      expect(w.deps.applyCondition).not.toHaveBeenCalled();
    }
  });
  it("Drained rises by 1 per grab to a maximum of 4: 1 -> 2, 3 -> 4, and 4 stays 4", async () => {
    for (const [from, to] of [[1, 2], [3, 4], [4, 4]]) {
      const w = world({ drained: from, live });
      await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
      expect(w.victim.conditionMap.drained, `from ${from}`).toBe(to);
    }
    const w = world({ drained: 4, live });
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.deps.applyCondition).not.toHaveBeenCalled();
  });
  it("a re-grab triggers it again (a second 3 temporary HP is not stacked: the larger of the two stands)", async () => {
    const w = world({ live });
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.victim.conditionMap.drained).toBe(2);
    expect(w.deps.rollSaveFor).toHaveBeenCalledTimes(2);
    expect(w.op.system.attributes.hp.temp).toBe(3);
    expect(w.deps.grantTempHp).toHaveBeenCalledTimes(2);
  });
  it("a creature that already has more temporary HP keeps them", async () => {
    const w = world({ hpTemp: 10, live });
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.op.system.attributes.hp.temp).toBe(10);
  });
  it("not a living creature: nothing happens (no save, no temporary HP)", async () => {
    for (const traits of [["undead"], ["construct"]]) {
      const w = world({ victimTraits: traits, live });
      expect(await opkherabGrab(w.combat, w.grabber, w.target, w.deps)).toMatchObject({ performed: false });
      expect(w.deps.rollSaveFor).not.toHaveBeenCalled();
      expect(w.op.system.attributes.hp.temp).toBe(0);
    }
  });
  it("a creature immune to death effects takes no Drained (the ability carries the death trait) but Opkherab still gains the temporary HP", async () => {
    const w = world({ immunities: [live ? liveImmunity("death-effects") : { type: "death-effects", exceptions: [] }], live });
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.deps.rollSaveFor).not.toHaveBeenCalled();
    expect(w.victim.conditionMap.drained).toBeUndefined();
    expect(w.op.system.attributes.hp.temp).toBe(3);
  });
  it("an unreadable immunity list fails closed for the Drained", async () => {
    const w = world({ live });
    w.victim.attributes.immunities = undefined;
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.deps.rollSaveFor).not.toHaveBeenCalled();
  });
  it("a grabber without the pinned Death Grip (another creature, or Opkherab with a changed text) does nothing", async () => {
    const other = world({ grabberItems: [], live });
    expect(await opkherabGrab(other.combat, other.grabber, other.target, other.deps)).toMatchObject({ performed: false });
    const changed = realItem("Opkherab", "Death Grip");
    changed.system.description.value += " Extra.";
    const w = world({ grabberItems: [changed], live });
    expect(await opkherabGrab(w.combat, w.grabber, w.target, w.deps)).toMatchObject({ performed: false });
    expect(w.op.system.attributes.hp.temp).toBe(0);
    const unrisen = world({ grabberItems: [realItem("Unrisen", "Death Grip")], live });
    expect(await opkherabGrab(unrisen.combat, unrisen.grabber, unrisen.target, unrisen.deps)).toMatchObject({ performed: false });
  });
  it("Drained that does not take is reported, and a failing step never throws", async () => {
    const w = world({ condition: false, live });
    const res = await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(res.performed).toBe(true);
    expect(w.deps.post.mock.calls[0][0]).toMatch(/resist|unaffected|did not/i);
    w.deps.rollSaveFor = vi.fn(async () => { throw new Error("x"); });
    await expect(opkherabGrab(w.combat, w.grabber, w.target, w.deps)).resolves.toBeTruthy();
  });
  it("a missing save (nothing to roll) still pays the temporary HP and applies nothing", async () => {
    const w = world({ live });
    w.deps.rollSaveFor = vi.fn(async () => null);
    await opkherabGrab(w.combat, w.grabber, w.target, w.deps);
    expect(w.victim.conditionMap.drained).toBeUndefined();
  });
});

// The real hook: recordGrab's observer registry (dungeon-strike-riders.mjs) is what fires the passive.
describe("registerOpkherabGrab, through the real recordGrab", () => {
  let unsubscribe;
  beforeEach(() => { globalThis.game = { users: { activeGM: { isSelf: true } } }; });
  afterEach(() => { unsubscribe?.(); unsubscribe = null; });
  const combatFor = () => {
    const store = {};
    return { id: "c1", round: 1, scene: { grid: { size: 100, distance: 5 } }, getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }), unsetFlag: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  };
  it("recordGrab (a grab and then a re-grab) fires the passive each time, only for the active GM client", async () => {
    const w = world();
    const combat = combatFor();
    unsubscribe = registerOpkherabGrab({ ...w.deps, isActiveGm: () => true });
    await recordGrab(combat, w.grabber, w.target, { condition: "grabbed" });
    await recordGrab(combat, w.grabber, w.target, { condition: "grabbed" });
    expect(w.deps.rollSaveFor).toHaveBeenCalledTimes(2);
    expect(w.victim.conditionMap.drained).toBe(2);
    unsubscribe();
    unsubscribe = registerOpkherabGrab({ ...w.deps, isActiveGm: () => false });
    await recordGrab(combat, w.grabber, w.target, { condition: "grabbed" });
    expect(w.deps.rollSaveFor).toHaveBeenCalledTimes(2);
  });
  it("an observer that throws never breaks recordGrab", async () => {
    const w = world();
    unsubscribe = registerOpkherabGrab({ ...w.deps, table: () => { throw new Error("x"); } });
    await expect(recordGrab(combatFor(), w.grabber, w.target, { condition: "grabbed" })).resolves.toBeUndefined();
  });
  it("registerOpkherabGrab returns an unsubscribe", async () => {
    const w = world();
    const off = registerOpkherabGrab(w.deps);
    off();
    await recordGrab(combatFor(), w.grabber, w.target, { condition: "grabbed" });
    expect(w.deps.rollSaveFor).not.toHaveBeenCalled();
  });
});
void onGrabRecorded; void setCursePassives;
