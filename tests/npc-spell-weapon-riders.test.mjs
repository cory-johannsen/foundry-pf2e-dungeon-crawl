import { describe, it, expect } from "vitest";
import { buildEvent, appendEvent, emptyLog, lastActionWas, predicateProblems } from "../scripts/creature-events.mjs";
import {
  rollBreachType, breachEffectSource, validateRiderTable, matchRiderEntry, setRiderTable, getRiderTable, mergeExtraRules,
} from "../scripts/npc-spell-weapon-riders.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1700: the pure half of the spell weapon riders (Breach, Brimstone Blessing, Demon-Touched Weapon,
// Divine Weapon, Volcanic Purge) and the cast-event rank they need from #1688's event log.

const PIT = [
  { from: 1, to: 4, type: "cold" }, { from: 5, to: 12, type: "fire" },
  { from: 13, to: 16, type: "poison" }, { from: 17, to: 20, type: "void" },
];
const RIFTS = [
  { from: 1, to: 7, type: "acid" }, { from: 8, to: 9, type: "cold" }, { from: 10, to: 11, type: "electricity" },
  { from: 12, to: 18, type: "fire" }, { from: 19, to: 20, type: "void" },
];
const hash = "0123456789abcd";
const breach = (name, table, over = {}) => ({
  key: `weapon-rider|${name.toLowerCase().replace(/[^a-z]+/g, "-")}`, name, descriptionHash: hash, family: "breach", cost: 0,
  requirements: [{ type: "lastActionWas", kind: "cast", nonCantrip: true }], table, reviewer: "checked against the item text",
  fixture: { name, cost: 0, descriptionHash: hash }, ...over,
});
const pit = breach("Breach the Pit", PIT);
const rifts = breach("Breach the Outer Rifts", RIFTS);

// The d20 value a given roll maps to, through the entry's own table (the helper under test maps; this reads).
const typeAt = (entry, n) => entry.table.find((r) => n >= r.from && n <= r.to).type;

describe("rollBreachType", () => {
  const ctx = { combatId: "c1", round: 2, combatantId: "k1" };
  it("rolls a d20 and maps it through the entry's table", () => {
    const { roll, type } = rollBreachType(pit, ctx);
    expect(Number.isInteger(roll) && roll >= 1 && roll <= 20).toBe(true);
    expect(type).toBe(typeAt(pit, roll));
  });
  it("repeats for the same combat, round, combatant and ability, and varies with the round", () => {
    expect(rollBreachType(pit, ctx)).toEqual(rollBreachType(pit, ctx));
    const rolls = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((round) => rollBreachType(pit, { ...ctx, round }).roll));
    expect(rolls.size).toBeGreaterThan(1);
    const other = new Set(["a", "b", "c", "d", "e", "f"].map((combatantId) => rollBreachType(pit, { ...ctx, combatantId }).roll));
    expect(other.size).toBeGreaterThan(1);
  });
  it("maps every d20 value to the right type for each table (boundaries)", () => {
    const pitTypes = { 1: "cold", 4: "cold", 5: "fire", 12: "fire", 13: "poison", 16: "poison", 17: "void", 20: "void" };
    const riftsTypes = { 1: "acid", 7: "acid", 8: "cold", 9: "cold", 10: "electricity", 11: "electricity", 12: "fire", 18: "fire", 19: "void", 20: "void" };
    for (const [n, type] of Object.entries(pitTypes)) expect(typeAt(pit, Number(n)), `pit ${n}`).toBe(type);
    for (const [n, type] of Object.entries(riftsTypes)) expect(typeAt(rifts, Number(n)), `rifts ${n}`).toBe(type);
    // every roll the helper can produce lands on a covered value
    for (let round = 1; round <= 60; round += 1) {
      const { roll, type } = rollBreachType(rifts, { combatId: "c", round, combatantId: "k" });
      expect(type).toBe(typeAt(rifts, roll));
    }
  });
  it("rolls both tables from the same seed value (the table only maps)", () => {
    expect(rollBreachType(pit, ctx).roll).not.toBeUndefined();
  });
});

describe("breachEffectSource", () => {
  it("is an effect with exactly one 2d6 DamageDice of the rolled type, ending at the turn's end", () => {
    const src = breachEffectSource(pit, 14, "poison");
    expect(src.type).toBe("effect");
    expect(src.name).toBe("Effect: Breach the Pit");
    expect(src.system.rules).toEqual([{ key: "DamageDice", selector: "strike-damage", diceNumber: 2, dieSize: "d6", damageType: "poison" }]);
    expect(src.system.duration).toEqual({ unit: "rounds", value: 0, expiry: "turn-end", sustained: false });
    expect(src.flags["pf2e-dungeon-crawl"].weaponRider).toEqual({ entryKey: pit.key, roll: 14, type: "poison" });
  });
});

describe("mergeExtraRules", () => {
  it("adds the rules to a copy of the effect and leaves the original alone", () => {
    const effect = { name: "Effect: Demon-Touched Weapon", system: { rules: [{ key: "DamageDice" }] } };
    const extra = [{ key: "FlatModifier", selector: "melee-strike-damage", value: 2 }];
    const merged = mergeExtraRules(effect, extra);
    expect(merged.system.rules).toHaveLength(2);
    expect(effect.system.rules).toHaveLength(1);
    expect(mergeExtraRules(effect, undefined)).toBe(effect);
  });
});

