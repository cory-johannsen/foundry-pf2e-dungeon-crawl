import { describe, it, expect } from "vitest";
import { adjustmentsFor, applyViewAdjustments, summarize } from "../scripts/iwr-adjustments.mjs";
import { bloodEngorgedEffect } from "../scripts/blood-engorged.mjs";
import { actorOf, MODULE } from "./helpers/drain-riders-world.mjs";

// #2746: an effect on the damaged creature's own actor can carry IWR adjustments (Blood Engorged: no bleed immunity). They are
// derived at damage time from the live effects, so deleting or expiring the effect restores the immunity at once.
const NOW = 5000;
const combatOf = (...actors) => ({ scene: { grid: { size: 100, distance: 5 } }, combatants: actors.map((a, i) => ({ id: `c${i}`, actor: a, token: { x: i * 100, y: 0, width: 1, height: 1 } })) });
const target = (combat, i = 0) => combat.combatants[i];
// #3237: Blood Engorged no longer carries this bypass (it removes the immunity with pf2e's own rule), so the generic mechanism is
// exercised with a stand-in effect that carries the same flags the engorged effect used to.
const engorged = (now = NOW) => {
  const e = bloodEngorgedEffect({ name: "Strangleroot", now });
  e.flags[MODULE].iwrAdjustments = [{ source: "Blood Engorged", stackKey: "blood-engorged", kind: "immunityIgnore", types: ["bleed"], appliesTo: "creatures" }];
  return e;
};

describe("adjustmentsFor with effect-carried adjustments", () => {
  it("#3237: the real Blood Engorged effect adds no adjustment (the Immunity rule does the work)", () => {
    const st = actorOf("st", { immunities: ["bleed", "visual"], effects: [bloodEngorgedEffect({ name: "Strangleroot", now: NOW })] });
    const combat = combatOf(st);
    expect(adjustmentsFor(combat, target(combat), { worldTime: NOW + 10 })).toEqual([]);
  });
  it("returns the bleed immunityIgnore while the unexpired effect is on the target's own actor", () => {
    const st = actorOf("st", { immunities: ["bleed", "visual"], effects: [engorged()] });
    const combat = combatOf(st);
    const adj = adjustmentsFor(combat, target(combat), { worldTime: NOW + 10 });
    expect(adj).toEqual([{ source: "Blood Engorged", stackKey: "blood-engorged", kind: "immunityIgnore", types: ["bleed"], appliesTo: "creatures" }]);
  });
  it("is empty without the effect, after it is deleted, and once expiresAtWorldTime has passed (or equals now)", () => {
    const st = actorOf("st", { immunities: ["bleed"], effects: [engorged()] });
    const combat = combatOf(st);
    expect(adjustmentsFor(combat, target(combat), { worldTime: NOW + 3600 })).toEqual([]);
    expect(adjustmentsFor(combat, target(combat), { worldTime: NOW + 3601 })).toEqual([]);
    st.itemTypes.effect[0].delete();
    expect(adjustmentsFor(combat, target(combat), { worldTime: NOW + 1 })).toEqual([]);
  });
  it("does not leak to another actor in the combat, and reads items when itemTypes is absent (a null actor is fine)", () => {
    const st = actorOf("st", { effects: [engorged()] });
    const other = actorOf("other");
    const combat = combatOf(st, other);
    expect(adjustmentsFor(combat, target(combat, 1), { worldTime: NOW + 1 })).toEqual([]);
    const noTyped = { ...st, itemTypes: undefined };
    const c2 = combatOf(noTyped);
    expect(adjustmentsFor(c2, target(c2), { worldTime: NOW + 1 })).toHaveLength(1);
    expect(adjustmentsFor(combat, { id: "x", actor: null, token: null }, { worldTime: NOW + 1 })).toEqual([]);
  });
  it("an effect without the iwrAdjustments flag adds nothing", () => {
    const st = actorOf("st", { effects: [{ name: "Other", type: "effect", system: {}, flags: { [MODULE]: { agentSelfEffect: true } } }] });
    const combat = combatOf(st);
    expect(adjustmentsFor(combat, target(combat), { worldTime: NOW })).toEqual([]);
  });
  it("the adjustment really removes the bleed immunity from the live IWR view, and only that one", () => {
    const st = actorOf("st", { immunities: ["bleed", "visual"], effects: [engorged()] });
    const combat = combatOf(st);
    const adj = adjustmentsFor(combat, target(combat), { worldTime: NOW + 1 });
    const view = applyViewAdjustments(st, adj);
    expect(st.attributes.immunities.map((i) => i.type)).toEqual(["visual"]);
    view.restore();
    expect(st.attributes.immunities.map((i) => i.type)).toEqual(["bleed", "visual"]);
    expect(summarize(adj, "resistanceReduction")).toBe(0);
  });
});
