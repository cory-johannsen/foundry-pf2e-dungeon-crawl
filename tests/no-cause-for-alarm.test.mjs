import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import {
  NO_CAUSE_FOR_ALARM, IMMUNITY_SLUG, IMMUNITY_FLAG, isNoCauseForAlarm, frightenedAfter, degreeAgainstDc, frightenedValueOf, isImmune, buildImmunityEffect,
  applyImmunity, emanationTargets, applyNoCauseForAlarm, resolveNoCauseForAlarm,
} from "../scripts/no-cause-for-alarm.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2589 Task 1: the rules, the targets and the immunity. Fixtures start from the real pf2e 8.7.2 pack items (tests/fixtures/no-cause-for-alarm-real.json).
// Every branch runs against a plain shape (conditions an array of { slug, value }, items an array) and the live shape (actor.getCondition() returning the
// condition item, whose .value reads system.value.value; actor.items a Collection with itemTypes; saves.will.dc.value; a flags store on the item).
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const REAL = JSON.parse(readFileSync(new URL("./fixtures/no-cause-for-alarm-real.json", import.meta.url), "utf8"));
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

const feat = (text) => ({ id: "f1", name: "No Cause for Alarm", type: "feat", system: { ...structuredClone(REAL.feat.system), description: { value: text ?? REAL.feat.system.description.value } } });
const conditionItem = (value) => {
  const system = structuredClone(REAL.frightened.system);
  system.value.value = value;
  return { id: `fr${value}`, name: "Frightened", type: "condition", slug: "frightened", system: { ...system, slug: "frightened" }, value };
};
const immunityEffect = () => ({ id: "imm", name: "Effect: No Cause for Alarm Immunity", type: "effect", system: { slug: IMMUNITY_SLUG }, flags: { [MODULE]: { [IMMUNITY_FLAG]: true } } });

/** A creature in both shapes. `frightened` 0 means none. */
function actorOf(id, live, { frightened = 0, immune = false, will = 20 } = {}) {
  const effects = immune ? [immunityEffect()] : [];
  const cond = frightened ? conditionItem(frightened) : null;
  const base = {
    id, name: id, type: "npc", createEmbeddedDocuments: vi.fn(async (_t, docs) => docs), decreaseCondition: vi.fn(async () => {}),
  };
  if (!live) return { ...base, conditions: cond ? [{ slug: "frightened", value: frightened }] : [], items: effects, saves: { will: { dc: { value: will } } } };
  const items = [...effects, ...(cond ? [cond] : [])];
  return {
    ...base, items: collection(items), itemTypes: { effect: effects, condition: cond ? [cond] : [], feat: [] },
    conditions: { bySlug: (s) => (s === "frightened" && cond ? [cond] : []) }, getCondition: (s) => (s === "frightened" ? cond : null),
    saves: { will: { dc: { value: will } } },
  };
}
const combatantOf = (id, gx, gy, actor, { hostile = false, defeated = false, w = 1 } = {}) => ({
  id, name: id, isDefeated: defeated, actor, token: { x: gx * G, y: gy * G, width: w, height: w, disposition: hostile ? -1 : 1 }, tokenId: `t-${id}`, hostile,
});
const combatOf = (members) => ({ id: "c1", scene: { id: "s", grid: { size: G, distance: 5 } }, combatants: members });

describe("the pinned feat", () => {
  it("recomputes the planned description hash from the real pack text", () => {
    expect(descriptionHash(REAL.feat.system.description.value)).toBe("0d82cf4254354f");
    expect(NO_CAUSE_FOR_ALARM).toMatchObject({ name: "No Cause for Alarm", slug: "no-cause-for-alarm", descriptionHash: "0d82cf4254354f" });
  });
  it("accepts the real text and rejects a one-word change, another name or no item", () => {
    expect(isNoCauseForAlarm(feat())).toBe(true);
    expect(isNoCauseForAlarm(feat(REAL.feat.system.description.value.replace("1 hour", "2 hours")))).toBe(false);
    expect(isNoCauseForAlarm({ ...feat(), name: "No Cause" })).toBe(false);
    expect(isNoCauseForAlarm(null)).toBe(false);
  });
});

