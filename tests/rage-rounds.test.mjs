import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { rageRoundsRemaining, rageEffectOf, RAGE_EFFECT_SLUG } from "../scripts/rage-rounds.mjs";
import { rageFinishExecutors } from "../scripts/furious-finish-steps.mjs";
import { validateSequence, runSequence, summarizeSequence, STEP_KINDS } from "../scripts/feat-action-sequences.mjs";
import { FEAT_ACTION_OVERRIDES, findFeatActionOverride } from "../scripts/feat-action-overrides.mjs";
import { explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";

// #3318: Furious Finish reads the rounds left in Rage from the live Rage effect (no tracking) and runs as a sequence:
// the bonus effect, the Strike, then Rage ends and Fatigued applies, on a hit AND on a miss ("after this Strike").
// The live shape of the Rage effect: an item in actor.itemTypes.effect, slug `effect-rage` (pf2e names the applied copy
// from the pack name), `remainingDuration` = { expired, remaining } in seconds (Infinity when unlimited).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const featJson = pack("feats", "class", "barbarian", "level-2", "furious-finish.json");
const effectJson = pack("feat-effects", "effect-furious-finish.json");

const rage = (remaining, extra = {}) => ({ id: "rg1", type: "effect", slug: RAGE_EFFECT_SLUG, remainingDuration: { expired: false, remaining }, ...extra });
const actorWith = (...effects) => ({ type: "character", itemTypes: { effect: effects } });

describe("rageRoundsRemaining (#3318)", () => {
  it("is ceil(seconds / 6) clamped to 1..10", () => {
    for (const [seconds, rounds] of [[60, 10], [54, 9], [25, 5], [24, 4], [7, 2], [6, 1], [1, 1], [90, 10], [600, 10]]) {
      expect(rageRoundsRemaining(actorWith(rage(seconds))), `${seconds}s`).toBe(rounds);
    }
  });
  it("is null with no Rage effect, nothing left, or an unlimited or unreadable duration", () => {
    expect(rageRoundsRemaining(actorWith())).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage(0)))).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage(-6)))).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage(Infinity)))).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage(null)))).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage(Number.NaN)))).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage("60")))).toBeNull();
    expect(rageRoundsRemaining(actorWith({ ...rage(30), remainingDuration: undefined }))).toBeNull();
    expect(rageRoundsRemaining(actorWith(rage(30, { remainingDuration: { expired: true, remaining: 30 } })))).toBeNull();
    expect(rageRoundsRemaining(null)).toBeNull();
    expect(rageRoundsRemaining({})).toBeNull();
  });
  it("reads only the Rage effect (another effect's time is ignored) and also by system.slug", () => {
    const other = { id: "o", type: "effect", slug: "effect-stance-x", remainingDuration: { expired: false, remaining: 30 } };
    expect(rageRoundsRemaining(actorWith(other))).toBeNull();
    expect(rageRoundsRemaining(actorWith(other, rage(30)))).toBe(5);
    const bySystem = { id: "r2", type: "effect", system: { slug: RAGE_EFFECT_SLUG }, remainingDuration: { expired: false, remaining: 12 } };
    expect(rageRoundsRemaining(actorWith(bySystem))).toBe(2);
    expect(rageEffectOf(actorWith(other, rage(30))).id).toBe("rg1");
    expect(rageEffectOf(actorWith(other))).toBeNull();
  });
});

const FURIOUS = [
  { kind: "selfEffect", valueFrom: "rageRounds" },
  { kind: "strike", onHit: [] },
  { kind: "endEffect", applied: true, always: true },
  { kind: "endEffect", slug: RAGE_EFFECT_SLUG },
  { kind: "applyConditionUntilRest", slug: "fatigued" },
];
const ok = (steps) => validateSequence({ steps }, { slug: "t" });

describe("the new sequence step kinds validate (#3318)", () => {
  it("accepts the Furious Finish sequence and lists the three kinds", () => {
    for (const k of ["selfEffect", "endEffect", "applyConditionUntilRest"]) expect(STEP_KINDS).toContain(k);
    expect(ok(FURIOUS)).toEqual({ ok: true });
  });
  it("rejects a selfEffect that reads anything but the Rage rounds, or carries extra fields", () => {
    expect(ok([{ kind: "selfEffect", valueFrom: "hp" }, { kind: "strike", onHit: [] }]).ok).toBe(false);
    expect(ok([{ kind: "selfEffect" }, { kind: "strike", onHit: [] }]).ok).toBe(false);
    expect(ok([{ kind: "selfEffect", valueFrom: "rageRounds", uuid: "x" }, { kind: "strike", onHit: [] }]).ok).toBe(false);
  });
  it("rejects an endEffect that names no effect, both a slug and `applied`, or a non-slug", () => {
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "endEffect" }]).ok).toBe(false);
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "endEffect", slug: "effect-rage", applied: true }]).ok).toBe(false);
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "endEffect", slug: "" }]).ok).toBe(false);
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "endEffect", slug: "effect-rage", always: "yes" }]).ok).toBe(false);
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "endEffect", slug: "effect-rage", extra: 1 }]).ok).toBe(false);
  });
  it("rejects an applyConditionUntilRest for anything but fatigued", () => {
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "applyConditionUntilRest", slug: "frightened" }]).ok).toBe(false);
    expect(ok([{ kind: "strike", onHit: [] }, { kind: "applyConditionUntilRest" }]).ok).toBe(false);
  });
  it("existing sequences still validate (a Strike step with the #3163 fields, a stride)", () => {
    expect(ok([{ kind: "stride", toward: "target", endAdjacent: true }, { kind: "strike", weaponRequirement: { melee: true }, onHit: [] }]).ok).toBe(true);
  });
  it("the summary reads: bonus, Strike, ends Rage, Fatigued", () => {
    const text = summarizeSequence({ steps: FURIOUS }, "Goblin");
    expect(text).toContain("Strike Goblin");
    expect(text.toLowerCase()).toContain("rage");
    expect(text.toLowerCase()).toContain("fatigued");
  });
});

