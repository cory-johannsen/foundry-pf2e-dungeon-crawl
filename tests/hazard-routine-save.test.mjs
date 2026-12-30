import { describe, it, expect, vi } from "vitest";
import { validateDegrees, validateSaveStep, runSaveStep, routineItemFor, degreeFor, SAVE_OUTCOME_FOR_MULTIPLIER } from "../scripts/hazard-routine-save.mjs";
import { validateRoutineTable, ROUTINE_TARGETS } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #3251 capability B: a routine step's own save with a reviewed per-degree table.
//
// What the code and the pf2e 8.7.2 source show (the live read-only check, Task 2 Step 1, was NOT run; UNVERIFIED LIVE):
//  (a) Temporary immunity: applyNpcAbilityDegree (dungeon-combat.mjs) records `degree.immuneSeconds` through setNpcAbilityImmunityUntil as
//      worldTime + seconds in the Combat flag `npcAbilityImmunity[item.id][target.id]`, and the executors (executePostMoveSave) skip a target
//      whose `getNpcAbilityImmunityUntil(combat, item.id, target.id)` is still ahead of `game.time.worldTime`. A hazard has no ability item, so
//      the routine uses a synthetic one whose id is `hazard-routine:<hazard name slug>` (a second run of the same hazard within the minute
//      finds the key); resolveImmunityContext returns null for it (no actor owns that id), so only the Combat flag is written and read.
//  (b) Speed: pf2e 8.7.2 `SpeedStatistic.value` is `Math.max(5, base + modifiers)` for a creature with a base Speed above 0, so a FlatModifier of -10
//      on the `all-speeds` selector floors at 5 feet by the system itself. The module's own penalty vocabulary already carries it:
//      PENALTY_SELECTORS maps speed to `all-speeds`, applyTimedPenalty builds the timed Effect (a FlatModifier per selector, duration in seconds,
//      1 round = 6 s). No new mechanism is needed; the hazard's own `penalties` entry is { type, value: -10, selectors: ["all-speeds"], rounds: 1 }.
const MODULE_ID = "pf2e-dungeon-crawl";

const confounding = () => ({
  criticalSuccess: { damageMultiplier: 0, immuneSeconds: 60 },
  success: { damageMultiplier: 0 },
  failure: { conditions: [{ slug: "confused", rounds: 1 }] },
  criticalFailure: { conditions: [{ slug: "confused", minutes: 1 }] },
});
const gravehall = () => ({
  criticalSuccess: { damageMultiplier: 0 },
  success: { damageMultiplier: 0.5 },
  failure: { damageMultiplier: 1, penalties: [{ type: "untyped", value: -10, selectors: ["all-speeds"], rounds: 1 }] },
  criticalFailure: { damageMultiplier: 2, conditions: [{ slug: "immobilized", rounds: 1 }] },
});

describe("validateDegrees", () => {
  it("accepts both reviewed tables", () => {
    expect(validateDegrees(confounding())).toEqual([]);
    expect(validateDegrees(gravehall())).toEqual([]);
  });
  it("rejects a missing degree, a non-object, and an empty degree", () => {
    const { criticalFailure: _x, ...missing } = confounding();
    expect(validateDegrees(missing).join("|")).toMatch(/criticalFailure/);
    expect(validateDegrees(null)).not.toEqual([]);
    expect(validateDegrees({ ...confounding(), success: {} }).join("|")).toMatch(/success/);
    expect(validateDegrees({ ...confounding(), extra: {} }).join("|")).toMatch(/extra/);
  });
  it("rejects an unknown condition slug, a bad duration, both durations, and a non-integer value", () => {
    const bad = (c) => validateDegrees({ ...confounding(), failure: { conditions: [c] } });
    expect(bad({ slug: "nonsense", rounds: 1 }).join("|")).toMatch(/slug/);
    expect(bad({ slug: "confused", rounds: 0 })).not.toEqual([]);
    expect(bad({ slug: "confused", rounds: "1" })).not.toEqual([]);
    expect(bad({ slug: "confused", rounds: 1, minutes: 1 })).not.toEqual([]);
    expect(bad({ slug: "frightened", value: 1.5, rounds: 1 })).not.toEqual([]);
    expect(bad({ slug: "frightened", value: 2, rounds: 1 })).toEqual([]);
  });
  it("rejects a negative or non-numeric multiplier and anything but 0, 0.5, 1 or 2", () => {
    for (const m of [-1, "1", 3, NaN, 0.25, null]) expect(validateDegrees({ ...gravehall(), failure: { damageMultiplier: m } }).join("|")).toMatch(/damageMultiplier/);
  });
  it("rejects a non-numeric or non-positive immuneSeconds", () => {
    for (const s of ["60", -1, 0, NaN]) expect(validateDegrees({ ...confounding(), criticalSuccess: { immuneSeconds: s } }).join("|")).toMatch(/immuneSeconds/);
  });
  it("rejects a malformed penalty (type, selectors, value, duration)", () => {
    const bad = (p) => validateDegrees({ ...gravehall(), failure: { damageMultiplier: 1, penalties: [p] } });
    const ok = { type: "untyped", value: -10, selectors: ["all-speeds"], rounds: 1 };
    expect(bad(ok)).toEqual([]);
    expect(bad({ ...ok, type: "weird" })).not.toEqual([]);
    expect(bad({ ...ok, selectors: [] })).not.toEqual([]);
    expect(bad({ ...ok, selectors: ["bogus"] })).not.toEqual([]);
    expect(bad({ ...ok, value: "x" })).not.toEqual([]);
    expect(bad({ ...ok, value: 0 })).not.toEqual([]);
    expect(bad({ ...ok, rounds: undefined })).not.toEqual([]);
  });
});

