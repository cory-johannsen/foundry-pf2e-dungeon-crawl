import { describe, it, expect, vi, afterEach } from "vitest";
import { runAuraEntry, setAuraEnterTable, INSIDE_FLAG } from "../scripts/npc-aura-enter.mjs";
import { row, makeWarden, makeCombat, makeDeps, G, MODULE } from "./helpers/aura-enter-fixture.mjs";
import { troopCombatant, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4393: the Maelstrom's entry save is made once per troop SEGMENT that enters ("make any checks or saves separately for each segment"),
// each judged by its own token, its condition on its own segment actor, and recorded inside segment by segment.
afterEach(() => { setAuraEnterTable(null); vi.restoreAllMocks(); });

function world(cells) {
  stubGlobals();
  setAuraEnterTable([row()]);
  const warden = makeWarden({ gx: 0 });
  const t = troopCombatant("tr", cells, { size: 1 });
  t.actors.forEach((a) => { a.traits = new Set(["animal"]); a.getFlag = () => undefined; });
  const combat = makeCombat([warden, t.combatant]);
  combat.scene.tokens = t.tokens;
  return { warden, t, combat };
}
const arrive = (tok, gx) => { const before = { x: tok.x, y: tok.y }; tok.x = gx * G; return before; };

describe("a troop entering the Maelstrom (#4393)", () => {
  it("only the segment that moved in rolls, once, by its own token; the card names the segment; the condition lands on that segment's actor", async () => {
    const w = world([[12, 0], [14, 0]]);
    const deps = makeDeps({ outcomes: ["failure"] });
    const before = arrive(w.t.tokens[1], 3);
    await runAuraEntry(w.combat, w.t.tokens[1], before, deps);
    expect(deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    expect(deps.rollNpcAbilitySave.mock.calls[0][1].segmentTokenId).toBe(w.t.tokens[1].id);
    expect(deps.chatLine.mock.calls[0][0].creature).toMatch(/segment 2 of 2/);
    expect(deps.applyCondition.mock.calls[0][1].actor).toBe(w.t.actors[1]);
    expect(w.combat.getFlag(MODULE, INSIDE_FLAG)).toEqual([`w:tr:${w.t.tokens[1].id}`]);
  });
  it("the second segment entering later rolls its own save (the first segment's record does not stand in for it)", async () => {
    const w = world([[12, 0], [14, 0]]);
    const deps = makeDeps({ outcomes: ["failure"] });
    await runAuraEntry(w.combat, w.t.tokens[0], arrive(w.t.tokens[0], 3), deps);
    await runAuraEntry(w.combat, w.t.tokens[1], arrive(w.t.tokens[1], 4), deps);
    expect(deps.rollNpcAbilitySave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
  });
  it("the warden moving toward the troop: every segment it newly covers rolls, the segment still outside does not", async () => {
    const w = world([[8, 0], [20, 0]]);
    const deps = makeDeps({ outcomes: ["failure"] });
    const before = arrive(w.warden.token, 4); // 30 ft = 6 squares: covers the segment at 8 (4 squares away), not the one at 20
    await runAuraEntry(w.combat, w.warden.token, before, deps);
    expect(deps.rollNpcAbilitySave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([w.t.tokens[0].id]);
  });
});
