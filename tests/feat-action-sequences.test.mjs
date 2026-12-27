import { describe, it, expect } from "vitest";
import { STEP_KINDS, validateSequence, summarizeSequence } from "../scripts/feat-action-sequences.mjs";
import { SCOUTS_CHARGE_PARAMS, IMPRISON_FOE_PARAMS } from "./fixtures/sequence-fixture-entries.mjs";

// #1118: schema and load-time validation of the closed `sequence` step set.
// The two example sequences are FIXTURES (machinery tests only); no real feat
// entry ships until the owner approves the list.

const ok = (params) => validateSequence(params, { slug: "fixture-feat" });
const bad = (params) => {
  const r = ok(params);
  expect(r.ok).toBe(false);
  expect(r.error).toContain("fixture-feat");
  return r.error;
};
const stride = { kind: "stride", toward: "target", endAdjacent: true };

describe("STEP_KINDS", () => {
  it("is the closed, frozen set", () => {
    expect([...STEP_KINDS].sort()).toEqual(["applyConditionUntilRest", "applyEffect", "applyEffectItem", "endEffect", "save", "selfEffect", "selfSkillCheck", "skillCheck", "stride", "strike"]); // #3318: the three Furious Finish bookkeeping kinds; #3338: the two Sacred Defense kinds
    expect(Object.isFrozen(STEP_KINDS)).toBe(true);
  });
});

describe("validateSequence: accepted shapes", () => {
  it("accepts each step kind with its required params", () => {
    expect(ok({ steps: [stride] })).toEqual({ ok: true });
    expect(ok({ steps: [{ kind: "stride", toward: "target", maxFeet: 25 }] })).toEqual({ ok: true });
    expect(ok({ steps: [{ kind: "skillCheck", skill: "deception", against: "perceptionDC", onSuccess: [{ slug: "off-guard", durationSeconds: "actorNextTurnStart" }] }] })).toEqual({ ok: true });
    expect(ok({ steps: [{ kind: "strike", onHit: [] }] })).toEqual({ ok: true });
    expect(ok({ steps: [{ kind: "strike", weaponRequirement: { melee: true }, mapIncrement: 1, extraDice: 1, onHit: [{ slug: "frightened", value: 1, durationSeconds: null }] }] })).toEqual({ ok: true });
    expect(ok({ dc: 30, steps: [{ kind: "save", save: "will", degrees: { failure: { conditions: [{ slug: "stunned", value: 1 }] } } }] })).toEqual({ ok: true });
    expect(ok({ steps: [{ kind: "applyEffect", conditions: [{ slug: "off-guard" }], durationSeconds: 60 }] })).toEqual({ ok: true });
  });

  it("accepts the Scout's Charge and Imprison Foe fixture params", () => {
    expect(ok(SCOUTS_CHARGE_PARAMS)).toEqual({ ok: true });
    expect(ok(IMPRISON_FOE_PARAMS)).toEqual({ ok: true });
  });

  it("accepts requires, spend and each dc form", () => {
    for (const dc of ["class", "spell", "higherOfClassSpell", 25]) {
      expect(ok({ dc, spend: { mythic: 1 }, requires: [{ type: "lastActionDealtDamage", target: "same" }, { type: "lastActionWasStrike" }], steps: [stride] })).toEqual({ ok: true });
    }
  });
});

