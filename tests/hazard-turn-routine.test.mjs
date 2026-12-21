import { describe, it, expect, vi } from "vitest";
import { hazardTurn, routineFor, validateRoutineTable, routineTargets } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2664: live shape: system.details.routine is an HTML string on the hazard actor; combatants carry token {x,y,width,height} in px.
const ROUTINE = "<p>The trap fires a dart at each creature.</p>";
const hazardActor = (routine = ROUTINE) => ({ name: "Dart Gallery", system: { details: { routine } } });
const row = (steps) => ({ name: "Dart Gallery", descriptionHash: descriptionHash(ROUTINE), reviewer: "x", fixture: { name: "Dart Gallery", descriptionHash: descriptionHash(ROUTINE) }, steps });
const pc = (id, x, y) => ({ id, actor: { id: `a${id}` }, token: { x, y, width: 1, height: 1 }, isDefeated: false });
const me = { id: "h", name: "Dart Gallery", actor: hazardActor(), token: { x: 0, y: 0, width: 1, height: 1 }, getFlag: () => true };
const combat = { scene: { grid: { size: 1 } }, combatants: [me, pc("1", 1, 0), pc("2", 5, 5)] };
const mkDeps = (extra = {}) => ({ trigger: vi.fn(async () => {}), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), ...extra });

describe("routineFor", () => {
  it("matches by name and hash; a changed text matches nothing", () => {
    const t = [row([{ action: "trigger", targets: "allCreatures" }])];
    expect(routineFor(hazardActor(), t)).toBe(t[0]);
    expect(routineFor(hazardActor("<p>changed</p>"), t)).toBeNull();
    expect(routineFor({ name: "Other", system: { details: { routine: ROUTINE } } }, t)).toBeNull();
  });
});
describe("validateRoutineTable", () => {
  it("drops a bad or duplicate row and loads the rest", () => {
    const good = row([{ action: "trigger", targets: "allCreatures" }]);
    const { entries, problems } = validateRoutineTable({ entries: [good, { ...good }, row([{ action: "heal", targets: "allCreatures" }]), { name: "x" }] });
    expect(entries).toHaveLength(1);
    expect(problems.some((m) => m.includes("duplicate"))).toBe(true);
    expect(problems.some((m) => m.startsWith("entries[2]"))).toBe(true);
    expect(problems.some((m) => m.startsWith("entries[3]"))).toBe(true);
  });
  it("an empty table and a non-table are handled", () => {
    expect(validateRoutineTable({ entries: [] })).toEqual({ entries: [], problems: [] });
    expect(validateRoutineTable(null).problems).toHaveLength(1);
  });
});
describe("routineTargets", () => {
  it("adjacent selects touching creatures only; all excludes the hazard; one random picks one", () => {
    expect(routineTargets(combat, me, "adjacentCreatures").map((c) => c.id)).toEqual(["1"]);
    expect(routineTargets(combat, me, "allCreatures").map((c) => c.id)).toEqual(["1", "2"]);
    expect(routineTargets(combat, me, "oneRandomCreature", { random: () => 0.99 }).map((c) => c.id)).toEqual(["2"]);
  });
});
describe("hazardTurn", () => {
  it("a reviewed routine triggers per target then ends the turn", async () => {
    const deps = mkDeps({ table: [row([{ action: "trigger", targets: "allCreatures" }])] });
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: true });
    expect(deps.trigger).toHaveBeenCalledTimes(2);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("an unreviewed routine posts the GM card and leaves the turn to the GM", async () => {
    const deps = mkDeps({ table: [] });
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: false, reason: "gmCard" });
    expect(deps.whisper.mock.calls[0][0]).toContain(ROUTINE);
    expect(deps.endTurn).not.toHaveBeenCalled();
  });
  it("with no GM active the turn ends at once", async () => {
    const deps = mkDeps({ table: [], gmActive: () => false });
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: false, reason: "noGm" });
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
  it("a changed routine text falls back to the GM card", async () => {
    const m = { ...me, actor: hazardActor("<p>changed</p>") };
    const deps = mkDeps({ table: [row([{ action: "trigger", targets: "allCreatures" }])] });
    expect((await hazardTurn(combat, m, deps)).reason).toBe("gmCard");
    expect(deps.trigger).not.toHaveBeenCalled();
  });
  it("an error still ends the turn and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = mkDeps({ table: [row([{ action: "trigger", targets: "allCreatures" }])], post: vi.fn(async () => { throw new Error("x"); }) });
    expect((await hazardTurn(combat, me, deps)).reason).toBe("error");
    expect(deps.endTurn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// #3251: a save step runs through hazardTurn with the saveCore the runtime hands over (the live shape of the pieces is in hazard-routine-save.test.mjs).
describe("hazardTurn with a save step (#3251)", () => {
  const saveRow = (steps) => row(steps);
  const degrees = { criticalSuccess: { damageMultiplier: 0, immuneSeconds: 60 }, success: { damageMultiplier: 0 }, failure: { conditions: [{ slug: "confused", rounds: 1 }] }, criticalFailure: { conditions: [{ slug: "confused", minutes: 1 }] } };
  const step = { action: "save", targets: "allCreatures", save: { type: "will", dc: 26 }, degrees };
  it("rolls each target's save, applies its row, ends the turn, and counts as a run", async () => {
    const applyDegree = vi.fn(async () => "ok");
    const rollSave = vi.fn(async (_c, t) => (t.id === "1" ? "failure" : "criticalSuccess"));
    const deps = mkDeps({ table: [saveRow([step])], saveCore: { rollSave, applyDegree, applyBasicSaveDamage: vi.fn(), getImmunityUntil: () => 0 } });
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: true });
    expect(rollSave).toHaveBeenCalledTimes(2);
    expect(applyDegree.mock.calls.map((c) => [c[3].id, c[4].conditions.length, c[4].immuneSeconds])).toEqual([["1", 1, null], ["2", 0, 60]]);
    expect(deps.trigger).not.toHaveBeenCalled();
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
  it("a second run inside the 1 minute immunity skips the creature that critically succeeded", async () => {
    const until = new Map();
    const applyDegree = vi.fn(async (_cb, _c, item, t, d) => { if (d.immuneSeconds) until.set(`${item.id}|${t.id}`, 1000 + d.immuneSeconds); return "ok"; });
    const rollSave = vi.fn(async () => "criticalSuccess");
    const saveCore = { rollSave, applyDegree, applyBasicSaveDamage: vi.fn(), getImmunityUntil: (_c, itemId, id) => until.get(`${itemId}|${id}`) ?? 0, worldTime: () => 1010 };
    const t = [saveRow([step])];
    await hazardTurn(combat, me, mkDeps({ table: t, saveCore }));
    expect(rollSave).toHaveBeenCalledTimes(2);
    await hazardTurn(combat, me, mkDeps({ table: t, saveCore })); // 1010 < 1060: both immune now
    expect(rollSave).toHaveBeenCalledTimes(2);
    await hazardTurn(combat, me, mkDeps({ table: t, saveCore: { ...saveCore, worldTime: () => 1061 } })); // the minute is over
    expect(rollSave).toHaveBeenCalledTimes(4);
  });
  it("a save step with no saveCore wired falls back to the GM card (never a silent no-op that ends the turn)", async () => {
    const deps = mkDeps({ table: [saveRow([step])] });
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: false, reason: "gmCard" });
    expect(deps.endTurn).not.toHaveBeenCalled();
    expect(deps.whisper).toHaveBeenCalledTimes(1);
  });
});
