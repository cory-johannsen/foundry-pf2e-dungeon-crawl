// #1117: Rewrite Fate for AI mythic characters. Rule text (pf2e 8.5.0
// actionspf2e `rewrite-fate`, free action, fortune/mythic): "You roll a skill
// check or saving throw and don't like the result. ... You expend a Mythic
// Point and reroll the check or save with mythic proficiency, taking the new
// result." Mythic proficiency is 10 + level (pf2e Check.rerollFromMessage);
// the NEW result stands (no keep-higher), unlike hero points.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  rollContextFromCheck,
  hasRewriteFate,
  rewriteFateEligible,
  decideRewriteFate,
  applyMythicProficiency,
  commitRewriteFate,
  refundRewriteFate,
  resetMythicRefunds,
} from "../scripts/mythic-points.mjs";

const SHAPES = JSON.parse(readFileSync(new URL("./fixtures/mythic-roll-shapes.json", import.meta.url), "utf8"));
const ctx = (key) => structuredClone(SHAPES.contexts[key]);

/** A CheckModifier stand-in: live Modifier objects, calculateTotal re-sums enabled ones. */
function makeCheck(key = "expertSave") {
  const modifiers = structuredClone(SHAPES.modifiers[key]);
  const check = {
    slug: "reflex",
    get modifiers() {
      return [...modifiers];
    },
    totalModifier: 0,
    calculateTotal: vi.fn(() => {
      check.totalModifier = modifiers.filter((m) => m.enabled).reduce((n, m) => n + m.modifier, 0);
    }),
  };
  check.calculateTotal();
  return check;
}

function actor({ type = "character", value = 2, max = 3, rewrite = true, level = 10 } = {}) {
  const a = {
    id: "a1",
    type,
    level,
    system: { resources: { mythicPoints: { value, max } } },
    itemTypes: { action: rewrite ? [{ slug: "rewrite-fate", type: "action" }] : [], feat: [] },
    update: vi.fn(async (patch) => {
      a.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
    }),
  };
  return a;
}

describe("rollContextFromCheck", () => {
  it("reads type, outcome, action, damaging, options (Array or Set) and whether an enabled proficiency modifier exists", () => {
    expect(rollContextFromCheck(ctx("saveDamagingArea"), makeCheck(), "criticalFailure")).toEqual({
      type: "saving-throw",
      outcome: "criticalFailure",
      isReroll: false,
      action: null,
      damaging: true,
      options: ["damaging-effect", "area-effect", "saving-throw"],
      hasProficiency: true,
    });
    const asSet = { ...ctx("skillAction"), options: new Set(["action:escape"]) };
    expect(rollContextFromCheck(asSet, makeCheck("masterSkill"), "failure")).toMatchObject({ action: "escape", options: ["action:escape"] });
    expect(rollContextFromCheck(ctx("skillPlain"), makeCheck("noProficiency"), "failure").hasProficiency).toBe(false);
    expect(rollContextFromCheck(ctx("skillPlain"), makeCheck("disabledProficiency"), "failure").hasProficiency).toBe(false);
  });
  it("tolerates a missing context or check", () => {
    expect(rollContextFromCheck(null, null, null)).toBeNull();
    expect(rollContextFromCheck({ type: "saving-throw" }, null, "failure")).toMatchObject({ hasProficiency: false, options: [] });
  });
});

describe("hasRewriteFate", () => {
  it("is true only for an actor that owns the rewrite-fate ability item", () => {
    expect(hasRewriteFate(actor())).toBe(true);
    expect(hasRewriteFate(actor({ rewrite: false }))).toBe(false);
    expect(hasRewriteFate({ itemTypes: {}, items: [{ slug: "rewrite-fate" }] })).toBe(true);
    expect(hasRewriteFate(null)).toBe(false);
  });
});

describe("rewriteFateEligible", () => {
  const rc = (key = "saveDamagingArea", mod = "expertSave") => rollContextFromCheck(ctx(key), makeCheck(mod), "criticalFailure");
  it("needs a mythic character with a point and the ability rolling a skill check or save it can upgrade", () => {
    expect(rewriteFateEligible({ actor: actor(), rollContext: rc() })).toBe(true);
    expect(rewriteFateEligible({ actor: actor(), rollContext: rc("skillPlain", "masterSkill") })).toBe(true);
  });
  it.each([
    ["an NPC", () => actor({ type: "npc" }), () => rc()],
    ["a non-mythic character (max 0)", () => actor({ max: 0, value: 0 }), () => rc()],
    ["no points left", () => actor({ value: 0 }), () => rc()],
    ["no Rewrite Fate item", () => actor({ rewrite: false }), () => rc()],
    ["an attack roll", () => actor(), () => rc("attackRoll")],
    ["a Perception check (not a skill check)", () => actor(), () => rc("perceptionCheck")],
    ["an already-rerolled roll", () => actor(), () => ({ ...rc(), isReroll: true })],
    ["no proficiency modifier to upgrade", () => actor(), () => rc("saveDamagingArea", "noProficiency")],
  ])("blocks %s", (_label, makeActor, makeCtx) => {
    expect(rewriteFateEligible({ actor: makeActor(), rollContext: makeCtx() })).toBe(false);
  });
  it("blocks a null roll context", () => {
    expect(rewriteFateEligible({ actor: actor(), rollContext: null })).toBe(false);
  });
});