describe("validateSequence: rejections name the slug", () => {
  it("rejects non-objects, empty and non-array steps", () => {
    bad(null);
    bad({});
    bad({ steps: [] });
    bad({ steps: "stride" });
  });

  it("rejects an unknown step kind", () => {
    expect(bad({ steps: [{ kind: "teleport" }] })).toMatch(/teleport/);
  });

  it("rejects missing or malformed required step params", () => {
    bad({ steps: [{ kind: "stride" }] });
    bad({ steps: [{ kind: "stride", toward: "ally" }] });
    bad({ steps: [{ kind: "stride", toward: "target", maxFeet: -5 }] });
    bad({ steps: [{ kind: "skillCheck", against: "perceptionDC", onSuccess: [] }] });
    bad({ steps: [{ kind: "skillCheck", skill: "juggling", against: "perceptionDC", onSuccess: [] }] });
    bad({ steps: [{ kind: "skillCheck", skill: "deception", against: "magic", onSuccess: [] }] });
    bad({ steps: [{ kind: "skillCheck", skill: "deception", against: "perceptionDC" }] });
    bad({ steps: [{ kind: "strike" }] });
    bad({ steps: [{ kind: "strike", onHit: [], mapIncrement: -1 }] });
    bad({ steps: [{ kind: "strike", onHit: [], extraDice: 0 }] });
    bad({ steps: [{ kind: "save", save: "luck", dc: 20, degrees: {} }] });
    bad({ steps: [{ kind: "save", save: "will", degrees: { failure: { conditions: [] } } }] }); // no DC anywhere
    bad({ dc: 20, steps: [{ kind: "save", save: "will", degrees: { sortaSuccess: { conditions: [] } } }] });
    bad({ steps: [{ kind: "applyEffect", conditions: [{ slug: "off-guard" }] }] });
    bad({ steps: [{ kind: "applyEffect", conditions: [], durationSeconds: 60 }] });
    bad({ steps: [{ kind: "skillCheck", skill: "deception", against: "dc", onSuccess: [] }] }); // against dc but no params.dc
  });

  it("rejects unknown conditions and bad condition params", () => {
    bad({ steps: [{ kind: "strike", onHit: [{ slug: "grumpy" }] }] });
    bad({ steps: [{ kind: "strike", onHit: [{ slug: "frightened", value: 0 }] }] });
    bad({ steps: [{ kind: "strike", onHit: [{ slug: "frightened", durationSeconds: "someday" }] }] });
  });

  it("rejects a bad dc", () => {
    bad({ dc: "tough", steps: [stride] });
    bad({ dc: 0, steps: [stride] });
    bad({ dc: NaN, steps: [stride] });
  });

  it("rejects approximate on a disallowed position", () => {
    const approx = [{ kind: "gmNote", text: "x" }];
    bad({ steps: [{ kind: "strike", onHit: [], approximate: approx }] });
    bad({ steps: [{ kind: "stride", toward: "target", approximate: approx }] });
    bad({ steps: [{ kind: "skillCheck", skill: "deception", against: "perceptionDC", onSuccess: [], approximate: approx }] });
    // inside a degree block it is allowed; a malformed one is not
    bad({ dc: 20, steps: [{ kind: "save", save: "will", degrees: { failure: { conditions: [], approximate: [{ kind: "vanish" }] } } }] });
    bad({ dc: 20, steps: [{ kind: "save", save: "will", degrees: { failure: { conditions: [], approximate: [{ kind: "removeFromPlay", durationSeconds: 0 }] } } }] });
    bad({ dc: 20, steps: [{ kind: "save", save: "will", degrees: { failure: { conditions: [], approximate: [{ kind: "gmNote" }] } } }] });
  });

  it("rejects an unmodelable degree without approximate (all-or-nothing)", () => {
    bad({ dc: 20, steps: [{ kind: "save", save: "will", degrees: { failure: { conditions: [], unmodeled: true } } }] });
    bad({ dc: 20, steps: [{ kind: "save", save: "will", degrees: { failure: "transported to a cell" } }] });
  });

  it("rejects a bad spend and unknown requires", () => {
    bad({ spend: { mythic: 0 }, steps: [stride] });
    bad({ spend: { mythic: -1 }, steps: [stride] });
    bad({ spend: { mythic: 1.5 }, steps: [stride] });
    bad({ spend: { focus: 1 }, steps: [stride] });
    bad({ requires: [{ type: "youAreStanding" }], steps: [stride] });
    bad({ requires: [{ type: "lastActionDealtDamage", target: "other" }], steps: [stride] });
    bad({ requires: "lastActionWasStrike", steps: [stride] });
  });
});

describe("validateSequence: action and rangeFeet (#1118 runner fields)", () => {
  it("accepts a skillCheck action from the closed list and a rangeFeet on non-movement first steps", () => {
    const skill = { kind: "skillCheck", skill: "deception", against: "perceptionDC", onSuccess: [] };
    expect(ok({ steps: [{ ...skill, action: "feint" }] })).toEqual({ ok: true });
    expect(ok({ steps: [{ ...skill, rangeFeet: 30 }] })).toEqual({ ok: true });
    expect(ok({ dc: 20, steps: [{ kind: "save", save: "will", rangeFeet: 60, degrees: {} }] })).toEqual({ ok: true });
  });
  it("rejects an unknown action and a non-positive rangeFeet", () => {
    const skill = { kind: "skillCheck", skill: "deception", against: "perceptionDC", onSuccess: [] };
    bad({ steps: [{ ...skill, action: "bribe" }] });
    bad({ steps: [{ ...skill, rangeFeet: 0 }] });
    bad({ dc: 20, steps: [{ kind: "save", save: "will", rangeFeet: -5, degrees: {} }] });
    bad({ steps: [{ kind: "stride", toward: "target", rangeFeet: 30 }] });
  });
});

