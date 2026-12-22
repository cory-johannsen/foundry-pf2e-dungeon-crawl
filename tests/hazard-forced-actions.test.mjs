import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  validateHazardReactionTable,
  hazardReactionsFor,
  hazardTriggerKinds,
  resetHazardDriftWarnings,
  setHazardReactionTable,
  parseForcedActionsAction,
  feetBetween,
} from "../scripts/hazard-reactions.mjs";
import { validateRoutineTable, routineFor, hazardTurn } from "../scripts/hazard-turn.mjs";
import { validateSaveStep, validateDegrees, runSaveStep } from "../scripts/hazard-routine-save.mjs";
import { readForcedActions, setForcedActions, FORCED_ACTIONS_FLAG, FORCED_ACTIONS_EFFECT_FLAG, OVERLOAD_FORMULA } from "../scripts/forced-actions.mjs";
import { liveHazard } from "./helpers/hazard-pack.mjs";
import * as env from "./helpers/hazard-runtime-env.mjs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { installGlobals, creature, tokenDoc, makeScene, hazardToken, whispers, MODULE_ID } = env;

// #3450 capability G: Dance of Death. Every number below (DC 41 Prelude, DC 37 routine, the counts, 10d6, half Speed) is READ from the
// pf2e pack text of hazards/dance-of-death.json; the hashes are computed with descriptionHash, never typed. Fixtures carry the pack shape
// (the item and routine HTML as the compendium stores them) next to the LIVE shape (an items Collection, actors with flag stores behind
// getFlag/setFlag/unsetFlag, live condition items, a Set of statuses).
const { packsDir } = requirePf2eDataDir();
const PACK = JSON.parse(readFileSync(`${packsDir}/hazards/dance-of-death.json`, "utf8"));
const PRELUDE = PACK.items.find((i) => i.name === "Prelude");
const PRELUDE_TEXT = PRELUDE.system.description.value;
const ROUTINE_TEXT = PACK.system.details.routine;
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const REACTIONS = load("data/hazard-reactions.json");
const ROUTINES = load("data/hazard-routines.json");
const TABLE = validateHazardReactionTable(REACTIONS).entries;
const ROUTINE_TABLE = validateRoutineTable(ROUTINES).entries;
const PRELUDE_ENTRY = TABLE.find((e) => e.key === "dance-of-death-prelude");
const ROUTINE_ROW = ROUTINE_TABLE.find((r) => r.name === PACK.name);
const DEGREE = env.DEGREE;

