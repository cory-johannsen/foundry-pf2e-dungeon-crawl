// tests/dungeon-combat-spell-slot-wiring.test.mjs
//
// Structural guard for #620: every ready-spell candidate builder in
// getPendingAgentTurn must chain hasSpellSlotRemaining right after
// hasSpellUsesRemaining. The 12-filter-site (plus inline sites) wiring has no behavioral unit coverage,
// so a missed site would silently keep the exhausted-slot bug.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const SRC = readCombatSource();
const USES_FILTER = ".filter(hasSpellUsesRemaining)";
const SLOT_FILTER = ".filter((spell) => hasSpellSlotRemaining(spell, entry))";
const EXPECTED_SITES = 12;

function lineOf(offset) {
  return SRC.slice(0, offset).split("\n").length;
}

describe("#620 spell-slot check wiring in dungeon-combat.mjs", () => {
  it("imports hasSpellSlotRemaining from ./agent-candidates.mjs", () => {
    // #2728 PR 11: getPendingAgentTurn moved to combat-agent-turn.mjs, so the import sits in the combined source's second agent-candidates import
    const ms = [...SRC.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.\/agent-candidates\.mjs"/g)];
    expect(ms.length, "no import from ./agent-candidates.mjs found").toBeGreaterThan(0);
    expect(ms.some((m) => /\bhasSpellSlotRemaining\b/.test(m[1]))).toBe(true);
  });

  it(`has exactly ${EXPECTED_SITES} ${USES_FILTER} candidate-builder sites`, () => {
    expect(SRC.split(USES_FILTER).length - 1).toBe(EXPECTED_SITES);
  });

  it("chains hasSpellSlotRemaining immediately after every hasSpellUsesRemaining filter", () => {
    const offenders = [];
    let from = 0;
    for (;;) {
      const at = SRC.indexOf(USES_FILTER, from);
      if (at === -1) break;
      const end = at + USES_FILTER.length;
      const after = SRC.slice(end).replace(/^\s+/, "");
      if (!after.startsWith(SLOT_FILTER)) offenders.push(lineOf(at));
      from = end;
    }
    expect(offenders, `hasSpellUsesRemaining filter(s) not followed by the slot filter at line(s): ${offenders.join(", ")}`).toEqual([]);
  });

  it("pairs every inline hasSpellUsesRemaining(spell) call with hasSpellSlotRemaining(spell, entry)", () => {
    // #1019: a few sites check inline (`!hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)`)
    // rather than via the .filter chain. Each inline uses-check must be paired right after.
    const INLINE_USES = "hasSpellUsesRemaining(spell)";
    const INLINE_PAIR = /hasSpellUsesRemaining\(spell\)\s*\|\|\s*!hasSpellSlotRemaining\(spell, entry\)/g;
    const inlineUses = SRC.split(INLINE_USES).length - 1;
    const inlinePairs = (SRC.match(INLINE_PAIR) ?? []).length;
    expect(inlinePairs, "an inline hasSpellUsesRemaining(spell) is missing its slot check").toBe(inlineUses);
  });

  it("has one hasSpellSlotRemaining(spell, entry) call per hasSpellUsesRemaining site (filter or inline)", () => {
    const calls = SRC.split("hasSpellSlotRemaining(spell, entry)").length - 1;
    const filterSites = SRC.split(USES_FILTER).length - 1;
    const inlineSites = SRC.split("hasSpellUsesRemaining(spell)").length - 1;
    expect(calls).toBe(filterSites + inlineSites);
  });
});
