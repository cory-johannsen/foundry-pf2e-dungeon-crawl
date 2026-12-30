import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { validateHazardReactionTable, hazardReactionsFor, hazardTriggerKinds, resetHazardDriftWarnings } from "../scripts/hazard-reactions.mjs";
import { validateRoutineTable, routineFor, routineTargets, hazardTurn } from "../scripts/hazard-turn.mjs";
import { validateSaveStep } from "../scripts/hazard-routine-save.mjs";
import { hasHazardImmunity, addHazardImmunity } from "../scripts/hazard-reset.mjs";
import { areaDamageOptionsFor } from "../scripts/area-damage-option.mjs";
import { setHazardDamageHandler, forwardHazardDamage, hazardDamageOf } from "../scripts/hazard-damage-seam.mjs";
import { prisonActor, prisonToken, hazardCombatant, PACK, itemOf, textOf, ROUTINE_TEXT, hashOf, HARDNESS, MAX_HP } from "./helpers/aethusa-prison.mjs";
import * as env from "./helpers/hazard-runtime-env.mjs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { installGlobals, creature, tokenDoc, makeScene, MODULE_ID } = env;

// #3452: Aethusa's Prison. Every number is READ from the real pack item (revenge-of-the-runelords-bestiary) and every hash is computed with
// descriptionHash. The fixtures carry the pack shape (action items as the compendium stores them) next to the live shape (an items Collection, a
// DamageRoll whose `instances` is an Array of DamageInstance with a string `type` and a numeric `total`, effect items with their flag behind getFlag).
requirePf2eDataDir();
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const REACTIONS = load("data/hazard-reactions.json");
const TABLE = validateHazardReactionTable(REACTIONS).entries;
const ROUTINES = validateRoutineTable(load("data/hazard-routines.json")).entries;
const ROW = ROUTINES.find((r) => r.name === PACK.name);
const LOCKDOWN = TABLE.find((e) => e.key === "aethusas-prison-lockdown-protocol");
const ENERGY = TABLE.find((e) => e.key === "aethusas-prison-energy-immunity");
const ERUPTION_TEXT = textOf("Chromatic Eruption");
const ERUPTION = ROW.steps[1];
const HEAL = ROW.steps[0];