// ---- the runner: order, hit and miss, and an aborted Strike ----

const harness = ({ strike = { started: true, attacks: 1, strikeOutcomes: ["success"] }, selfEffectStarts = true } = {}) => {
  const log = [];
  const deps = {
    selfEffect: vi.fn(async () => (log.push("selfEffect"), selfEffectStarts ? { started: true, silent: true, text: "+5 damage" } : { started: false, text: "no Rage" })),
    strike: vi.fn(async () => (log.push("strike"), strike)),
    endEffect: vi.fn(async (step) => (log.push(`end:${step.applied ? "applied" : step.slug}`), { started: true, silent: true })),
    applyConditionUntilRest: vi.fn(async (step) => (log.push(`rest:${step.slug}`), { started: true, silent: true, text: "Fatigued until rest" })),
    onFirstResolved: vi.fn(async () => log.push("card")),
  };
  return { log, deps };
};
const run = (deps) => runSequence({ descriptor: { slug: "furious-finish", params: { steps: FURIOUS } }, combat: {}, combatant: {}, target: { id: "t" }, deps });

describe("runSequence with the Furious Finish steps (#3318)", () => {
  it("runs the bonus, the Strike, then ends the bonus, Rage and applies Fatigued, on a hit", async () => {
    const { log, deps } = harness();
    const r = await run(deps);
    expect(log).toEqual(["selfEffect", "strike", "card", "end:applied", "end:effect-rage", "rest:fatigued"]);
    expect(r.performed).toBe(true);
    expect(r.attacks).toBe(1);
  });
  it("does the same on a MISS: Rage ends and Fatigued applies after the Strike whether or not it hits", async () => {
    const { log, deps } = harness({ strike: { started: true, attacks: 1, strikeOutcomes: ["failure"] } });
    const r = await run(deps);
    expect(log).toEqual(["selfEffect", "strike", "card", "end:applied", "end:effect-rage", "rest:fatigued"]);
    expect(r.strikeOutcomes).toEqual(["failure"]);
  });
  it("a Strike that cannot be made: the bonus effect is taken back out, Rage stays, no Fatigued, action not spent", async () => {
    const { log, deps } = harness({ strike: { started: false, text: "no Strike possible" } });
    const r = await run(deps);
    expect(log).toEqual(["selfEffect", "strike", "end:applied"]);
    expect(r.performed).toBe(false);
    expect(deps.onFirstResolved).not.toHaveBeenCalled();
  });
  it("a Strike that throws is cleaned up the same way", async () => {
    const { log, deps } = harness();
    deps.strike = vi.fn(async () => {
      log.push("strike");
      throw new Error("boom");
    });
    const r = await run(deps);
    expect(log).toEqual(["selfEffect", "strike", "end:applied"]);
    expect(r.performed).toBe(false);
  });
  it("no Rage to read: nothing else runs (the cleanup step finds nothing it made) and the action is not spent", async () => {
    const { log, deps } = harness({ selfEffectStarts: false });
    const r = await run(deps);
    expect(log).toEqual(["selfEffect", "end:applied"]);
    expect(r.performed).toBe(false);
  });
});

// ---- the executors against a live-shaped actor ----

const world = ({ remaining = 25, fatigued = false } = {}) => {
  const items = [rage(remaining)];
  const actor = {
    type: "character",
    id: "a1",
    itemTypes: { get effect() { return items.filter((i) => i.type === "effect"); } },
    conditions: fatigued ? [{ slug: "fatigued" }] : [],
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => {
      const made = { ...d, id: `ff${items.length + i}`, type: "effect", slug: "effect-furious-finish" };
      items.push(made);
      return made;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) items.splice(items.findIndex((i) => i.id === id), 1);
    }),
    increaseCondition: vi.fn(async () => {}),
  };
  const item = { id: "feat1", name: "Furious Finish", slug: "furious-finish", system: { selfEffect: { uuid: featJson.system.selfEffect.uuid } } };
  const executors = rageFinishExecutors({
    combatant: { actor },
    item,
    loadEffect: vi.fn(async () => ({ toObject: () => structuredClone(effectJson) })),
    sourceOf: (_c, _i, effect) => effect.toObject(),
  });
  const ctx = { state: {}, index: 0 };
  return { actor, items, item, executors, ctx };
};

