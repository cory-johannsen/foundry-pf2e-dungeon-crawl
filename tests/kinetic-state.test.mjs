// #1120: the kinetic state reader (class-feature/effect slugs verified against
// the pf2e 8.5.0 class-features, feat-effects and actions packs) and the audit
// re-classification of the impulse-state rows.
import { describe, it, expect } from "vitest";
import { kineticState, markJunctionUsed, KINETIC_SLUGS, KINETIC_ELEMENTS, classifyImpulseState, junctionRoundOf } from "../scripts/kinetic-state.mjs";

const item = (slug, type = "feat", extra = {}) => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });
function actor({ slugs = [], elements, rollOptions = {}, flags = {}, round = 2, selections = {} } = {}) {
  const items = slugs.map((s) => item(s, s.startsWith("effect-") ? "effect" : "feat", selections[s] ? { flags: { pf2e: { rulesSelections: selections[s] } } } : {}));
  return {
    items,
    flags: { pf2e: { kineticist: elements ? { elements } : {} }, "pf2e-dungeon-crawl": flags },
    rollOptions: { all: rollOptions },
    combat: { round },
    getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" ? flags[key] : undefined),
    setFlag: async function (scope, key, value) { flags[key] = value; return this; },
    update: async () => {},
  };
}
const GATE = ["kinetic-gate", "kinetic-aura", "fire-gate"];

describe("KINETIC_SLUGS (verified against pf2e 8.5.0)", () => {
  it("names the verified class features, effect and action", () => {
    expect(KINETIC_SLUGS.gate).toBe("kinetic-gate");
    expect(KINETIC_SLUGS.auraEffect).toBe("effect-kinetic-aura");
    expect(KINETIC_SLUGS.channelElements).toBe("channel-elements");
    expect(KINETIC_SLUGS.thresholds).toEqual(["gates-threshold", "second-gates-threshold", "third-gates-threshold", "fourth-gates-threshold"]);
    expect(KINETIC_ELEMENTS).toEqual(["air", "earth", "fire", "metal", "water", "wood"]);
    for (const el of KINETIC_ELEMENTS) expect(KINETIC_SLUGS.elementGates[el]).toBe(`${el}-gate`);
  });
});

describe("kineticState", () => {
  it("a non-kineticist (no gate feature) is not a kineticist", () => {
    expect(kineticState(actor({ slugs: ["power-attack"] }))).toMatchObject({ isKineticist: false, elements: [], gateDepth: 0, auraActive: false, junctionUsedThisRound: false });
  });
  it("a gate with no element class feature (data drift) is not a kineticist", () => {
    expect(kineticState(actor({ slugs: ["kinetic-gate", "kinetic-aura"] })).isKineticist).toBe(false);
  });
  it("reads elements from the element gate class features", () => {
    const s = kineticState(actor({ slugs: ["kinetic-gate", "fire-gate", "water-gate"] }));
    expect(s).toMatchObject({ isKineticist: true, elements: ["fire", "water"] });
  });
  it("unions the system's own flags.pf2e.kineticist.elements", () => {
    const s = kineticState(actor({ slugs: ["kinetic-gate", "fire-gate"], elements: ["fire", "wood"] }));
    expect(s.elements).toEqual(["fire", "wood"]);
  });
  // #3014: LIVE shape (read by the ops-verifier on the world Kineticist): the prepared flag is an Array of { label, value } objects.
  it("reads the LIVE flag shape [{ label, value }] (objects), not only strings", () => {
    const live = [{ label: "PF2E.TraitAir", value: "air" }];
    const s = kineticState(actor({ slugs: ["kinetic-gate"], elements: live }));
    expect(s.isKineticist).toBe(true);
    expect(s.elements).toEqual(["air"]);
  });
  it("unions live-shaped flag objects with the gate items and plain strings, ignoring junk", () => {
    const s = kineticState(actor({ slugs: ["kinetic-gate", "fire-gate"], elements: [{ label: "PF2E.TraitAir", value: "air" }, "wood", { value: "bogus" }, { label: "x" }, null, 7] }));
    expect(s.elements).toEqual(["air", "fire", "wood"]);
  });
  it("gateDepth counts the Gate's Threshold class features", () => {
    expect(kineticState(actor({ slugs: GATE })).gateDepth).toBe(0);
    expect(kineticState(actor({ slugs: [...GATE, "gates-threshold"] })).gateDepth).toBe(1);
    expect(kineticState(actor({ slugs: [...GATE, "gates-threshold", "second-gates-threshold", "third-gates-threshold"] })).gateDepth).toBe(3);
  });
  it("the aura is active when the Effect: Kinetic Aura item is on the actor", () => {
    expect(kineticState(actor({ slugs: GATE })).auraActive).toBe(false);
    expect(kineticState(actor({ slugs: [...GATE, "effect-kinetic-aura"] })).auraActive).toBe(true);
  });
  it("the aura is active from the self:effect:kinetic-aura roll option alone", () => {
    expect(kineticState(actor({ slugs: GATE, rollOptions: { "self:effect:kinetic-aura": true } })).auraActive).toBe(true);
  });
  it("auraElement is the sole element of a single-element gate, undefined for several", () => {
    expect(kineticState(actor({ slugs: [...GATE, "effect-kinetic-aura"] })).auraElement).toBe("fire");
    expect(kineticState(actor({ slugs: ["kinetic-gate", "fire-gate", "air-gate", "effect-kinetic-aura"] })).auraElement).toBeUndefined();
    expect(kineticState(actor({ slugs: GATE })).auraElement).toBeUndefined();
  });
  it("single gate is read from the system's kinetic-gate:initial:single-gate roll option or the item's own choice", () => {
    expect(kineticState(actor({ slugs: GATE, rollOptions: { "kinetic-gate:initial:single-gate": true } })).singleGate).toBe(true);
    expect(kineticState(actor({ slugs: GATE, selections: { "kinetic-gate": { kineticGate: "single-gate" } } })).singleGate).toBe(true);
    expect(kineticState(actor({ slugs: ["kinetic-gate", "fire-gate", "air-gate"], selections: { "kinetic-gate": { kineticGate: "dual-gate" } } })).singleGate).toBe(false);
    expect(kineticState(actor({ slugs: GATE })).singleGate).toBe(false);
  });
  it("junctionElements: the single-gate element plus any gate-junction chosen as impulse (roll option junction:<el>:impulse)", () => {
    const s = kineticState(actor({ slugs: [...GATE, "gate-junction"], rollOptions: { "kinetic-gate:initial:single-gate": true, "junction:water:impulse": true } }));
    expect(s.junctionElements.sort()).toEqual(["fire", "water"]);
    expect(kineticState(actor({ slugs: ["kinetic-gate", "fire-gate", "air-gate"] })).junctionElements).toEqual([]);
  });
  it("a stored junctionRound equal to the current round reads as used; an earlier round is stale (unused)", () => {
    expect(kineticState(actor({ slugs: GATE, flags: { junctionRound: 2 }, round: 2 })).junctionUsedThisRound).toBe(true);
    expect(kineticState(actor({ slugs: GATE, flags: { junctionRound: 1 }, round: 2 })).junctionUsedThisRound).toBe(false);
    expect(kineticState(actor({ slugs: GATE, round: 2 })).junctionUsedThisRound).toBe(false);
  });
  it("an explicit round option overrides the combat round", () => {
    expect(kineticState(actor({ slugs: GATE, flags: { junctionRound: 5 }, round: 2 }), { round: 5 }).junctionUsedThisRound).toBe(true);
  });
  it("never throws on a malformed actor", () => {
    expect(kineticState(null).isKineticist).toBe(false);
    expect(kineticState({ items: null }).isKineticist).toBe(false);
  });
});