describe("the shipped rows read their numbers from the pack text", () => {
  it("the pack is the 8.7.2 Aethusa's Prison: a complex hazard of 106 HP and hardness 25, with a routine, two actions and two reactions", () => {
    expect(PACK.name).toBe("Aethusa's Prison");
    expect(PACK.system.details.isComplex).toBe(true);
    expect([MAX_HP, HARDNESS]).toEqual([106, 25]);
    expect(PACK.system.details.routine).toMatch(/uses its first action to Self-Repair\. If the hazard has less than its maximum Hit Points, it then uses its Chromatic Eruption action/);
    expect(["Lockdown Protocol", "Energy Immunity"].map((n) => itemOf(n).system.actionType.value)).toEqual(["reaction", "reaction"]);
    expect(["Self-Repair", "Chromatic Eruption"].map((n) => itemOf(n).system.actionType.value)).toEqual(["action", "action"]);
    expect(PACK.system.traits.value).toEqual(["arcane", "environmental"]);
  });
  it("the routine row is pinned by the hash of the real routine text, and its ability pins are the hashes of the real items", () => {
    expect(ROW.descriptionHash).toBe(descriptionHash(ROUTINE_TEXT));
    expect(ROW.fixture).toEqual({ name: PACK.name, descriptionHash: descriptionHash(ROUTINE_TEXT) });
    expect(HEAL.ability).toEqual({ name: "Self-Repair", descriptionHash: hashOf(textOf("Self-Repair")) });
    expect(ERUPTION.ability).toEqual({ name: "Chromatic Eruption", descriptionHash: hashOf(ERUPTION_TEXT) });
  });
  it("Self-Repair: 30 healing, deactivate and reset at maximum Hit Points", () => {
    expect(HEAL).toMatchObject({ action: "heal", amount: Number(/@Damage\[(\d+)\[healing\]\]/.exec(textOf("Self-Repair"))[1]), thenResetAtMax: true });
    expect(HEAL.amount).toBe(30);
  });
  it("Chromatic Eruption: 20-foot emanation, 10d6, Reflex DC 37 basic, 1d4 -> acid, cold, electricity, fire, only below maximum HP", () => {
    expect(/@Template\[type:emanation\|distance:(\d+)\]/.exec(ERUPTION_TEXT)[1]).toBe("20");
    expect(/@Damage\[(\d+d\d+)\[untyped\]\|options:area-damage\]/.exec(ERUPTION_TEXT)[1]).toBe("10d6");
    expect(/@Check\[reflex\|dc:(\d+)\|basic\]/.exec(ERUPTION_TEXT)[1]).toBe("37");
    expect(/\[\[\/gmr (1d4)\]\]: 1\u2013acid, 2\u2013cold, 3\u2013electricity, 4\u2013fire/.exec(ERUPTION_TEXT)).toBeTruthy();
    expect(ERUPTION_TEXT).toMatch(/<strong>Requirements<\/strong> The prison has less than its maximum Hit Points/);
    expect(ERUPTION).toMatchObject({
      action: "save", targets: "hazardEmanation", feet: 20, requiresBelowMax: true, save: { type: "reflex", dc: 37 },
      damage: { formula: "10d6", type: "untyped" }, typeRoll: { formula: "1d4", map: ["acid", "cold", "electricity", "fire"] },
      degrees: { criticalSuccess: { damageMultiplier: 0 }, success: { damageMultiplier: 0.5 }, failure: { damageMultiplier: 1 }, criticalFailure: { damageMultiplier: 2 } },
    });
    expect(validateSaveStep(ERUPTION, ["hazardEmanation"])).toEqual([]);
  });
  it("the area-damage option comes from the item's own text through areaDamageOptionsFor (never a literal)", () => {
    expect(areaDamageOptionsFor({ item: itemOf("Chromatic Eruption") })).toEqual(["area-damage"]);
    expect(areaDamageOptionsFor({ item: itemOf("Self-Repair") })).toEqual([]);
  });
  it("the reaction rows are pinned by the hashes of the real item texts, validate against the schema and the runtime validator, and read the trigger the text names", () => {
    expect(LOCKDOWN).toMatchObject({ hazard: PACK.name, reaction: "Lockdown Protocol", descriptionHash: hashOf(textOf("Lockdown Protocol")), trigger: { kind: "takesDamage" }, resolve: { kind: "lockdown" }, status: "on" });
    expect(ENERGY).toMatchObject({ hazard: PACK.name, reaction: "Energy Immunity", descriptionHash: hashOf(textOf("Energy Immunity")), trigger: { kind: "takesDamage" }, resolve: { kind: "energyImmunity" }, status: "on" });
    expect(textOf("Lockdown Protocol")).toMatch(/<strong>Trigger<\/strong> The prison takes any damage/);
    expect(textOf("Lockdown Protocol")).toMatch(/uses its Chromatic Eruption action as part of this reaction, then gains immunity to the triggering damage type until the hazard resets\. The hazard then rolls initiative/);
    expect(textOf("Energy Immunity")).toMatch(/<strong>Trigger<\/strong> The prison takes acid, cold, electricity, or fire damage/);
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/hazard-reactions.schema.json"));
    expect(validate(REACTIONS), JSON.stringify(validate.errors)).toBe(true);
    expect(validateHazardReactionTable(REACTIONS).problems).toEqual([]);
  });
  it("the rows are found on the pack hazard and on the live-shaped actor; a one-character change to any text matches nothing", () => {
    resetHazardDriftWarnings();
    const live = prisonActor();
    expect(routineFor(live, ROUTINES)).toBe(ROW);
    expect(routineFor(PACK, ROUTINES)).toBe(ROW);
    expect(hazardReactionsFor(live, TABLE).map((e) => e.key).sort()).toEqual([ENERGY.key, LOCKDOWN.key].sort());
    expect(hazardTriggerKinds(live, TABLE)).toEqual(["takesDamage", "takesDamage"]);
    expect(hazardReactionsFor(PACK, TABLE)).toHaveLength(2); // the pack shape: items an Array
    const changedRoutine = prisonActor();
    changedRoutine.system.details.routine = ROUTINE_TEXT.replace("first action", "first actio");
    expect(routineFor(changedRoutine, ROUTINES)).toBeNull();
    for (const name of ["Lockdown Protocol", "Energy Immunity"]) {
      const drifted = prisonActor();
      Array.from(drifted.items).find((i) => i.name === name).system.description.value += "<p>x</p>";
      const onDrift = vi.fn();
      const found = hazardReactionsFor(drifted, TABLE, { onDrift });
      expect(found.map((e) => e.reaction), name).toEqual(["Lockdown Protocol", "Energy Immunity"].filter((n) => n !== name));
      expect(onDrift, name).toHaveBeenCalledOnce();
    }
  });
});

