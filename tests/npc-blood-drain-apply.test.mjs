import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyBloodDrain, targetHasTrait, isLivingActor, NON_LIVING_TRAITS } from "../scripts/npc-blood-drain-apply.mjs";

// #2367 Task 3: the Blood Drain executor, every Foundry step stubbed, at the table's own numbers.
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const E = (hash) => TABLE.find((e) => e.descriptionHash === hash);
const LEECH = E("1dd623ddc2fec2"), LEECH_OLD = E("0c7412e02151e8"), MANDRAGORA = E("1877bc6ece5cc3"), MOSQUITO = E("0bc685dbba5c54");
const IMMENSE = E("0299c683e19fa6"), MANANANGGAL = E("091fb38bad88fd"), SIPHON = E("120886e229f00b"), WRAITHVINE = E("0568a3885374a9");

/** The live HP shape on the user: { value, max, temp }. */
const userActor = (hp = 20, max = 50, temp = 0) => ({ name: "Mosquito", system: { attributes: { hp: { value: hp, max, temp } } } });
const mk = ({ outcome = "failure", dealt = 10, userHp = 20, userMax = 50, traits = [], untilHealed = "applied", heal = "ok", damageThrows = false, tempThrows = false, saveNull = false } = {}) => {
  const calls = [];
  const deps = {
    rollSave: vi.fn(async (dc) => { calls.push(["save", dc]); return saveNull ? null : { outcome }; }),
    rollDamage: vi.fn(async (formula, type) => { calls.push(["rollDamage", formula, type]); return { total: 99 }; }),
    applyDamage: vi.fn(async (roll, target, opts) => { calls.push(["applyDamage", opts.multiplier]); if (damageThrows) throw new Error("boom"); return { dealt }; }),
    applyUntilHealed: vi.fn(async (target, value) => { calls.push(["drained", target.id, value]); return untilHealed; }),
    targetHasTrait: vi.fn((actor, trait) => traits.includes(trait)),
    heal: vi.fn(async (amount) => { calls.push(["heal", amount]); if (heal === "throws") throw new Error("nope"); return heal === "ok" ? { performed: true, healed: amount } : { performed: false }; }),
    grantTempHp: vi.fn(async (amount) => { calls.push(["tempHp", amount]); if (tempThrows) throw new Error("denied"); }),
  };
  const combatant = { id: "c1", name: "Mosquito", actor: userActor(userHp, userMax) };
  const target = { id: "v1", name: "Hero", actor: { name: "Hero" } };
  return { deps, calls, combatant, target };
};
const run = (entry, opts = {}, targetOverride) => { const m = mk(opts); return applyBloodDrain({ combatant: m.combatant, item: { name: entry.name }, entry, target: targetOverride ?? m.target }, m.deps).then((r) => ({ r, ...m })); };
const names = (calls) => calls.map((c) => c[0]);

describe("a save entry (Giant Mosquito, basic Fortitude DC 24)", () => {
  it("a failure: the save at the entry's DC, full damage, Drained 1, temp HP equal to the damage", async () => {
    const { r, calls } = await run(MOSQUITO, { dealt: 9 });
    expect(calls).toEqual([["save", 24], ["rollDamage", "3d6", "piercing"], ["applyDamage", 1], ["drained", "v1", 1], ["tempHp", 9]]);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1", name: "Hero" } });
    expect(r.text).toMatch(/Hero takes 3d6 piercing damage; Hero is Drained 1 until it is healed; Mosquito gains 9 temporary Hit Points/);
  });
  it("a critical failure doubles the damage and drains once", async () => {
    const { calls } = await run(MOSQUITO, { outcome: "criticalFailure", dealt: 18 });
    expect(calls).toContainEqual(["applyDamage", 2]);
    expect(calls.filter((c) => c[0] === "drained")).toEqual([["drained", "v1", 1]]);
    expect(calls).toContainEqual(["tempHp", 18]);
  });
  it("a success halves the damage and still drains because it took some", async () => {
    const { calls } = await run(MOSQUITO, { outcome: "success", dealt: 4 });
    expect(calls).toContainEqual(["applyDamage", 0.5]);
    expect(calls).toContainEqual(["drained", "v1", 1]);
    expect(calls).toContainEqual(["tempHp", 4]);
  });
  it("a critical success deals nothing: no damage, no Drained, no temp HP", async () => {
    const { r, calls } = await run(MOSQUITO, { outcome: "criticalSuccess" });
    expect(names(calls)).toEqual(["save"]);
    expect(r).toMatchObject({ performed: true, tone: "failure" });
    expect(r.text).toMatch(/takes no damage/);
  });
  it("a null save roll spends nothing", async () => {
    const { r, deps } = await run(MOSQUITO, { saveNull: true });
    expect(r).toEqual({ performed: false });
    expect(deps.rollDamage).not.toHaveBeenCalled();
  });
  it("a hit that dealt 0 (full resistance) gives no Drained and no temp HP", async () => {
    const { calls, r } = await run(MOSQUITO, { dealt: 0 });
    expect(names(calls)).toEqual(["save", "rollDamage", "applyDamage"]);
    expect(r.text).not.toMatch(/Drained|temporary/);
    expect(r.tone).toBe("failure");
  });
});