describe("validateSaveStep", () => {
  const step = (over = {}) => ({ action: "save", targets: "hazardArea", save: { type: "will", dc: 26 }, degrees: confounding(), ...over });
  it("accepts the two reviewed steps", () => {
    expect(validateSaveStep(step(), ROUTINE_TARGETS)).toEqual([]);
    expect(validateSaveStep(step({ save: { type: "reflex", dc: 21 }, damage: { formula: "4d6", type: "bludgeoning" }, degrees: gravehall() }), ROUTINE_TARGETS)).toEqual([]);
  });
  it("rejects a bad save, a bad target, a bad damage, and a damaging step whose degree has no damageMultiplier", () => {
    expect(validateSaveStep(step({ save: { type: "dex", dc: 26 } }))).not.toEqual([]);
    expect(validateSaveStep(step({ save: { type: "will", dc: "26" } }))).not.toEqual([]);
    expect(validateSaveStep(step({ targets: "everyone" }), ROUTINE_TARGETS)).not.toEqual([]);
    expect(validateSaveStep(step({ damage: { formula: "", type: "fire" } }))).not.toEqual([]);
    expect(validateSaveStep(step({ damage: { formula: "4d6", type: "bludgeoning" } })).join("|")).toMatch(/damageMultiplier/); // confounding() has none on failure
    expect(validateSaveStep(step({ traits: "x" }))).not.toEqual([]);
  });
});

describe("validateRoutineTable carries the save step", () => {
  const ROUTINE = "<p>Each creature saves.</p>";
  const row = (steps) => ({ name: "H", descriptionHash: descriptionHash(ROUTINE), reviewer: "x", fixture: { name: "H", descriptionHash: descriptionHash(ROUTINE) }, steps });
  const good = row([{ action: "save", targets: "hazardArea", save: { type: "will", dc: 26 }, degrees: confounding() }]);
  it("a bad table drops that row only; the rest load", () => {
    const badRow = { ...row([{ action: "save", targets: "hazardArea", save: { type: "will", dc: 26 }, degrees: { ...confounding(), success: {} } }]), name: "Bad", fixture: { name: "Bad", descriptionHash: descriptionHash(ROUTINE) } };
    const { entries, problems } = validateRoutineTable({ entries: [badRow, good] });
    expect(entries.map((e) => e.name)).toEqual(["H"]);
    expect(problems.some((m) => m.startsWith("entries[0] (Bad)") && /success/.test(m))).toBe(true);
  });
  it("a trigger step is unchanged", () => {
    expect(validateRoutineTable({ entries: [row([{ action: "trigger", targets: "allCreatures" }])] }).problems).toEqual([]);
  });
});

describe("degreeFor", () => {
  it("builds the applyNpcAbilityDegree shape: seconds for rounds and minutes, penalties with a duration, the immunity window", () => {
    expect(degreeFor(confounding().failure)).toMatchObject({ none: false, conditions: [{ slug: "confused", durationSeconds: 6 }], penalties: [] });
    expect(degreeFor(confounding().criticalFailure).conditions).toEqual([{ slug: "confused", durationSeconds: 60 }]);
    expect(degreeFor(confounding().criticalSuccess)).toMatchObject({ immuneSeconds: 60, conditions: [] });
    expect(degreeFor(gravehall().failure).penalties).toEqual([{ type: "untyped", value: -10, selectors: ["all-speeds"], durationSeconds: 6 }]);
    expect(degreeFor({ conditions: [{ slug: "frightened", value: 2, rounds: 1 }] }).conditions).toEqual([{ slug: "frightened", value: 2, durationSeconds: 6 }]);
  });
});

