import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateHazardReactionTable } from "../scripts/hazard-reactions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { fireActionFinished, actionWasPerformed, STRIDE_RESULT_STRINGS } from "../scripts/hazard-action-trigger.mjs";
import { applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";
import { isStrideRefusal } from "../scripts/stride-refusal.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

void descriptionHash;
// #3446 live: the AI executors in dungeon-combat.mjs applyAgentDecision return BARE values (a Stride a status string, a Strike its outcome string,
// a heal a number, a multi-Strike an array), not objects. The first version of the gate only accepted objects, so the Barrage never fired live.
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const TABLE = validateHazardReactionTable(load("data/hazard-reactions.json")).entries;
const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/poisoned-dart-gallery.json`, "utf8"));
const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");

// The verifier's live geometry: tile 2400x1600 at (100,100), gallery token (800,800) size 2 (centre 900,900), creatures at (1100,800) and inside.
const tile = { x: 100, y: 100, width: 2400, height: 1600, flags: { "pf2e-dungeon-crawl": { dungeonRoomBuilt: "r1" } } };
function gallery() {
  const items = new FakeCollection();
  for (const i of structuredClone(pack.items)) items.set(i._id, { id: i._id, ...i });
  const dart = items.find((i) => i.name === "Poisoned Dart");
  return { id: "act-gallery", name: pack.name, type: "hazard", items, system: { ...structuredClone(pack.system), actions: [{ type: "strike", ready: true, item: dart, variants: [{ roll: vi.fn() }] }] }, getFlag: () => undefined };
}
function creature(id, x, y, size = 1) {
  const actor = { id: `a-${id}`, name: id, type: "npc", system: { attributes: { immunities: [] } } };
  return { id: `c-${id}`, tokenId: id, actorId: actor.id, name: id, actor, token: { id, x, y, width: size, height: size, name: id, actor, getFlag: () => undefined }, isDefeated: false, flags: {}, getFlag: () => undefined };
}
function world() {
  const actor = gallery();
  const h = { id: "c-gallery", tokenId: "t-gallery", actorId: actor.id, name: actor.name, actor, token: { id: "t-gallery", x: 800, y: 800, width: 2, height: 2, actor }, isDefeated: false, flags: { "pf2e-dungeon-crawl": { hazardCombatant: true } }, getFlag: (_m, k) => (k === "hazardCombatant" ? true : undefined) };
  const a = creature("t-a", 1100, 800), b = creature("t-b", 600, 1200), out = creature("t-out", 2800, 1900);
  return { a, b, out, combat: { id: "cmb", scene: { id: "scene", grid: { size: 100 }, tiles: [tile], tokens: new FakeCollection() }, combatants: [h, a, b, out] } };
}
const deps = (over = {}) => ({ isGM: () => true, table: TABLE, announce: vi.fn(), whisper: vi.fn(), triggerTrap: vi.fn(async () => "failure"), ...over });

const PLAN_STATUSES = ["blocked", "no-route", "blocked-by-terrain"]; // combat-leaves-4.mjs planStrideToward/planPostureStride `status` values other than "ok"
const STRIKE_OUTCOMES = ["criticalSuccess", "success", "failure", "criticalFailure"];

describe("#3446 the gate reads the LIVE executor result shapes", () => {
  it("every Stride status string, every Strike outcome string, a number and an array count as a finished action", () => {
    for (const r of ["moved", "disrupted", ...STRIKE_OUTCOMES, "target is pushed 10 feet away", 6, 0, [{ actionSlug: "claw", outcome: "success" }], []]) expect(actionWasPerformed(r), String(r)).toBe(true);
  });
  it("null, undefined, a skipped result and performed:false do not; an object with neither key does", () => {
    for (const r of [null, undefined, { skipped: "x" }, { performed: false }]) expect(actionWasPerformed(r)).toBe(false);
    for (const r of [{ outcome: "success" }, { performed: true }, { text: "Strides" }]) expect(actionWasPerformed(r)).toBe(true);
  });
  it("an endTurn candidate and a cost-0 candidate are not a finished action, whatever the result", () => {
    expect(actionWasPerformed("moved", { type: "endTurn", cost: 0 })).toBe(false);
    expect(actionWasPerformed("moved", { type: "stride", cost: 0 })).toBe(false);
    expect(actionWasPerformed("moved", { type: "stride", cost: 1 })).toBe(true);
    expect(actionWasPerformed("success", { type: "strike" })).toBe(true);
  });

  // #3710: a Stride refusal is cost 0 (the plain Stride branch rewrites `applied`), so the gate must agree with the real turn-state transition even though
  // recordAgentAction hands fireActionFinished the ORIGINAL candidate (cost 1) and the bare string: moved and disrupted are charged and fire, the nine refusals are free and do not.
  it("#3710: moved and disrupted are charged and fire; every refusal string is free and does not", () => {
    const stride = { id: "stride:approach:x", type: "stride", posture: "approach", cost: 1 };
    expect([...STRIDE_RESULT_STRINGS].sort()).toEqual(["already-there", "blocked", "blocked-by-forbidden-zone", "blocked-by-terrain", "carry-blocked", "disrupted", "moved", "no-clear-square", "no-closer", "no-route", "no-speed"].sort());
    for (const s of STRIDE_RESULT_STRINGS) {
      const refused = isStrideRefusal(s);
      const applied = refused ? { ...stride, cost: 0 } : stride; // what the plain Stride branch hands applyCandidateToTurnState
      const charged = 3 - applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, applied).actionsRemaining > 0;
      expect(charged, s).toBe(!refused);
      expect(actionWasPerformed(s, stride), `${s} with the original candidate`).toBe(charged);
      expect(actionWasPerformed(s), `${s} bare`).toBe(charged);
    }
    for (const s of PLAN_STATUSES) expect(STRIDE_RESULT_STRINGS).toContain(s);
    // the object-returning Stride branches (takeoff / hover / land) charge 0 when nothing happened, and the gate agrees
    const fly = { type: "stride", posture: "takeoff", cost: 1 };
    for (const r of [{ performed: false }, { performed: true }]) {
      const applied = r.performed ? fly : { ...fly, cost: 0 };
      expect(actionWasPerformed(r, applied)).toBe(3 - applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, applied).actionsRemaining > 0);
    }
  });
  it("source pins: the plain Stride branch rewrites `applied` only for a refusal, and recordAgentAction hands the result and candidate through", () => {
    const d = src("dungeon-combat.mjs");
    const branch = d.slice(d.indexOf('} else if (candidate.type === "stride") {'), d.indexOf('} else if (candidate.type === "seek") {'));
    expect(branch.length).toBeGreaterThan(200);
    // #3710: the only rewrite of `applied` in the plain Stride branch is the refusal's cost 0
    expect(branch.match(/applied\s*=/g)).toHaveLength(1);
    expect(branch).toMatch(/if \(isStrideRefusal\(executionResult\)\) \{[^\n]*\n\s*applied = \{ \.\.\.candidate, cost: 0 \};/);
    expect(src("combat-leaves-2.mjs")).toMatch(/fireActionFinished\(combat, combatant, \{ executionResult, candidate \}\)/);
  });

  it("end to end: a bare string result fires the gallery at an AI creature inside, and not at one outside", async () => {
    for (const r of ["moved", "disrupted", "success", "failure", "criticalFailure", 5, [{ actionSlug: "x", outcome: "failure" }]]) {
      const w = world();
      const d = deps();
      expect((await fireActionFinished(w.combat, w.a, { ...d, executionResult: r })).fired, String(r)).toEqual(["Poisoned Dart Gallery"]);
      expect((await fireActionFinished(w.combat, w.b, { ...d, executionResult: r })).fired).toEqual(["Poisoned Dart Gallery"]);
      expect((await fireActionFinished(w.combat, w.out, { ...d, executionResult: r })).fired).toEqual([]);
      expect(d.triggerTrap).toHaveBeenCalledTimes(2);
    }
  });
  it("#3710 end to end: every Stride refusal string fires nothing (the candidate is the original, cost 1), moved fires", async () => {
    const stride = { id: "stride:approach:x", type: "stride", posture: "approach", targetId: "x", cost: 1 };
    for (const r of ["no-speed", "already-there", "no-route", "blocked", "no-closer", "carry-blocked", "no-clear-square", "blocked-by-forbidden-zone", "blocked-by-terrain"]) {
      const w = world();
      const d = deps();
      expect((await fireActionFinished(w.combat, w.a, { ...d, executionResult: r, candidate: stride })).fired, r).toEqual([]);
      expect((await fireActionFinished(w.combat, w.a, { ...d, executionResult: r })).fired, `${r} bare`).toEqual([]);
      expect(d.triggerTrap).not.toHaveBeenCalled();
    }
    const w = world();
    const d = deps();
    expect((await fireActionFinished(w.combat, w.a, { ...d, executionResult: "moved", candidate: stride })).fired).toEqual(["Poisoned Dart Gallery"]);
    expect(actionWasPerformed("no-route")).toBe(false);
    expect(actionWasPerformed("moved")).toBe(true);
  });
  it("end to end: null, undefined, {skipped}, {performed:false}, or an endTurn/cost-0 candidate fire nothing", async () => {
    const w = world();
    const d = deps();
    for (const extra of [{ executionResult: null }, { executionResult: undefined }, { executionResult: { skipped: "x" } }, { executionResult: { performed: false } }, { executionResult: "moved", candidate: { type: "endTurn", cost: 0 } }, { executionResult: "moved", candidate: { type: "stride", cost: 0 } }]) {
      expect((await fireActionFinished(w.combat, w.a, { ...d, ...extra })).fired).toEqual([]);
    }
    expect(d.triggerTrap).not.toHaveBeenCalled();
  });
});
