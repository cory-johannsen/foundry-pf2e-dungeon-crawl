import { describe, it, expect, vi } from "vitest";
import { buildFeintOffGuardEffect, feintOffGuardSpec, applyFeintOffGuard, endFeintOffGuard, FEINT_OFF_GUARD_PREDICATE, FEINT_OFF_GUARD_ANY_PREDICATE } from "../scripts/feint-off-guard-effect.mjs";

// #1860: Feint's Off-Guard as a timed, origin-tied effect on the bearer's AC.
//
// #1877 gate (read-only query of the live Foundry 14.371 / pf2e 8.7.2 world, 2026-12-12):
// WeaponPF2e#getRollOptions("item") on a Flintlock Pistol returns ["item:range-increment:40", "item:ranged"],
// on a Longsword ["item:category:martial", "item:melee"], on a Dagger ["item:melee"]. So a ranged weapon Strike
// carries exactly `item:ranged` (and no `item:melee`), and Pistol Twirl's widened predicate is
// `{ or: ["item:melee", "item:ranged"] }` next to the unchanged origin signature clause.
const scout = { uuid: "Actor.scout", name: "Scout" };
const foe = { uuid: "Actor.foe", name: "Foe" };

describe("FEINT_OFF_GUARD_PREDICATE", () => {
  it("is the verified pf2e 8.7.2 predicate: the attacker is the effect's origin and the attack is melee", () => {
    expect(FEINT_OFF_GUARD_PREDICATE).toEqual(["origin:signature:{item|origin.signature}", "item:melee"]);
  });
});

describe("FEINT_OFF_GUARD_ANY_PREDICATE (#1877)", () => {
  it("is the origin signature plus melee OR ranged, and the melee-only predicate is untouched", () => {
    expect(FEINT_OFF_GUARD_ANY_PREDICATE).toEqual(["origin:signature:{item|origin.signature}", { or: ["item:melee", "item:ranged"] }]);
    expect(FEINT_OFF_GUARD_PREDICATE).toEqual(["origin:signature:{item|origin.signature}", "item:melee"]);
  });
});

