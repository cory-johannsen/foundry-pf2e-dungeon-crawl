/** #2490 Task 1: a self-flagged Sustain record (a kineticist impulse's own effect) in sustained-effects.mjs. Compendium and live shapes. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { buildSustainCandidates, executeSustain, readSustaining } from "../scripts/sustained-effects.mjs";

const MODULE = "pf2e-dungeon-crawl";
const record = (over = {}) => ({
  self: true, abilityName: "Clear as Air", actionName: "Sustain", abilitySlug: "clear-as-air", itemId: "ca1", combatId: "c1", sourceCombatantId: "k1",
  targets: [], roundsSustained: 0, maxRounds: null, effectId: "fx1", until: { round: 2, turn: 1 }, ...over,
});

/** An actor whose flag store behaves like Foundry's: update() with dotted flag paths merges objects, `-=` removes. */
function actor(entry = record(), { live = true } = {}) {
  const sustaining = entry ? { "clear-as-air": entry } : {};
  const a = {
    id: "k", getFlag: (scope, key) => (scope === MODULE && key === "sustaining" ? sustaining : undefined),
    update: vi.fn(async (patch) => {
      for (const [path, value] of Object.entries(patch)) {
        const slug = path.split("sustaining.")[1];
        if (slug.startsWith("-=")) delete sustaining[slug.slice(2)];
        else sustaining[slug] = { ...(sustaining[slug] ?? {}), ...value };
      }
    }),
    items: live ? { get: (id) => (id === "fx1" ? { id: "fx1" } : null) } : [{ id: "fx1" }],
  };
  return a;
}
const present = (a) => (entry) => (a.items.get ? !!a.items.get(entry.effectId) : a.items.some((i) => i.id === entry.effectId));

const combatant = (a) => ({ id: "k1", actor: a, name: "Kineticist" });
const deps = (over = {}) => ({
  hasOwnEffect: () => true, extendSelfEffect: vi.fn(async () => true), nextUntil: () => ({ round: 3, turn: 1 }), whisper: vi.fn(), ...over,
});
afterEach(() => vi.restoreAllMocks());

describe("buildSustainCandidates: a self record", () => {
  for (const live of [true, false]) {
    it(`is sustainable while its effect stands, with no targets (${live ? "live" : "plain"} items)`, () => {
      const a = actor(record(), { live });
      const out = buildSustainCandidates(a, { actionsRemaining: 3, hasOwnEffect: present(a), combatId: "c1" });
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ id: "sustain:clear-as-air", type: "sustain", cost: 1, abilitySlug: "clear-as-air", name: "Sustain: Clear as Air" });
      expect(out[0].summary).toMatch(/Clear as Air/);
    });
  }
  it("is not sustainable once the effect is gone", () => {
    const a = actor(record({ effectId: "gone" }));
    expect(buildSustainCandidates(a, { actionsRemaining: 3, hasOwnEffect: present(a), combatId: "c1" })).toEqual([]);
  });
  it("needs the effect check at all (no hasOwnEffect in ctx -> not counted)", () => {
    expect(buildSustainCandidates(actor(), { actionsRemaining: 3, combatId: "c1" })).toEqual([]);
  });
  it("is not sustainable at its cap, from another combat, or with no action left", () => {
    const capped = actor(record({ maxRounds: 2, roundsSustained: 2 }));
    expect(buildSustainCandidates(capped, { actionsRemaining: 3, hasOwnEffect: () => true, combatId: "c1" })).toEqual([]);
    const a = actor();
    expect(buildSustainCandidates(a, { actionsRemaining: 3, hasOwnEffect: () => true, combatId: "other" })).toEqual([]);
    expect(buildSustainCandidates(a, { actionsRemaining: 0, hasOwnEffect: () => true, combatId: "c1" })).toEqual([]);
  });
  it("a capped summary names the round count and the cap; uncapped names the count", () => {
    const a = actor(record({ maxRounds: 3, roundsSustained: 1 }));
    expect(buildSustainCandidates(a, { actionsRemaining: 3, hasOwnEffect: () => true, combatId: "c1" })[0].summary).toContain("1/3");
  });
  it("an NPC record with no affected enemy still gives none (unchanged)", () => {
    const npc = actor({ abilityName: "Haunting Melody", actionName: "Sustain", abilitySlug: "clear-as-air", targets: [{ id: "t1" }], roundsSustained: 0, maxRounds: null });
    expect(buildSustainCandidates(npc, { actionsRemaining: 3, isAffectedEnemy: () => false, hasOwnEffect: () => true })).toEqual([]);
    expect(buildSustainCandidates(npc, { actionsRemaining: 3, isAffectedEnemy: () => true })).toHaveLength(1);
  });
});

describe("executeSustain: a self record", () => {
  it("extends the effect, counts the round and moves `until`", async () => {
    const a = actor();
    const d = deps();
    const result = await executeSustain(combatant(a), { abilitySlug: "clear-as-air" }, d);
    expect(d.extendSelfEffect).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ performed: true, tone: "success" });
    expect(result.text).toMatch(/Clear as Air/);
    const next = readSustaining(a)["clear-as-air"];
    expect(next.roundsSustained).toBe(1);
    expect(next.until).toEqual({ round: 3, turn: 1 });
    expect(next.targets).toEqual([]);
  });
  it("removes the record when the cap is reached by this Sustain", async () => {
    const a = actor(record({ maxRounds: 1 }));
    const result = await executeSustain(combatant(a), { abilitySlug: "clear-as-air" }, deps());
    expect(result.performed).toBe(true);
    expect(readSustaining(a)["clear-as-air"]).toBeUndefined();
  });
  it("removes the record and spends nothing when the effect is gone", async () => {
    const a = actor();
    const result = await executeSustain(combatant(a), { abilitySlug: "clear-as-air" }, deps({ hasOwnEffect: () => false }));
    expect(result.performed).toBe(false);
    expect(readSustaining(a)["clear-as-air"]).toBeUndefined();
  });
  it("a throwing extender logs and keeps the record", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actor();
    const result = await executeSustain(combatant(a), { abilitySlug: "clear-as-air" }, deps({ extendSelfEffect: vi.fn(async () => { throw new Error("denied"); }) }));
    expect(result.performed).toBe(false);
    expect(err).toHaveBeenCalled();
    expect(readSustaining(a)["clear-as-air"].roundsSustained).toBe(0);
  });
  it("an extender that reports nothing extended keeps the record and spends nothing", async () => {
    const a = actor();
    const result = await executeSustain(combatant(a), { abilitySlug: "clear-as-air" }, deps({ extendSelfEffect: vi.fn(async () => false) }));
    expect(result.performed).toBe(false);
    expect(readSustaining(a)["clear-as-air"].roundsSustained).toBe(0);
  });
});