describe("a no-save entry", () => {
  it("never rolls a save: the damage is always full, then Drained", async () => {
    const { calls, deps } = await run(LEECH_OLD, { dealt: 5 });
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(calls).toEqual([["rollDamage", "2d4", "untyped"], ["applyDamage", 1], ["drained", "v1", 1]]);
  });
  it("dealt 0 gives no Drained here either (the plan's rule: Drained only when damage landed)", async () => {
    const { calls } = await run(LEECH_OLD, { dealt: 0 });
    expect(names(calls)).toEqual(["rollDamage", "applyDamage"]);
  });
  it("the Immense Mandragora drains 2", async () => {
    const { calls } = await run(IMMENSE, { dealt: 30, traits: ["fey"] });
    expect(calls).toContainEqual(["drained", "v1", 2]);
  });
});

describe("the temporary Hit Points follow the target type", () => {
  it("Giant Leech (either text): none", async () => {
    for (const e of [LEECH, LEECH_OLD]) {
      const { calls, deps } = await run(e, { dealt: 6, traits: ["demon", "fey", "sorcerer", "plant"] });
      expect(names(calls)).not.toContain("tempHp");
      expect(deps.targetHasTrait).not.toHaveBeenCalled();
    }
  });
  it.each([["demon"], ["fey"], ["sorcerer"]])("Mandragora: a %s target gives temp HP equal to the damage", async (trait) => {
    const { calls } = await run(MANDRAGORA, { dealt: 7, traits: [trait] });
    expect(calls).toContainEqual(["tempHp", 7]);
  });
  it("Mandragora: any other target gives none (the Drained still lands)", async () => {
    const { calls, deps } = await run(MANDRAGORA, { dealt: 7, traits: ["humanoid", "plant"] });
    expect(calls).toContainEqual(["drained", "v1", 1]);
    expect(names(calls)).not.toContain("tempHp");
    expect(deps.targetHasTrait.mock.calls.map((c) => c[1]).sort()).toEqual(["demon", "fey", "sorcerer"]);
  });
  it("Wraithvine Offshoot: only a plant", async () => {
    expect((await run(WRAITHVINE, { dealt: 5, traits: ["plant"] })).calls).toContainEqual(["tempHp", 5]);
    expect(names((await run(WRAITHVINE, { dealt: 5, traits: ["humanoid"] })).calls)).not.toContain("tempHp");
  });
  it("Manananggal: always", async () => {
    expect((await run(MANANANGGAL, { dealt: 12, traits: [] })).calls).toContainEqual(["tempHp", 12]);
  });
  it("a trait reader that is missing fails closed with a GM note, no temp HP", async () => {
    const m = mk({ dealt: 7 });
    delete m.deps.targetHasTrait;
    const r = await applyBloodDrain({ combatant: m.combatant, item: { name: "Blood Drain" }, entry: MANDRAGORA, target: m.target }, m.deps);
    expect(names(m.calls)).not.toContain("tempHp");
    expect(r.gmNote).toMatch(/traits could not be read/);
  });
});

describe("the Bloodsiphon regains 8 and gains the excess as temp HP", () => {
  it("room for all 8: heals 8, no temp HP", async () => {
    const { calls, r } = await run(SIPHON, { dealt: 9, userHp: 20, userMax: 50 });
    expect(calls).toEqual([["rollDamage", "4d4", "untyped"], ["applyDamage", 1], ["drained", "v1", 1], ["heal", 8]]);
    expect(r.healed).toBe(8);
  });
  it("room for 3: heals 3, the other 5 become temp HP", async () => {
    const { calls } = await run(SIPHON, { dealt: 9, userHp: 47, userMax: 50 });
    expect(calls).toContainEqual(["heal", 3]);
    expect(calls).toContainEqual(["tempHp", 5]);
  });
  it("at full HP: no heal, all 8 as temp HP", async () => {
    const { calls } = await run(SIPHON, { dealt: 9, userHp: 50, userMax: 50 });
    expect(names(calls)).not.toContain("heal");
    expect(calls).toContainEqual(["tempHp", 8]);
  });
  it("the healing does not depend on the damage landing; the Drained does", async () => {
    const { calls } = await run(SIPHON, { dealt: 0, userHp: 20 });
    expect(calls).toContainEqual(["heal", 8]);
    expect(names(calls)).not.toContain("drained");
  });
  it("a failed heal is a GM note and no temp HP is guessed", async () => {
    const { calls, r } = await run(SIPHON, { dealt: 9, userHp: 20, heal: "fail" });
    expect(names(calls)).not.toContain("tempHp");
    expect(r.gmNote).toMatch(/healing/);
  });
  it("unreadable HP on the user is a GM note, nothing is guessed", async () => {
    const m = mk({ dealt: 9 });
    m.combatant.actor = { name: "Mosquito" };
    const r = await applyBloodDrain({ combatant: m.combatant, item: { name: "Blood Drain" }, entry: SIPHON, target: m.target }, m.deps);
    expect(names(m.calls)).not.toContain("heal");
    expect(r.gmNote).toMatch(/HP could not be read/);
  });
});