describe("markJunctionUsed", () => {
  it("writes flags.pf2e-dungeon-crawl.junctionRound", async () => {
    const flags = {};
    const a = actor({ slugs: GATE, flags });
    expect(await markJunctionUsed(a, 3)).toBe(true);
    expect(flags.junctionRound).toBe(3);
    expect(junctionRoundOf(a)).toBe(3);
  });
  it("returns false (does not throw) when the write fails", async () => {
    const a = actor({ slugs: GATE });
    a.setFlag = async () => { throw new Error("no permission"); };
    expect(await markJunctionUsed(a, 3)).toBe(false);
  });
});

const entry = (over = {}) => ({
  slug: "x", name: "X", type: "feat", actionType: "action", actions: 1, traits: ["kineticist", "impulse", "fire"], selfEffect: null,
  description: "<p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>", ...over,
});

describe("classifyImpulseState", () => {
  it("an impulse whose only state is the aura gate and whose text parses reduces to auraActive + elementIs", () => {
    const r = classifyImpulseState(entry());
    expect(r.outcome).toBe("parses-with-state");
    expect(r.requires).toEqual([{ type: "auraActive" }, { type: "elementIs", element: "fire" }]);
  });
  it("a closed 'Your kinetic aura is active.' Requirements line is consumed by the state predicates", () => {
    const r = classifyImpulseState(entry({ description: "<p><strong>Requirements</strong> Your kinetic aura is active.</p><hr /><p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>" }));
    expect(r.outcome).toBe("parses-with-state");
  });
  it("effect text that refers to the aura/gate/junction beyond the closed set stays impulse-state", () => {
    const r = classifyImpulseState(entry({ description: "<p>Choose a creature in your kinetic aura. It is Off-Guard.</p>" }));
    expect(r).toMatchObject({ outcome: "impulse-state" });
    expect(r.reason).toMatch(/aura|gate|junction/i);
  });
  it("text the shapes cannot parse stays impulse-state with the shape reason", () => {
    const r = classifyImpulseState(entry({ description: "<p>You conjure a flame that does fire damage to everything near you.</p>" }));
    expect(r.outcome).toBe("impulse-state");
  });
  it("a non-impulse feat (no impulse trait) gets no implicit auraActive", () => {
    const r = classifyImpulseState(entry({ traits: ["kineticist"] }));
    expect(r.outcome).toBe("parses-with-state");
    expect(r.requires).toEqual([]);
  });
});
