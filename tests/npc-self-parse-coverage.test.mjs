// tests/npc-self-parse-coverage.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

// #934: the spec's data-driven coverage audit. The fixture is every active
// (1-3 action or free) NPC action in the installed pf2e system's compiled
// bestiary packs that carries a system.selfEffect, links an effect item in
// its text, or has a healing enricher -- deduplicated by (name, text). Each
// entry's `expected` family (null = not offered) is a snapshot of this
// parser's classification, so any grammar or compendium change is an
// explicit diff and #1024 can measure widened coverage against it. (Some
// parsed effect abilities are still dropped at runtime by the effect's own
// rule checks -- isUnsafeSelfEffectForNpc -- which this pure audit can't see.)
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);

const classify = (entry) => parseSelfAbility(entry.item)?.family ?? null;

describe('npc self-buff/heal parser coverage (#934)', () => {
  it('covers the whole 711-ability slice', () => {
    expect(entries).toHaveLength(711);
  });

  it('classifies the slice as 26 selfEffectAction / 6 linkedEffectSelf / 44 selfHeal / 7 allyEffectArea / 5 allyHeal / 4 areaHeal / 1 corpseCollect / 4 checkHeal / 614 not offered', () => {
    const counts = { selfEffectAction: 0, linkedEffectSelf: 0, selfHeal: 0, allyEffectArea: 0, allyEffectSingle: 0, allyHeal: 0, areaHeal: 0, corpseCollect: 0, checkHeal: 0, none: 0 };
    for (const entry of entries) counts[classify(entry) ?? 'none'] += 1;
    expect(counts).toEqual({ selfEffectAction: 26, linkedEffectSelf: 6, selfHeal: 44, allyEffectArea: 7, allyEffectSingle: 0, allyHeal: 5, areaHeal: 4, corpseCollect: 1, checkHeal: 4, none: 614 });
  });

  it("matches every entry's snapshot classification", () => {
    const mismatches = entries
      .filter((entry) => classify(entry) !== entry.expected)
      .map((entry) => `${entry.actor}: ${entry.name} (${entry.expected} -> ${classify(entry)})`);
    expect(mismatches).toEqual([]);
  });
});
