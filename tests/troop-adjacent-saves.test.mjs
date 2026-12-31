import { describe, it, expect, vi, beforeEach } from "vitest";
import { executePostMoveSave } from "../scripts/dungeon-combat.mjs";
import { executeLastActionFollowUp } from "../scripts/combat-spell-executors.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4393: "each adjacent creature" saves SEGMENT by segment against a troop (NPC Core p. 231, Troop Defenses): Intimidating Display's post-move save and the last-action follow-up
// (Spreading Flames, Choking Pain) used to test only a troop's lead token and roll one save for it.
beforeEach(() => {
  stubGlobals();
  globalThis.game.time = { worldTime: 1000 };
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 9; } async evaluate() { return this; } async toMessage() {} async alter() { return this; } }] }, PF2E: { actionTraits: {} } };
});

/** every actor of the troop rolls with a recorded save that posts the degree like the system's card */
function wireSaves(t, stat, degree = 1) {
  const OUT = ["criticalFailure", "failure", "success", "criticalSuccess"];
  for (const a of t.actors) {
    const roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: OUT[degree] } } } }); return { degreeOfSuccess: degree, total: 10, dice: [{ total: 10 }] }; });
    a.saves = { ...a.saves, [stat]: { dc: { value: 20 }, mod: 5, roll } };
    a.flags = {}; a.getFlag = (_m, k) => a.flags[k]; a.setFlag = vi.fn(async (_m, k, v) => { a.flags[k] = v; });
  }
}
const rolled = (t, stat) => t.actors.map((a) => a.saves[stat].roll.mock.calls.length);
const mover = () => { const m = plainCombatant("mover", 5, 5, { disposition: -1 }); m.actor.system.details = { level: { value: 5 } }; m.actor.level = 5; return m; };

describe("Intimidating Display's post-move save against a troop (#4393)", () => {
  it("every segment adjacent to the mover saves, each on its own actor; a segment two squares away does not; ONE immunity window is recorded for the troop", async () => {
    const m = mover();
    const t = troopCombatant("tr", [[6, 5], [4, 5], [9, 5]], { size: 1, disposition: 1 }); // two adjacent segments, one far
    wireSaves(t, "will");
    const combat = makeCombat([m, t.combatant], t.tokens);
    combat.getFlag = () => undefined;
    combat.setFlag = vi.fn(async () => {});
    const item = { id: "ab1", name: "Intimidating Display", slug: null };
    m.actor.items = { get: () => item };
    t.combatant.combat = combat;
    const out = await executePostMoveSave(combat, m, item, { save: "will", dc: 21, traits: [], rollOptions: [], immuneSeconds: 60, degrees: { failure: { none: true, conditions: [], penalties: [] }, criticalFailure: { none: true, conditions: [], penalties: [] }, success: { none: true, conditions: [], penalties: [] }, criticalSuccess: { none: true, conditions: [], penalties: [] } } });
    expect(rolled(t, "will")).toEqual([1, 1, 0]);
    expect(out.results).toHaveLength(2);
    expect(out.adjacentCount).toBe(2);
    expect(combat.setFlag).toHaveBeenCalledTimes(1); // the troop's window is written once, not once per segment
    expect(t.actors.map((a) => a.setFlag.mock.calls.length > 0)).toEqual([true, true, false]); // and the actor record lands on each segment that rolled, not the far one
  });
});

describe("the last-action follow-up's adjacent mode against a troop (#4393)", () => {
  it("each segment adjacent to the struck target saves; the struck target's own segments are excluded", async () => {
    const attacker = mover();
    const struck = plainCombatant("struck", 5, 5, { disposition: 1 });
    const t = troopCombatant("tr", [[6, 5], [4, 5], [9, 9]], { size: 1, disposition: 1 });
    wireSaves(t, "reflex");
    const combat = makeCombat([attacker, struck, t.combatant], t.tokens);
    combat.getFlag = () => undefined;
    t.combatant.combat = combat;
    const out = await executeLastActionFollowUp(combat, attacker, { id: "i", name: "Spreading Flames", system: { traits: { value: [] } } }, { params: { targetMode: "adjacent", damage: "2d6[fire]", save: "reflex", dc: 20 } }, struck);
    expect(rolled(t, "reflex")).toEqual([1, 1, 0]);
    expect(out.results.filter((r) => r.targetId === "tr")).toHaveLength(2);
  });
});