describe("frightenedAfter", () => {
  it("a critical success lowers by 2, a success by 1, a failure or critical failure nothing, never below 0", () => {
    for (const [value, crit, ok] of [[1, 0, 0], [2, 0, 1], [3, 1, 2], [4, 2, 3]]) {
      expect(frightenedAfter(value, "criticalSuccess")).toBe(crit);
      expect(frightenedAfter(value, "success")).toBe(ok);
      expect(frightenedAfter(value, "failure")).toBe(value);
      expect(frightenedAfter(value, "criticalFailure")).toBe(value);
    }
    expect(frightenedAfter(0, "criticalSuccess")).toBe(0);
  });
});

describe("degreeAgainstDc", () => {
  it("is PF2e's four degrees by 10, with a natural 20 or 1 shifting one step", () => {
    expect(degreeAgainstDc(30, 20)).toBe("criticalSuccess");
    expect(degreeAgainstDc(20, 20)).toBe("success");
    expect(degreeAgainstDc(19, 20)).toBe("failure");
    expect(degreeAgainstDc(10, 20)).toBe("criticalFailure");
    expect(degreeAgainstDc(19, 20, 20)).toBe("success");
    expect(degreeAgainstDc(21, 20, 1)).toBe("failure");
    expect(degreeAgainstDc(25, 20, null)).toBe("success");
  });
});

describe.each([["plain", false], ["live", true]])("frightenedValueOf and isImmune (%s shapes)", (_n, live) => {
  it("reads the Frightened value, 0 when none", () => {
    expect(frightenedValueOf(actorOf("a", live, { frightened: 2 }))).toBe(2);
    expect(frightenedValueOf(actorOf("a", live, { frightened: 0 }))).toBe(0);
    expect(frightenedValueOf(null)).toBe(0);
  });
  it("is immune only with the flagged immunity effect", () => {
    expect(isImmune(actorOf("a", live, { immune: true }))).toBe(true);
    expect(isImmune(actorOf("a", live, { immune: false }))).toBe(false);
    expect(isImmune(null)).toBe(false);
  });
});

describe("buildImmunityEffect", () => {
  it("is a one-hour effect with no rule elements and the module's flag, shaped like the pack's immunity effects", () => {
    const e = buildImmunityEffect();
    expect(e).toMatchObject({ type: "effect", name: "Effect: No Cause for Alarm Immunity" });
    expect(e.system).toMatchObject({ slug: "effect-no-cause-for-alarm-immunity", rules: [], duration: { unit: "hours", value: 1, expiry: "turn-start", sustained: false } });
    expect(Object.keys(e.system).sort()).toEqual(expect.arrayContaining(["description", "duration", "level", "rules", "start", "tokenIcon", "slug"].sort()));
    expect(e.system.start).toEqual(REAL.effect.system.start);
    expect(e.system.tokenIcon).toEqual(REAL.effect.system.tokenIcon);
    expect(e.flags[MODULE][IMMUNITY_FLAG]).toBe(true);
    expect(e._id).toBeUndefined();
  });
});