describe("the shipped rows read their numbers from the pack text", () => {
  it("the pack is the 8.7.2 Dance of Death (a complex haunt) with a reaction Prelude", () => {
    expect(PACK.name).toBe("Dance Of Death");
    expect(PACK.system.details.isComplex).toBe(true);
    expect(PRELUDE.system.actionType.value).toBe("reaction");
  });
  it("the Prelude row is pinned by the hash of the real item text and validates against the schema and the runtime validator", () => {
    expect(PRELUDE_ENTRY).toBeTruthy();
    expect(PRELUDE_ENTRY.descriptionHash).toBe(descriptionHash(PRELUDE_TEXT));
    expect([PRELUDE_ENTRY.hazard, PRELUDE_ENTRY.reaction]).toEqual([PACK.name, "Prelude"]);
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/hazard-reactions.schema.json"));
    expect(validate(REACTIONS), JSON.stringify(validate.errors)).toBe(true);
    expect(validateHazardReactionTable(REACTIONS).problems).toEqual([]);
  });
  it("the Prelude's save and DC come from the item text (Will, the DC the text prints), and the four degree headings are there", () => {
    const printed = /@Check\[will\|dc:(\d+)\]/.exec(PRELUDE_TEXT);
    expect(printed).toBeTruthy();
    expect(parseForcedActionsAction(PRELUDE_TEXT)).toEqual({ save: "will", dc: Number(printed[1]) });
    expect(Number(printed[1])).toBe(41); // the plan's DC 41 is what the text says
  });
  it("the Prelude's counts are the text's: critical success unaffected, success 1, failure 2, critical failure 3 actions; Off-Guard and no reactions", () => {
    expect(PRELUDE_ENTRY.trigger).toEqual({ kind: "approachesWithin", feet: Number(/within (\d+) feet/.exec(PRELUDE_TEXT)[1]) });
    expect(PRELUDE_ENTRY.trigger.feet).toBe(30);
    const says = (heading) => {
      const part = PRELUDE_TEXT.split(new RegExp(`<strong>${heading}</strong>`))[1].split("<strong>")[0].replace(/<[^>]+>/g, " ");
      return part;
    };
    expect(says("Critical Success")).toMatch(/unaffected/);
    expect(says("Success")).toMatch(/Off-Guard[\s\S]*cannot use reactions[\s\S]*spend 1 of its actions/);
    expect(says("Failure")).toMatch(/spend 2 of its actions/);
    expect(says("Critical Failure")).toMatch(/spend 3 of its actions/);
    expect(PRELUDE_ENTRY.resolve).toEqual({ kind: "forcedActions", degrees: { criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 }, offGuard: true, noReactions: true });
    expect(PRELUDE_TEXT).toMatch(/Stride up to half its Speed/);
  });
  it("the routine row is pinned by the hash of the real routine text; its DC, damage and degrees are the text's", () => {
    expect(ROUTINE_ROW).toBeTruthy();
    expect(ROUTINE_ROW.descriptionHash).toBe(descriptionHash(ROUTINE_TEXT));
    expect(ROUTINE_ROW.fixture).toEqual({ name: PACK.name, descriptionHash: descriptionHash(ROUTINE_TEXT) });
    const dc = Number(/@Check\[will\|dc:(\d+)\]/.exec(ROUTINE_TEXT)[1]);
    const damage = /@Damage\[(\d+d\d+)\]/.exec(ROUTINE_TEXT)[1];
    expect(dc).toBe(37);
    const [step] = ROUTINE_ROW.steps;
    expect(ROUTINE_ROW.steps).toHaveLength(1);
    expect(step).toMatchObject({ action: "save", targets: "hazardArea", save: { type: "will", dc }, hearing: true, overload: { formula: damage } });
    expect(OVERLOAD_FORMULA).toBe(damage);
    expect(step.traits).toEqual(["auditory", "incapacitation", "mental", "occult"]);
    expect(step.degrees).toEqual({ criticalSuccess: { count: -1 }, success: { count: 0 }, failure: { count: 1 }, criticalFailure: { count: 2 } });
    const says = (heading) => ROUTINE_TEXT.split(new RegExp(`<strong>${heading}</strong>`))[1].split("</p>")[0].replace(/<[^>]+>/g, " ");
    expect(says("Critical Success")).toMatch(/decreases the number of actions it must spend dancing by 1/);
    expect(says("Success")).toMatch(/No effect/);
    expect(says("Failure")).toMatch(/increases the actions it must spend dancing by 1/);
    expect(ROUTINE_TEXT).toMatch(/Critical Failure<\/strong> The creature increases the actions it must spend dancing by 2/);
    expect(ROUTINE_TEXT).toMatch(/\(or double that on a critical failure\)/);
  });
  it("the routine row and the reaction row are both found on the live-shaped hazard, and a changed text matches nothing", () => {
    const live = liveHazard("dance-of-death");
    resetHazardDriftWarnings();
    expect(hazardReactionsFor(live, TABLE).map((e) => e.key)).toEqual(["dance-of-death-prelude"]);
    expect(hazardTriggerKinds(live, TABLE)).toEqual(["approachesWithin"]);
    expect(routineFor(live, ROUTINE_TABLE)).toBe(ROUTINE_ROW);
    const onDrift = vi.fn();
    const drifted = liveHazard("dance-of-death");
    Array.from(drifted.items)[0].system = { ...PRELUDE.system, description: { value: `${PRELUDE_TEXT}<p>changed</p>` } };
    expect(hazardReactionsFor(drifted, TABLE, { onDrift })).toEqual([]);
    expect(onDrift).toHaveBeenCalledOnce();
    const changedRoutine = liveHazard("dance-of-death");
    changedRoutine.system.details.routine = `${ROUTINE_TEXT}<p>changed</p>`;
    expect(routineFor(changedRoutine, ROUTINE_TABLE)).toBeNull();
  });
});

