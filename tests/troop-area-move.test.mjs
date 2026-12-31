import { describe, it, expect, vi, beforeEach } from "vitest";
import { affectedSetInAura, executeAreaMove } from "../scripts/area-move.mjs";
import { pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4431 item 8 (#4393 audit): Hurricane Blast moves ALL creatures in the aura: each troop SEGMENT inside the aura saves and is moved on its own ("make any checks or saves
// separately for each segment", NPC Core p. 231). LIVE shape (#4448): the segments' synthetic actors share the base actor id.
beforeEach(() => stubGlobals());
const distanceFeet = (a, b) => pf2eDistanceFeet(a, b, 100, 5);

function world(cells) {
  const src = plainCombatant("src", 0, 0, { disposition: -1 });
  const t = troopCombatant("tr", cells, { size: 1, disposition: 1 });
  t.actors.forEach((a) => { a.id = "a-base"; });
  return { src, t, combat: { combatants: [src, t.combatant] } };
}
const segs = (list) => list.map((m) => m.segmentTokenId ?? null);

describe("affectedSetInAura against a troop (#4431)", () => {
  it("each segment inside the radius is a member by its own token; one outside is not, even when the lead token is inside", () => {
    const w = world([[2, 0], [3, 0], [20, 0]]);
    expect(segs(affectedSetInAura(w.combat, w.src, { radiusFeet: 20, distanceFeet }).members)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
  });
  it("a segment inside is a member when the lead token is outside", () => {
    const w = world([[20, 0], [3, 0]]);
    expect(segs(affectedSetInAura(w.combat, w.src, { radiusFeet: 20, distanceFeet }).members)).toEqual([w.t.tokens[1].id]);
  });
});

describe("Hurricane Blast against a troop (#4431)", () => {
  it("each segment in the aura rolls its own save and is moved on its own actor", async () => {
    const w = world([[2, 0], [3, 0]]);
    const descriptor = { family: "areaMove", areaMove: { kind: "hurricaneBlast", choice: ["push"], feet: 10 }, degrees: { failure: { effects: [{ kind: "forcedMove", op: "areaChoice" }], conditions: [] }, success: { none: true } }, save: "reflex", dc: 20, rollOptions: [] };
    const item = { name: "Hurricane Blast", id: "i", system: {} };
    const rollSave = vi.fn(async () => "failure");
    const applyDegree = vi.fn(async () => "pushed");
    const deps = {
      findItem: () => item, parse: () => descriptor, affectedSet: () => affectedSetInAura(w.combat, w.src, { radiusFeet: 20, distanceFeet }),
      rollSave, applyDegree, spendUse: vi.fn(), postCard: vi.fn(), whisper: vi.fn(),
    };
    const out = await executeAreaMove(w.combat, w.src, { itemId: "i", option: "push" }, deps);
    expect(rollSave).toHaveBeenCalledTimes(2);
    expect(applyDegree.mock.calls.map((c) => c[3].actor)).toEqual([w.t.actors[0], w.t.actors[1]]);
    expect(out.results.map((r) => r.segmentTokenId)).toEqual([w.t.tokens[0].id, w.t.tokens[1].id]);
  });
});
