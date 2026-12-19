/**
 * #2915 Task 2: Channel Elements counts the shaped impulses (Clear as Air today). The feat is the real pf2e 8.7.2 pack item; stubs only
 * for the Foundry document layer, in the compendium and the live shape.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { computeKineticAuraEntries } from "../scripts/dungeon-combat.mjs";
import { registerShapedUnlock, shapedUnlocks, resetShapedUnlocks } from "../scripts/kinetic-aura-unlock.mjs";

const MODULE = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
const realFeat = (file) => JSON.parse(readFileSync(`${data.packsDir}/feats/class/kineticist/${file}`, "utf8"));
const slugItem = (slug, type = "feat", extra = {}) => ({ id: `id-${slug}`, type, slug, name: slug, system: { slug, actions: { value: slug === "channel-elements" ? 1 : null } }, flags: { pf2e: { rulesSelections: {} } }, ...extra });

function clearAsAir(live) {
  const doc = realFeat("level-6/clear-as-air.json");
  const sys = doc.system;
  return {
    id: "ca1", type: "feat", slug: "clear-as-air", name: doc.name,
    ...(live ? { traits: new Set(sys.traits.value) } : {}),
    system: { slug: "clear-as-air", actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } },
    flags: { pf2e: { rulesSelections: {} } },
  };
}

function kineticist({ aura = false, elements = ["air"], flags = {}, round = 3, level = 6, live = true } = {}) {
  const feats = [...["kinetic-gate", "kinetic-aura", ...elements.map((e) => `${e}-gate`)].map((s) => slugItem(s)), slugItem("channel-elements", "action"), clearAsAir(live)];
  const effects = aura ? [slugItem("effect-kinetic-aura", "effect")] : [];
  const all = [...feats, ...effects];
  const actions = all.filter((i) => i.type === "action");
  const store = { ...flags };
  return {
    id: "k", type: "character", level,
    itemTypes: { action: actions, feat: all.filter((i) => i.type === "feat"), effect: effects },
    items: { contents: all, [Symbol.iterator]: () => all[Symbol.iterator]() },
    rollOptions: { all: aura ? { "self:effect:kinetic-aura": true } : {} },
    combat: { round },
    getFlag: (scope, key) => (scope === MODULE ? store[key] : undefined),
    setFlag: async (scope, key, v) => { store[key] = v; },
  };
}

afterEach(() => { delete globalThis.game; });

describe("computeKineticAuraEntries counts the shaped impulses", () => {
  it("offers Channel Elements when only Clear as Air is unlocked by the aura", () => {
    const out = computeKineticAuraEntries(kineticist(), [], { actionsRemaining: 3 });
    expect(out).toHaveLength(1);
    expect(out[0].slug).toBe("channel-elements");
  });
  it("offers it for the compendium-shaped feat too", () => {
    expect(computeKineticAuraEntries(kineticist({ live: false }), [], { actionsRemaining: 3 })).toHaveLength(1);
  });
  it("offers nothing when the action left after Channel Elements cannot pay for Clear as Air", () => {
    expect(computeKineticAuraEntries(kineticist(), [], { actionsRemaining: 1 })).toEqual([]);
  });
  it("offers nothing when an overflow impulse already ran this round", () => {
    expect(computeKineticAuraEntries(kineticist({ flags: { overflowRound: 3 } }), [], { actionsRemaining: 3 })).toEqual([]);
  });
  it("offers it again on the next round", () => {
    expect(computeKineticAuraEntries(kineticist({ flags: { overflowRound: 3 }, round: 4 }), [], { actionsRemaining: 3 })).toHaveLength(1);
  });
  it("offers nothing with the aura already up", () => {
    expect(computeKineticAuraEntries(kineticist({ aura: true }), [], { actionsRemaining: 3 })).toEqual([]);
  });
  it("offers nothing to a non-air kineticist", () => {
    expect(computeKineticAuraEntries(kineticist({ elements: ["fire"] }), [], { actionsRemaining: 3 })).toEqual([]);
  });
  it("does not offer it when Channel Elements ran this round", () => {
    expect(computeKineticAuraEntries(kineticist({ flags: { auraChannelRound: 3 } }), [], { actionsRemaining: 3 })).toEqual([]);
  });
});

describe("the registry", () => {
  afterEach(() => resetShapedUnlocks());
  it("concatenates probes and skips a throwing one", () => {
    registerShapedUnlock(() => { throw new Error("boom"); });
    registerShapedUnlock(() => [{ slug: "extra", requires: [{ type: "auraActive" }] }]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = shapedUnlocks({}, {});
    expect(out.map((e) => e.slug)).toContain("extra");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
