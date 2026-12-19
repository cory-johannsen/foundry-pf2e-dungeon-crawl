import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { validateHpTierTable, reconcileHpTier, hpTierEffect, handleHpTierUpdate, handleHpTierCombatant, registerHpTierHooks, HP_TIER_FLAG } from "../scripts/hp-tier-effect.mjs";

// #2730 Task 3: the module-flagged HP-tier effect, reconciled on every HP change.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateHpTierTable(load("data/npc-hp-tier-effects.json")).entries;
const FIX = load("tests/fixtures/npc-hp-tier-8.7.2.json").items;
const MODULE = "pf2e-dungeon-crawl";
const gm = { table: TABLE, isActiveGm: () => true };
const itemOf = (actor) => { const f = FIX.find((x) => x.actor === actor); return { type: f.type, name: f.name, id: "disp1", system: structuredClone(f.system) }; };

/** A stateful actor in the LIVE shape (hp { value, max, temp }, items a Collection stand-in, itemTypes.effect an array); updateEmbeddedDocuments applies dotted keys. */
function actorOf({ hp = 270, max = 270, temp = 0, abilities = [itemOf("Unshadowed Okoro")], effects = [], live = true } = {}) {
  const fx = [...effects];
  const all = () => [...abilities, ...fx];
  const actor = {
    id: "okoro", name: "Okoro", system: { attributes: { hp: { value: hp, max, temp } } },
    items: { [Symbol.iterator]: () => all()[Symbol.iterator](), get size() { return all().length; } },
    ...(live ? { itemTypes: { action: abilities, effect: fx } } : {}),
    created: [], updated: [], deleted: [],
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => { actor.created.push(...srcs); for (const s of srcs) fx.push({ id: `fx${actor.created.length}`, ...structuredClone(s) }); }),
    updateEmbeddedDocuments: vi.fn(async (_t, ups) => {
      for (const u of ups) {
        actor.updated.push(u);
        const e = fx.find((x) => x.id === u._id);
        if (!e) continue;
        if (u["system.rules"]) e.system.rules = structuredClone(u["system.rules"]);
        if (u[`flags.${MODULE}.${HP_TIER_FLAG}`]) e.flags[MODULE][HP_TIER_FLAG] = structuredClone(u[`flags.${MODULE}.${HP_TIER_FLAG}`]);
      }
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.deleted.push(...ids); for (const i of ids) { const k = fx.findIndex((e) => e.id === i); if (k >= 0) fx.splice(k, 1); } }),
  };
  return actor;
}
const setHp = (actor, value) => { actor.system.attributes.hp.value = value; };
const effs = (a) => [...a.items].filter((e) => e.type === "effect");
const flagged = (a) => effs(a).filter((e) => e.flags?.[MODULE]?.[HP_TIER_FLAG]);
const granted = (e) => Object.fromEntries((e.system.rules ?? []).map((r) => [r.uuid, r.alterations?.[0]?.value ?? true]));
const U = (s) => conditionItemUuid(s);

describe("hpTierEffect", () => {
  it("a tier-1 effect grants Clumsy 1 and Stupefied 1 in memory and carries the flag; a tier-3 effect adds Unconscious", () => {
    const e1 = hpTierEffect(TABLE[0], { below: 150, clumsy: 1, stupefied: 1 });
    expect(e1.type).toBe("effect");
    expect(e1.system.duration).toEqual({ value: -1, unit: "unlimited", sustained: false, expiry: null });
    expect(e1.flags[MODULE][HP_TIER_FLAG]).toEqual({ entryKey: TABLE[0].key, tier: 150 });
    expect(e1.system.rules.every((r) => r.key === "GrantItem" && r.inMemoryOnly === true)).toBe(true);
    expect(granted(e1)).toEqual({ [U("clumsy")]: 1, [U("stupefied")]: 1 });
    expect(granted(hpTierEffect(TABLE[0], { below: 50, clumsy: 2, stupefied: 2, unconscious: true }))).toEqual({ [U("clumsy")]: 2, [U("stupefied")]: 2, [U("unconscious")]: true });
  });
});

