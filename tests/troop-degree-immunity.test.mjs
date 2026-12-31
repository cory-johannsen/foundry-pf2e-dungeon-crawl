import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyNpcAbilityDegree } from "../scripts/combat-ability-reactions.mjs";
import { segmentViews } from "../scripts/troop-segments.mjs";
import { troopCombatant, plainCombatant, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4393 (live recheck on 0.134.767): a degree that writes the temporary-immunity window (Frightening Display: a critical success is immune) wrote it on the COMBATANT's actor only, so the second
// troop segment, which had made its OWN save, had no 'Immune:' effect. The degree applier now writes the flag and the effect on the segment that rolled.
beforeEach(() => { stubGlobals(); globalThis.game.time = { worldTime: 1000 }; });

function world() {
  const owner = plainCombatant("src", 0, 0, { disposition: -1 });
  const item = { id: "it1", name: "Frightening Display", slug: "frightening-display", type: "action", system: { traits: { value: [] } } };
  owner.actor.items = Object.assign([item], { get: (id) => (id === "it1" ? item : undefined), find: (f) => [item].find(f) });
  owner.actor.uuid = "Actor.src";
  const t = troopCombatant("tr", [[3, 0], [4, 0]], { size: 1 });
  const combat = { id: "c", round: 1, turn: 0, combatants: [owner, t.combatant], getFlag: () => undefined, setFlag: vi.fn(async () => {}), scene: { id: "s", tokens: t.tokens } };
  for (const a of t.actors) { a.getFlag = () => undefined; a.setFlag = vi.fn(async () => {}); a.createEmbeddedDocuments = vi.fn(async () => []); a.items = Object.assign([], { get: () => undefined, find: () => undefined }); }
  return { owner, item, t, combat };
}
const degree = { none: true, conditions: [], penalties: [], effects: [], immuneSeconds: 60 };

describe("a degree's immunity window lands on the segment that rolled (#4393)", () => {
  it("each segment view gets the flag and the effect on its OWN actor; the combat flag is the combatant's", async () => {
    const w = world();
    const [v0, v1] = segmentViews(w.t.combatant);
    await applyNpcAbilityDegree(w.combat, w.owner, w.item, v0, degree);
    await applyNpcAbilityDegree(w.combat, w.owner, w.item, v1, degree);
    expect(w.t.actors[0].setFlag).toHaveBeenCalledTimes(1);
    expect(w.t.actors[1].setFlag).toHaveBeenCalledTimes(1);
    expect(w.t.actors[0].createEmbeddedDocuments.mock.calls.length).toBeGreaterThan(0);
    expect(w.t.actors[1].createEmbeddedDocuments.mock.calls.length).toBeGreaterThan(0);
  });
  it("a non-troop target is written exactly as before (its own actor, once)", async () => {
    const w = world();
    const solo = plainCombatant("solo", 2, 0);
    solo.actor.getFlag = () => undefined; solo.actor.setFlag = vi.fn(async () => {}); solo.actor.createEmbeddedDocuments = vi.fn(async () => []); solo.actor.items = Object.assign([], { get: () => undefined, find: () => undefined });
    w.combat.combatants.push(solo);
    await applyNpcAbilityDegree(w.combat, w.owner, w.item, solo, degree);
    expect(solo.actor.setFlag).toHaveBeenCalledTimes(1);
  });
});
