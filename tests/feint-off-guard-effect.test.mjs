import { describe, it, expect, vi } from "vitest";
import { buildFeintOffGuardEffect, feintOffGuardSpec, applyFeintOffGuard, endFeintOffGuard, FEINT_OFF_GUARD_PREDICATE } from "../scripts/feint-off-guard-effect.mjs";

// #1860: Feint's Off-Guard as a timed, origin-tied effect on the bearer's AC.
const scout = { uuid: "Actor.scout", name: "Scout" };
const foe = { uuid: "Actor.foe", name: "Foe" };

describe("FEINT_OFF_GUARD_PREDICATE", () => {
  it("is the verified pf2e 8.7.2 predicate: the attacker is the effect's origin and the attack is melee", () => {
    expect(FEINT_OFF_GUARD_PREDICATE).toEqual(["origin:signature:{item|origin.signature}", "item:melee"]);
  });
});

describe("buildFeintOffGuardEffect", () => {
  const rulesOf = (e) => e.system.rules;
  it("nextMeleeOrTurnEnd on the target: ends at the end of the current turn, origin is the Scout", () => {
    const e = buildFeintOffGuardEffect({ spec: { on: "target", until: "nextMeleeOrTurnEnd" }, originActor: scout, targetActor: foe, sourceName: "Scout's Charge", level: 5 });
    expect(e).toMatchObject({ type: "effect", name: "Effect: Feint (off-guard)" });
    expect(e.system.slug).toBe("effect-feint-off-guard");
    expect(e.system.duration).toEqual({ value: 0, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(rulesOf(e)).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: -2, slug: "feint-off-guard", predicate: FEINT_OFF_GUARD_PREDICATE }]);
    expect(e.system.context.origin.actor).toBe("Actor.scout");
    expect(e.system.context.target.actor).toBe("Actor.foe");
    expect(e.system.level.value).toBe(5);
    expect(e.flags["pf2e-dungeon-crawl"]).toMatchObject({ feintOffGuard: true, until: "nextMeleeOrTurnEnd" });
  });
  it("actorNextTurnEnd on the target: lasts through the Scout's next turn", () => {
    const e = buildFeintOffGuardEffect({ spec: { on: "target", until: "actorNextTurnEnd" }, originActor: scout, targetActor: foe, sourceName: "x", level: 1 });
    expect(e.system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(e.system.context.origin.actor).toBe("Actor.scout");
  });
  it("on the actor (critical failure): the target's melee attacks benefit, so the target is the origin", () => {
    const e = buildFeintOffGuardEffect({ spec: { on: "actor", until: "actorNextTurnEnd" }, originActor: scout, targetActor: foe, sourceName: "x", level: 1 });
    expect(e.system.context.origin.actor).toBe("Actor.foe");
    expect(e.system.context.target.actor).toBe("Actor.scout");
    expect(rulesOf(e)).toHaveLength(1);
  });
  it("clamps a bad level to a non-negative integer", () => {
    const mk = (level) => buildFeintOffGuardEffect({ spec: { on: "target", until: "actorNextTurnEnd" }, originActor: scout, targetActor: foe, sourceName: "x", level }).system.level.value;
    expect(mk(undefined)).toBe(0);
    expect(mk(-3)).toBe(0);
    expect(mk(4.7)).toBe(4);
  });
});

describe("feintOffGuardSpec", () => {
  const block = { criticalSuccess: { on: "target", until: "actorNextTurnEnd" }, success: { on: "target", until: "nextMeleeOrTurnEnd" }, criticalFailure: { on: "actor", until: "actorNextTurnEnd" } };
  it("picks the spec by degree; failure has none", () => {
    expect(feintOffGuardSpec(block, "success").until).toBe("nextMeleeOrTurnEnd");
    expect(feintOffGuardSpec(block, "criticalSuccess").until).toBe("actorNextTurnEnd");
    expect(feintOffGuardSpec(block, "criticalFailure").on).toBe("actor");
    expect(feintOffGuardSpec(block, "failure")).toBeNull();
  });
});

