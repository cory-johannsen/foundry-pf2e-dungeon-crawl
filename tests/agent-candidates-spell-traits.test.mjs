// #2162: the spell candidates carry what the extraTargets eligibility reads (traits, hasDuration, lowerRankCastable), and the
// ready-list helper derives them from the LIVE spell shape: `system.traits.value` an Array of slugs, `system.duration` the
// object `{ value: "", sustained: false }` (a string value, not `{ value, unit }`), `system.level.value` the base rank.
import { describe, it, expect } from "vitest";
import { buildSpellCandidates, buildAttackSpellCandidates } from "../scripts/agent-candidates.mjs";
import { splitSpellFields } from "../scripts/spellshape-extra-targets.mjs";

const opp = (id, d = 3) => ({ id, name: id, distanceSquares: d });
const ready = { id: "sp", slug: "hex", label: "Hex", cost: 2, rangeSquares: 6, save: "will", basic: false, entryId: "e1" };

describe("the builders pass the new fields through unchanged", () => {
  it("buildSpellCandidates copies traits, hasDuration and lowerRankCastable", () => {
    const [c] = buildSpellCandidates({ readySpells: [{ ...ready, traits: ["hex", "curse"], hasDuration: true, lowerRankCastable: false }], opponents: [opp("a")], actionsRemaining: 3 });
    expect(c).toMatchObject({ traits: ["hex", "curse"], hasDuration: true, lowerRankCastable: false });
  });
  it("buildAttackSpellCandidates copies them too", () => {
    const [c] = buildAttackSpellCandidates({ readyAttackSpells: [{ id: "r", slug: "ray", label: "Ray", cost: 2, rangeSquares: 6, entryId: "e1", traits: ["attack"], hasDuration: false }], opponents: [opp("a")], actionsRemaining: 3 });
    expect(c).toMatchObject({ type: "castAttack", traits: ["attack"], hasDuration: false });
    expect(c).not.toHaveProperty("lowerRankCastable");
  });
  it("a spell without them yields exactly the candidates of today", () => {
    expect(buildSpellCandidates({ readySpells: [ready], opponents: [opp("a")], actionsRemaining: 3 })).toEqual([
      { id: "cast:hex:a", type: "cast", spellId: "sp", entryId: "e1", targetId: "a", cost: 2, save: "will", basic: false, summary: "Hex vs a" },
    ]);
  });
});

// --- the ready-list helper ------------------------------------------------------------------------------------------

const spell = (over = {}) => ({ id: "sp", system: { traits: { value: ["hex", "curse"] }, duration: { value: "", sustained: false }, level: { value: 1 }, location: {}, ...over } });
const entry = (kind, slots = {}) => ({ id: "e1", system: { prepared: { value: kind }, slots } });
const actor = (level) => ({ level });

describe("splitSpellFields", () => {
  it("traits come out as an Array of slugs", () => {
    expect(splitSpellFields(spell({ traits: { value: ["attack", "fire"] } }), entry("innate"), actor(7)).traits).toEqual(["attack", "fire"]);
    expect(splitSpellFields(spell({ traits: { value: new Set(["attack"]) } }), entry("innate"), actor(7)).traits).toEqual(["attack"]);
  });
  it("hasDuration reads the string duration value and the sustained flag", () => {
    const f = (duration) => splitSpellFields(spell({ duration }), entry("innate"), actor(7)).hasDuration;
    expect(f({ value: "", sustained: false })).toBe(false);
    expect(f({ value: "  ", sustained: false })).toBe(false);
    expect(f({ value: "1 minute", sustained: false })).toBe(true);
    expect(f({ value: "", sustained: true })).toBe(true);
    expect(f(undefined)).toBe(false);
  });
  it("lowerRankCastable is only set for a hex", () => {
    expect(splitSpellFields(spell({ traits: { value: ["attack"] } }), entry("innate"), actor(7))).not.toHaveProperty("lowerRankCastable");
  });
  it("a cantrip hex is castable at maximum rank minus 2 (floor 1) whatever the slots", () => {
    const cantrip = spell({ traits: { value: ["hex", "cantrip"] }, level: { value: 1 } });
    expect(splitSpellFields(cantrip, entry("prepared", {}), actor(1)).lowerRankCastable).toBe(true);
    expect(splitSpellFields(cantrip, entry("prepared", {}), actor(18)).lowerRankCastable).toBe(true);
  });
  it("a slotted hex needs a base rank no higher than maximum rank minus 2 and a slot at that rank", () => {
    // level 9 caster: maximum rank 5, so rank 3
    const withSlot = entry("spontaneous", { slot3: { value: 1, max: 2 } });
    const noSlot = entry("spontaneous", { slot3: { value: 0, max: 2 } });
    expect(splitSpellFields(spell({ level: { value: 1 } }), withSlot, actor(9)).lowerRankCastable).toBe(true);
    expect(splitSpellFields(spell({ level: { value: 1 } }), noSlot, actor(9)).lowerRankCastable).toBe(false);
    expect(splitSpellFields(spell({ level: { value: 4 } }), withSlot, actor(9)).lowerRankCastable).toBe(false);
  });
  it("a hex of a character who cannot yet lower its rank (maximum rank below 3 gives rank 1) is castable from rank 1 only", () => {
    const e = entry("spontaneous", { slot1: { value: 1, max: 2 } });
    expect(splitSpellFields(spell({ level: { value: 1 } }), e, actor(3)).lowerRankCastable).toBe(true);
    expect(splitSpellFields(spell({ level: { value: 2 } }), e, actor(3)).lowerRankCastable).toBe(false);
  });
});
