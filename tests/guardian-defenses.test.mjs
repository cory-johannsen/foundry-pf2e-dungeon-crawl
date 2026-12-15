import { describe, it, expect } from "vitest";
import {
  EFFECT_SLUG, DEFENSE_FLAG, STATS, statisticOf, counted, hostValueWithout, defenseDeltas, rulesOf, buildDefenseEffect,
} from "../scripts/guardian-defenses.mjs";
import { makeStatActor, makePlainActor, modifier, makeItem, computeModifiers, acStatistic } from "./helpers/pf2e-statistics.mjs";
import { havePack, GUARDIAN_NAMES, packGuardian } from "./helpers/guardian-pack.mjs";

// #2360: "Attacks that target the guardian target the host instead, but use the higher AC or saving throw values between the
// guardian and the host." The host carries one module-managed UNTYPED modifier per statistic equal to
// max(0, guardianValue - hostValueWithoutThisEffect), the host value counting every other bonus and penalty, so the host's
// value is exactly max(guardian, host). Plan changed to meet RAW exactly (dispatcher ruling).
//
// Fixtures: `makeStatActor` is a prepared actor whose statistics REALLY compute value/mod from modifiers with pf2e 8.7.2's
// stacking rules (tests/helpers/pf2e-statistics.mjs); `makePlainActor` is the compendium/source shape (no prepared statistic).

const withEffect = (actor, deltas, guardianId = "g") => {
  const effect = buildDefenseEffect({ guardian: { name: guardianId, tokenId: `t-${guardianId}`, actor: { id: guardianId } }, host: { name: actor.name, actor }, deltas });
  if (effect) actor.items.set("fx1", makeItem(actor, { ...effect, _id: "fx1" }));
  return effect;
};
const total = (host, key) => (key === "ac" ? host.armorClass.value : host.saves[key].mod);

describe("the stand-in follows pf2e's stacking rules (what the rest of the file relies on)", () => {
  it("untyped always stacks; a circumstance bonus counts only when it is the highest circumstance bonus", () => {
    const m = (slug, v, type) => modifier({ slug, modifier: v, type });
    expect(computeModifiers([m("a", 2, "circumstance"), m("b", 3, "circumstance")]).total).toBe(3);
    expect(computeModifiers([m("a", 2, "circumstance"), m("b", 3, "untyped")]).total).toBe(5);
    expect(computeModifiers([m("a", -1, "circumstance"), m("b", -3, "circumstance"), m("c", -2, "untyped")]).total).toBe(-5);
    expect(acStatistic([m("base", 10, "untyped"), m("cover", 2, "circumstance")]).value).toBe(22);
  });
});

describe("statisticOf: the live statistic shapes and the plain source shape", () => {
  it("reads AC from armorClass and a save from saves.<s>.mod with the check modifiers", () => {
    const a = makeStatActor({ id: "a", ac: 25, saves: { fortitude: 8, reflex: 11, will: 6 }, mods: { reflex: [modifier({ slug: "dodge", modifier: 2, type: "circumstance" })] } });
    expect(statisticOf(a, "ac")).toMatchObject({ value: 25 });
    expect(statisticOf(a, "reflex").value).toBe(13);
    expect(statisticOf(a, "reflex").modifiers.map((m) => m.slug)).toEqual(["base", "dodge"]);
  });
  it("reads a plain actor from system.attributes.ac.value and system.saves.<s>.value with no modifiers", () => {
    const p = makePlainActor({ id: "p", ac: 19, saves: { fortitude: 8, reflex: 11, will: 6 } });
    expect(statisticOf(p, "ac")).toEqual({ value: 19, modifiers: [] });
    expect(statisticOf(p, "will")).toEqual({ value: 6, modifiers: [] });
  });
  it("is null for an actor with no readable statistic", () => {
    expect(statisticOf({ id: "x" }, "ac")).toBeNull();
    expect(statisticOf(null, "ac")).toBeNull();
  });
});

