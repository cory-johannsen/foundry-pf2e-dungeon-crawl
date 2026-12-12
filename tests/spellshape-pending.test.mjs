// #1856: extendRange is an executable spellshape kind (Reach Spell): the runnable
// check, the pure range widening and the candidate rewrite.
import { describe, it, expect } from "vitest";
import { modificationRunnable, EXECUTABLE_KINDS, widenSpellRanges, applyPendingSpellshape, WASTES_SPELLSHAPE_NOTE } from "../scripts/spellshape-pending.mjs";

const REACH = { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } };
const pending = (modification) => ({ slug: "reach-spell", modification, setAtAction: 1 });
const cast = () => ({ id: "cast:s:o1", type: "cast", spellId: "s", entryId: "e", targetId: "o1", cost: 2, summary: "Spell vs Orc" });
const attack = () => ({ id: "castAttack:r:o1", type: "castAttack", spellId: "s", entryId: "e", targetId: "o1", cost: 2, summary: "Ray vs Orc" });
const burst = () => ({ id: "castArea:b:opponent:o1", type: "castArea", centerType: "opponent", centerId: "o1", cost: 2, affectedIds: ["o1"], summary: "Burst" });
const emanation = () => ({ id: "castArea:e:self", type: "castArea", centerType: "self", centerId: null, cost: 2, affectedIds: ["o1"], summary: "Emanation" });
const heal = { id: "castHeal:h:a", type: "castHeal", cost: 2, summary: "Heal" };
const stride = { id: "stride:t", type: "stride", cost: 1, summary: "Stride" };

describe("modificationRunnable for extendRange (#1856)", () => {
  it("is an executable kind", () => expect(EXECUTABLE_KINDS).toContain("extendRange"));
  it("accepts a positive integer feet with an absent or positive integer touchFeet", () => {
    expect(modificationRunnable({ kind: "extendRange", feet: 30 })).toBe(true);
    expect(modificationRunnable({ kind: "extendRange", feet: 30, touchFeet: 30 })).toBe(true);
  });
  it("rejects zero, fractional, missing and bad touchFeet", () => {
    for (const bad of [{ feet: 0 }, { feet: 2.5 }, { feet: "30" }, {}, { feet: 30, touchFeet: 0 }, { feet: 30, touchFeet: 1.5 }, { feet: 30, touchFeet: "30" }]) {
      expect(modificationRunnable({ kind: "extendRange", ...bad })).toBe(false);
    }
  });
  it("extraTargets and changeDamageType stay non-executable", () => {
    expect(modificationRunnable({ kind: "extraTargets", count: 1 })).toBe(false);
    expect(modificationRunnable({ kind: "changeDamageType", from: ["fire"], to: "cold" })).toBe(false);
  });
});

describe("widenSpellRanges", () => {
  it("adds feet/grid squares to a ranged spell and does not mutate the input", () => {
    const spells = [{ id: "a", rangeSquares: 6 }];
    const out = widenSpellRanges(spells, REACH, 5);
    expect(out[0].rangeSquares).toBe(12);
    expect(spells[0].rangeSquares).toBe(6);
    expect(out[0]).not.toBe(spells[0]);
  });
  it("a touch spell becomes touchFeet, not touch plus 30", () => {
    expect(widenSpellRanges([{ id: "t", touch: true, rangeSquares: 1 }], REACH, 5)[0].rangeSquares).toBe(6);
  });
  it("honors the grid distance", () => {
    expect(widenSpellRanges([{ rangeSquares: 3 }], REACH, 10)[0].rangeSquares).toBe(6);
  });
  it("a touch spell with no touchFeet on the record is left unchanged", () => {
    expect(widenSpellRanges([{ touch: true, rangeSquares: 1 }], { kind: "extendRange", feet: 30 }, 5)[0].rangeSquares).toBe(1);
  });
  it("another kind (or no record) returns the same array", () => {
    const spells = [{ rangeSquares: 6 }];
    expect(widenSpellRanges(spells, { kind: "extraDice", dice: "1d6", damageType: "fire" }, 5)).toBe(spells);
    expect(widenSpellRanges(spells, null, 5)).toBe(spells);
  });
});

describe("non-spell candidates while a spellshape is pending (#2190)", () => {
  it("carry the wastes note; endTurn stays plain; ids unchanged; the input is not mutated", () => {
    const strikeC = { id: "strike:o1", type: "strike", cost: 1, summary: "Strike Orc" };
    const endTurn = { id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" };
    const out = applyPendingSpellshape([stride, strikeC, endTurn], pending(REACH));
    expect(out.map((c) => c.id)).toEqual(["stride:t", "strike:o1", "endTurn"]);
    expect(out[0].summary).toBe("Stride" + WASTES_SPELLSHAPE_NOTE);
    expect(out[1].summary).toBe("Strike Orc [wastes the pending spellshape]");
    expect(out[2]).toBe(endTurn);
    expect(stride.summary).toBe("Stride");
  });
});

describe("applyPendingSpellshape with extendRange", () => {
  it("keeps ranged spell candidates and suffixes the summary", () => {
    const [c, a] = applyPendingSpellshape([cast(), attack()], pending(REACH));
    expect(c).toMatchObject({ id: "cast:s:o1", spellshape: { slug: "reach-spell", modification: REACH } });
    expect(c.summary).toBe("Spell vs Orc [Reach Spell: +30 ft range]");
    expect(a.summary).toBe("Ray vs Orc [Reach Spell: +30 ft range]");
  });
  it("keeps a burst centred on a creature (it has a range) and filters a self emanation (no range)", () => {
    expect(applyPendingSpellshape([burst(), emanation()], pending(REACH)).map((c) => c.id)).toEqual(["castArea:b:opponent:o1"]);
  });
  it("filters spell types it cannot widen and keeps non-spell candidates; a second spellshape feat is dropped", () => {
    const second = { id: "feat:x", type: "feat", kind: "spellshape", cost: 1, summary: "Other" };
    expect(applyPendingSpellshape([heal, stride, second], pending(REACH)).map((c) => c.id)).toEqual(["stride:t"]);
  });
  it("a pending extraTargets or changeDamageType record still filters every spell candidate", () => {
    for (const mod of [{ kind: "extraTargets", count: 1 }, { kind: "changeDamageType", from: ["fire"], to: "cold" }]) {
      expect(applyPendingSpellshape([cast(), attack(), burst(), stride], pending(mod)).map((c) => c.id)).toEqual(["stride:t"]);
    }
  });
});
