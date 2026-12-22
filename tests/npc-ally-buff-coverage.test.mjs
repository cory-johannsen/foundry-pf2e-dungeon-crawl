// tests/npc-ally-buff-coverage.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

// #981: real-population coverage audit with a ratchet (#935's pattern). The
// fixture is every active (1-3 action / free) NPC action in the installed pf2e
// system's compiled bestiary packs whose text names allies or a willing
// creature (minus inline saves/checks and Strike text), deduplicated by
// (name, text). Each entry records the family this grammar assigns
// (null = not offered) and why not. The golden rows make any grammar or
// compendium change an explicit diff; the offered count may only go up.
//
// Measured result for the open question in the plan: no real NPC ability
// qualifies as allyEffectSingle today. Profane Gift and Invigorating Passion
// carry more mechanics than one linked effect; the rest of the willing-ally
// population is prose-only. The single family is exercised by synthetic
// fixtures until a real positive appears.
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-ally-buff-audit.json', import.meta.url), 'utf8'),
);

const classify = (entry) => parseSelfAbility(entry.item)?.family ?? null;
const MIN_OFFERED = 12;
const KNOWN_REASONS = new Set([
  'recognized',
  'has a structural selfEffect (the #934 self path)',
  'heal (#1056/#1057)',
  'corpse/kill wording (#982)',
  'inline damage',
  'no linked effect item (prose-only)',
  'more than one linked effect',
  'a condition link beyond the linked effect',
  'other linked items beyond the linked effect',
  'a non-emanation template',
  'subject restriction outside the closed filter set',
  'sentence shape outside the ally-buff grammar',
  'text beyond the modeled clauses',
]);

describe('ally-buff parser coverage audit (#981)', () => {
  it('covers the whole ally-naming population', () => {
    expect(entries).toHaveLength(158); // #3610: Krell's Distracting Halfling left the audit (an event-history row now)
  });

  it("matches every entry's golden classification", () => {
    const mismatches = entries
      .filter((entry) => classify(entry) !== entry.family)
      .map((entry) => `${entry.creature}: ${entry.ability} (${entry.family} -> ${classify(entry)})`);
    expect(mismatches).toEqual([]);
  });

  it('only ever offers the ally families (#1056 adds allyHeal, #1772 the hear-command pair), and the offered count never drops (ratchet)', () => {
    const offered = entries.filter((entry) => classify(entry) !== null);
    expect(offered.length).toBeGreaterThanOrEqual(MIN_OFFERED);
    expect(offered.every((entry) => ['allyEffectArea', 'allyEffectSingle', 'allyHeal', 'hearCommandQuickened', 'telepathicStride'].includes(classify(entry)))).toBe(true);
  });

  it('records a known reason for every entry (recognized iff offered)', () => {
    for (const entry of entries) {
      expect(KNOWN_REASONS.has(entry.reason), `${entry.creature}: ${entry.ability}`).toBe(true);
      expect(entry.reason === 'recognized', `${entry.creature}: ${entry.ability}`).toBe(entry.family !== null);
    }
  });

  it('measured yield: 7 allyEffectArea, 0 allyEffectSingle, 5 allyHeal, 1 + 1 hear-command (#1772)', () => {
    const counts = { allyEffectArea: 0, allyEffectSingle: 0, allyHeal: 0, hearCommandQuickened: 0, telepathicStride: 0 };
    for (const entry of entries) if (classify(entry)) counts[classify(entry)] += 1;
    expect(counts).toEqual({ allyEffectArea: 7, allyEffectSingle: 0, allyHeal: 5, hearCommandQuickened: 1, telepathicStride: 1 });
  });
});