describe("counted / hostValueWithout: the module's own modifier is left out, everything else stays", () => {
  const stat = (own) => ({ value: 25, modifiers: [{ slug: "base", modifier: 15, type: "untyped", enabled: true, ignored: false }, { slug: EFFECT_SLUG, modifier: 5, type: "untyped", enabled: own.enabled, ignored: own.ignored }] });
  it("an enabled own modifier is subtracted (value 25 with +5 counted gives 20)", () => {
    expect(counted(stat({ enabled: true, ignored: false }))).toBe(5);
    expect(hostValueWithout(stat({ enabled: true, ignored: false }))).toBe(20);
  });
  it("an ignored or disabled own modifier is not subtracted (it contributes 0)", () => {
    expect(hostValueWithout(stat({ enabled: false, ignored: true }))).toBe(25);
    expect(hostValueWithout(stat({ enabled: true, ignored: true }))).toBe(25);
  });
  it("other modifiers (cover) are never subtracted, whatever their type", () => {
    const s = { value: 22, modifiers: [{ slug: "cover", modifier: 2, type: "circumstance", enabled: true, ignored: false }] };
    expect(hostValueWithout(s)).toBe(22);
  });
  it("a missing statistic or one with no modifier list reads its value as is (plain shape)", () => {
    expect(hostValueWithout({ value: 19, modifiers: [] })).toBe(19);
    expect(hostValueWithout({ value: 19 })).toBe(19);
    expect(hostValueWithout(null)).toBeNull();
  });
});

describe("defenseDeltas: each statistic is max(0, guardian - host's full value without the module's modifier)", () => {
  it("guardian AC 25 over host AC 20 gives 5; equal or lower gives 0 (live and plain shapes)", () => {
    for (const mk of [makeStatActor, makePlainActor]) {
      expect(defenseDeltas(mk({ id: "g", ac: 25 }), mk({ id: "h", ac: 20 })).ac).toBe(5);
      expect(defenseDeltas(mk({ id: "g", ac: 20 }), mk({ id: "h", ac: 20 })).ac).toBe(0);
      expect(defenseDeltas(mk({ id: "g", ac: 18 }), mk({ id: "h", ac: 20 })).ac).toBe(0);
    }
  });
  it("each save is independent: fortitude higher, reflex lower, will equal", () => {
    for (const mk of [makeStatActor, makePlainActor]) {
      const d = defenseDeltas(mk({ id: "g", ac: 20, saves: { fortitude: 12, reflex: 5, will: 7 } }), mk({ id: "h", ac: 20, saves: { fortitude: 8, reflex: 9, will: 7 } }));
      expect(d).toEqual({ ac: 0, fortitude: 4, reflex: 0, will: 0 });
    }
  });
  it.each(STATS)("%s alone: only that statistic differs", (key) => {
    const base = { ac: 20, saves: { fortitude: 8, reflex: 8, will: 8 } };
    const higher = key === "ac" ? { ...base, ac: 24 } : { ...base, saves: { ...base.saves, [key]: 13 } };
    const d = defenseDeltas(makeStatActor({ id: "g", ...higher }), makeStatActor({ id: "h", ...base }));
    expect(d[key]).toBe(key === "ac" ? 4 : 5);
    expect(STATS.filter((k) => d[k] !== 0)).toEqual([key]);
  });
  it("the host with a circumstance bonus (cover +2): guardian 25 over host 20 + 2 is a delta of 3, and the host ends at EXACTLY 25 (not 23)", () => {
    const host = makeStatActor({ id: "h", ac: 20, mods: { ac: [modifier({ slug: "cover", modifier: 2, type: "circumstance" })] } });
    const guardian = makeStatActor({ id: "g", ac: 25 });
    expect(host.armorClass.value).toBe(22);
    const deltas = defenseDeltas(guardian, host);
    expect(deltas.ac).toBe(3);
    withEffect(host, deltas);
    expect(total(host, "ac")).toBe(25);
  });
  it("a raised shield (circumstance) on a save-less host and the delta untouched by the bonus ending: cover removed, delta recomputed, host again 25", () => {
    const cover = modifier({ slug: "cover", modifier: 2, type: "circumstance" });
    const host = makeStatActor({ id: "h", ac: 20, mods: { ac: [cover] } });
    const guardian = makeStatActor({ id: "g", ac: 25 });
    withEffect(host, defenseDeltas(guardian, host));
    expect(host.armorClass.value).toBe(25);
    host.mods.ac.length = 0; // the cover ends
    expect(host.armorClass.value).toBe(23); // the stale +3 now undershoots: 20 + 3
    const recomputed = defenseDeltas(guardian, host);
    expect(recomputed.ac).toBe(5);
    host.items.get("fx1").system.rules = rulesOf(recomputed);
    expect(host.armorClass.value).toBe(25);
  });
  it("a bigger circumstance bonus on the host than the guardian's lead leaves the host above the guardian (no negative modifier)", () => {
    const host = makeStatActor({ id: "h", ac: 20, mods: { ac: [modifier({ slug: "shield", modifier: 4, type: "circumstance" })] } });
    expect(defenseDeltas(makeStatActor({ id: "g", ac: 23 }), host).ac).toBe(0);
  });
  it("the guardian's value changing (a condition on the guardian) changes the delta", () => {
    const guardian = makeStatActor({ id: "g", ac: 25 });
    const host = makeStatActor({ id: "h", ac: 20 });
    expect(defenseDeltas(guardian, host).ac).toBe(5);
    guardian.mods.ac = [modifier({ slug: "frightened", modifier: -2, type: "status" })];
    expect(defenseDeltas(guardian, host).ac).toBe(3);
  });
  it("a host that already carries the effect gives the same deltas (no feedback, no growth)", () => {
    const host = makeStatActor({ id: "h", ac: 20, saves: { fortitude: 5, reflex: 5, will: 5 } });
    const guardian = makeStatActor({ id: "g", ac: 25, saves: { fortitude: 9, reflex: 4, will: 5 } });
    const first = defenseDeltas(guardian, host);
    withEffect(host, first);
    expect(defenseDeltas(guardian, host)).toEqual(first);
    expect(total(host, "ac")).toBe(25);
    expect(total(host, "fortitude")).toBe(9);
    expect(total(host, "reflex")).toBe(5);
  });
  it("a missing actor or statistic reads as no difference", () => {
    expect(defenseDeltas(null, makeStatActor({ id: "h" }))).toEqual({ ac: 0, fortitude: 0, reflex: 0, will: 0 });
    expect(defenseDeltas({ id: "g" }, makeStatActor({ id: "h" }))).toEqual({ ac: 0, fortitude: 0, reflex: 0, will: 0 });
  });
});

