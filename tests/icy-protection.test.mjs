// #2149: Icy Protection (High Matriarch and Matriarch Szvetneera), pure rules and executor, against the real pf2e 8.7.2 items and effect
// (tests/fixtures/icy-protection-real.json). Live shapes mirrored: spell traits are a Set on a prepared SpellPF2e and an Array at
// system.traits.value; Unconscious is a condition item (actor.hasCondition); the bodyguard marker is a token flag.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateTriggerTable, matchTriggerEntry } from "../scripts/npc-trigger-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { spellHasTrait, eligibleBodyguards, icyProtectionOptions, executeBodyguardEffect, ICY_EFFECT_UUID } from "../scripts/icy-protection.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/icy-protection-real.json");
const TABLE = validateTriggerTable(load("data/npc-trigger-abilities.json"));
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

const itemOf = (key) => ({ id: `icy-${key}`, type: "action", ...structuredClone(REAL.items[key]), uuid: `Actor.s.Item.icy-${key}` });
const row = (key) => TABLE.entries.find((e) => e.key === `icy-protection|${key}-szvetneera`);

describe("the reviewed entries (#2149)", () => {
  it("both validate, are pinned to the real texts and match only their own", () => {
    expect(TABLE.problems).toEqual([]);
    for (const [k, slug, hash, value] of [["High Matriarch", "high-matriarch", "09608eff880be7", 5], ["Matriarch", "matriarch", "1cb3ff369884b3", 3]]) {
      const e = row(slug);
      expect(e, k).toMatchObject({ name: "Icy Protection", descriptionHash: hash, trigger: "ownSpellCast" });
      expect(e.bodyguard).toMatchObject({ withinFeet: 30, flag: "bodyguard", trait: "cold", resistance: { type: "cold", value } });
      expect(e.effects).toEqual([{ uuid: `Compendium.pf2e.bestiary-effects.Item.${REAL.effect._id}`, to: "ally" }]);
      expect(descriptionHash(REAL.items[k].system.description.value)).toBe(hash);
      expect(matchTriggerEntry(TABLE.entries, itemOf(k))?.key).toBe(e.key);
      const drifted = itemOf(k);
      drifted.system.description.value += "x";
      expect(matchTriggerEntry(TABLE.entries, drifted)).toBeNull();
    }
    expect(ICY_EFFECT_UUID).toBe(`Compendium.pf2e.bestiary-effects.Item.${REAL.effect._id}`);
  });
  it("the effect still has the one cold Resistance rule and the turn-start duration the executor relies on", () => {
    expect(REAL.effect.system.rules).toEqual([{ key: "Resistance", type: "cold", value: "@item.origin.level +1" }]);
    expect(REAL.effect.system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
});

describe("spellHasTrait (#2149)", () => {
  it("reads a Set, an Array at system.traits.value, and nothing", () => {
    expect(spellHasTrait({ traits: new Set(["cold", "water"]) }, "cold")).toBe(true);
    expect(spellHasTrait({ system: { traits: { value: ["cold"] } } }, "cold")).toBe(true);
    expect(spellHasTrait({ traits: new Set(["fire"]), system: { traits: { value: ["fire"] } } }, "cold")).toBe(false);
    expect(spellHasTrait(null, "cold")).toBe(false);
    expect(spellHasTrait({}, "cold")).toBe(false);
  });
});

/** Combatants on a line; `szv` at 0, allies at the given squares. */
const tok = (id, gx, disposition = -1, flags = {}) => ({ id: `${id}-t`, x: gx * G, y: 0, width: 1, height: 1, disposition, flags, getFlag: (m, k) => flags[m]?.[k] });
function who(id, gx, { disposition = -1, defeated = false, unconscious = false, flagged = false, force } = {}) {
  const flags = { ...(flagged ? { [MODULE]: { bodyguard: true } } : {}), ...(force ? { [MODULE]: { ...(flagged ? { bodyguard: true } : {}), forceId: force } } : {}) };
  return {
    id, name: id, isDefeated: defeated, token: tok(id, gx, disposition, flags),
    actor: { id: `${id}-a`, type: "npc", uuid: `Actor.${id}`, hasCondition: (s) => unconscious && s === "unconscious", itemTypes: { effect: [] }, deleteEmbeddedDocuments: vi.fn(async () => []) },
  };
}
const feet = (_combat, a, b) => Math.abs(a.token.x - b.token.x) / G * 5;
const sceneOf = (cs) => ({ grid: { size: G, distance: 5 }, tokens: cs.map((c) => c.token) });
const combatOf = (cs) => ({ round: 1, combatants: cs, scene: sceneOf(cs), getFlag: () => undefined });
const ENTRY = row("high-matriarch");

describe("eligibleBodyguards (#2149)", () => {
  const szv = who("szv", 0);
  it("allies within 30 ft, not her, not defeated, not Unconscious, not the other force", () => {
    const near = who("near", 2), far = who("far", 7), dead = who("dead", 1, { defeated: true }), out = who("out", 1, { unconscious: true }), foe = who("foe", 1, { disposition: 1 });
    const combat = combatOf([szv, near, far, dead, out, foe]);
    expect(eligibleBodyguards(combat, szv, ENTRY, { measureFeet: feet }).map((c) => c.id)).toEqual(["near"]);
    const edge = who("edge", 6); // exactly 30 ft
    expect(eligibleBodyguards(combatOf([szv, edge]), szv, ENTRY, { measureFeet: feet }).map((c) => c.id)).toEqual(["edge"]);
    expect(eligibleBodyguards(combatOf([szv, who("over", 7)]), szv, ENTRY, { measureFeet: feet })).toEqual([]);
  });
  it("a token flagged bodyguard narrows the set to the flagged eligible allies; a flagged one out of range gives none", () => {
    const a = who("a", 1), b = who("b", 2, { flagged: true });
    expect(eligibleBodyguards(combatOf([szv, a, b]), szv, ENTRY, { measureFeet: feet }).map((c) => c.id)).toEqual(["b"]);
    const far = who("far", 9, { flagged: true });
    expect(eligibleBodyguards(combatOf([szv, a, far]), szv, ENTRY, { measureFeet: feet })).toEqual([]);
  });
  it("uses the forces table when the combat has one", () => {
    const x = who("x", 1, { disposition: -1, force: "cult" });
    const y = who("y", 2, { disposition: -1, force: "other" });
    const combat = { ...combatOf([szv, x, y]), getFlag: (m, k) => (k === "forces" ? { cult: { hostility: "players" }, other: { hostility: "players", hostileTo: ["cult"] } } : undefined) };
    szv.token.flags = { [MODULE]: { forceId: "cult" } };
    szv.token.getFlag = (m, k) => szv.token.flags[m]?.[k];
    expect(eligibleBodyguards(combat, szv, ENTRY, { measureFeet: feet }).map((c) => c.id)).toEqual(["x"]);
  });
});

describe("icyProtectionOptions (#2149)", () => {
  const def = { id: "icy-protection", label: "Icy Protection", kind: "bodyguardEffect", triggers: ["ownSpellCast"], free: true, decision: true };
  const run = (spell, cs, item = itemOf("High Matriarch")) => {
    const szv = cs[0];
    return icyProtectionOptions({ combat: combatOf(cs), reactor: szv, def, item, trigger: "ownSpellCast", ctx: { spell, measureFeet: feet } }, TABLE.entries);
  };
  const cold = { traits: new Set(["cold"]) };
  it("one option per eligible ally, keyed by the ally id, naming the value", () => {
    const opts = run(cold, [who("szv", 0), who("a", 1), who("b", 3)]);
    expect(opts.map((o) => o.optionKey)).toEqual(["a", "b"]);
    expect(opts[0].ctx.summary).toBe("Grant a resistance to cold 5");
    expect(opts[0].ctx.target.id).toBe("a");
    expect(opts[0].ctx.entry.key).toBe("icy-protection|high-matriarch-szvetneera");
    expect(run({ system: { traits: { value: ["cold"] } } }, [who("szv", 0), who("a", 1)])).toHaveLength(1);
  });
  it("the Matriarch's entry says 3", () => {
    const opts = run(cold, [who("szv", 0), who("a", 1)], itemOf("Matriarch"));
    expect(opts[0].ctx.summary).toBe("Grant a resistance to cold 3");
  });
  it("offers nothing for a fire cast, no spell, a changed text or no eligible ally", () => {
    const cs = [who("szv", 0), who("a", 1)];
    expect(run({ traits: new Set(["fire"]) }, cs)).toEqual([]);
    expect(run(null, cs)).toEqual([]);
    const drifted = itemOf("High Matriarch");
    drifted.system.description.value += "x";
    expect(run(cold, cs, drifted)).toEqual([]);
    expect(run(cold, [who("szv", 0), who("far", 9)])).toEqual([]);
  });
});

describe("executeBodyguardEffect (#2149)", () => {
  const effectDoc = () => ({ toObject: () => structuredClone({ _id: REAL.effect._id, name: REAL.effect.name, type: "effect", img: REAL.effect.img, system: { ...structuredClone(REAL.effect.system), slug: "effect-icy-protection" }, flags: {} }) });
  function setup({ value = 5, existing = [], loadEffect } = {}) {
    const szv = who("szv", 0), ally = who("a", 1);
    ally.actor.itemTypes.effect = existing;
    const created = [];
    const deps = {
      loadEffect: loadEffect ?? (async () => effectDoc()),
      effectSource: (_c, _i, effect) => effect.toObject(),
      createEffectItem: vi.fn(async (_actor, source) => { created.push(source); }),
      postUsage: vi.fn(async () => {}),
    };
    const args = { combat: combatOf([szv, ally]), reactor: szv, target: ally, item: itemOf("High Matriarch"), entry: { ...ENTRY, bodyguard: { ...ENTRY.bodyguard, resistance: { type: "cold", value } } } };
    return { szv, ally, deps, args, created };
  }
  it("creates the system effect with the entry's number, not the level formula, and posts the card", async () => {
    const { deps, args, created, ally } = setup({ value: 5 });
    const out = await executeBodyguardEffect(args, deps);
    expect(out).toMatchObject({ performed: true });
    expect(created).toHaveLength(1);
    expect(created[0].system.rules).toEqual([{ key: "Resistance", type: "cold", value: 5 }]);
    expect(created[0].system.duration).toMatchObject({ expiry: "turn-start", unit: "rounds", value: 1 });
    expect(JSON.stringify(created[0])).not.toMatch(/item\.origin\.level/);
    expect(deps.createEffectItem.mock.calls[0][0]).toBe(ally.actor);
    expect(deps.postUsage).toHaveBeenCalledTimes(1);
  });
  it("the Matriarch gives 3", async () => {
    const { deps, args, created } = setup({ value: 3 });
    await executeBodyguardEffect(args, deps);
    expect(created[0].system.rules[0].value).toBe(3);
  });
  it("a second grant replaces the first: the old Icy Protection is deleted before the new one", async () => {
    const old = { id: "old1", type: "effect", slug: "effect-icy-protection", name: "Effect: Icy Protection" };
    const other = { id: "keep", type: "effect", slug: "effect-something", name: "Other" };
    const { deps, args, created, ally } = setup({ existing: [old, other] });
    const order = [];
    ally.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { order.push(["delete", ids]); });
    deps.createEffectItem = vi.fn(async (_a, s) => { order.push(["create"]); created.push(s); });
    await executeBodyguardEffect(args, deps);
    expect(order).toEqual([["delete", ["old1"]], ["create"]]);
  });
  it("also recognises an old copy by its source id", async () => {
    const old = { id: "old2", type: "effect", slug: null, name: "Effect: Icy Protection", sourceId: `Compendium.pf2e.bestiary-effects.Item.${REAL.effect._id}` };
    const { deps, args, ally } = setup({ existing: [old] });
    await executeBodyguardEffect(args, deps);
    expect(ally.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old2"]);
  });
  it("is not performed and spends nothing when the effect has no cold Resistance rule, the ally is defeated or the load fails", async () => {
    let s = setup({ loadEffect: async () => ({ toObject: () => ({ system: { rules: [{ key: "Resistance", type: "fire", value: 1 }] }, flags: {} }) }) });
    expect(await executeBodyguardEffect(s.args, s.deps)).toEqual({ performed: false });
    expect(s.deps.createEffectItem).not.toHaveBeenCalled();
    s = setup();
    s.ally.isDefeated = true;
    expect(await executeBodyguardEffect(s.args, s.deps)).toEqual({ performed: false });
    s = setup({ loadEffect: async () => { throw new Error("boom"); } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await executeBodyguardEffect(s.args, s.deps)).toEqual({ performed: false });
    expect(s.deps.postUsage).not.toHaveBeenCalled();
  });
  it("a throwing createEffectItem is logged and not performed", async () => {
    const s = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    s.deps.createEffectItem = vi.fn(async () => { throw new Error("x"); });
    expect(await executeBodyguardEffect(s.args, s.deps)).toEqual({ performed: false });
    expect(s.deps.postUsage).not.toHaveBeenCalled();
  });
});