describe("the validators", () => {
  const entry = () => structuredClone(PRELUDE_ENTRY);
  const problems = (e) => validateHazardReactionTable({ entries: [e] }).problems.join("|");
  it("accept the reviewed entry and row", () => {
    expect(problems(entry())).toBe("");
    expect(validateSaveStep(ROUTINE_ROW.steps[0])).toEqual([]);
  });
  it("reject an unknown trigger distance, a stray trigger field and a feet on another kind", () => {
    for (const feet of [0, 7, -5, 30.5, "30", 500, undefined]) {
      const e = entry();
      e.trigger.feet = feet;
      expect(problems(e), String(feet)).toMatch(/trigger\.feet/);
    }
    const stray = entry();
    stray.trigger.range = 3;
    expect(problems(stray)).toMatch(/trigger\.range/);
    const wrongKind = entry();
    wrongKind.trigger = { kind: "entersRoom", feet: 30 };
    expect(problems(wrongKind)).toMatch(/approachesWithin kind only/);
  });
  it("reject a count table that is not four whole numbers of actions from 0 to 3, a missing flag and a stray field", () => {
    for (const bad of [{ success: 4 }, { success: -1 }, { success: 1.5 }, { success: "1" }, { success: undefined }]) {
      const e = entry();
      e.resolve.degrees = { ...e.resolve.degrees, ...bad };
      expect(problems(e), JSON.stringify(bad)).toMatch(/resolve\.degrees/);
    }
    const noFlag = entry();
    delete noFlag.resolve.offGuard;
    expect(problems(noFlag)).toMatch(/offGuard/);
    const stray = entry();
    stray.resolve.extra = 1;
    expect(problems(stray)).toMatch(/resolve\.extra/);
    const wrongTrigger = entry();
    wrongTrigger.trigger = { kind: "entersRoom" };
    expect(problems(wrongTrigger)).toMatch(/needs the approachesWithin trigger/);
  });
  it("reject a degree count that is not an integer, or past three actions, and a step overload without counts or with a bad formula", () => {
    const degrees = () => structuredClone(ROUTINE_ROW.steps[0].degrees);
    for (const count of [0.5, "1", 4, -4, null, NaN]) expect(validateDegrees({ ...degrees(), failure: { count } }).join("|"), String(count)).toMatch(/count/);
    expect(validateDegrees(degrees())).toEqual([]);
    const noCount = { ...structuredClone(ROUTINE_ROW.steps[0]), degrees: { ...degrees(), success: { damageMultiplier: 0 } } };
    expect(validateSaveStep(noCount).join("|")).toMatch(/success\.count is required/);
    expect(validateSaveStep({ ...structuredClone(ROUTINE_ROW.steps[0]), overload: { formula: "ten dice" } }).join("|")).toMatch(/overload/);
    expect(validateSaveStep({ ...structuredClone(ROUTINE_ROW.steps[0]), hearing: "yes" }).join("|")).toMatch(/hearing/);
  });
  it("the pure helpers: the distance in 5-10-5 feet", () => {
    expect(feetBetween({ dx: 6, dy: 0 })).toBe(30);
    expect(feetBetween({ dx: 4, dy: 4 })).toBe(30); // the 5-10-5 count: 4 diagonal squares are 4 + floor(4 / 2) = 6 squares of 5 ft
    expect(feetBetween({ dx: 3, dy: 1 })).toBe(15); // 1 diagonal + 2 straight
    expect(feetBetween({ dx: 6, dy: 0 }, 10)).toBe(60);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// live-shaped creatures and the scene

/** A creature actor with the module flag store behind getFlag/setFlag/unsetFlag, live condition items and an embedded-effect list. */
function dancer(id, { outcome = "failure", conditions = [], type = "character", segments = null, name = id } = {}) {
  const base = creature(id, name, { outcome, mods: { will: 5 }, conditions: [], type });
  const store = {};
  const effects = [];
  const items = conditions.map(([slug, value]) => ({ slug, value, system: { slug, value: { value } } }));
  return Object.assign(base, {
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    itemTypes: { condition: items, effect: effects },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { for (const d of docs) effects.push({ ...d, id: `eff${effects.length}`, delete: vi.fn(async () => { effects.splice(effects.indexOf(d), 1); }) }); return docs; }),
    store,
    effects,
    ...(segments ? { type: "npc", system: { exploration: [], traits: { value: ["troop"] } }, otherSegments: segments } : {}),
  });
}

let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
});

/** The scene: the haunt at (10,5), `movers` placed at the given grid squares. */
function setup(movers) {
  const haunt = liveHazard("dance-of-death");
  const hTok = hazardToken(haunt, 10, 5, { id: "htok-dance" });
  const toks = movers.map(({ actor, at }) => tokenDoc(actor, at[0], at[1]));
  const scene = makeScene([hTok, ...toks]);
  const combat = { id: "c1", round: 1, scene, combatants: [] };
  const join = vi.fn(async () => ({ joined: true }));
  const lock = vi.fn(async () => true);
  const deps = { joinHazard: join, lockReactions: lock, isGM: () => true };
  return { haunt, hTok, toks, scene, combat, join, lock, deps };
}
const move = (t) => ({ x: t.x });
const NEAR = [14, 5]; // 4 squares = 20 ft
const EDGE = [16, 5]; // 6 squares = 30 ft: "within 30 feet"
const FAR = [17, 5]; // 7 squares = 35 ft

describe("the Prelude (an approachesWithin entry)", () => {
  it.each([
    ["criticalSuccess", 0],
    ["success", 1],
    ["failure", 2],
    ["criticalFailure", 3],
  ])("a %s Prelude save sets %i dancing action(s)", async (outcome, count) => {
    const pc = dancer("pc1", { outcome });
    const s = setup([{ actor: pc, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(pc.saves.will.roll.mock.calls[0][0].dc).toEqual({ value: parseForcedActionsAction(PRELUDE_TEXT).dc }); // read from the item text
    if (count === 0) {
      expect(readForcedActions(pc)).toBeNull();
      expect(pc.createEmbeddedDocuments).not.toHaveBeenCalled(); // unaffected: not Off-Guard
      expect(s.lock).not.toHaveBeenCalled();
    } else {
      expect(readForcedActions(pc)).toMatchObject({ count, source: "htok-dance", kind: "stride", fraction: 0.5 });
      expect(pc.store[FORCED_ACTIONS_FLAG].count).toBe(count);
      expect(pc.createEmbeddedDocuments).toHaveBeenCalledOnce(); // Off-Guard
      const [, docs] = pc.createEmbeddedDocuments.mock.calls[0];
      expect(docs[0].system.rules[0]).toMatchObject({ key: "GrantItem" });
      expect(docs[0].flags[MODULE_ID][FORCED_ACTIONS_EFFECT_FLAG]).toBe("htok-dance");
    }
  });
  it("on success or worse the creature cannot use reactions (the combatant's reaction is spent) and the haunt rolls initiative on every degree", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    const combatant = { id: "cb-pc1", tokenId: s.toks[0].id, actor: pc };
    globalThis.game.combats.contents.push({ ...s.combat, scene: s.scene, combatants: [combatant], getFlag: (m, k) => (k === "dungeonSlot" ? 1 : undefined) });
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(s.lock).toHaveBeenCalledOnce();
    expect(s.lock.mock.calls[0][1]).toBe(combatant);
    expect(s.join).toHaveBeenCalledOnce();
    const safe = dancer("pc2", { outcome: "criticalSuccess" });
    const s2 = setup([{ actor: safe, at: NEAR }]);
    await runtime.handleHazardApproach(s2.toks[0], move(s2.toks[0]), s2.deps);
    expect(s2.join).toHaveBeenCalledOnce(); // "The haunt then rolls initiative" whatever the degree
  });
  it("fires for an NPC creature as well as a character", async () => {
    const npc = dancer("npc1", { outcome: "failure", type: "npc" });
    const s = setup([{ actor: npc, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(readForcedActions(npc).count).toBe(2);
  });
  it("fires at exactly 30 feet and not at 35; a creature outside never rolls", async () => {
    const edge = dancer("e", { outcome: "success" });
    const far = dancer("f", { outcome: "success" });
    const s = setup([{ actor: edge, at: EDGE }, { actor: far, at: FAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    await runtime.handleHazardApproach(s.toks[1], move(s.toks[1]), s.deps);
    expect(edge.saves.will.roll).toHaveBeenCalledOnce();
    expect(far.saves.will.roll).not.toHaveBeenCalled();
  });
  it("fires once per creature: settling again inside 30 feet does not re-roll", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(readForcedActions(pc).count).toBe(1);
  });
  it("a Deafened creature cannot hear it: no save, no record, no effect", async () => {
    const pc = dancer("pc1", { outcome: "criticalFailure", conditions: [["deafened", 1]] });
    const s = setup([{ actor: pc, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(pc.saves.will.roll).not.toHaveBeenCalled();
    expect(readForcedActions(pc)).toBeNull();
    expect(pc.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(whispers(g.created).map((w) => w.key)).toContain("PF2EDC.Dungeon.Trap.Reaction.CannotHearNote");
  });
  it("a troop with a Deafened segment is not affected either (the condition is on another segment actor)", async () => {
    const seg2 = dancer("seg2", { conditions: [["deafened", 1]] });
    const troop = dancer("troop", { outcome: "criticalFailure", type: "npc", segments: [seg2] });
    const s = setup([{ actor: troop, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(troop.saves.will.roll).not.toHaveBeenCalled();
    expect(readForcedActions(troop)).toBeNull();
  });
  it("does nothing for a disabled hazard, for a non-position change, for a non-GM client, or for the hazard's own token", async () => {
    const a = dancer("a", { outcome: "failure" });
    const s = setup([{ actor: a, at: NEAR }]);
    await s.haunt.setFlag(MODULE_ID, "trapDisabled", true);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(a.saves.will.roll).not.toHaveBeenCalled();
    const b = dancer("b", { outcome: "failure" });
    const s2 = setup([{ actor: b, at: NEAR }]);
    await runtime.handleHazardApproach(s2.toks[0], { hidden: false }, s2.deps);
    await runtime.handleHazardApproach(s2.toks[0], move(s2.toks[0]), { ...s2.deps, isGM: () => false });
    await runtime.handleHazardApproach(s2.hTok, move(s2.hTok), s2.deps);
    expect(b.saves.will.roll).not.toHaveBeenCalled();
  });
  it("a changed Prelude text disables the row: nothing fires", async () => {
    const pc = dancer("pc1", { outcome: "failure" });
    const s = setup([{ actor: pc, at: NEAR }]);
    Array.from(s.haunt.items)[0].system = { ...PRELUDE.system, description: { value: `${PRELUDE_TEXT}<p>changed</p>` } };
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(pc.saves.will.roll).not.toHaveBeenCalled();
    expect(readForcedActions(pc)).toBeNull();
  });
});

describe("clearing the record", () => {
  async function dancing() {
    const pc = dancer("pc1", { outcome: "failure" });
    const s = setup([{ actor: pc, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(readForcedActions(pc).count).toBe(2);
    expect(pc.effects).toHaveLength(1);
    return { pc, ...s };
  }
  it("when the orchestra is disabled: the record and the Off-Guard effect go", async () => {
    const { pc, hTok, scene, haunt } = await dancing();
    await runtime.clearHazardDancers({ hazardToken: hTok, scene, hazardActor: haunt });
    expect(readForcedActions(pc)).toBeNull();
    expect(pc.effects).toHaveLength(0);
  });
  it("trap-combat's disable path runs the hook (onHazardDisabled is registered)", async () => {
    const { pc, hTok, scene, haunt } = await dancing();
    const { attemptTrapDisableForScene } = await import("../scripts/trap-combat.mjs");
    const result = { disabled: true, outcome: "success", dc: 42, skill: "intimidation" };
    globalThis.game.actors.get = (id) => (id === "pc1" ? pc : null);
    await attemptTrapDisableForScene(scene.id, "pc1", "intimidation", { rollTrapDisableAttempt: async () => result, leaveHazard: vi.fn(), announce: vi.fn() });
    expect(readForcedActions(pc)).toBeNull();
    void haunt;
  });
  it("when the hazard is destroyed (0 HP): the handler clears only that hazard's dancers", async () => {
    const { pc, hTok, haunt } = await dancing();
    const other = dancer("pc9");
    await setForcedActions(other, { source: "some-other-hazard", count: 2 });
    await runtime.handleHazardDestroyed(haunt, { system: { attributes: { hp: { value: 0 } } } }, { tokensOf: () => [hTok] });
    expect(readForcedActions(pc)).toBeNull();
    expect(readForcedActions(other)).not.toBeNull();
    await setForcedActions(pc, { source: "htok-dance", count: 1 });
    await runtime.handleHazardDestroyed(haunt, { system: { attributes: { hp: { value: 5 } } } }, { tokensOf: () => [hTok] }); // still standing
    expect(readForcedActions(pc)).not.toBeNull();
  });
  it("at combat end through module.mjs's deleteCombat handler (a source read, not a runtime one)", () => {
    const module = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(module).toMatch(/clearAllForcedActions\(combat\)/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// the routine

/** A combatant for the routine step: the target's actor, token id and the combatant's own name. */
const combatantOf = (actor, id = `cb-${actor.id}`) => ({ id, name: actor.name, actor, token: { id: `t-${actor.id}`, x: 0, y: 0, width: 1, height: 1 } });
const HAUNT = { id: "cb-haunt", name: PACK.name, tokenId: "htok-dance", actor: { name: PACK.name, img: "x.svg" }, token: { id: "htok-dance", x: 0, y: 0, width: 1, height: 1 } };

function stepDeps(targets, outcomes, extra = {}) {
  return {
    targets,
    rollSave: vi.fn(async (_c, t) => outcomes[t.actor.id]),
    applyDegree: vi.fn(async () => "no effect"),
    applyBasicSaveDamage: vi.fn(async () => {}),
    getImmunityUntil: () => 0,
    rollDamage: vi.fn(async (formula, type) => ({ formula, type, total: 35 })),
    post: vi.fn(async () => {}),
    ...extra,
  };
}
const runStep = (targets, outcomes, extra) => {
  const deps = stepDeps(targets, outcomes, extra);
  return runSaveStep({ id: "c" }, HAUNT, ROUTINE_ROW.steps[0], deps).then((handled) => ({ handled, deps }));
};
const withCount = async (actor, count) => { await setForcedActions(actor, { source: "htok-dance", count }); return actor; };

describe("the routine step: the count by degree, the floor, the overload", () => {
  it.each([
    ["criticalSuccess", 2, 1],
    ["success", 2, 2],
    ["failure", 2, 3],
    ["criticalFailure", 1, 3],
  ])("on a %s a creature owing %i owes %i (-1, 0, +1, +2)", async (outcome, from, to) => {
    const pc = await withCount(dancer("pc1"), from);
    const { deps } = await runStep([combatantOf(pc)], { pc1: outcome });
    expect(readForcedActions(pc).count).toBe(to);
    expect(deps.rollSave.mock.calls[0][3]).toMatchObject({ save: "will", dc: 37, traits: ["auditory", "incapacitation", "mental", "occult"] });
  });
  it("the count never goes below 0: a critical success from 0 or 1 leaves no record", async () => {
    const zero = dancer("z");
    const one = await withCount(dancer("o"), 1);
    await runStep([combatantOf(zero), combatantOf(one)], { z: "criticalSuccess", o: "criticalSuccess" });
    expect(readForcedActions(zero)).toBeNull();
    expect(readForcedActions(one)).toBeNull();
  });
  it("a creature with no record that fails starts one (the save applies to every creature that can hear it)", async () => {
    const pc = dancer("pc1");
    await runStep([combatantOf(pc)], { pc1: "failure" });
    expect(readForcedActions(pc)).toMatchObject({ count: 1, source: "htok-dance" });
  });
  it("a Deafened creature makes no save and its count is untouched; so is a troop with a Deafened segment", async () => {
    const deaf = await withCount(dancer("d", { conditions: [["deafened", 1]] }), 2);
    const troop = await withCount(dancer("t", { type: "npc", segments: [dancer("s", { conditions: [["deafened", 1]] })] }), 2);
    const hearing = await withCount(dancer("h"), 2);
    const { deps, handled } = await runStep([combatantOf(deaf), combatantOf(troop), combatantOf(hearing)], { d: "criticalFailure", t: "criticalFailure", h: "failure" });
    expect(deps.rollSave).toHaveBeenCalledOnce();
    expect(handled).toBe(1);
    expect(readForcedActions(deaf).count).toBe(2);
    expect(readForcedActions(troop).count).toBe(2);
    expect(readForcedActions(hearing).count).toBe(3);
  });
  it("overload: a count above the actions the creature can use takes the pack's 10d6 once, applied as a failure (x1)", async () => {
    const pc = await withCount(dancer("pc1", { conditions: [["slowed", 1]] }), 2); // 2 available; a failure makes 3
    const { deps } = await runStep([combatantOf(pc)], { pc1: "failure" });
    expect(readForcedActions(pc).count).toBe(3);
    expect(deps.rollDamage).toHaveBeenCalledOnce();
    expect(deps.rollDamage.mock.calls[0].slice(0, 2)).toEqual([OVERLOAD_FORMULA, "untyped"]);
    expect(deps.applyBasicSaveDamage).toHaveBeenCalledOnce();
    expect(deps.applyBasicSaveDamage.mock.calls[0].slice(1, 3)).toEqual(["failure", expect.objectContaining({ actor: pc })]);
  });
  it("overload on this save's critical failure is doubled (the roll is applied as a critical failure)", async () => {
    const pc = await withCount(dancer("pc1", { conditions: [["stunned", 1]] }), 1); // 2 available; +2 makes 3
    const { deps } = await runStep([combatantOf(pc)], { pc1: "criticalFailure" });
    expect(deps.applyBasicSaveDamage.mock.calls[0][1]).toBe("criticalFailure");
  });
  it("no overload when the count fits the actions (3 with nothing on it, 2 with 2 available)", async () => {
    const fits = await withCount(dancer("a"), 2); // a failure makes 3 of 3
    const slowedFits = await withCount(dancer("b", { conditions: [["slowed", 1]] }), 1); // a failure makes 2 of 2
    const { deps } = await runStep([combatantOf(fits), combatantOf(slowedFits)], { a: "failure", b: "failure" });
    expect(deps.rollDamage).not.toHaveBeenCalled();
    expect(deps.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it("no damage for a count of 3 when a critical failure from 1 reaches exactly 3 of 3", async () => {
    const pc = await withCount(dancer("pc1"), 1);
    const { deps } = await runStep([combatantOf(pc)], { pc1: "criticalFailure" });
    expect(readForcedActions(pc).count).toBe(3);
    expect(deps.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it("stunned and slowed together lose the larger of the two, not their sum (stunned 1 + slowed 2 leaves 1 action)", async () => {
    const pc = await withCount(dancer("pc1", { conditions: [["stunned", 1], ["slowed", 2]] }), 1); // 1 available; success keeps 1
    const { deps } = await runStep([combatantOf(pc)], { pc1: "success" });
    expect(deps.applyBasicSaveDamage).not.toHaveBeenCalled();
    const over = await withCount(dancer("pc2", { conditions: [["stunned", 1], ["slowed", 2]] }), 1);
    const run2 = await runStep([combatantOf(over)], { pc2: "failure" }); // 2 > 1
    expect(run2.deps.applyBasicSaveDamage).toHaveBeenCalledOnce();
  });
  it("one damage roll serves every creature of the step; a failing damage applier is logged and does not stop the next creature", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = await withCount(dancer("a", { conditions: [["slowed", 2]] }), 1);
    const b = await withCount(dancer("b", { conditions: [["slowed", 2]] }), 1);
    const apply = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const { deps } = await runStep([combatantOf(a), combatantOf(b)], { a: "failure", b: "failure" }, { applyBasicSaveDamage: apply });
    expect(deps.rollDamage).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(readForcedActions(b).count).toBe(2);
    warn.mockRestore();
  });
  it("the applyBasicSaveDamage line is marked not-area (the area-damage guard)", () => {
    const src = readFileSync(new URL("../scripts/hazard-routine-save.mjs", import.meta.url), "utf8");
    const line = src.split("\n").find((l) => /applyBasicSaveDamage\(shared\.roll/.test(l));
    expect(line).toMatch(/\/\/ not-area: \S/);
  });
});

describe("the whole routine through hazardTurn with the shipped row", () => {
  it("the hazard acts on every creature in its room, ends its turn, and a creature outside the room is untouched", async () => {
    const inside = await withCount(dancer("in1"), 1);
    const outside = await withCount(dancer("out1"), 1);
    const tile = { x: 0, y: 0, width: 800, height: 800, getFlag: (m, k) => (k === "dungeonRoomBuilt" ? "room-a" : undefined) };
    const hz = { ...HAUNT, actor: liveHazard("dance-of-death"), token: { id: "htok-dance", x: 300, y: 300, width: 1, height: 1 }, getFlag: (m, k) => (k === "hazardCombatant" ? true : undefined) };
    const combat = { scene: { grid: { size: 100 }, tiles: [tile] }, combatants: [hz, { ...combatantOf(inside), token: { id: "ti", x: 100, y: 100, width: 1, height: 1 } }, { ...combatantOf(outside), token: { id: "to", x: 1500, y: 100, width: 1, height: 1 } }] };
    const rollSave = vi.fn(async () => "failure");
    const deps = { trigger: vi.fn(), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), table: ROUTINE_TABLE, saveCore: { rollSave, applyDegree: vi.fn(async () => "no effect"), applyBasicSaveDamage: vi.fn(), getImmunityUntil: () => 0 } };
    expect(await hazardTurn(combat, hz, deps)).toEqual({ ran: true });
    expect(rollSave).toHaveBeenCalledOnce();
    expect(readForcedActions(inside).count).toBe(2);
    expect(readForcedActions(outside).count).toBe(1);
    expect(deps.endTurn).toHaveBeenCalledOnce();
    expect(FORCED_ACTIONS_FLAG).toBe("forcedActions");
  });
});
