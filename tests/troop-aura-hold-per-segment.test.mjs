import { describe, it, expect, vi, afterEach } from "vitest";
import { runAuraEntry, runAuraTurnStart, runAuraTurnEnd, setAuraEnterTable } from "../scripts/npc-aura-enter.mjs";
import { row, makeWarden, makeCombat, makeDeps, G, MODULE } from "./helpers/aura-enter-fixture.mjs";
import { troopCombatant, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4431 item 7 (#4393 audit): the Maelstrom's critical-failure HOLD is kept, re-saved and released per troop SEGMENT ("make any checks or saves separately for each segment").
// LIVE shape (#4448): a troop's segment actors are synthetic token actors that SHARE the base actor's id, so the hold records tell segments apart by SEGMENT TOKEN id.
afterEach(() => { setAuraEnterTable(null); vi.restoreAllMocks(); });

const HELD = "auraEnterHeld";
const PULL = "auraEnterPull";

function world(cells) {
  stubGlobals();
  setAuraEnterTable([row()]);
  const warden = makeWarden({ gx: 0 });
  const t = troopCombatant("tr", cells, { size: 1 });
  t.actors.forEach((a) => { a.id = "a-base"; a.traits = new Set(["animal"]); a.getFlag = () => undefined; }); // the shared base actor id
  const combat = makeCombat([warden, t.combatant], { round: 3, turn: 1, previous: { combatantId: "tr", round: 2, turn: 1 } });
  combat.scene.tokens = t.tokens;
  return { warden, t, combat };
}
const arrive = (tok, gx) => { const before = { x: tok.x, y: tok.y }; tok.x = gx * G; return before; };
/** both segments enter and critically fail */
async function bothHeld(w) {
  const deps = makeDeps({ outcomes: ["criticalFailure"] });
  await runAuraEntry(w.combat, w.t.tokens[0], arrive(w.t.tokens[0], 3), deps);
  await runAuraEntry(w.combat, w.t.tokens[1], arrive(w.t.tokens[1], 4), deps);
}
const heldOf = (w) => w.combat.getFlag(MODULE, HELD) ?? [];

describe("the Maelstrom hold on a troop (#4431)", () => {
  it("each segment that critically fails is held on its own: one record per segment, told apart by segment token id", async () => {
    const w = world([[12, 0], [14, 0]]);
    await bothHeld(w);
    expect(heldOf(w).map((h) => h.segmentTokenId).sort()).toEqual([w.t.tokens[0].id, w.t.tokens[1].id].sort());
  });
  it("the end-of-turn re-save is rolled for EACH held segment, by its own token; a success releases and gives immunity to THAT segment only", async () => {
    const w = world([[12, 0], [14, 0]]);
    await bothHeld(w);
    w.t.tokens[0].x = 3 * G; w.t.tokens[1].x = 4 * G; // both inside the 30 ft radius
    const deps = makeDeps({ outcomes: ["failure", "success"] });
    await runAuraTurnEnd(w.combat, w.t.combatant, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(2);
    expect(deps.rollNpcAbilitySave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
    expect(deps.writeImmunity.mock.calls.map((c) => c[0].segmentTokenId)).toEqual([w.t.tokens[1].id]); // the passing segment only
    expect(deps.removeCondition.mock.calls.map((c) => c[0].actor)).toEqual([w.t.actors[1]]); // its Dazzled only
    expect(heldOf(w).map((h) => h.segmentTokenId)).toEqual([w.t.tokens[0].id]); // the failing segment is still held
    expect(w.combat.getFlag(MODULE, PULL)?.tr).toBeTruthy(); // the troop keeps its pull marker while a segment is held
  });
  it("a segment that moved out of the radius is released alone; the one still inside keeps its hold and is judged by its own token", async () => {
    const w = world([[12, 0], [14, 0]]);
    await bothHeld(w);
    w.t.tokens[0].x = 20 * G; // segment 1 out; segment 2 stays at 4 squares in
    const deps = makeDeps({ outcomes: ["failure"] });
    await runAuraTurnEnd(w.combat, w.t.combatant, deps);
    expect(deps.removeCondition.mock.calls.map((c) => c[0].actor)).toEqual([w.t.actors[0]]); // segment 1 released without a roll
    expect(deps.rollNpcAbilitySave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([w.t.tokens[1].id]); // segment 2 re-saves
    expect(heldOf(w).map((h) => h.segmentTokenId)).toEqual([w.t.tokens[1].id]);
  });
  it("the turn-start pull is posted for each held segment still inside, and a segment outside is released", async () => {
    const w = world([[12, 0], [14, 0]]);
    await bothHeld(w);
    w.t.tokens[0].x = 20 * G;
    const deps = makeDeps();
    await runAuraTurnStart(w.combat, w.t.combatant, deps);
    expect(deps.removeCondition.mock.calls.map((c) => c[0].actor)).toEqual([w.t.actors[0]]);
    expect(deps.chatLine).toHaveBeenCalledTimes(1);
    expect(deps.chatLine.mock.calls[0][0].creature).toMatch(/segment 2 of 2/);
  });
  it("a segment leaving the aura on its own move is released alone", async () => {
    const w = world([[12, 0], [14, 0]]);
    await bothHeld(w);
    const deps = makeDeps();
    await runAuraEntry(w.combat, w.t.tokens[0], arrive(w.t.tokens[0], 20), deps);
    expect(deps.removeCondition.mock.calls.map((c) => c[0].actor)).toEqual([w.t.actors[0]]);
    expect(heldOf(w).map((h) => h.segmentTokenId)).toEqual([w.t.tokens[1].id]);
  });
});