describe("reconcileHpTier", () => {
  it.each([[true], [false]])("falls and rises across every tier (live shape: %s)", async (live) => {
    const a = actorOf({ live, hp: 200 });
    expect(await reconcileHpTier(a, gm)).toBe("unchanged");
    setHp(a, 120); // 200 -> 120 creates
    expect(await reconcileHpTier(a, gm)).toBe("created");
    const id = flagged(a)[0].id;
    expect(granted(flagged(a)[0])).toEqual({ [U("clumsy")]: 1, [U("stupefied")]: 1 });
    expect(await reconcileHpTier(a, gm)).toBe("unchanged");
    setHp(a, 80); // 120 -> 80 updates in place (same id, 2/2)
    expect(await reconcileHpTier(a, gm)).toBe("updated");
    const eff = effs(a);
    expect(eff).toHaveLength(1);
    expect(eff[0].id).toBe(id);
    expect(granted(eff[0])).toEqual({ [U("clumsy")]: 2, [U("stupefied")]: 2 });
    setHp(a, 40); // adds Unconscious
    expect(await reconcileHpTier(a, gm)).toBe("updated");
    expect(granted([...a.items].find((x) => x.id === id))).toEqual({ [U("clumsy")]: 2, [U("stupefied")]: 2, [U("unconscious")]: true });
    setHp(a, 60); // Unconscious removed, 2/2 kept
    expect(await reconcileHpTier(a, gm)).toBe("updated");
    expect(granted([...a.items].find((x) => x.id === id))).toEqual({ [U("clumsy")]: 2, [U("stupefied")]: 2 });
    setHp(a, 150); // 150 or more removes everything
    expect(await reconcileHpTier(a, gm)).toBe("removed");
    expect(effs(a)).toHaveLength(0);
    expect(a.created).toHaveLength(1);
  });
  it.each([[149, 150, 1, 1], [100, 150, 1, 1], [99, 100, 2, 2], [50, 100, 2, 2], [49, 50, 2, 2]])("HP %s lands in the tier below %s (Clumsy %s, Stupefied %s)", async (hp, below, c, s) => {
    const a = actorOf();
    setHp(a, hp);
    await reconcileHpTier(a, gm);
    expect(flagged(a)[0].flags[MODULE][HP_TIER_FLAG].tier).toBe(below === 50 ? 50 : below);
    expect(granted(flagged(a)[0])[U("clumsy")]).toBe(c);
    expect(granted(flagged(a)[0])[U("stupefied")]).toBe(s);
    expect(U("unconscious") in granted(flagged(a)[0])).toBe(hp < 50);
  });
  it("another source's Clumsy, Stupefied or Unconscious (unflagged effects) is never touched, at 150 or in any tier", async () => {
    const other = [{ id: "o1", type: "effect", name: "Other Clumsy", system: { rules: [{ key: "GrantItem", uuid: U("clumsy") }] }, flags: {} }, { id: "o2", type: "effect", name: "Until healed", system: { rules: [] }, flags: { [MODULE]: { untilHealed: { conditionSlug: "clumsy", value: 2 } } } }];
    const a = actorOf({ hp: 200, effects: other });
    for (const hp of [120, 80, 40, 150, 100]) { setHp(a, hp); await reconcileHpTier(a, gm); }
    expect(effs(a).filter((x) => x.id === "o1" || x.id === "o2")).toHaveLength(2);
    expect(a.deleted).not.toContain("o1");
    expect(a.deleted).not.toContain("o2");
    expect(a.updated.every((u) => u._id !== "o1" && u._id !== "o2")).toBe(true);
  });
  it("temp HP never counts: the tier reads hp.value", async () => {
    const a = actorOf({ hp: 120, temp: 500 });
    expect(await reconcileHpTier(a, gm)).toBe("created");
    const b = actorOf({ hp: 150, temp: 0 });
    expect(await reconcileHpTier(b, gm)).toBe("unchanged");
  });
  it("an actor without the ability (Mariama's shorter text, a PC), a null actor and an unreadable HP are 'none' or untouched, and it never throws", async () => {
    const mariama = actorOf({ hp: 20, abilities: [itemOf("Unshadowed Mariama")] });
    expect(await reconcileHpTier(mariama, gm)).toBe("none");
    expect(flagged(mariama)).toHaveLength(0);
    expect(await reconcileHpTier(actorOf({ hp: 20, abilities: [] }), gm)).toBe("none");
    expect(await reconcileHpTier(null, gm)).toBe("none");
    const bad = actorOf({ hp: 20 });
    bad.system.attributes.hp.value = undefined;
    expect(await reconcileHpTier(bad, gm)).toBe("unchanged");
    const boom = actorOf({ hp: 20 });
    boom.createEmbeddedDocuments = vi.fn(async () => { throw new Error("refused"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reconcileHpTier(boom, gm)).toBe("unchanged");
  });
  it("two stray flagged effects collapse to one", async () => {
    const mk = (id) => ({ id, type: "effect", system: { rules: [] }, flags: { [MODULE]: { [HP_TIER_FLAG]: { entryKey: TABLE[0].key, tier: 150 } } } });
    const a = actorOf({ hp: 120, effects: [mk("s1"), mk("s2")] });
    await reconcileHpTier(a, gm);
    expect(flagged(a)).toHaveLength(1);
  });
});

describe("the hooks", () => {
  const changes = (v) => ({ system: { attributes: { hp: { value: v } } } });
  it("updateActor reconciles on an HP value change only, and only for the active GM", async () => {
    const a = actorOf({ hp: 120 });
    expect(await handleHpTierUpdate({ actor: a, changes: { system: { attributes: { hp: { temp: 9 } } } }, deps: gm })).toBe("ignored");
    expect(await handleHpTierUpdate({ actor: a, changes: { name: "x" }, deps: gm })).toBe("ignored");
    expect(await handleHpTierUpdate({ actor: a, changes: changes(120), deps: { ...gm, isActiveGm: () => false } })).toBe("ignored");
    expect(flagged(a)).toHaveLength(0);
    expect(await handleHpTierUpdate({ actor: a, changes: changes(120), deps: gm })).toBe("created");
  });
  it("createCombatant reconciles a creature that starts below 150", async () => {
    const a = actorOf({ hp: 90 });
    expect(await handleHpTierCombatant({ combatant: { actor: a }, deps: { ...gm, isActiveGm: () => false } })).toBe("ignored");
    expect(await handleHpTierCombatant({ combatant: { actor: a }, deps: gm })).toBe("created");
    expect(granted(flagged(a)[0])[U("clumsy")]).toBe(2);
    expect(await handleHpTierCombatant({ combatant: {}, deps: gm })).toBe("none");
  });
  it("registers updateActor and createCombatant", () => {
    const on = vi.fn();
    registerHpTierHooks({ on }, gm);
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["createCombatant", "updateActor"]);
  });
});