// ---- runSaveStep -------------------------------------------------------------------------------------------------
const hazard = { id: "h", name: "Confounding Betrayal", actor: { type: "hazard", name: "Confounding Betrayal" }, token: { x: 0, y: 0 } };
const cb = (id, name = id) => ({ id, name, actor: { type: "character", name }, token: { x: 0, y: 0 } });
const combat = { id: "c1" };
function mk({ outcomes = {}, immune = {}, extra = {} } = {}) {
  const calls = { saves: [], degrees: [], damage: [], rolls: 0 };
  const deps = {
    targets: [],
    rollSave: vi.fn(async (_c, target, item, descriptor) => { calls.saves.push({ id: target.id, item, descriptor }); const o = outcomes[target.id]; if (o instanceof Error) throw o; return o ?? null; }),
    applyDegree: vi.fn(async (_cb, _c, item, target, degree) => { calls.degrees.push({ id: target.id, item, degree }); return "ok"; }),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, target, _attacker, options) => { calls.damage.push({ id: target.id, roll, outcome, options }); }),
    rollDamage: vi.fn(async (formula, type) => { calls.rolls += 1; return { formula, type, total: 14 }; }),
    getImmunityUntil: vi.fn((_c, itemId, targetId) => immune[`${itemId}|${targetId}`] ?? 0),
    worldTime: () => 1000,
    ...extra,
  };
  return { deps, calls };
}
const cbStep = () => ({ action: "save", targets: "hazardArea", save: { type: "will", dc: 26 }, traits: ["illusion", "incapacitation", "occult"], degrees: confounding() });
const gtStep = () => ({ action: "save", targets: "hazardArea", save: { type: "reflex", dc: 21 }, damage: { formula: "4d6", type: "bludgeoning" }, degrees: gravehall() });