describe("the validators", () => {
  const step = () => structuredClone(ERUPTION);
  const problems = (s) => validateSaveStep(s, ["hazardEmanation", "allCreatures"]).join("|");
  it("accept the reviewed step", () => expect(problems(step())).toBe(""));
  it("reject a typeRoll that is not a single die, whose map is not one distinct damage type per face, or whose damage is not the untyped placeholder", () => {
    for (const formula of ["2d4", "d4", "1d4+1", "1d0", 4]) { const s = step(); s.typeRoll.formula = formula; expect(problems(s), String(formula)).toMatch(/typeRoll\.formula/); }
    for (const map of [["acid", "cold", "electricity"], ["acid", "acid", "cold", "fire"], ["acid", "cold", "electricity", "banana"], "acid"]) { const s = step(); s.typeRoll.map = map; expect(problems(s), JSON.stringify(map)).toMatch(/typeRoll\.map/); }
    const typed = step(); typed.damage.type = "fire";
    expect(problems(typed)).toMatch(/untyped placeholder/);
    const stray = step(); stray.typeRoll.extra = 1;
    expect(problems(stray)).toMatch(/typeRoll\.extra/);
  });
  it("reject a hazardEmanation without whole 5-foot feet, a feet on another target, and an ability pin without a 14-digit hash", () => {
    for (const feet of [undefined, 0, 7, 20.5, "20"]) { const s = step(); s.feet = feet; expect(problems(s), String(feet)).toMatch(/feet must be/); }
    const other = step(); other.targets = "allCreatures";
    expect(problems(other)).toMatch(/feet belongs to the hazardEmanation target only/);
    for (const ability of [{ name: "Chromatic Eruption", descriptionHash: "zz" }, { name: "", descriptionHash: "0038424454130a" }, { name: "x", descriptionHash: "0038424454130a", extra: 1 }, "Chromatic Eruption"]) { const s = step(); s.ability = ability; expect(problems(s), JSON.stringify(ability)).toMatch(/ability must be/); }
  });
  it("the reaction validator accepts takesDamage / lockdown / energyImmunity and rejects a trigger feet or a resolve field on them", () => {
    const e = structuredClone(LOCKDOWN);
    expect(validateHazardReactionTable({ entries: [e] }).problems).toEqual([]);
    const feet = structuredClone(LOCKDOWN); feet.trigger.feet = 30;
    expect(validateHazardReactionTable({ entries: [feet] }).problems.join("|")).toMatch(/approachesWithin kind only/);
    const extra = structuredClone(ENERGY); extra.resolve.degrees = {};
    expect(validateHazardReactionTable({ entries: [extra] }).problems.join("|")).toMatch(/forcedActions kind only/);
  });
});

// ---- the world: a prison on a scene with creatures at known distances ----
let g;
let scene;
let combat;
let actor;
let token;
let near;
let far;
let saveCore;
let reactionDeps;
const FIRE = (total, extra = []) => ({ total, instances: [{ type: "fire", total, persistent: false }, ...extra] });
const roll = (type, total) => ({ total, instances: [{ type, total, persistent: false }] });
const pcAt = (id, gx, gy) => {
  const a = creature(id, id);
  const t = tokenDoc(a, gx, gy);
  return { a, t, c: { id: `c-${id}`, name: id, actor: a, token: t, tokenId: t.id, isDefeated: false } };
};

