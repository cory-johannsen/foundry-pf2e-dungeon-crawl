// #1878: Cover Fire's duck decision, effect sources and expiry. Uses the real pf2e 8.7.2 text through the
// reviewed GUNSLINGER_FEATS entry, and the live-world shapes noted below.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { COVER_FIRE_DUCK_DEF, coverFireDuckOption, coverFireSpent, duckAcBonus, duckAcEffectSource, gunslingerAttackBonus, rangedPenaltyEffectSource, COVER_FIRE_ROUND_FLAG } from "../scripts/cover-fire.mjs";
import { decideReaction, fallbackReaction, reactionCandidateId } from "../scripts/npc-reactions.mjs";
import { askCoverFireDuck, promptEffectText } from "../scripts/dungeon-combat.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";

const MODULE = "pf2e-dungeon-crawl";
const gunslinger = { id: "gs", name: "Gunslinger", isDefeated: false, token: {} };
const target = (over = {}) => {
  const c = makeCombatant({ id: "orc", gx: 2, gy: 0, disposition: 1 });
  return Object.assign(c, over);
};
const option = (t = target()) => coverFireDuckOption({ gunslinger, target: t, hasCover: false });

describe("COVER_FIRE_DUCK_DEF", () => {
  it("is a free decision row that is not a policy fallback", () => {
    expect(Object.isFrozen(COVER_FIRE_DUCK_DEF)).toBe(true);
    expect(COVER_FIRE_DUCK_DEF).toMatchObject({ id: "cover-fire-duck", kind: "coverFireDuck", free: true, decision: true });
    expect(COVER_FIRE_DUCK_DEF.policy({})).toBe(false);
    expect(fallbackReaction([{ def: COVER_FIRE_DUCK_DEF, ctx: {} }])).toBeNull();
  });
});

describe("decideReaction with the duck row (#1878): every failure declines", () => {
  const opts = (o) => [{ def: o.def, ctx: o.ctx, option: o }];
  const id = (o, reactor) => reactionCandidateId(o.def.id, reactor.id);
  it("no service means no duck (never the policy)", async () => {
    const o = option();
    const d = await decideReaction(opts(o), { reactorId: "orc", requestDecision: null });
    expect(d.choice).toBeNull();
  });
  it("a service that resolves nothing declines", async () => {
    const d = await decideReaction(opts(option()), { reactorId: "orc", requestDecision: async () => null });
    expect(d.choice).toBeNull();
  });
  it("a service that throws declines", async () => {
    const d = await decideReaction(opts(option()), { reactorId: "orc", requestDecision: async () => { throw new Error("boom"); } });
    expect(d.choice).toBeNull();
  });
  it("a service that never settles times out and declines", async () => {
    const d = await decideReaction(opts(option()), { reactorId: "orc", timeoutMs: 5, requestDecision: () => new Promise(() => {}) });
    expect(d.choice).toBeNull();
  });
  it("an unknown candidate declines", async () => {
    const d = await decideReaction(opts(option()), { reactorId: "orc", requestDecision: async () => ({ candidateId: "reaction:nope:orc" }) });
    expect(d.choice).toBeNull();
  });
  it("an explicit decline declines", async () => {
    const d = await decideReaction(opts(option()), { reactorId: "orc", requestDecision: async () => ({ candidateId: "decline" }) });
    expect(d).toMatchObject({ choice: null, source: "declined" });
  });
  it("the duck candidate ducks", async () => {
    const o = option();
    const d = await decideReaction(opts(o), { reactorId: "orc", requestDecision: async () => ({ candidateId: id(o, { id: "orc" }) }) });
    expect(d.source).toBe("model");
    expect(d.choice.option).toBe(o);
  });
  it("a player target: timeout, decline and a throw decline; only the Use answer ducks", async () => {
    const o = option();
    const run = (answer) => decideReaction(opts(o), { reactorId: "orc", requestPlayerDecision: typeof answer === "function" ? answer : async () => answer });
    expect((await run({ source: "timeout" })).choice).toBeNull();
    expect((await run({ choiceId: "decline" })).choice).toBeNull();
    expect((await run(async () => { throw new Error("closed"); })).choice).toBeNull();
    expect((await run({ choiceId: id(o, { id: "orc" }) })).choice.option).toBe(o);
  });
});

