import { describe, it, expect, vi } from "vitest";
import { PART_STATE_FLAG, TARGET_SET_FLAG, readPartState, writePartState, growState, needsRebuild, rebuildPart, designateTargets, isFarAway, setObjectsDice, readTargetSet, liveMembers, trapPointOf } from "../scripts/hazard-part-state.mjs";
import { isPartLive, liveParts, actionBudget, partsRowProblems, validatePerPartStep, PART_TRIGGER_TARGETS } from "../scripts/hazard-parts.mjs";
import { validateMoveStep } from "../scripts/hazard-routine-move.mjs";
import { liveHazard } from "./helpers/hazard-pack.mjs";
import { MODULE } from "./helpers/hazard-parts-fixture.mjs";

// #3581 Task 2: per-part state for the parts mechanism. Live shape: the Telekinetic Swarm Trap is ONE hazard actor with three UNLINKED tokens
// (`actorLink` false), each with its own synthetic actor (same id, own HP at system.attributes.hp.value/.max); flags behind getFlag (and, in a
// second variant, only the plain `flags` object); the scene's tokens a Collection-like.
const base = liveHazard("telekinetic-swarm-trap");
const HOME = { x: 300, y: 400 };

function cloud(id, { hp = 88, max = 88, x = 100, y = 100, flags = {}, plain = false } = {}) {
  const store = { ...flags };
  const hpObj = { value: hp, max };
  const actor = {
    ...base,
    system: { ...base.system, attributes: { ...base.system.attributes, hp: hpObj } },
    update: vi.fn(async (d) => { if (d["system.attributes.hp.value"] !== undefined) hpObj.value = d["system.attributes.hp.value"]; }),
    statuses: new Set(),
  };
  const t = { id, x, y, width: 1, height: 1, actorLink: false, actor, update: vi.fn(async (d) => { Object.assign(t, d); }) };
  if (plain) t.flags = { [MODULE]: store };
  else { t.getFlag = (m, k) => (m === MODULE ? store[k] : undefined); t.setFlag = vi.fn(async (m, k, v) => { store[k] = v; }); }
  t.store = store;
  return t;
}
const scene = (tokens = []) => ({ grid: { size: 100, distance: 5 }, tokens: { contents: tokens } });
const creature = (id, x, y, { dead = false } = {}) => ({ id, tokenId: id, token: { id, x, y, width: 1, height: 1 }, isDefeated: dead, actor: { id: `a-${id}` } });

describe("flags", () => {
  it("are the documented names", () => {
    expect(PART_STATE_FLAG).toBe("hazardPartState");
    expect(TARGET_SET_FLAG).toBe("hazardTargetSet");
  });
});

describe("readPartState / writePartState", () => {
  it("returns null for a token with no flag, a malformed one, or a missing home", () => {
    expect(readPartState(cloud("a"))).toBeNull();
    expect(readPartState(cloud("a", { flags: { hazardPartState: { extraDice: 1, targetId: null } } }))).toBeNull();
    expect(readPartState(cloud("a", { flags: { hazardPartState: { extraDice: "x", targetId: null, home: HOME } } }))).toBeNull();
    expect(readPartState(null)).toBeNull();
  });
  it("reads the state through getFlag and through a plain flags object", () => {
    const state = { extraDice: 1, targetId: "pc-1", home: HOME };
    expect(readPartState(cloud("a", { flags: { hazardPartState: state } }))).toEqual(state);
    expect(readPartState(cloud("a", { flags: { hazardPartState: state }, plain: true }))).toEqual(state);
  });
  it("writes with exactly one setFlag", async () => {
    const t = cloud("a");
    await writePartState(t, { extraDice: 2, targetId: "pc-2", home: HOME });
    expect(t.setFlag).toHaveBeenCalledTimes(1);
    expect(t.setFlag).toHaveBeenCalledWith(MODULE, "hazardPartState", { extraDice: 2, targetId: "pc-2", home: HOME });
    expect(readPartState(t)).toEqual({ extraDice: 2, targetId: "pc-2", home: HOME });
  });
});