describe("the Furious Finish step executors (#3318)", () => {
  it("selfEffect bakes the live rounds left into the bonus effect (25 s -> 5) and records what it made", async () => {
    const w = world({ remaining: 25 });
    const r = await w.executors.selfEffect({ kind: "selfEffect", valueFrom: "rageRounds" }, w.ctx);
    expect(r.started).toBe(true);
    expect(r.silent).toBe(true);
    const [, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules.find((x) => x.key === "ChoiceSet").selection).toBe(5);
    expect(source.flags.pf2e.rulesSelections.bonus).toBe(5);
    expect(w.ctx.state.appliedEffectIds).toEqual(["ff1"]);
  });
  it("selfEffect refuses with no Rage to read and creates nothing", async () => {
    const w = world({ remaining: Infinity });
    const r = await w.executors.selfEffect({ kind: "selfEffect", valueFrom: "rageRounds" }, w.ctx);
    expect(r.started).toBe(false);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("selfEffect refuses (and creates nothing) when the effect cannot be loaded or has no `bonus` choice", async () => {
    const w = world();
    const broken = rageFinishExecutors({ combatant: { actor: w.actor }, item: w.item, loadEffect: async () => null, sourceOf: () => null });
    expect((await broken.selfEffect({ kind: "selfEffect", valueFrom: "rageRounds" }, w.ctx)).started).toBe(false);
    const noChoice = structuredClone(effectJson);
    noChoice.system.rules = noChoice.system.rules.filter((x) => x.key !== "ChoiceSet");
    const bad = rageFinishExecutors({ combatant: { actor: w.actor }, item: w.item, loadEffect: async () => ({ toObject: () => structuredClone(noChoice) }), sourceOf: (_c, _i, e) => e.toObject() });
    expect((await bad.selfEffect({ kind: "selfEffect", valueFrom: "rageRounds" }, w.ctx)).started).toBe(false);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("endEffect removes the applied bonus effect by id and Rage by slug; a missing effect is not an error", async () => {
    const w = world();
    await w.executors.selfEffect({ kind: "selfEffect", valueFrom: "rageRounds" }, w.ctx);
    expect(w.items.map((i) => i.id)).toEqual(["rg1", "ff1"]);
    const a = await w.executors.endEffect({ kind: "endEffect", applied: true }, w.ctx);
    expect(a.started).toBe(true);
    expect(w.items.map((i) => i.id)).toEqual(["rg1"]);
    const b = await w.executors.endEffect({ kind: "endEffect", slug: RAGE_EFFECT_SLUG }, w.ctx);
    expect(b.started).toBe(true);
    expect(w.items).toEqual([]);
    const again = await w.executors.endEffect({ kind: "endEffect", slug: RAGE_EFFECT_SLUG }, w.ctx);
    expect(again.started).toBe(true);
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(2);
  });
  it("applyConditionUntilRest applies the module's existing indefinite Fatigued (the #2703 rage fatigue), once", async () => {
    const w = world();
    const r = await w.executors.applyConditionUntilRest({ kind: "applyConditionUntilRest", slug: "fatigued" }, w.ctx);
    expect(r.started).toBe(true);
    expect(w.actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(w.actor.increaseCondition).toHaveBeenCalledWith("fatigued");
  });
});

// ---- the shipped override ----

describe("the shipped furious-finish override (#3318)", () => {
  const item = { id: "f1", slug: "furious-finish", name: "Furious Finish", type: "feat", system: { ...featJson.system, slug: "furious-finish" } };
  it("is a sequence entry that passes validation and pins to the real feat text", () => {
    const entry = FEAT_ACTION_OVERRIDES.get("furious-finish");
    expect(entry?.shape).toBe("sequence");
    expect(entry.params.steps).toEqual(FURIOUS);
    expect(findFeatActionOverride(item)).toBe(entry);
  });
  it("is offered through the sequence route although the feat has a selfEffect (the override handles it)", () => {
    expect(item.system.selfEffect).toBeTruthy();
    const { descriptor, reason } = explainTargetedFeat(item);
    expect(reason).toBeNull();
    expect(descriptor.shape).toBe("sequence");
    expect(descriptor.source).toBe("override");
    expect(descriptor.cost).toBe(1);
  });
  it("another feat with a selfEffect and no override stays excluded", () => {
    const other = { ...item, slug: "fixture-other", id: "f2" };
    expect(explainTargetedFeat(other).descriptor).toBeNull();
  });
});