describe("failures never undo earlier steps", () => {
  it("a refused Drained write is a GM note and the temp HP still apply", async () => {
    const { calls, r } = await run(MOSQUITO, { dealt: 6, untilHealed: "failed" });
    expect(calls).toContainEqual(["tempHp", 6]);
    expect(r.gmNote).toMatch(/Drained 1 until healed could not be applied; add it by hand/);
    expect(r.text).not.toMatch(/is Drained/);
  });
  it("a Drained already there from this source is not raised and says so", async () => {
    const { r } = await run(MOSQUITO, { dealt: 6, untilHealed: "present" });
    expect(r.text).toMatch(/already Drained by Mosquito/);
    expect(r.gmNote).toBeUndefined();
  });
  it("a damage failure is a GM note, no Drained, no temp HP", async () => {
    const { calls, r } = await run(MOSQUITO, { damageThrows: true });
    expect(names(calls)).not.toContain("drained");
    expect(names(calls)).not.toContain("tempHp");
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/damage could not be applied/);
  });
  it("an unreadable dealt is a GM note for the Drained and the temp HP", async () => {
    const m = mk({});
    m.deps.applyDamage = vi.fn(async () => ({}));
    const r = await applyBloodDrain({ combatant: m.combatant, item: { name: "Blood Drain" }, entry: MOSQUITO, target: m.target }, m.deps);
    expect(m.deps.applyUntilHealed).not.toHaveBeenCalled();
    expect(r.gmNote).toMatch(/damage .* could not be read/);
  });
  it("a refused temp-HP write is a GM note", async () => {
    const { r, calls } = await run(MOSQUITO, { dealt: 6, tempThrows: true });
    expect(calls).toContainEqual(["drained", "v1", 1]);
    expect(r.gmNote).toMatch(/temporary Hit Points/);
  });
});

describe("SEVERAL CAPTIVES: the executor acts on the target it is given, never 'the' captive", () => {
  it("one user draining either of two held creatures writes only to that creature", async () => {
    const m = mk({ dealt: 5 });
    const a = { id: "a", name: "A", actor: { name: "A" } };
    const b = { id: "b", name: "B", actor: { name: "B" } };
    await applyBloodDrain({ combatant: m.combatant, item: { name: "Blood Drain" }, entry: MOSQUITO, target: b }, m.deps);
    expect(m.calls.filter((c) => c[0] === "drained")).toEqual([["drained", "b", 1]]);
    expect(m.deps.applyDamage.mock.calls[0][1]).toBe(b);
    await applyBloodDrain({ combatant: m.combatant, item: { name: "Blood Drain" }, entry: MOSQUITO, target: a }, m.deps);
    expect(m.calls.filter((c) => c[0] === "drained")).toEqual([["drained", "b", 1], ["drained", "a", 1]]);
  });
});

describe("targetHasTrait: the live and the compendium shapes", () => {
  it("reads actor.traits (a Set) first, then system.traits.value (an Array)", () => {
    expect(targetHasTrait({ traits: new Set(["fey"]) }, "fey")).toBe(true);
    expect(targetHasTrait({ traits: new Set(["humanoid"]) }, "fey")).toBe(false);
    expect(targetHasTrait({ system: { traits: { value: ["demon"] } } }, "demon")).toBe(true);
    expect(targetHasTrait({ system: { traits: { value: ["humanoid"] } } }, "demon")).toBe(false);
  });
  it("a character is a sorcerer by class slug; a non-sorcerer class and a missing class are not", () => {
    expect(targetHasTrait({ type: "character", traits: new Set(["human"]), class: { slug: "sorcerer" } }, "sorcerer")).toBe(true);
    expect(targetHasTrait({ type: "character", traits: new Set(["human"]), class: { slug: "cleric" } }, "sorcerer")).toBe(false);
    expect(targetHasTrait({ type: "character", traits: new Set(["human"]) }, "sorcerer")).toBe(false);
    expect(targetHasTrait({ type: "character", traits: new Set(["human"]), class: { slug: "sorcerer" } }, "demon")).toBe(false);
  });
  it("an actor with nothing readable has no trait", () => {
    expect(targetHasTrait({}, "fey")).toBe(false);
    expect(targetHasTrait(null, "fey")).toBe(false);
  });
});

describe("isLivingActor", () => {
  it("is false for an undead or a construct, true for a readable other creature, false (fail closed) when traits are unreadable", () => {
    expect([...NON_LIVING_TRAITS].sort()).toEqual(["construct", "undead"]);
    expect(isLivingActor({ traits: new Set(["humanoid"]) })).toBe(true);
    expect(isLivingActor({ system: { traits: { value: ["beast"] } } })).toBe(true);
    expect(isLivingActor({ traits: new Set(["undead"]) })).toBe(false);
    expect(isLivingActor({ system: { traits: { value: ["construct"] } } })).toBe(false);
    expect(isLivingActor({})).toBe(false);
    expect(isLivingActor(null)).toBe(false);
  });
});