function world({ hp = 80, inCombat = true, withCombat = true, round = 1 } = {}) {
  g = installGlobals();
  actor = prisonActor({ hp });
  token = prisonToken(actor, { gx: 10, gy: 10 }); // 2x2: squares 10-11
  near = pcAt("near", 15, 10); // 4 squares from the hazard's edge: 20 ft, inside
  far = pcAt("far", 16, 10); // 5 squares: 25 ft, outside
  const other = pcAt("adjacent", 12, 11); // 5 ft
  scene = makeScene([token, near.t, far.t, other.t]);
  combat = {
    id: "combat1", round, started: true, scene, combatants: [near.c, far.c, other.c],
    getFlag: (m, k) => ({ dungeonSlot: 1, reactionUsed: combat.reactionUsed }[k]),
    reactionUsed: {},
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => {
      const c = { id: `new${i}`, ...d, name: actor.name, actor, token, flags: d.flags, getFlag: (m, k) => d.flags?.[m]?.[k], delete: vi.fn(async () => { combat.combatants.splice(combat.combatants.indexOf(c), 1); }) };
      combat.combatants.push(c);
      return c;
    })),
    rollInitiative: vi.fn(async () => {}),
  };
  globalThis.game.combats = { contents: withCombat ? [combat] : [] };
  if (inCombat && withCombat) hazardCombatant(combat, token);
  const outcomes = { near: "failure", far: "failure", adjacent: "success" };
  saveCore = {
    rollSave: vi.fn(async (_combatant, target) => outcomes[target.name]),
    applyDegree: vi.fn(async () => "no effect"),
    applyBasicSaveDamage: vi.fn(async () => {}),
    getImmunityUntil: () => 0,
    rollDamage: vi.fn(async (formula, type) => ({ formula, type, total: 35 })),
  };
  reactionDeps = {
    table: TABLE, routineTable: ROUTINES, saveCore,
    whisperGM: vi.fn(async () => {}), announce: vi.fn(async () => {}),
    post: vi.fn(async () => {}), whisperContent: vi.fn(async () => {}),
    rollType: vi.fn(async () => 3), markReactionUsed: vi.fn(async () => {}),
  };
}
const notes = () => reactionDeps.whisperGM.mock.calls.map((c) => c[0].split(".").pop());
const prisonCombatant = () => combat.combatants.find((c) => c.tokenId === token.id);

