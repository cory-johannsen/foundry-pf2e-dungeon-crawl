import { describe, it, expect, vi, beforeEach } from "vitest";
import { unsettlingTargets, resolveUnsettlingMovement } from "../scripts/unsettling-movement.mjs";
import { pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4431 item 8 (#4393 audit): "all creatures within 30 feet who can see the vermlek" save Will: each troop SEGMENT inside the radius saves separately (NPC Core p. 231).
// LIVE shape (#4448): the segments' synthetic actors share the base actor id.
beforeEach(() => stubGlobals());
const entry = { radiusFeet: 30, windowSeconds: 86400, dc: 20 };

function world(cells) {
  const vermlek = plainCombatant("vermlek", 0, 0, { disposition: -1 });
  const t = troopCombatant("tr", cells, { size: 1, disposition: 1 });
  t.actors.forEach((a) => { a.id = "a-base"; });
  const combat = makeCombat([vermlek, t.combatant], t.tokens);
  combat.combatants = [vermlek, t.combatant];
  const deps = {
    now: () => 1000, sourceKey: "Scene.s.Token.vermlek",
    distanceFeet: (a, b) => pf2eDistanceFeet(a, b, 100, 5),
    visibility: () => "clear", blinded: () => false,
  };
  return { vermlek, t, combat, deps };
}
const segs = (list) => list.map((x) => x.segmentTokenId ?? null);

describe("Unsettling Movement against a troop (#4431)", () => {
  it("each segment inside the radius is rolled by its own token; one outside is not, even when the lead is inside", () => {
    const w = world([[2, 0], [3, 0], [20, 0]]);
    expect(segs(unsettlingTargets(w.combat, w.vermlek, entry, w.deps))).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
  });
  it("a segment inside is found when the lead token is outside", () => {
    const w = world([[20, 0], [3, 0]]);
    expect(segs(unsettlingTargets(w.combat, w.vermlek, entry, w.deps))).toEqual([w.t.tokens[1].id]);
  });
  it("a 2x2 segment half inside the radius (near edge in, far edge out) is not rolled (far-edge rule, NPC Core p. 231; added late)", () => {
    const w = world([[5, 0], [6, 0]]);
    w.t.tokens.forEach((k) => { k.width = 2; k.height = 2; });
    expect(segs(unsettlingTargets(w.combat, w.vermlek, entry, w.deps))).toEqual([w.t.tokens[0].id]);
  });

  it("sight is judged by each segment's own token", () => {
    const w = world([[2, 0], [3, 0]]);
    const deps = { ...w.deps, visibility: (tok) => (tok.id === w.t.tokens[1].id ? "hidden" : "clear") };
    expect(segs(unsettlingTargets(w.combat, w.vermlek, entry, deps))).toEqual([w.t.tokens[0].id]);
  });
  it("each rolled segment gets its own save, its own condition and its own 24 hour window", async () => {
    const w = world([[2, 0], [3, 0]]);
    const rollSave = vi.fn(async (target) => (target.segmentTokenId === w.t.tokens[0].id ? "failure" : "success"));
    const applyDegree = vi.fn(async () => "Frightened 1");
    const writeWindow = vi.fn(async () => {});
    const out = await resolveUnsettlingMovement(w.combat, w.vermlek, {}, entry, { ...w.deps, rollSave, applyDegree, writeWindow });
    expect(rollSave).toHaveBeenCalledTimes(2);
    expect(applyDegree.mock.calls.map((c) => c[0].actor)).toEqual([w.t.actors[0]]);
    expect(writeWindow.mock.calls.map((c) => c[0].actor)).toEqual([w.t.actors[0], w.t.actors[1]]);
    expect(out.rolled.map((r) => r.segmentTokenId)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
    expect(out.text).toMatch(/segment 1 of 2.*segment 2 of 2/);
  });
});