describe("growState", () => {
  it("adds one die per call and stops at the cap of 2 (4d12+10)", () => {
    const s0 = { extraDice: 0, targetId: "x", home: HOME };
    const s1 = growState(s0);
    const s2 = growState(s1);
    const s3 = growState(s2);
    expect([s1.extraDice, s2.extraDice, s3.extraDice]).toEqual([1, 2, 2]);
    expect(s0.extraDice).toBe(0); // pure
    expect(s3).toMatchObject({ targetId: "x", home: HOME });
  });
  it("takes the cap from the row", () => {
    expect(growState({ extraDice: 2, targetId: null, home: HOME }, 3).extraDice).toBe(3);
    expect(growState({ extraDice: 3, targetId: null, home: HOME }, 3).extraDice).toBe(3);
  });
});

describe("needsRebuild / rebuildPart", () => {
  it("is true at 0 HP only", () => {
    expect(needsRebuild(cloud("a", { hp: 0 }))).toBe(true);
    expect(needsRebuild(cloud("a", { hp: 1 }))).toBe(false);
    expect(needsRebuild(cloud("a", { hp: 88 }))).toBe(false);
  });
  it("restores max HP, moves to home, resets extraDice (one setFlag) and keeps the target", async () => {
    const t = cloud("a", { hp: 0, x: 900, y: 900 });
    const res = await rebuildPart(t, { extraDice: 2, targetId: "pc-1", home: HOME });
    expect(res.rebuilt).toBe(true);
    expect(t.actor.system.attributes.hp.value).toBe(88);
    expect(t.update).toHaveBeenCalledWith({ x: HOME.x, y: HOME.y }, { pf2edcScripted: true });
    expect(t.x).toBe(300);
    expect(t.setFlag).toHaveBeenCalledTimes(1);
    expect(readPartState(t)).toEqual({ extraDice: 0, targetId: "pc-1", home: HOME });
  });
  it("clears a defeated status effect", async () => {
    const t = cloud("a", { hp: 0 });
    t.actor.statuses.add("dead");
    t.actor.toggleStatusEffect = vi.fn(async () => {});
    await rebuildPart(t, { extraDice: 0, targetId: null, home: HOME });
    expect(t.actor.toggleStatusEffect).toHaveBeenCalledWith("dead", { active: false });
  });
  it("does nothing for a cloud above 0 HP, an unreadable max or a missing home", async () => {
    const alive = cloud("a", { hp: 5 });
    expect((await rebuildPart(alive, { extraDice: 1, targetId: null, home: HOME })).rebuilt).toBe(false);
    expect(alive.update).not.toHaveBeenCalled();
    const nomax = cloud("b", { hp: 0, max: null });
    expect((await rebuildPart(nomax, { extraDice: 1, targetId: null, home: HOME })).rebuilt).toBe(false);
    const nohome = cloud("c", { hp: 0 });
    expect((await rebuildPart(nohome, { extraDice: 1, targetId: null })).rebuilt).toBe(false);
    expect(nohome.actor.update).not.toHaveBeenCalled();
  });
});

describe("isFarAway", () => {
  const trap = { id: "t", x: 0, y: 0, width: 1, height: 1 };
  it("is true at 5,280 ft (1056 squares of 5 ft), false one square less", () => {
    expect(isFarAway(scene(), trap, { x: 1056 * 100, y: 0, width: 1, height: 1 })).toBe(true);
    expect(isFarAway(scene(), trap, { x: 1055 * 100, y: 0, width: 1, height: 1 })).toBe(false);
  });
  it("uses the scene's grid distance and the diagonal count", () => {
    const sc = { grid: { size: 100, distance: 10 }, tokens: [] };
    expect(isFarAway(sc, trap, { x: 528 * 100, y: 0, width: 1, height: 1 })).toBe(true);
    expect(isFarAway(sc, trap, { x: 527 * 100, y: 0, width: 1, height: 1 })).toBe(false);
  });
});

