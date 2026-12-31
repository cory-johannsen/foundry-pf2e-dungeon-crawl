import { describe, it, expect, vi } from "vitest";
import { routineTargets } from "../scripts/hazard-turn.mjs";
import { runSaveStep } from "../scripts/hazard-routine-save.mjs";
import { troopCombatant, plainCombatant, G } from "./helpers/troop-fixture.mjs";

// #4393: a hazard routine's area save step (the room, the emanation, the footprint) rolls once per caught troop SEGMENT ("make any checks or saves separately for each segment"),
// each segment tested by its own token; a step that moves or casts keeps the combatant. Troop made the live way (flags.pf2e.troop, CombatantPF2e#tokens, per-segment actors).
const hazard = () => ({ id: "haz", name: "Pit", isDefeated: false, actor: { type: "hazard", name: "Pit", id: "a-haz" }, token: { id: "t-haz", x: 5 * G, y: 5 * G, width: 1, height: 1 }, getFlag: () => undefined, flags: { "pf2e-dungeon-crawl": { hazardCombatant: true } } });
const world = ({ cells = [[6, 5], [20, 5]] } = {}) => {
  const h = hazard();
  const t = troopCombatant("tr", cells, { size: 1 });
  const solo = plainCombatant("solo", 4, 5);
  const combat = { id: "c", combatants: [h, t.combatant, solo], scene: { id: "s", grid: { size: G, distance: 5 }, tokens: t.tokens } };
  return { h, t, solo, combat };
};
const seg = (list) => list.filter((x) => x.id === "tr").map((x) => x.segmentTokenId ?? null);

describe("routineTargets with segments (#4393)", () => {
  it("allCreatures: one entry per troop segment, a non-troop once; without the option the combatant stays one entry", () => {
    const { h, t, combat } = world();
    expect(seg(routineTargets(combat, h, "allCreatures", { segments: true }))).toEqual([t.tokens[0].id, t.tokens[1].id]);
    expect(routineTargets(combat, h, "allCreatures", { segments: true }).filter((x) => x.id === "solo")).toHaveLength(1);
    expect(seg(routineTargets(combat, h, "allCreatures", {}))).toEqual([null]);
  });
  it("hazardEmanation: only the segments within the feet, each by its own token (the far segment is out)", () => {
    const { h, t, combat } = world();
    const near = routineTargets(combat, h, "hazardEmanation", { segments: true, feet: 10 });
    expect(seg(near)).toEqual([t.tokens[0].id]);
    const far = world({ cells: [[40, 5], [6, 5]] });
    expect(seg(routineTargets(far.combat, far.h, "hazardEmanation", { segments: true, feet: 10 }))).toEqual([far.t.tokens[1].id]);
  });
  it("hazardArea: the segments whose own token stands in the hazard's room (the segment in the corridor is out)", () => {
    const w = world();
    w.combat.scene.tiles = { contents: [{ id: "room", x: 0, y: 0, width: 10 * G, height: 10 * G, getFlag: (m, k) => (m === "pf2e-dungeon-crawl" && k === "dungeonRoomBuilt" ? "r-a" : undefined), flags: {} }] };
    expect(seg(routineTargets(w.combat, w.h, "hazardArea", { segments: true }))).toEqual([w.t.tokens[0].id]);
  });
  it("hazardFootprint: only the segment standing on the hazard's own patch", () => {
    const w = world({ cells: [[5, 5], [9, 5]] });
    expect(seg(routineTargets(w.combat, w.h, "hazardFootprint", { segments: true }))).toEqual([w.t.tokens[0].id]);
  });
  it("adjacentCreatures and the single-target kinds keep the combatant (a Strike has one target)", () => {
    const w = world({ cells: [[6, 5], [7, 5]] });
    expect(seg(routineTargets(w.combat, w.h, "adjacentCreatures", { segments: true }))).toEqual([null]);
    expect(seg(routineTargets(w.combat, w.h, "nearestAdjacentCreature", { segments: true }))).toEqual([null]);
  });
});

describe("a save step against a troop rolls per caught segment (#4393)", () => {
  const STEP = { action: "save", targets: "allCreatures", save: { type: "reflex", dc: 20 }, degrees: { failure: {}, success: {}, criticalFailure: {}, criticalSuccess: {} } };
  const run = async (targets) => {
    const rolled = [];
    const posted = [];
    await runSaveStep({ id: "c" }, hazard(), STEP, {
      targets, post: (html) => posted.push(html), getImmunityUntil: () => 0, worldTime: () => 0,
      rollSave: vi.fn(async (_c, target) => { rolled.push(target.segmentTokenId ?? target.id); return "failure"; }),
      applyDegree: vi.fn(async () => "no effect"), applyBasicSaveDamage: vi.fn(async () => {}),
    });
    return { rolled, posted };
  };
  it("two segment views: two saves and two result lines named by segment", async () => {
    const { h, t, combat } = world({ cells: [[6, 5], [7, 5]] });
    const { rolled, posted } = await run(routineTargets(combat, h, "allCreatures", { segments: true }));
    expect(rolled.filter((x) => String(x).startsWith("t-tr"))).toEqual([t.tokens[0].id, t.tokens[1].id]);
    expect(posted.join("")).toMatch(/segment 1 of 2: .*failure/);
    expect(posted.join("")).toMatch(/segment 2 of 2: .*failure/);
  });
});

// #4393 source pins (stated as pins, not behaviour): the two shared-roll callers that apply a rider after rollSharedDamageAndSaves read the very view that rolled (`r.target`), because every
// segment view of a troop shares its combatant's id; the hazard save step and the eruption ask for segment targets.
import { readFileSync } from "node:fs";
describe("source pins (#4393)", () => {
  const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it.each(["spellstrike-recharge-feats.mjs", "reload-composition-feats.mjs"])("%s reads the rolling segment view, not the first view with that id", (f) => {
    expect(src(f)).toMatch(/const victim = r\.target \?\? victims\.find\(\(v\) => v\.id === r\.targetId\);/);
  });
  it("the hazard routine save step and Chromatic Eruption ask for segment targets", () => {
    expect(src("hazard-turn.mjs")).toMatch(/routineTargets\(combat, combatant, step\.targets, \{ \.\.\.deps, feet: step\.feet, segments: true \}\)/);
    expect(src("hazard-reaction-runtime.mjs")).toMatch(/routineTargets\(combat, me, step\.targets, \{ feet: step\.feet, segments: true \}\)/);
  });
});