describe("rulesOf / buildDefenseEffect", () => {
  it("rulesOf omits zero deltas and orders ac, fortitude, reflex, will; each rule an UNTYPED FlatModifier with the module slug", () => {
    expect(rulesOf({ will: 2, ac: 5, fortitude: 0, reflex: 3 })).toEqual([
      { key: "FlatModifier", selector: "ac", type: "untyped", slug: EFFECT_SLUG, value: 5 },
      { key: "FlatModifier", selector: "reflex", type: "untyped", slug: EFFECT_SLUG, value: 3 },
      { key: "FlatModifier", selector: "will", type: "untyped", slug: EFFECT_SLUG, value: 2 },
    ]);
    expect(rulesOf({ ac: 0, fortitude: 0, reflex: 0, will: 0 })).toEqual([]);
  });
  it("buildDefenseEffect is null with no deltas; otherwise the effect with the guardian flag, slug and no duration", () => {
    const g = { name: "Chakanaj", tokenId: "t-g", actor: { id: "gA" } };
    expect(buildDefenseEffect({ guardian: g, host: { name: "Host" }, deltas: { ac: 0, fortitude: 0, reflex: 0, will: 0 } })).toBeNull();
    const fx = buildDefenseEffect({ guardian: g, host: { name: "Host" }, deltas: { ac: 5, fortitude: 0, reflex: 0, will: 0 } });
    expect(fx).toMatchObject({
      type: "effect", name: "Effect: Guardian Defenses (Chakanaj)",
      system: { slug: EFFECT_SLUG, duration: { value: -1, unit: "unlimited" }, rules: [{ key: "FlatModifier", selector: "ac", type: "untyped", value: 5 }] },
      flags: { "pf2e-dungeon-crawl": { [DEFENSE_FLAG]: { guardianActorId: "gA", guardianTokenId: "t-g" } } },
    });
  });
});

describe.skipIf(!havePack)("the three real guardians (pf2e 8.7.2 pack data)", () => {
  it.each(GUARDIAN_NAMES)("%s: the Bond text is the RAW this effect implements", (name) => {
    const g = packGuardian(name);
    expect(g.text).toMatch(/use the higher AC or saving throw values between the .+ and the (host|ward)/);
    expect(g.text).toMatch(/Area effects apply to both/);
  });
  it.each(GUARDIAN_NAMES)("%s over a weaker host takes AC and every save to its own value; the host's AC and saves otherwise win", (name) => {
    const g = packGuardian(name);
    const guardian = makeStatActor({ id: "g", name, ac: g.ac, saves: g.saves, hp: g.hp });
    const host = makeStatActor({ id: "h", ac: g.ac - 6, saves: { fortitude: g.saves.fortitude - 3, reflex: g.saves.reflex + 4, will: g.saves.will } });
    const d = defenseDeltas(guardian, host);
    expect(d).toEqual({ ac: 6, fortitude: 3, reflex: 0, will: 0 });
    withEffect(host, d);
    expect(total(host, "ac")).toBe(g.ac);
    expect(total(host, "fortitude")).toBe(g.saves.fortitude);
    expect(total(host, "reflex")).toBe(g.saves.reflex + 4);
    expect(total(host, "will")).toBe(g.saves.will);
  });
});