describe("runSaveStep", () => {
  it("each of the four degrees applies exactly its row (Confounding Betrayal)", async () => {
    const { deps, calls } = mk({ outcomes: { a: "criticalSuccess", b: "success", c: "failure", d: "criticalFailure" } });
    deps.targets = ["a", "b", "c", "d"].map((i) => cb(i));
    expect(await runSaveStep(combat, hazard, cbStep(), deps)).toBe(4);
    const byId = Object.fromEntries(calls.degrees.map((d) => [d.id, d.degree]));
    expect(byId.a).toMatchObject({ immuneSeconds: 60, conditions: [], penalties: [] });
    expect(byId.b).toMatchObject({ conditions: [], penalties: [] });
    expect(byId.b.immuneSeconds ?? null).toBeNull();
    expect(byId.c.conditions).toEqual([{ slug: "confused", durationSeconds: 6 }]);
    expect(byId.d.conditions).toEqual([{ slug: "confused", durationSeconds: 60 }]);
    expect(calls.rolls).toBe(0); // no damage on this step
    expect(calls.damage).toEqual([]);
  });
  it("the save is rolled by the target against the step's DC with the routine's traits (incapacitation shifts the degree in the roller)", async () => {
    const { deps, calls } = mk({ outcomes: { a: "success" } });
    deps.targets = [cb("a")];
    await runSaveStep(combat, hazard, cbStep(), deps);
    expect(calls.saves[0].descriptor).toMatchObject({ save: "will", dc: 26, traits: ["illusion", "incapacitation", "occult"], rollOptions: [] });
    expect(calls.saves[0].item).toBeNull();
  });
  it("rolls the damage ONCE for all targets and scales it per degree: 0, 0.5, 1, 2 (Gravehall Trap)", async () => {
    const { deps, calls } = mk({ outcomes: { a: "criticalSuccess", b: "success", c: "failure", d: "criticalFailure" } });
    deps.targets = ["a", "b", "c", "d"].map((i) => cb(i));
    expect(await runSaveStep(combat, hazard, gtStep(), deps)).toBe(4);
    expect(calls.rolls).toBe(1);
    expect(deps.rollDamage).toHaveBeenCalledWith("4d6", "bludgeoning", expect.anything());
    // one shared roll object for every damaged target; the critical success (x0) takes nothing
    const rolls = new Set(calls.damage.map((d) => d.roll));
    expect(rolls.size).toBe(1);
    expect(calls.damage.map((d) => [d.id, d.outcome])).toEqual([["b", "success"], ["c", "failure"], ["d", "criticalFailure"]]);
    const byId = Object.fromEntries(calls.degrees.map((d) => [d.id, d.degree]));
    expect(byId.c.penalties).toEqual([{ type: "untyped", value: -10, selectors: ["all-speeds"], durationSeconds: 6 }]);
    expect(byId.d.conditions).toEqual([{ slug: "immobilized", durationSeconds: 6 }]);
    expect(byId.a.conditions).toEqual([]);
  });
  it("#3385: Gravehall Trap's @Damage[4d6[bludgeoning]] carries no options:area-damage in the pack, so its damage passes no area-damage option", async () => {
    const { deps, calls } = mk({ outcomes: { a: "failure" } });
    deps.targets = [cb("a")];
    await runSaveStep(combat, hazard, gtStep(), deps);
    expect(calls.damage).toHaveLength(1);
    expect(calls.damage[0].options).toEqual({ reactions: false }); // #4318: no area-damage option; a hazard's damage opts out of reactions
  });
  it("the multiplier-to-scaling map is exactly applyBasicSaveDamage's outcome vocabulary", () => {
    expect(SAVE_OUTCOME_FOR_MULTIPLIER).toEqual({ 0.5: "success", 1: "failure", 2: "criticalFailure" });
  });
  it("a target inside its immunity window is skipped (no save, no degree); one outside it is not", async () => {
    const item = routineItemFor(hazard, cbStep());
    const { deps, calls } = mk({ outcomes: { a: "failure", b: "failure" }, immune: { [`${item.id}|a`]: 1060 } });
    deps.targets = [cb("a"), cb("b")];
    expect(await runSaveStep(combat, hazard, cbStep(), deps)).toBe(1);
    expect(calls.saves.map((s) => s.id)).toEqual(["b"]);
    expect(calls.degrees.map((d) => d.id)).toEqual(["b"]);
    // an expired window (<= now) does not skip
    const m = mk({ outcomes: { a: "failure" }, immune: { [`${item.id}|a`]: 1000 } });
    m.deps.targets = [cb("a")];
    expect(await runSaveStep(combat, hazard, cbStep(), m.deps)).toBe(1);
  });
  it("the immunity key is the hazard's own name, so a second hazard instance and a second run share it", () => {
    expect(routineItemFor(hazard, cbStep()).id).toBe(routineItemFor({ ...hazard, id: "other" }, cbStep()).id);
    expect(routineItemFor(hazard, cbStep())).toMatchObject({ name: "Confounding Betrayal" });
  });
  it("one target's failing save roll (throw, or no result) does not stop the next", async () => {
    const err = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps, calls } = mk({ outcomes: { a: new Error("boom"), b: null, c: "failure" } });
    deps.targets = [cb("a"), cb("b"), cb("c")];
    expect(await runSaveStep(combat, hazard, cbStep(), deps)).toBe(1);
    expect(calls.degrees.map((d) => d.id)).toEqual(["c"]);
    err.mockRestore();
  });
  it("a failing applyDegree on one target does not stop the next, and runSaveStep never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps, calls } = mk({ outcomes: { a: "failure", b: "failure" } });
    let n = 0;
    deps.applyDegree = vi.fn(async (_cb, _c, item, target) => { n += 1; if (n === 1) throw new Error("x"); calls.degrees.push({ id: target.id }); });
    deps.targets = [cb("a"), cb("b")];
    await expect(runSaveStep(combat, hazard, cbStep(), deps)).resolves.toBe(1);
    expect(calls.degrees.map((d) => d.id)).toEqual(["b"]);
    warn.mockRestore();
  });
  it("a failed damage roll skips the damage but still applies the conditions", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps, calls } = mk({ outcomes: { a: "failure" } });
    deps.rollDamage = vi.fn(async () => { throw new Error("no roll"); });
    deps.targets = [cb("a")];
    expect(await runSaveStep(combat, hazard, gtStep(), deps)).toBe(1);
    expect(calls.damage).toEqual([]);
    expect(calls.degrees).toHaveLength(1);
    warn.mockRestore();
  });
  it("zero targets returns 0 and rolls no damage", async () => {
    const { deps, calls } = mk();
    expect(await runSaveStep(combat, hazard, gtStep(), deps)).toBe(0);
    expect(calls.rolls).toBe(0);
    expect(deps.rollSave).not.toHaveBeenCalled();
  });
  it("missing collaborators never throw", async () => {
    await expect(runSaveStep(combat, hazard, cbStep(), { targets: [cb("a")] })).resolves.toBe(0);
  });
});