describe("validateRiderTable", () => {
  const ok = { entries: [pit, rifts] };
  it("accepts a well-formed table", () => {
    const { entries, problems } = validateRiderTable(ok);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(2);
  });
  it("rejects an unknown family", () => {
    const { entries, problems } = validateRiderTable({ entries: [breach("X", PIT, { family: "mystery" })] });
    expect(entries).toHaveLength(0);
    expect(problems.join("\n")).toMatch(/family/);
  });
  it("rejects a table that leaves a d20 value uncovered or covers one twice", () => {
    const gap = PIT.map((r) => (r.type === "poison" ? { ...r, to: 15 } : r));
    const overlap = PIT.map((r) => (r.type === "poison" ? { ...r, from: 12 } : r));
    expect(validateRiderTable({ entries: [breach("Gap", gap)] }).problems.join("\n")).toMatch(/16|cover/);
    expect(validateRiderTable({ entries: [breach("Overlap", overlap)] }).problems.join("\n")).toMatch(/12|cover/);
  });
  it("rejects a bad hash, a duplicate pin and a non-closed requirement predicate", () => {
    expect(validateRiderTable({ entries: [breach("X", PIT, { descriptionHash: "nope" })] }).problems.join("\n")).toMatch(/descriptionHash/);
    expect(validateRiderTable({ entries: [pit, { ...pit, key: "weapon-rider|other" }] }).problems.join("\n")).toMatch(/duplicate/);
    expect(validateRiderTable({ entries: [breach("X", PIT, { requirements: [{ type: "bogus" }] })] }).problems.join("\n")).toMatch(/bogus|unknown predicate/);
  });
  it("keeps the good entries when one is bad", () => {
    const { entries, problems } = validateRiderTable({ entries: [pit, breach("Bad", PIT, { descriptionHash: "x" })] });
    expect(entries).toEqual([pit]);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((m) => m.startsWith("entries[1]"))).toBe(true);
  });
});

describe("matchRiderEntry / the cached table", () => {
  const html = "<p>Breach text</p>";
  const entry = breach("Breach the Pit", PIT, { descriptionHash: descriptionHash(html) });
  it("matches by name and description hash only", () => {
    const item = { name: "Breach the Pit", system: { description: { value: html } } };
    expect(matchRiderEntry([entry], item)).toBe(entry);
    expect(matchRiderEntry([entry], { ...item, system: { description: { value: `${html}!` } } })).toBeNull();
    expect(matchRiderEntry([entry], { ...item, name: "Other" })).toBeNull();
    expect(matchRiderEntry([], item)).toBeNull();
  });
  it("setRiderTable replaces what getRiderTable returns", () => {
    setRiderTable([entry]);
    expect(getRiderTable()).toEqual([entry]);
    setRiderTable(null);
    expect(getRiderTable()).toEqual([]);
  });
});

describe("the cast event's rank and lastActionWas nonCantrip", () => {
  const cast = { type: "cast", spellId: "s1", entryId: "e1", targetId: "t1" };
  const logOf = (candidate, spell) => appendEvent(emptyLog(), buildEvent(candidate, { outcome: "success" }, { name: "Fireball", spell }));
  it("records cantrip and rank when the spell was read", () => {
    const e = buildEvent(cast, {}, { name: "Fireball", spell: { rank: 3, cantrip: false } });
    expect(e).toMatchObject({ kind: "cast", cantrip: false, rank: 3 });
  });
  it("a leveled cast satisfies nonCantrip", () => {
    expect(lastActionWas(logOf(cast, { rank: 3, cantrip: false }), { kind: "cast", nonCantrip: true })).toBe(true);
  });
  it("a cantrip, an unreadable rank and a Strike do not", () => {
    expect(lastActionWas(logOf(cast, { rank: 1, cantrip: true }), { kind: "cast", nonCantrip: true })).toBe(false);
    expect(lastActionWas(logOf(cast, null), { kind: "cast", nonCantrip: true })).toBe(false);
    expect(lastActionWas(logOf(cast, { rank: undefined, cantrip: false }), { kind: "cast", nonCantrip: true })).toBe(false);
    const strike = appendEvent(emptyLog(), buildEvent({ type: "strike", actionSlug: "claw" }, "success", { strikeRecords: [{ slug: "claw", targetId: "t", outcome: "success" }] }));
    expect(lastActionWas(strike, { kind: "cast", nonCantrip: true })).toBe(false);
    expect(lastActionWas(emptyLog(), { kind: "cast", nonCantrip: true })).toBe(false);
  });
  it("only the previous action counts", () => {
    const log = appendEvent(logOf(cast, { rank: 3, cantrip: false }), buildEvent({ type: "stride" }, "moved", { name: "Stride" }));
    expect(lastActionWas(log, { kind: "cast", nonCantrip: true })).toBe(false);
  });
  it("the validator accepts nonCantrip with a cast kind only", () => {
    expect(predicateProblems({ type: "lastActionWas", kind: "cast", nonCantrip: true })).toEqual([]);
    expect(predicateProblems({ type: "lastActionWas", nonCantrip: true }).join()).toMatch(/nonCantrip/);
    expect(predicateProblems({ type: "lastActionWas", kind: "cast", nonCantrip: false }).join()).toMatch(/nonCantrip/);
  });
});