describe("the eruption in the routine (the hazard's own turn)", () => {
  beforeEach(() => world({ hp: 50 }));
  const turn = (extra = {}) => {
    const deps = { table: ROUTINES, trigger: vi.fn(), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), saveCore, rollType: reactionDeps.rollType, ...extra };
    return { deps, run: () => hazardTurn(combat, prisonCombatant(), deps) };
  };
  it("below maximum: Self-Repair heals 30, then the eruption rolls the 1d4, hits only creatures within 20 ft and passes the area-damage option as the item's text says", async () => {
    const { deps, run } = turn();
    expect(await run()).toEqual({ ran: true });
    expect(actor.system.attributes.hp.value).toBe(80);
    expect(reactionDeps.rollType).toHaveBeenCalledWith("1d4", expect.stringContaining("Chromatic Eruption"));
    expect(saveCore.rollDamage).toHaveBeenCalledWith("10d6", "electricity", expect.anything()); // 3 -> electricity
    expect(saveCore.rollSave.mock.calls.map((c) => c[1].name).sort()).toEqual(["adjacent", "near"]); // 'far' at 25 ft is outside
    expect(saveCore.rollSave.mock.calls[0][3]).toMatchObject({ save: "reflex", dc: 37 });
    const dmg = saveCore.applyBasicSaveDamage.mock.calls; // a basic save: success takes half (applied as "success"), failure full
    expect(dmg.map((c) => [c[2].name, c[1]]).sort()).toEqual([["adjacent", "success"], ["near", "failure"]]);
    for (const c of dmg) expect(c[4]).toEqual({ reactions: false, rollOptions: ["area-damage"] });
    expect(deps.post.mock.calls.map((c) => c[0]).join("")).toMatch(/Chromatic Eruption: 1d4 = 3, electricity damage/);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(combat.combatants).toContain(prisonCombatant()); // not reset: still below maximum
  });
  it.each([[1, "acid"], [2, "cold"], [3, "electricity"], [4, "fire"]])("a 1d4 of %i is %s damage, on the card too", async (n, type) => {
    reactionDeps.rollType.mockResolvedValue(n);
    const { deps, run } = turn();
    await run();
    expect(saveCore.rollDamage).toHaveBeenCalledWith("10d6", type, expect.anything());
    expect(deps.post.mock.calls.map((c) => c[0]).join("")).toContain(`1d4 = ${n}, ${type} damage`);
  });
  it("a roll off the table (never produced by a 1d4) runs nothing and rolls no damage", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of [0, 5, NaN, undefined]) {
      reactionDeps.rollType.mockResolvedValue(bad);
      const { run } = turn();
      await run();
    }
    expect(saveCore.rollDamage).not.toHaveBeenCalled();
    expect(saveCore.applyBasicSaveDamage).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it("at maximum HP the eruption is skipped (no roll, no damage) and the hazard resets instead", async () => {
    world({ hp: MAX_HP });
    const { run } = turn();
    await run();
    expect(reactionDeps.rollType).not.toHaveBeenCalled();
    expect(saveCore.rollDamage).not.toHaveBeenCalled();
    expect(prisonCombatant()).toBeUndefined();
  });
  it("a changed Chromatic Eruption text keeps the routine a GM card: the heal does not run either", async () => {
    Array.from(actor.items).find((i) => i.name === "Chromatic Eruption").system.description.value += "<p>x</p>";
    const { deps, run } = turn();
    expect(await run()).toEqual({ ran: false, reason: "noArea" });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(deps.endTurn).not.toHaveBeenCalled();
  });
  it("the emanation is the text's 20 ft by the 5/10/5 count from the hazard's edge: a diagonal square at 4 squares is 30 ft", () => {
    const diag = pcAt("diag", 15, 15); // gaps dx=4, dy=4 -> 4 + 2 = 6 squares = 30 ft
    const diag2 = pcAt("diag2", 13, 13); // gaps 2,2 -> 3 squares = 15 ft
    combat.combatants.push(diag.c, diag2.c);
    scene.tokens.set(diag.t.id, diag.t);
    const names = routineTargets(combat, prisonCombatant(), "hazardEmanation", { feet: 20 }).map((c) => c.name).sort();
    expect(names).toEqual(["adjacent", "diag2", "near"]);
    expect(routineTargets(combat, prisonCombatant(), "hazardEmanation", { feet: 30 }).map((c) => c.name)).toContain("diag");
  });
  it("an unreadable token or feet gives null (the routine stays a GM card), and another hazard is never a target", () => {
    const m = { ...prisonCombatant(), token: { x: 0, y: 0 } };
    expect(routineTargets(combat, m, "hazardEmanation", { feet: 20 })).toBeNull();
    expect(routineTargets(combat, prisonCombatant(), "hazardEmanation", {})).toBeNull();
    const other = { id: "c-hz", name: "Other hazard", actor: { type: "hazard" }, token: tokenDoc({ id: "h2" }, 12, 10), isDefeated: false };
    combat.combatants.push(other);
    expect(routineTargets(combat, prisonCombatant(), "hazardEmanation", { feet: 20 }).map((c) => c.name)).not.toContain("Other hazard");
  });
});