describe("designateTargets", () => {
  const trap = cloud("t-a", { x: 0, y: 0 });
  const parts = [cloud("t-c"), cloud("t-a"), cloud("t-b")];
  const sc = scene(parts);
  it("gives three creatures to three different parts, round-robin in token-id order", () => {
    const set = [creature("pc-3", 300, 0), creature("pc-1", 100, 0), creature("pc-2", 200, 0)];
    const m = designateTargets(parts, set, { scene: sc, trapToken: trap });
    expect(m).toBeInstanceOf(Map);
    expect([...m.entries()]).toEqual([["t-a", "pc-1"], ["t-b", "pc-2"], ["t-c", "pc-3"]]);
  });
  it("with two creatures the third part shares one", () => {
    const set = [creature("pc-1", 100, 0), creature("pc-2", 200, 0)];
    const m = designateTargets(parts, set, { scene: sc, trapToken: trap });
    expect(m.get("t-a")).toBe("pc-1");
    expect(m.get("t-b")).toBe("pc-2");
    expect(["pc-1", "pc-2"]).toContain(m.get("t-c"));
  });
  it("drops a defeated creature and one 5,280 ft away", () => {
    const set = [creature("pc-1", 100, 0, { dead: true }), creature("pc-2", 1056 * 100, 0), creature("pc-3", 300, 0), creature("pc-4", 400, 0)];
    const m = designateTargets(parts, set, { scene: sc, trapToken: trap });
    expect([...m.values()].every((v) => v === "pc-3" || v === "pc-4")).toBe(true);
    expect(new Set(m.values()).size).toBe(2);
  });
  it("takes a member not already taken, else any member", () => {
    const set = [creature("pc-1", 100, 0), creature("pc-2", 200, 0)];
    const one = designateTargets([cloud("t-a")], set, { scene: sc, trapToken: trap, taken: new Set(["pc-1"]) });
    expect(one.get("t-a")).toBe("pc-2");
    const none = designateTargets([cloud("t-a")], set, { scene: sc, trapToken: trap, taken: new Set(["pc-1", "pc-2"]) });
    expect(["pc-1", "pc-2"]).toContain(none.get("t-a"));
  });
  it("accepts token ids and resolves them through the scene", () => {
    const pcs = [cloud("pc-1", { x: 100 }), cloud("pc-2", { x: 200 })];
    pcs[0].actor.system.attributes.hp.value = 0; // a defeated token
    const m = designateTargets([cloud("t-a")], ["pc-1", "pc-2"], { scene: scene([...parts, ...pcs]), trapToken: trap });
    expect(m.get("t-a")).toBe("pc-2");
  });
  it("an empty or all-dropped set designates nothing (null)", () => {
    expect(designateTargets(parts, [], { scene: sc, trapToken: trap }).get("t-a")).toBeNull();
    expect(designateTargets(parts, [creature("pc-1", 0, 0, { dead: true })], { scene: sc, trapToken: trap }).get("t-b")).toBeNull();
  });
});

describe("isPartLive / liveParts / actionBudget with lostWhen", () => {
  const dead = cloud("a", { hp: 0 });
  const off = cloud("b", { flags: { hazardPartDisabled: true } });
  const ok = cloud("c");
  it("the default still drops a 0-HP part and a disabled one", () => {
    expect([dead, off, ok].map((t) => isPartLive(t))).toEqual([false, false, true]);
    expect(actionBudget([dead, off, ok])).toBe(3);
  });
  it('lostWhen "disabled" keeps a 0-HP token and drops only a flagged one', () => {
    const o = { lostWhen: "disabled" };
    expect([dead, off, ok].map((t) => isPartLive(t, o))).toEqual([true, false, true]);
    expect(liveParts([dead, off, ok], o).map((t) => t.id)).toEqual(["a", "c"]);
    expect(actionBudget([dead, off, ok], 3, o)).toBe(6);
  });
  it("liveParts keeps working as an array filter callback target (no stray index as options)", () => {
    expect(liveParts([ok, dead]).map((t) => t.id)).toEqual(["c"]);
  });
});

