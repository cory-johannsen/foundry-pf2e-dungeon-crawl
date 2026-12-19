/** #2915 Task 1: the overflow flag and the aura deactivation (kinetic-overflow.mjs), compendium and live shapes. */
import { describe, it, expect, vi } from "vitest";
import {
  isOverflowImpulseItem, overflowRoundOf, overflowAvailable, markOverflowUsed, deactivateKineticAura, afterOverflowImpulse,
} from "../scripts/kinetic-overflow.mjs";
import { kineticState } from "../scripts/kinetic-state.mjs";

const MODULE = "pf2e-dungeon-crawl";
const impulse = (traits, id = "ca1") => ({ id, type: "feat", slug: "clear-as-air", system: { slug: "clear-as-air", traits: { value: traits } }, traits: new Set(traits) });
const OVERFLOW = impulse(["air", "illusion", "impulse", "kineticist", "overflow", "primal"]);
const PLAIN = impulse(["air", "impulse", "kineticist", "primal"], "ep1");

function actor({ aura = true, flags = {}, items = [OVERFLOW, PLAIN], deleteThrows = false, setFlagThrows = false } = {}) {
  const effect = aura ? { id: "aura1", type: "effect", slug: "effect-kinetic-aura", system: { slug: "effect-kinetic-aura" } } : null;
  const store = { ...flags };
  const a = {
    id: "k", type: "character",
    itemTypes: { feat: items, action: [], effect: effect ? [effect] : [] },
    items: { contents: [...items, ...(effect ? [effect] : []), { slug: "kinetic-gate", system: { slug: "kinetic-gate" } }, { slug: "air-gate", system: { slug: "air-gate" } }] },
    getFlag: (scope, key) => (scope === MODULE ? store[key] : undefined),
    setFlag: vi.fn(async (scope, key, value) => {
      if (setFlagThrows) throw new Error("nope");
      store[key] = value;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      if (deleteThrows) throw new Error("nope");
      if (ids.includes("aura1")) {
        a.itemTypes.effect = [];
        a.items.contents = a.items.contents.filter((i) => i.id !== "aura1");
      }
    }),
  };
  return a;
}

describe("isOverflowImpulseItem", () => {
  it("reads the item's own traits (Array, and a Set-only candidate does not count)", () => {
    expect(isOverflowImpulseItem(OVERFLOW)).toBe(true);
    expect(isOverflowImpulseItem(PLAIN)).toBe(false);
    expect(isOverflowImpulseItem(null)).toBe(false);
    expect(isOverflowImpulseItem({ system: {} })).toBe(false);
  });
});

describe("overflowAvailable / markOverflowUsed", () => {
  it("is available with no flag, blocked in the same round, free again later", async () => {
    const a = actor();
    expect(overflowRoundOf(a)).toBeNull();
    expect(overflowAvailable(a, 3)).toBe(true);
    expect(await markOverflowUsed(a, 3)).toBe(true);
    expect(overflowRoundOf(a)).toBe(3);
    expect(overflowAvailable(a, 3)).toBe(false);
    expect(overflowAvailable(a, 4)).toBe(true);
  });
  it("returns false for a non-integer round or a throwing setFlag", async () => {
    expect(await markOverflowUsed(actor(), null)).toBe(false);
    expect(await markOverflowUsed(actor({ setFlagThrows: true }), 2)).toBe(false);
  });
});

describe("deactivateKineticAura", () => {
  it("deletes the aura effect item, so auraActive reads false", async () => {
    const a = actor();
    expect(kineticState(a).auraActive).toBe(true);
    expect(await deactivateKineticAura(a)).toBe(true);
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["aura1"]);
    expect(kineticState(a).auraActive).toBe(false);
  });
  it("is false with no aura effect, and false when the delete throws", async () => {
    expect(await deactivateKineticAura(actor({ aura: false }))).toBe(false);
    expect(await deactivateKineticAura(actor({ deleteThrows: true }))).toBe(false);
  });
});

describe("afterOverflowImpulse", () => {
  const combat = { round: 4 };
  it("marks and deactivates after a performed overflow impulse, reading the item not the candidate traits", async () => {
    const a = actor();
    const out = await afterOverflowImpulse(a, { itemId: "ca1", traits: [] }, { performed: true }, { combat });
    expect(out).toEqual({ overflow: true, deactivated: true });
    expect(overflowRoundOf(a)).toBe(4);
    expect(kineticState(a).auraActive).toBe(false);
  });
  it("does nothing when the impulse was not performed", async () => {
    const a = actor();
    expect(await afterOverflowImpulse(a, { itemId: "ca1" }, { performed: false }, { combat })).toEqual({ overflow: false, deactivated: false });
    expect(overflowRoundOf(a)).toBeNull();
    expect(kineticState(a).auraActive).toBe(true);
  });
  it("does nothing for a non-overflow impulse", async () => {
    const a = actor();
    expect(await afterOverflowImpulse(a, { itemId: "ep1" }, { performed: true }, { combat })).toEqual({ overflow: false, deactivated: false });
    expect(overflowRoundOf(a)).toBeNull();
    expect(kineticState(a).auraActive).toBe(true);
  });
  it("a failed delete still leaves the flag written", async () => {
    const a = actor({ deleteThrows: true });
    expect(await afterOverflowImpulse(a, { itemId: "ca1" }, { performed: true }, { combat })).toEqual({ overflow: true, deactivated: false });
    expect(overflowRoundOf(a)).toBe(4);
  });
  it("never throws on junk", async () => {
    expect(await afterOverflowImpulse(null, null, null, {})).toEqual({ overflow: false, deactivated: false });
  });
});