describe.each([["plain", false], ["live", true]])("applyImmunity (%s shapes)", (_n, live) => {
  it("puts the effect on the creature once and skips one that already has it", async () => {
    const a = actorOf("a", live);
    expect(await applyImmunity(a)).toEqual({ applied: true });
    expect(a.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(a.createEmbeddedDocuments.mock.calls[0][0]).toBe("Item");
    const imm = actorOf("b", live, { immune: true });
    expect(await applyImmunity(imm)).toEqual({ applied: false, reason: "already-immune" });
    expect(imm.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("never throws", async () => {
    const a = actorOf("a", live);
    a.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyImmunity(a)).toEqual({ applied: false, reason: "error" });
  });
});

describe.each([["plain", false], ["live", true]])("emanationTargets (%s shapes)", (_n, live) => {
  const me = (gx = 5, gy = 5) => combatantOf("me", gx, gy, actorOf("me", live, { frightened: 3 }));
  const ids = (list) => list.map((c) => c.id).sort();
  it("includes a Frightened ally and enemy at 10 ft, excludes 15 ft, not Frightened, immune, defeated and the actor", () => {
    const self = me();
    const members = [
      self,
      combatantOf("ally10", 7, 5, actorOf("ally10", live, { frightened: 1 })),
      combatantOf("foe10", 5, 3, actorOf("foe10", live, { frightened: 2 }), { hostile: true }),
      combatantOf("far15", 8, 5, actorOf("far15", live, { frightened: 1 })),
      combatantOf("calm", 6, 5, actorOf("calm", live)),
      combatantOf("immune", 6, 6, actorOf("immune", live, { frightened: 1, immune: true })),
      combatantOf("dead", 4, 5, actorOf("dead", live, { frightened: 1 }), { defeated: true }),
      combatantOf("adj", 6, 4, actorOf("adj", live, { frightened: 1 })),
    ];
    expect(ids(emanationTargets(combatOf(members), self))).toEqual(["adj", "ally10", "foe10"]);
  });
  it("measures with the PF2e diagonal rule: (2,2) is 15 ft, (2,1) is 10 ft", () => {
    const self = me();
    const members = [self, combatantOf("d22", 7, 7, actorOf("d22", live, { frightened: 1 })), combatantOf("d21", 7, 6, actorOf("d21", live, { frightened: 1 }))];
    expect(ids(emanationTargets(combatOf(members), self))).toEqual(["d21"]);
  });
  it("counts from the edge of a larger target's space (a 2x2 at x=2 reaches x=3, 10 ft off; a 1x1 there would be 15 ft)", () => {
    const self = me();
    const big = combatantOf("big", 2, 5, actorOf("big", live, { frightened: 1 }), { w: 2 });
    expect(ids(emanationTargets(combatOf([self, big]), self))).toEqual(["big"]);
    const bigFar = combatantOf("bigFar", 1, 5, actorOf("bigFar", live, { frightened: 1 }), { w: 2 });
    expect(ids(emanationTargets(combatOf([self, bigFar]), self))).toEqual([]);
  });
});

describe.each([["plain", false], ["live", true]])("applyNoCauseForAlarm (%s shapes)", (_n, live) => {
  const setup = () => {
    const self = combatantOf("me", 5, 5, actorOf("me", live, { frightened: 3, will: 15 }));
    const hi = combatantOf("hi", 6, 5, actorOf("hi", live, { frightened: 2, will: 10 }));
    const lo = combatantOf("lo", 4, 5, actorOf("lo", live, { frightened: 2, will: 30 }), { hostile: true });
    const combat = combatOf([self, hi, lo]);
    return { self, hi, lo, combat };
  };
  const deps = (post = vi.fn()) => ({ post });
  it("judges one total against each Will DC: critical success removes frightened 2, a failure changes nothing, both get the immunity once", async () => {
    const { self, hi, lo, combat } = setup();
    const post = vi.fn();
    const res = await applyNoCauseForAlarm(combat, self, { total: 22, natural: 11 }, deps(post));
    expect(res.results.map((r) => [r.targetId, r.dc, r.degree, r.from, r.to])).toEqual([["hi", 10, "criticalSuccess", 2, 0], ["lo", 30, "failure", 2, 2]].sort((a, b) => a[0].localeCompare(b[0])));
    expect(hi.actor.decreaseCondition).toHaveBeenCalledWith("frightened", { forceRemove: true });
    expect(hi.actor.decreaseCondition).toHaveBeenCalledTimes(1);
    expect(lo.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(hi.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(lo.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(self.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(self.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
    const html = post.mock.calls[0][0];
    expect(html).toContain("22");
    expect(html).toContain("DC 10");
    expect(html).toContain("DC 30");
  });
  it("a success lowers by 1 (one decrease, no forced removal) and frightened 3 under a critical success goes to 1", async () => {
    const self = combatantOf("me", 5, 5, actorOf("me", live));
    const a = combatantOf("a", 6, 5, actorOf("a", live, { frightened: 3, will: 15 }));
    const b = combatantOf("b", 4, 5, actorOf("b", live, { frightened: 3, will: 8 }));
    await applyNoCauseForAlarm(combatOf([self, a, b]), self, { total: 18, natural: 8 }, deps());
    expect(a.actor.decreaseCondition.mock.calls).toEqual([["frightened"]]);
    expect(b.actor.decreaseCondition.mock.calls).toEqual([["frightened"], ["frightened"]]);
  });
  it("a natural 20 lifts a failure to a success and a natural 1 drops a success to a failure", async () => {
    const self = combatantOf("me", 5, 5, actorOf("me", live));
    const a = combatantOf("a", 6, 5, actorOf("a", live, { frightened: 2, will: 20 }));
    const r20 = await applyNoCauseForAlarm(combatOf([self, a]), self, { total: 18, natural: 20 }, deps());
    expect(r20.results[0]).toMatchObject({ degree: "success", from: 2, to: 1 });
    const b = combatantOf("b", 6, 5, actorOf("b", live, { frightened: 2, will: 20 }));
    const r1 = await applyNoCauseForAlarm(combatOf([self, b]), self, { total: 21, natural: 1 }, deps());
    expect(r1.results[0]).toMatchObject({ degree: "failure", from: 2, to: 2 });
  });
  it("a second use skips creatures already immune: nothing compared, nothing changed", async () => {
    const { self, hi, lo, combat } = setup();
    hi.actor.items = live ? collection([immunityEffect()]) : [immunityEffect()];
    if (live) hi.actor.itemTypes.effect = [immunityEffect()];
    lo.actor.items = live ? collection([immunityEffect()]) : [immunityEffect()];
    if (live) lo.actor.itemTypes.effect = [immunityEffect()];
    const post = vi.fn();
    const res = await applyNoCauseForAlarm(combat, self, { total: 40, natural: 15 }, deps(post));
    expect(res.results).toEqual([]);
    expect(hi.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it("skips a target whose Will DC is unreadable (not compared, no immunity)", async () => {
    const self = combatantOf("me", 5, 5, actorOf("me", live));
    const a = combatantOf("a", 6, 5, actorOf("a", live, { frightened: 1 }));
    a.actor.saves = {};
    const res = await applyNoCauseForAlarm(combatOf([self, a]), self, { total: 40, natural: 15 }, deps());
    expect(res.results).toEqual([]);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe.each([["plain", false], ["live", true]])("resolveNoCauseForAlarm (%s shapes)", (_n, live) => {
  it("rolls Diplomacy once and applies it to every target", async () => {
    const self = combatantOf("me", 5, 5, actorOf("me", live));
    const a = combatantOf("a", 6, 5, actorOf("a", live, { frightened: 1, will: 10 }));
    const b = combatantOf("b", 4, 5, actorOf("b", live, { frightened: 1, will: 10 }));
    const rollTotal = vi.fn(async () => ({ total: 25, natural: 12 }));
    const res = await resolveNoCauseForAlarm(combatOf([self, a, b]), self, { rollTotal, post: vi.fn() });
    expect(rollTotal).toHaveBeenCalledTimes(1);
    expect(rollTotal).toHaveBeenCalledWith(self.actor, "diplomacy");
    expect(res.total).toBe(25);
    expect(res.results).toHaveLength(2);
  });
  it("does not roll with no target, and changes nothing when the roll cannot be made", async () => {
    const self = combatantOf("me", 5, 5, actorOf("me", live));
    const calm = combatantOf("c", 6, 5, actorOf("c", live));
    const rollTotal = vi.fn(async () => ({ total: 25, natural: 12 }));
    expect((await resolveNoCauseForAlarm(combatOf([self, calm]), self, { rollTotal, post: vi.fn() })).results).toEqual([]);
    expect(rollTotal).not.toHaveBeenCalled();
    const a = combatantOf("a", 6, 5, actorOf("a", live, { frightened: 1 }));
    const res = await resolveNoCauseForAlarm(combatOf([self, a]), self, { rollTotal: vi.fn(async () => null), post: vi.fn() });
    expect(res.results).toEqual([]);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