describe("buildFeintOffGuardEffect", () => {
  const rulesOf = (e) => e.system.rules;
  it("#1877: without `attacks` the output is byte-for-byte today's (golden)", () => {
    const e = buildFeintOffGuardEffect({ spec: { on: "target", until: "nextMeleeOrTurnEnd" }, originActor: scout, targetActor: foe, sourceName: "Scout's Charge", level: 5 });
    expect(e).toEqual({
      name: "Effect: Feint (off-guard)",
      type: "effect",
      img: "icons/svg/aura.svg",
      system: {
        slug: "effect-feint-off-guard",
        description: { value: "<p>Off-guard (-2 circumstance to AC) against the Feinting creature's melee attacks (Scout's Charge).</p>" },
        duration: { value: 0, unit: "rounds", expiry: "turn-end", sustained: false },
        level: { value: 5 },
        rules: [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: -2, slug: "feint-off-guard", predicate: ["origin:signature:{item|origin.signature}", "item:melee"] }],
        tokenIcon: { show: true },
        traits: { value: [] },
        context: {
          origin: { actor: "Actor.scout", token: null, item: null, spellcasting: null, rollOptions: [] },
          target: { actor: "Actor.foe", token: null },
          roll: null,
        },
      },
      flags: { "pf2e-dungeon-crawl": { feintOffGuard: true, until: "nextMeleeOrTurnEnd", originActorUuid: "Actor.scout", endsWithCombat: true } }, // #2905: rounds + turn-end ends with the combat
    });
  });
  it("#1877: attacks \"any\" gives the widened predicate, melee-and-ranged wording and the flag", () => {
    const e = buildFeintOffGuardEffect({ spec: { on: "target", until: "actorNextTurnEnd", attacks: "any" }, originActor: scout, targetActor: foe, sourceName: "Pistol Twirl", level: 2 });
    expect(rulesOf(e)[0].predicate).toEqual(FEINT_OFF_GUARD_ANY_PREDICATE);
    expect(e.system.description.value).toContain("melee and ranged attacks");
    expect(e.system.description.value).not.toContain("melee attacks (");
    expect(e.flags["pf2e-dungeon-crawl"].attacks).toBe("any");
  });
  it("#1877: attacks \"melee\" is the same as no attacks field, and sets no flag", () => {
    const plain = buildFeintOffGuardEffect({ spec: { on: "target", until: "actorNextTurnEnd" }, originActor: scout, targetActor: foe, sourceName: "x", level: 1 });
    const melee = buildFeintOffGuardEffect({ spec: { on: "target", until: "actorNextTurnEnd", attacks: "melee" }, originActor: scout, targetActor: foe, sourceName: "x", level: 1 });
    expect(melee).toEqual(plain);
    expect(plain.flags["pf2e-dungeon-crawl"]).not.toHaveProperty("attacks");
  });
  it("#1877: nextAttackOrTurnEnd gives duration 0; the critical degrees keep 1", () => {
    const mk = (until) => buildFeintOffGuardEffect({ spec: { on: "target", until, attacks: "any" }, originActor: scout, targetActor: foe, sourceName: "x", level: 1 }).system.duration.value;
    expect(mk("nextAttackOrTurnEnd")).toBe(0);
    expect(mk("actorNextTurnEnd")).toBe(1);
  });
  it("#1877: on the actor (critical failure) with attacks \"any\": the target's melee and ranged attacks benefit", () => {
    const e = buildFeintOffGuardEffect({ spec: { on: "actor", until: "actorNextTurnEnd", attacks: "any" }, originActor: scout, targetActor: foe, sourceName: "x", level: 1 });
    expect(e.system.context.origin.actor).toBe("Actor.foe");
    expect(rulesOf(e)[0].predicate).toEqual(FEINT_OFF_GUARD_ANY_PREDICATE);
    expect(e.system.description.value).toContain("melee and ranged attacks");
  });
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
  it("#1877: removes a nextAttackOrTurnEnd effect of that origin; another origin's and an actorNextTurnEnd one stay", async () => {
    const s = actorStub("Actor.scout"), other = actorStub("Actor.other"), t = actorStub("Actor.foe");
    const any = { criticalSuccess: { on: "target", until: "actorNextTurnEnd", attacks: "any" }, success: { on: "target", until: "nextAttackOrTurnEnd", attacks: "any" } };
    await applyFeintOffGuard({ offGuardAgainst: any, outcome: "success", actor: s, target: t, sourceName: "x" });
    await applyFeintOffGuard({ offGuardAgainst: any, outcome: "success", actor: other, target: t, sourceName: "x" });
    await applyFeintOffGuard({ offGuardAgainst: any, outcome: "criticalSuccess", actor: s, target: t, sourceName: "x" });
    expect(t.items).toHaveLength(3);
    await endFeintOffGuard(t, s);
    expect(t.items.map((i) => [i.flags["pf2e-dungeon-crawl"].originActorUuid, i.flags["pf2e-dungeon-crawl"].until])).toEqual([
      ["Actor.other", "nextAttackOrTurnEnd"],
      ["Actor.scout", "actorNextTurnEnd"],
    ]);
  });
  it("#1877: the success text for attacks \"any\" names melee and ranged attacks, \"melee or ranged\" for the single next attack", async () => {
    const s = actorStub("Actor.scout"), t = actorStub("Actor.foe");
    const any = { success: { on: "target", until: "nextAttackOrTurnEnd", attacks: "any" }, criticalFailure: { on: "actor", until: "actorNextTurnEnd", attacks: "any" } };
    expect((await applyFeintOffGuard({ offGuardAgainst: any, outcome: "success", actor: s, target: t, sourceName: "x" })).text).toMatch(/melee or ranged/);
    expect((await applyFeintOffGuard({ offGuardAgainst: any, outcome: "criticalFailure", actor: s, target: t, sourceName: "x" })).text).toMatch(/backfire.*melee and ranged/);
  });
  it("ignores another Scout's effect and a missing actor, never throws", async () => {
    const s = actorStub("Actor.scout"), other = actorStub("Actor.other"), t = actorStub("Actor.foe");
    await applyFeintOffGuard({ offGuardAgainst: block, outcome: "success", actor: other, target: t, sourceName: "x" });
    await endFeintOffGuard(t, s);
    expect(t.items).toHaveLength(1);
    await expect(endFeintOffGuard(null, s)).resolves.toBeUndefined();
  });
});