describe("decideRewriteFate", () => {
  const decide = (key, outcome, { mod = "expertSave", a = actor() } = {}) => decideRewriteFate(rollContextFromCheck(ctx(key), makeCheck(mod), outcome), a);
  it("always accepts a critical failure", () => {
    expect(decide("saveHarmless", "criticalFailure")).toBe(true);
    expect(decide("skillPlain", "criticalFailure", { mod: "masterSkill" })).toBe(true);
  });
  it("accepts a failed save against a damaging, area or incapacitating effect, not a harmless one", () => {
    expect(decide("saveDamagingArea", "failure")).toBe(true);
    expect(decide("saveIncapacitation", "failure")).toBe(true);
    expect(decide("saveHarmless", "failure")).toBe(false);
  });
  it("accepts a failed deliberate action check (a wasted action) but not a plain failed skill check", () => {
    expect(decide("skillAction", "failure", { mod: "masterSkill" })).toBe(true);
    expect(decide("skillPlain", "failure", { mod: "masterSkill" })).toBe(false);
  });
  it("never accepts a success or a roll with no outcome", () => {
    expect(decide("saveDamagingArea", "success")).toBe(false);
    expect(decide("saveDamagingArea", "criticalSuccess")).toBe(false);
    expect(decide("saveDamagingArea", null)).toBe(false);
  });
  it("never accepts when not eligible, even on a critical failure", () => {
    expect(decide("saveDamagingArea", "criticalFailure", { a: actor({ value: 0 }) })).toBe(false);
    expect(decide("saveDamagingArea", "criticalFailure", { a: actor({ rewrite: false }) })).toBe(false);
    expect(decide("saveDamagingArea", "criticalFailure", { mod: "noProficiency" })).toBe(false);
  });
});

describe("applyMythicProficiency", () => {
  it("replaces the proficiency modifier with 10 + level, relabels it and recalculates the total; restore undoes it", () => {
    const check = makeCheck("expertSave");
    const before = check.totalModifier; // 2 + 15
    const restore = applyMythicProficiency({ check, actor: actor({ level: 10 }) });
    expect(check.modifiers.find((m) => m.type === "proficiency")).toMatchObject({ modifier: 20, label: "Mythic" });
    expect(check.totalModifier).toBe(before - 15 + 20);
    restore();
    expect(check.modifiers.find((m) => m.type === "proficiency")).toMatchObject({ modifier: 15, label: "Expert" });
    expect(check.totalModifier).toBe(before);
  });
  it("is 10 under proficiency-without-level", () => {
    const check = makeCheck("expertSave");
    applyMythicProficiency({ check, actor: actor({ level: 10 }), pwol: true });
    expect(check.modifiers.find((m) => m.type === "proficiency").modifier).toBe(10);
  });
  it("returns null and changes nothing without an enabled proficiency modifier", () => {
    for (const key of ["noProficiency", "disabledProficiency"]) {
      const check = makeCheck(key);
      const total = check.totalModifier;
      expect(applyMythicProficiency({ check, actor: actor() })).toBeNull();
      expect(check.totalModifier).toBe(total);
    }
  });
});

describe("commitRewriteFate / refundRewriteFate", () => {
  it("spends exactly one Mythic Point through the actor write", async () => {
    resetMythicRefunds();
    const a = actor({ value: 2 });
    expect(await commitRewriteFate({ actor: a })).toEqual({ before: 2, after: 1 });
    expect(a.update).toHaveBeenCalledTimes(1);
  });
  it("a failed write throws and spends nothing", async () => {
    const a = actor({ value: 2 });
    a.update.mockRejectedValueOnce(new Error("write failed"));
    await expect(commitRewriteFate({ actor: a })).rejects.toThrow("write failed");
    expect(a.system.resources.mythicPoints.value).toBe(2);
  });
  it("refunds the point once per use id", async () => {
    resetMythicRefunds();
    const a = actor({ value: 1 });
    await refundRewriteFate({ actor: a, useId: "u1" });
    await refundRewriteFate({ actor: a, useId: "u1" });
    expect(a.system.resources.mythicPoints.value).toBe(2);
  });
});