function actorStub(uuid, { immune = false, createFails = false } = {}) {
  const a = { uuid, level: 3, items: [], isImmuneTo: vi.fn(() => immune) };
  a.createEmbeddedDocuments = vi.fn(async (_t, docs) => {
    if (createFails) throw new Error("boom");
    for (const d of docs) a.items.push({ ...d, id: `i${a.items.length}`, delete: vi.fn() });
    return docs;
  });
  a.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    a.items = a.items.filter((i) => !ids.includes(i.id));
  });
  return a;
}
const block = { criticalSuccess: { on: "target", until: "actorNextTurnEnd" }, success: { on: "target", until: "nextMeleeOrTurnEnd" }, criticalFailure: { on: "actor", until: "actorNextTurnEnd" } };

describe("applyFeintOffGuard", () => {
  it("success: one effect on the target", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe");
    const r = await applyFeintOffGuard({ offGuardAgainst: block, outcome: "success", actor: s, target: t, sourceName: "Scout's Charge" });
    expect(t.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(t.items[0].flags["pf2e-dungeon-crawl"].until).toBe("nextMeleeOrTurnEnd");
    expect(r.text).toMatch(/off-guard/);
  });
  it("critical success: actorNextTurnEnd on the target", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe");
    await applyFeintOffGuard({ offGuardAgainst: block, outcome: "criticalSuccess", actor: s, target: t, sourceName: "x" });
    expect(t.items[0].flags["pf2e-dungeon-crawl"].until).toBe("actorNextTurnEnd");
  });
  it("critical failure: the effect is on the Scout, origin the target, text mentions the backfire", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe");
    const r = await applyFeintOffGuard({ offGuardAgainst: block, outcome: "criticalFailure", actor: s, target: t, sourceName: "x" });
    expect(s.items).toHaveLength(1);
    expect(t.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.items[0].system.context.origin.actor).toBe("Actor.foe");
    expect(r.text).toMatch(/backfire/i);
  });
  it("failure creates nothing", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe");
    const r = await applyFeintOffGuard({ offGuardAgainst: block, outcome: "failure", actor: s, target: t, sourceName: "x" });
    expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(t.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(r.text).toBe("");
  });
  it("an immune target gets none and reports immune", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe", { immune: true });
    const r = await applyFeintOffGuard({ offGuardAgainst: block, outcome: "success", actor: s, target: t, sourceName: "x" });
    expect(t.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(t.isImmuneTo).toHaveBeenCalledWith("off-guard");
    expect(r.text).toBe("immune");
  });
  it("creation throwing is caught and reported, never thrown", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe", { createFails: true });
    const r = await applyFeintOffGuard({ offGuardAgainst: block, outcome: "success", actor: s, target: t, sourceName: "x" });
    expect(r.text).toMatch(/could not apply/);
  });
});

describe("endFeintOffGuard", () => {
  it("removes only the Scout's nextMeleeOrTurnEnd effect from the target; a critical-success one stays", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe");
    await applyFeintOffGuard({ offGuardAgainst: block, outcome: "success", actor: s, target: t, sourceName: "x" });
    await applyFeintOffGuard({ offGuardAgainst: block, outcome: "criticalSuccess", actor: s, target: t, sourceName: "x" });
    expect(t.items).toHaveLength(2);
    await endFeintOffGuard(t, s);
    expect(t.items.map((i) => i.flags["pf2e-dungeon-crawl"].until)).toEqual(["actorNextTurnEnd"]);
    await endFeintOffGuard(t, s); // second Strike finds none
    expect(t.items).toHaveLength(1);
  });
  it("ignores another Scout's effect and a missing actor, never throws", async () => {
    const s = actorStub("Actor.scout"), other = actorStub("Actor.other"), t = actorStub("Actor.foe");
    await applyFeintOffGuard({ offGuardAgainst: block, outcome: "success", actor: other, target: t, sourceName: "x" });
    await endFeintOffGuard(t, s);
    expect(t.items).toHaveLength(1);
    await expect(endFeintOffGuard(null, s)).resolves.toBeUndefined();
  });
});