describe("the takesDamage reactions", () => {
  beforeEach(() => {
    world({ hp: 80 });
    runtime.installHazardReactions(reactionDeps); // registers the damage handler the applyDamage wrapper forwards to
  });
  const fire = (total = 40) => forwardHazardDamage(actor, { damage: FIRE(total) });

  it("fire damage (past hardness) runs Lockdown Protocol: the eruption once, the fire toggle on, the hazard's reaction spent; then a second fire hit is ignored", async () => {
    await fire(40);
    expect(reactionDeps.rollType).toHaveBeenCalledTimes(1);
    expect(saveCore.rollSave).toHaveBeenCalledTimes(2); // adjacent + near
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
    expect(actor.toggleRollOption).toHaveBeenCalledWith("all", "energy-immunity-fire", true);
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled(); // pf2e would drop an effect: the prison is immune to effects (#3700)
    expect(reactionDeps.markReactionUsed).toHaveBeenCalledWith(combat, prisonCombatant().id, 1);
    expect(notes()).toEqual(["LockdownNote"]);
    saveCore.rollSave.mockClear();
    await fire(40); // pf2e now ignores it (the toggled Immunity rule); the module sees no energy damage it can react to
    expect(saveCore.rollSave).not.toHaveBeenCalled();
    expect(actor.toggleRollOption).toHaveBeenCalledTimes(1);
    expect(notes()).toEqual(["LockdownNote"]);
  });
  it("the state is the pack's own toggle: the Energy Immunity item's fire rule is true, the other three stay false (live-shaped item, unlinked token's synthetic actor)", async () => {
    await fire(40);
    const rules = Array.from(actor.items).find((i) => i.name === "Energy Immunity").system.rules.filter((r) => r.key === "RollOption");
    expect(Object.fromEntries(rules.map((r) => [r.option, r.value === true]))).toEqual({ "energy-immunity-acid": false, "energy-immunity-cold": false, "energy-immunity-electricity": false, "energy-immunity-fire": true });
  });
  describe("an immunity that cannot be added is never announced (#3700)", () => {
    const failed = (reason) => reactionDeps.whisperGM.mock.calls.filter((c) => /ImmunityFailedNote$/.test(c[0])).map((c) => [c[0].split(".").pop(), c[1].reason]);
    it.each([
      ["no-toggle", () => { Array.from(actor.items).find((i) => i.name === "Energy Immunity").system.rules = []; }],
      ["not-applied", () => { for (const i of actor.items.values()) i.update = vi.fn(async () => i); }], // the update returns without changing anything
    ])("Lockdown with '%s': the eruption still ran, a GM warning says so, no LockdownNote, the reaction is still spent", async (reason, breakIt) => {
      breakIt();
      await fire(40);
      expect(saveCore.rollSave).toHaveBeenCalledTimes(2);
      expect(notes()).toEqual(["LockdownImmunityFailedNote"]);
      expect(failed()).toEqual([["LockdownImmunityFailedNote", reason]]);
      expect(hasHazardImmunity(actor, "fire")).toBe(false);
      expect(reactionDeps.markReactionUsed).toHaveBeenCalledWith(combat, prisonCombatant().id, 1);
    });
    it("Energy Immunity (no module combat) with no toggle: the failure warning, never the EnergyImmunityNote", async () => {
      world({ hp: 80, withCombat: false });
      runtime.installHazardReactions(reactionDeps);
      Array.from(actor.items).find((i) => i.name === "Energy Immunity").system.rules = [];
      await fire(40);
      expect(notes()).toEqual(["LockdownNoCombatNote", "ImmunityFailedNote"]);
      expect(failed()).toEqual([["ImmunityFailedNote", "no-toggle"]]);
    });
  });
  it("physical damage adds no immunity and runs no reaction (the prison is natively immune to all but the four energy types)", async () => {
    for (const type of ["slashing", "bludgeoning", "piercing", "untyped", "poison"]) await forwardHazardDamage(actor, { damage: roll(type, 60) });
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
    expect(saveCore.rollSave).not.toHaveBeenCalled();
    expect(notes()).toEqual([]);
  });
  it("damage the hardness absorbs entirely (25) triggers nothing; one point past it does", async () => {
    await fire(HARDNESS);
    expect(notes()).toEqual([]);
    await fire(HARDNESS + 1);
    expect(notes()).toEqual(["LockdownNote"]);
  });
  it("a heal (a plain negative number) and a roll with no instances trigger nothing", async () => {
    await forwardHazardDamage(actor, { damage: -30 });
    await forwardHazardDamage(actor, { damage: { total: 50, instances: [] } });
    await forwardHazardDamage(actor, {});
    expect(notes()).toEqual([]);
  });
  it("Lockdown Protocol rolls initiative: a prison that is not in the combat joins it, after the eruption", async () => {
    world({ hp: 80, inCombat: false });
    runtime.installHazardReactions(reactionDeps);
    expect(prisonCombatant()).toBeUndefined();
    await fire(40);
    expect(saveCore.rollSave).toHaveBeenCalledTimes(2); // the eruption ran for a hazard that was not a combatant yet
    expect(combat.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(combat.rollInitiative).toHaveBeenCalledTimes(1);
    expect(prisonCombatant()).toBeTruthy();
    expect(reactionDeps.markReactionUsed).toHaveBeenCalledWith(combat, prisonCombatant().id, 1);
  });
  it("a prison already in the combat does not join again", async () => {
    await fire(40);
    expect(combat.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("it has one reaction a round: a second energy type in the same round runs neither reaction, and a later round runs one", async () => {
    await fire(40);
    combat.reactionUsed = { [prisonCombatant().id]: 1 };
    reactionDeps.rollType.mockClear();
    await forwardHazardDamage(actor, { damage: roll("cold", 60) });
    expect(reactionDeps.rollType).not.toHaveBeenCalled();
    expect(hasHazardImmunity(actor, "cold")).toBe(false);
    expect(notes()).toEqual(["LockdownNote", "ReactionSpentNote"]);
    combat.round = 2;
    await forwardHazardDamage(actor, { damage: roll("cold", 60) });
    expect(hasHazardImmunity(actor, "cold")).toBe(true);
  });
  it("no module combat: Energy Immunity runs instead (the immunity alone), with a note that Lockdown Protocol needs the combat", async () => {
    world({ hp: 80, withCombat: false });
    runtime.installHazardReactions(reactionDeps);
    await fire(40);
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
    expect(saveCore.rollSave).not.toHaveBeenCalled();
    expect(notes()).toEqual(["LockdownNoCombatNote", "EnergyImmunityNote"]);
    expect(reactionDeps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("two energy types at once is the GM's call: a note, no immunity, no eruption", async () => {
    await forwardHazardDamage(actor, { damage: FIRE(40, [{ type: "cold", total: 40, persistent: false }]) });
    expect(notes()).toEqual(["MultiTypeNote"]);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
    expect(saveCore.rollSave).not.toHaveBeenCalled();
  });
  it("a hazard reduced to 0 HP, a disabled one and a non-hazard do nothing", async () => {
    actor.system.attributes.hp.value = 0;
    await fire(40);
    expect(notes()).toEqual([]);
    actor.system.attributes.hp.value = 80;
    actor.getFlag = (m, k) => (k === "trapDisabled" ? true : undefined);
    await fire(40);
    expect(notes()).toEqual([]);
    const pc = creature("pc", "pc");
    await forwardHazardDamage(pc, { damage: FIRE(80) });
    expect(notes()).toEqual([]);
  });
  it("a player's client (not the active GM) never reacts", async () => {
    globalThis.game.users.activeGM = { isSelf: false };
    await fire(40);
    expect(notes()).toEqual([]);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it("the hazard's own eruption damage does not re-trigger it: damage events of the hazard during its reaction are ignored", async () => {
    saveCore.applyBasicSaveDamage.mockImplementation(async () => { await fire(60); }); // damage reaching the prison while its reaction runs
    await fire(40);
    expect(reactionDeps.rollType).toHaveBeenCalledTimes(1);
    expect(actor.toggleRollOption).toHaveBeenCalledTimes(1);
    expect(notes()).toEqual(["LockdownNote"]);
  });
  it("a changed Lockdown Protocol text turns that row off: Energy Immunity runs alone; with both changed nothing runs", async () => {
    Array.from(actor.items).find((i) => i.name === "Lockdown Protocol").system.description.value += "<p>x</p>";
    await fire(40);
    expect(saveCore.rollSave).not.toHaveBeenCalled();
    expect(notes()).toEqual(["EnergyImmunityNote"]);
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
    world({ hp: 80 });
    runtime.installHazardReactions(reactionDeps);
    for (const n of ["Lockdown Protocol", "Energy Immunity"]) Array.from(actor.items).find((i) => i.name === n).system.description.value += "<p>x</p>";
    await fire(40);
    expect(notes()).toEqual([]);
    expect(actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it("a changed Chromatic Eruption text: Lockdown still adds the immunity but the eruption does not run (a GM card says so)", async () => {
    Array.from(actor.items).find((i) => i.name === "Chromatic Eruption").system.description.value += "<p>x</p>";
    await fire(40);
    expect(saveCore.rollSave).not.toHaveBeenCalled();
    expect(reactionDeps.whisperContent.mock.calls[0][0]).toMatch(/Chromatic Eruption on Aethusa's Prison has changed/);
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
  });
  it("the area-damage option is the ability text's, not a constant: a (re-reviewed) text without options:area-damage passes no option", async () => {
    const eruption = Array.from(actor.items).find((i) => i.name === "Chromatic Eruption");
    eruption.system.description.value = eruption.system.description.value.replace("|options:area-damage", "");
    const row = structuredClone(ROW);
    row.steps[1].ability.descriptionHash = hashOf(eruption.system.description.value);
    reactionDeps.routineTable = [row];
    await fire(40);
    expect(saveCore.applyBasicSaveDamage).toHaveBeenCalled();
    for (const c of saveCore.applyBasicSaveDamage.mock.calls) expect(c[4]).toEqual({ reactions: false, rollOptions: [] }); // the text names no area-damage option, so none is passed
  });
  it("the reset turns the toggles the reactions set back off", async () => {
    await fire(40);
    const { resetHazard } = await import("../scripts/hazard-reset.mjs");
    const { leaveHazard } = await import("../scripts/hazard-turn.mjs");
    expect(await resetHazard(combat, token, { leave: leaveHazard })).toEqual({ left: true, cleared: 1 });
    expect(hasHazardImmunity(actor, "fire")).toBe(false);
    await fire(40); // a fresh cycle reacts again
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
  });
  it("the eruption below nothing to require: a Lockdown that finds the hazard at maximum HP runs no eruption (the Requirements) but still adds the immunity", async () => {
    actor.system.attributes.hp.value = MAX_HP;
    await fire(40);
    expect(saveCore.rollSave).not.toHaveBeenCalled();
    expect(notes()).toEqual(["NoEruptionNote", "LockdownNote"]);
    expect(hasHazardImmunity(actor, "fire")).toBe(true);
  });
});

describe("the damage seam (hazard-damage-seam.mjs)", () => {
  it("reads the types and the amount from the live DamageRoll instances, after hardness and the immunities the hazard already has", async () => {
    const a = prisonActor();
    expect(hazardDamageOf(a, { damage: FIRE(40) })).toEqual({ types: ["fire"], amount: 40 - HARDNESS });
    expect(hazardDamageOf(a, { damage: { total: 70, instances: [{ type: "fire", total: 30 }, { type: "cold", total: 30 }, { type: "slashing", total: 10 }] } })).toEqual({ types: ["fire", "cold"], amount: 60 - HARDNESS });
    expect(hazardDamageOf(a, { damage: roll("slashing", 90) })).toBeNull();
    expect(hazardDamageOf(a, { damage: 40 })).toBeNull(); // a plain number has no types
    expect(await addHazardImmunity(a, "fire")).toEqual({ ok: true });
    expect(hazardDamageOf(a, { damage: FIRE(90) })).toBeNull();
  });
  it("forwards only a hazard, and only once a handler is registered; a throwing handler never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handler = vi.fn(async () => { throw new Error("x"); });
    setHazardDamageHandler(null);
    await forwardHazardDamage(prisonActor(), { damage: FIRE(90) });
    setHazardDamageHandler(handler);
    await forwardHazardDamage(creature("pc", "pc"), { damage: FIRE(90) });
    expect(handler).not.toHaveBeenCalled();
    await forwardHazardDamage(prisonActor(), { damage: FIRE(90) });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][1]).toEqual({ types: ["fire"], amount: 90 - HARDNESS });
    setHazardDamageHandler(null);
    warn.mockRestore();
  });
});