describe("row validation", () => {
  const move = { action: "move", feet: 200, direction: "towardDesignated" };
  const strike = { action: "trigger", targets: "designated", damageDice: "extra" };
  const validate = (step) => validatePerPartStep(step, validateMoveStep);
  const per = (...steps) => ({ action: "perPart", steps });
  const damage = { base: "2d12+10", option: "objects-damage", suboptions: ["2", "3", "4"], type: "bludgeoning", maxExtra: 2 };
  it("PART_TRIGGER_TARGETS gains designated", () => expect(PART_TRIGGER_TARGETS).toContain("designated"));
  it("accepts rebuild, move towardDesignated, a designated extra-dice trigger and grow", () => {
    expect(validate(per({ action: "rebuild" }, move, strike, { action: "grow" }))).toEqual([]);
  });
  it("rejects rebuild with extra fields, an unknown damageDice, and rebuild not first", () => {
    expect(validate(per({ action: "rebuild", feet: 5 }, move))).not.toEqual([]);
    expect(validate(per({ action: "grow", by: 2 }))).not.toEqual([]);
    expect(validate(per(move, { ...strike, damageDice: "double" }))).not.toEqual([]);
    expect(validate(per(move, { action: "rebuild" }))).not.toEqual([]);
  });
  it("rejects towardDesignated outside a perPart (validateMoveStep alone) but not inside", () => {
    expect(validateMoveStep(move)).not.toEqual([]);
    expect(validateMoveStep({ action: "move", feet: 50, direction: "towardNearest" })).toEqual([]);
  });
  it("partsRowProblems: lostWhen only 'disabled'; damage needed for extra dice", () => {
    const step = per(move, strike);
    const row = (parts) => ({ parts, steps: [step] });
    expect(partsRowProblems(row({ count: 3, name: "Cloud", lostWhen: "disabled", damage }))).toEqual([]);
    expect(partsRowProblems(row({ count: 3, name: "Cloud", lostWhen: "never", damage }))).not.toEqual([]);
    expect(partsRowProblems(row({ count: 3, name: "Cloud", lostWhen: "disabled" }))).not.toEqual([]);
    expect(partsRowProblems(row({ count: 3, name: "Cloud", damage: { ...damage, base: "" } }))).not.toEqual([]);
    expect(partsRowProblems(row({ count: 3, name: "Cloud", damage: { ...damage, maxExtra: 0 } }))).not.toEqual([]);
    expect(partsRowProblems(row({ count: 3, name: "Cloud", damage: { ...damage, die: "d12", option: undefined } }))).not.toEqual([]); // the old die field is not the option
    expect(partsRowProblems(row({ count: 3, name: "Cloud", damage: { ...damage, suboptions: ["2", "3"] } }))).not.toEqual([]); // every dice number 2..4 must be a choice
    expect(partsRowProblems(row({ count: 3, name: "Cloud", damage: { ...damage, suboptions: ["2", "3", "4", "5"] } }))).not.toEqual([]); // never a '5'
    expect(partsRowProblems({ parts: { count: 3, name: "Mannequin" }, steps: [per({ action: "move", feet: 50, direction: "towardNearest" })] })).toEqual([]);
  });
});