describe("summarizeSequence", () => {
  it("summarizes Scout's Charge deterministically", () => {
    expect(summarizeSequence(SCOUTS_CHARGE_PARAMS, "Goblin")).toBe("Stride, Feint Goblin, Strike Goblin");
    expect(summarizeSequence(SCOUTS_CHARGE_PARAMS, "Goblin")).toBe(summarizeSequence(SCOUTS_CHARGE_PARAMS, "Goblin"));
  });

  it("summarizes Imprison Foe with the DC, the spend and the approximation", () => {
    const text = summarizeSequence(IMPRISON_FOE_PARAMS, "Ogre", { dc: 41 });
    expect(text).toContain("1 Mythic Point");
    expect(text).toContain("Will DC 41 Ogre");
    expect(text).toContain("success: stunned 2");
    expect(text).toContain("failure: approximate: removed from play 1 min");
    expect(text).toContain("critical failure: approximate: removed from play 1 min");
  });

  it("omits the DC when none was resolved and never throws on junk", () => {
    expect(summarizeSequence(IMPRISON_FOE_PARAMS, "Ogre")).toContain("Will save Ogre");
    expect(summarizeSequence(null, "x")).toBe("x");
  });
});

describe("skillCheck offGuardAgainst (#1860)", () => {
  const full = {
    criticalSuccess: { on: "target", until: "actorNextTurnEnd" },
    success: { on: "target", until: "nextMeleeOrTurnEnd" },
    criticalFailure: { on: "actor", until: "actorNextTurnEnd" },
  };
  const check = (extra) => ({ steps: [{ kind: "skillCheck", skill: "deception", against: "perceptionDC", ...extra }] });
  it("accepts all three degrees without onSuccess", () => {
    expect(ok(check({ offGuardAgainst: full }))).toEqual({ ok: true });
  });
  it("rejects an unknown degree key, a bad on, a bad until", () => {
    expect(bad(check({ offGuardAgainst: { failure: full.success } }))).toContain("offGuardAgainst");
    expect(bad(check({ offGuardAgainst: { success: { on: "ally", until: "actorNextTurnEnd" } } }))).toContain("offGuardAgainst");
    expect(bad(check({ offGuardAgainst: { success: { on: "target", until: "forever" } } }))).toContain("offGuardAgainst");
  });
  it("nextMeleeOrTurnEnd is only valid for success on the target", () => {
    expect(bad(check({ offGuardAgainst: { criticalSuccess: { on: "target", until: "nextMeleeOrTurnEnd" } } }))).toContain("offGuardAgainst");
    expect(bad(check({ offGuardAgainst: { success: { on: "actor", until: "nextMeleeOrTurnEnd" } } }))).toContain("offGuardAgainst");
  });
  it("#1877: accepts attacks \"melee\" or \"any\" and nextAttackOrTurnEnd (success, on the target)", () => {
    const any = {
      criticalSuccess: { on: "target", until: "actorNextTurnEnd", attacks: "any" },
      success: { on: "target", until: "nextAttackOrTurnEnd", attacks: "any" },
      criticalFailure: { on: "actor", until: "actorNextTurnEnd", attacks: "any" },
    };
    expect(ok(check({ offGuardAgainst: any }))).toEqual({ ok: true });
    expect(ok(check({ offGuardAgainst: { success: { on: "target", until: "nextMeleeOrTurnEnd", attacks: "melee" } } }))).toEqual({ ok: true });
  });
  it("#1877: rejects attacks \"ranged\", a non-string attacks, and nextAttackOrTurnEnd off the success-on-target slot", () => {
    expect(bad(check({ offGuardAgainst: { success: { on: "target", until: "actorNextTurnEnd", attacks: "ranged" } } }))).toContain("attacks");
    expect(bad(check({ offGuardAgainst: { success: { on: "target", until: "actorNextTurnEnd", attacks: true } } }))).toContain("attacks");
    expect(bad(check({ offGuardAgainst: { success: { on: "actor", until: "nextAttackOrTurnEnd" } } }))).toContain("nextAttackOrTurnEnd");
    expect(bad(check({ offGuardAgainst: { criticalSuccess: { on: "target", until: "nextAttackOrTurnEnd" } } }))).toContain("nextAttackOrTurnEnd");
  });
  it("#1877: attacks outside offGuardAgainst is an unknown field", () => {
    expect(bad(check({ attacks: "any", offGuardAgainst: full }))).toContain("attacks");
  });
  it("still needs onSuccess when there is no offGuardAgainst", () => {
    bad(check({}));
  });
  it("rejects onCriticalFailure.approximate alongside offGuardAgainst.criticalFailure", () => {
    expect(bad(check({ offGuardAgainst: full, onCriticalFailure: { approximate: [{ kind: "gmNote", text: "x" }] } }))).toContain("offGuardAgainst");
  });
  it("summarizeSequence is unchanged for the Scout's Charge params", () => {
    expect(summarizeSequence(SCOUTS_CHARGE_PARAMS, "Goblin")).toBe("Stride, Feint Goblin, Strike Goblin");
  });
});