describe("promptEffectText", () => {
  it("names +2 (+4 with cover) AC and the -2 ranged penalty", () => {
    const text = promptEffectText(option());
    expect(text).toContain("+2");
    expect(text).toContain("+4 with cover");
    expect(text).toContain("-2");
    expect(text).toContain("ranged");
  });
});

describe("askCoverFireDuck", () => {
  const combatWith = (...cs) => ({ round: 1, combatant: { id: "gs" }, turns: cs, combatants: cs, getFlag: () => undefined });
  const ownersNone = () => [];
  it("an NPC target answering Use ducks, with the decision's source", async () => {
    const t = target();
    const o = option(t);
    const r = await askCoverFireDuck(combatWith(gunslinger, t), gunslinger, t, {
      deps: { requestDecisionFor: () => async () => ({ candidateId: reactionCandidateId(o.def.id, "orc") }) },
    });
    expect(r).toEqual({ ducked: true, source: "model" });
  });
  it("an NPC target that declines does not duck, and the source says declined", async () => {
    const t = target();
    const r = await askCoverFireDuck(combatWith(gunslinger, t), gunslinger, t, { deps: { requestDecisionFor: () => async () => ({ candidateId: "decline" }) } });
    expect(r).toEqual({ ducked: false, source: "declined" });
  });
  it("an NPC target whose service fails does not duck (the fallback declines)", async () => {
    const t = target();
    const r = await askCoverFireDuck(combatWith(gunslinger, t), gunslinger, t, { deps: { requestDecisionFor: () => async () => { throw new Error("down"); } } });
    expect(r.ducked).toBe(false);
    expect(r.source).toBe("fallback");
  });
  it("a player-character target (no agentControlled flag) with no connected owner: no duck, no prompt opened", async () => {
    const t = target();
    t.getFlag = () => undefined; // a live party Combatant has no agentControlled flag
    const prompt = vi.fn();
    const r = await askCoverFireDuck(combatWith(gunslinger, t), gunslinger, t, { deps: { ownersFor: ownersNone, requestPlayerDecisionFor: prompt } });
    expect(r).toEqual({ ducked: false, source: "none" });
    expect(prompt).not.toHaveBeenCalled();
  });
  it("a player-character target answering Use ducks; a timeout does not", async () => {
    const mk = () => { const t = target(); t.getFlag = () => undefined; return t; };
    const owners = () => [{ id: "u1" }];
    const t1 = mk();
    const o = option(t1);
    expect(await askCoverFireDuck(combatWith(gunslinger, t1), gunslinger, t1, { deps: { ownersFor: owners, requestPlayerDecisionFor: async () => ({ choiceId: reactionCandidateId(o.def.id, "orc"), source: "player" }) } })).toEqual({ ducked: true, source: "player" });
    const t2 = mk();
    expect(await askCoverFireDuck(combatWith(gunslinger, t2), gunslinger, t2, { deps: { ownersFor: owners, requestPlayerDecisionFor: async () => ({ source: "timeout" }) } })).toEqual({ ducked: false, source: "timeout" });
  });
  it("a defeated target, or one with no token, is never asked", async () => {
    const asked = vi.fn();
    const dead = target({ isDefeated: true });
    expect(await askCoverFireDuck(combatWith(gunslinger, dead), gunslinger, dead, { deps: { requestDecisionFor: asked } })).toEqual({ ducked: false, source: "none" });
    const noToken = target({ token: null });
    expect(await askCoverFireDuck(combatWith(gunslinger, noToken), gunslinger, noToken, { deps: { requestDecisionFor: asked } })).toEqual({ ducked: false, source: "none" });
    expect(asked).not.toHaveBeenCalled();
  });
  it("asks once per call and is not a reaction: an already-used reaction does not stop the duck", async () => {
    const t = target();
    const combat = combatWith(gunslinger, t);
    combat.getFlag = (_m, key) => (key === "reactionUsed" ? { [t.id]: 1 } : undefined);
    const ask = vi.fn(() => async () => ({ candidateId: reactionCandidateId("cover-fire-duck", "orc") }));
    const r = await askCoverFireDuck(combat, gunslinger, t, { deps: { requestDecisionFor: ask } });
    expect(r.ducked).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe("effect sources", () => {
  it("duckAcBonus is +4 with cover, +2 without (they do not stack)", () => {
    expect(duckAcBonus(true)).toBe(4);
    expect(duckAcBonus(false)).toBe(2);
  });
  it("the duck's AC effect is one circumstance FlatModifier on ac, flagged for cleanup", () => {
    const e = duckAcEffectSource({ bonus: 4 });
    expect(e).toMatchObject({ type: "effect", name: "Effect: Cover Fire (duck)" });
    expect(e.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 4, slug: "cover-fire-duck" }]);
    expect(e.system.duration).toEqual({ value: 0, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(e.flags[MODULE].coverFire).toBe(true);
  });
  it("the ranged penalty is -2 circumstance on attack-roll, only for ranged weapons", () => {
    const e = rangedPenaltyEffectSource({ targetInitiative: 12, targetActsLaterThisRound: true, worldTime: 100 });
    const [rule] = e.system.rules;
    expect(rule).toMatchObject({ key: "FlatModifier", selector: "attack-roll", type: "circumstance", value: -2, predicate: ["item:ranged"] });
    // the live roll options (read from the live world): a ranged weapon carries item:ranged, a melee one item:melee
    const applies = (options) => rule.predicate.every((p) => options.includes(p));
    expect(applies(["item:range-increment:40", "item:ranged"])).toBe(true);
    expect(applies(["item:category:martial", "item:melee"])).toBe(false);
  });
  it("the gunslinger's +1 is circumstance modifier data", () => {
    expect(gunslingerAttackBonus()).toEqual({ slug: "cover-fire", label: "Cover Fire", modifier: 1, type: "circumstance" });
  });
  it("coverFireSpent reads the live actor flag for this round only", () => {
    const actor = (round) => ({ getFlag: (m, k) => (m === MODULE && k === COVER_FIRE_ROUND_FLAG ? round : undefined) });
    expect(coverFireSpent(actor(3), 3)).toBe(true);
    expect(coverFireSpent(actor(2), 3)).toBe(false);
    expect(coverFireSpent(actor(undefined), 3)).toBe(false);
    expect(coverFireSpent({}, 3)).toBe(false);
  });
});

// pf2e 8.7.2 calculateRemainingDuration (read from the live /systems/pf2e/pf2e.mjs): with worldTime W, an effect
// started at S with D rounds expires when S + D*6 - W <= 0, and at exactly 0 a `turn-end` effect expires once the
// current combatant's initiative has dropped below start.initiative.
function expired(effect, { worldTime, currentInitiative }) {
  const { start, duration } = effect.system;
  const c = start.value + duration.value * 6 - worldTime;
  if (c < 0) return true;
  if (c > 0) return false;
  return currentInitiative < start.initiative;
}

describe("the ranged penalty's lifetime: until the end of the TARGET's next turn", () => {
  it("a target acting later this round (initiative 10 vs the Gunslinger's 15): through its own turn this round", () => {
    const e = rangedPenaltyEffectSource({ targetInitiative: 10, targetActsLaterThisRound: true, worldTime: 100 });
    expect(e.system.duration.value).toBe(0);
    expect(expired(e, { worldTime: 100, currentInitiative: 15 })).toBe(false); // still the Gunslinger's turn
    expect(expired(e, { worldTime: 100, currentInitiative: 10 })).toBe(false); // the target's own turn
    expect(expired(e, { worldTime: 100, currentInitiative: 5 })).toBe(true); // after it
  });
  it("a target that already acted this round (initiative 20 vs 15): through its turn next round", () => {
    const e = rangedPenaltyEffectSource({ targetInitiative: 20, targetActsLaterThisRound: false, worldTime: 100 });
    expect(e.system.duration.value).toBe(1);
    expect(expired(e, { worldTime: 100, currentInitiative: 15 })).toBe(false);
    expect(expired(e, { worldTime: 106, currentInitiative: 20 })).toBe(false); // the target's next turn
    expect(expired(e, { worldTime: 106, currentInitiative: 15 })).toBe(true); // after it
  });
  it("without a finite initiative no start is written", () => {
    expect(rangedPenaltyEffectSource({ targetInitiative: null }).system).not.toHaveProperty("start");
  });
});