describe("setObjectsDice (the pack's objects-damage roll option, read back)", () => {
  const mk = (over = {}) => {
    const item = { id: "it", flags: { pf2e: { rulesSelections: {} } } };
    const rule = { key: "RollOption", option: "objects-damage", domain: "all", item, selection: "2" };
    const actor = { rules: [rule], system: { actions: [] }, toggleRollOption: vi.fn(async (d, o, i, v, sel) => { rule.selection = sel; item.flags.pf2e.rulesSelections.objectsDamage = Number(sel); return true; }), ...over };
    return { actor, rule, item };
  };
  it("selects through toggleRollOption(domain, option, itemId, true, '<n>') and verifies the rule selection and the prepared flag", async () => {
    const { actor } = mk();
    expect(await setObjectsDice(actor, 3)).toEqual({ ok: true });
    expect(actor.toggleRollOption).toHaveBeenCalledWith("all", "objects-damage", "it", true, "3");
  });
  // pf2e: RollOption.toggle = `item.update(...) ? value : null`; a no-diff update resolves undefined, so toggleRollOption returns null (#3581 live).
  const noDiff = (m) => vi.fn(async (d, o, i, v, sel) => { if (m.rule.value === v && m.rule.selection === sel) return null; m.rule.value = v; m.rule.selection = sel; m.item.flags.pf2e.rulesSelections.objectsDamage = Number(sel); return v; });
  it("a selection already held (value true, selection '4') writes nothing and is ok, with the read-backs still checked", async () => {
    const m = mk();
    Object.assign(m.rule, { selection: "4", value: true });
    m.item.flags.pf2e.rulesSelections.objectsDamage = 4;
    m.actor.toggleRollOption = noDiff(m);
    m.actor.system.actions = [{ type: "strike", damage: async () => "4d12 + 10 bludgeoning" }];
    expect(await setObjectsDice(m.actor, 4)).toEqual({ ok: true });
    expect(await setObjectsDice(m.actor, 4)).toEqual({ ok: true });
    expect(m.actor.toggleRollOption).not.toHaveBeenCalled();
    m.item.flags.pf2e.rulesSelections.objectsDamage = 2; // unprepared flag at the cap is still caught
    expect((await setObjectsDice(m.actor, 4)).reason).toMatch(/prepared selection flag/);
    m.item.flags.pf2e.rulesSelections.objectsDamage = 4;
    m.actor.system.actions = [{ type: "strike", damage: async () => "2d12 + 10 bludgeoning" }]; // a wrong Strike formula at the cap is still caught
    expect((await setObjectsDice(m.actor, 4)).reason).toMatch(/damage reads/);
  });
  it("a different selection, or the same one with the option off, IS written; a null on that needed write is a refusal", async () => {
    const m = mk();
    Object.assign(m.rule, { selection: "3", value: true });
    m.actor.toggleRollOption = noDiff(m);
    expect(await setObjectsDice(m.actor, 4)).toEqual({ ok: true });
    expect(m.actor.toggleRollOption).toHaveBeenCalledTimes(1);
    const off = mk();
    Object.assign(off.rule, { selection: "4", value: false });
    off.actor.toggleRollOption = noDiff(off);
    expect(await setObjectsDice(off.actor, 4)).toEqual({ ok: true });
    expect(off.actor.toggleRollOption).toHaveBeenCalledTimes(1);
    const refused = mk({ toggleRollOption: vi.fn(async () => null) });
    Object.assign(refused.rule, { selection: "3", value: true });
    expect((await setObjectsDice(refused.actor, 4)).reason).toMatch(/refused/);
  });
  it("refuses a number outside 1..max or not among the suboptions, without calling the system", async () => {
    const { actor } = mk();
    expect((await setObjectsDice(actor, 5, { max: 4 })).ok).toBe(false);
    expect((await setObjectsDice(actor, 3, { suboptions: ["2", "4"] })).ok).toBe(false);
    expect((await setObjectsDice(actor, 1.5)).ok).toBe(false);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it("fails closed with a reason: no rule, no toggle function, a refused toggle, a selection that did not stick, an unprepared flag, a mismatching Strike formula", async () => {
    expect((await setObjectsDice({ rules: [] }, 3)).reason).toMatch(/not found/);
    expect((await setObjectsDice({ rules: mk().actor.rules }, 3)).reason).toMatch(/cannot set a roll option/);
    expect((await setObjectsDice(mk({ toggleRollOption: async () => null }).actor, 3)).reason).toMatch(/refused/);
    expect((await setObjectsDice(mk({ toggleRollOption: async () => true }).actor, 3)).reason).toMatch(/selection reads 2/);
    const m = mk({ toggleRollOption: async () => true });
    m.rule.selection = "3";
    expect((await setObjectsDice(m.actor, 3)).reason).toMatch(/prepared selection flag/);
    const f = mk();
    f.actor.system.actions = [{ type: "strike", damage: async () => "2d12 + 10 bludgeoning" }];
    expect((await setObjectsDice(f.actor, 3)).reason).toMatch(/damage reads/);
    expect((await setObjectsDice(mk({ toggleRollOption: async () => { throw new Error("boom"); } }).actor, 3)).reason).toMatch(/boom/);
  });
});

describe("target set helpers", () => {
  it("readTargetSet returns a copy of the anchor's id array, null when absent or malformed", () => {
    expect(readTargetSet(cloud("a", { flags: { hazardTargetSet: ["x", "y"] } }))).toEqual(["x", "y"]);
    expect(readTargetSet(cloud("a"))).toBeNull();
    expect(readTargetSet(cloud("a", { flags: { hazardTargetSet: [1] } }))).toBeNull();
  });
  it("liveMembers keeps the set's live creatures not 1 mile away", () => {
    const trap = { x: 0, y: 0 };
    const cs = [creature("a", 100, 100), creature("b", 100, 200, { dead: true }), creature("c", 0, 1056 * 100), creature("d", 200, 200)];
    expect(liveMembers(cs, ["a", "b", "c"], { scene: scene(), trapToken: trap }).map((c) => c.id)).toEqual(["a"]);
  });
  it("trapPointOf is the anchor's home, else the token itself", () => {
    expect(trapPointOf(cloud("a", { flags: { hazardPartState: { extraDice: 0, targetId: null, home: HOME } } }))).toEqual(HOME);
    const t = cloud("a");
    expect(trapPointOf(t)).toBe(t);
  });
});
