// tests/npc-summon-coverage.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSummonAbility } from '../scripts/npc-summon-parse.mjs';

// #983: real-population coverage audit with a ratchet (#935's pattern). The
// fixture is every NPC action item in the installed pf2e system's compiled
// bestiary packs whose text contains "summon" or "conjur" (deduplicated by
// name and text): 71 distinct items. Each entry records the shape this
// grammar assigns (null = not offered) and why not. The golden rows make any
// grammar or compendium change an explicit diff; the offered count may only
// go up.
//
// Measured result (#1069 adds the two graveknight Phantom Mount rows as derivedMount): the four genuine first-slice abilities parse (Summon
// Steed, Spider Minions, Summon Aquatic Ally, Spirit Blades). Ritual Gate is
// behind a kill requirement the module doesn't track, Phantom Mount is #1069,
// and the rest are storms, visions, disguises, passives or summon-adjacent
// text outside the grammar (Summon Pack, Shadow Doubles, Swift Summon, ...).
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-summon-audit.json', import.meta.url), 'utf8'),
);

const classify = (entry) => parseSummonAbility(entry.item)?.shape ?? null;
const MIN_OFFERED = 6;
const KNOWN_REASONS = new Set([
  'recognized',
  'spell-derived mount (#1069)',
  'kill requirement (corpse/kill wording is unmodeled)',
  'not an action (passive, reaction or free)',
  'summon outside the grammar (no named creature, rank or reviewed table entry)',
  'not a creature or object summon (storm, vision, disguise, ...)',
]);

describe('summon parser coverage audit (#983)', () => {
  it('covers the whole summon/conjure-text population', () => {
    expect(entries).toHaveLength(71);
  });

  it("matches every entry's golden classification", () => {
    const mismatches = entries
      .filter((entry) => classify(entry) !== entry.shape)
      .map((entry) => `${entry.creature}: ${entry.ability} (${entry.shape} -> ${classify(entry)})`);
    expect(mismatches).toEqual([]);
  });

  it('only ever grows the offered count (ratchet)', () => {
    const offered = entries.filter((entry) => classify(entry) !== null);
    expect(offered.length).toBeGreaterThanOrEqual(MIN_OFFERED);
  });

  it('records a known reason for every entry, and "recognized" exactly for the offered ones', () => {
    for (const entry of entries) {
      expect(KNOWN_REASONS.has(entry.reason), `${entry.creature}: ${entry.ability} -> ${entry.reason}`).toBe(true);
      expect(entry.reason === 'recognized').toBe(entry.shape !== null);
    }
  });

  it('pins the first-slice abilities to their shapes', () => {
    const shapeOf = (ability) => entries.find((e) => e.ability === ability)?.shape;
    expect(shapeOf('Summon Steed')).toBe('namedCreature');
    expect(shapeOf('Spider Minions')).toBe('namedCreature');
    expect(shapeOf('Summon Aquatic Ally')).toBe('summonSpell');
    expect(shapeOf('Spirit Blades')).toBe('conjuredObjects');
    expect(shapeOf('Ritual Gate')).toBeNull();
    // #1069: the two graveknight rows parse (derivedMount); Ripnugget's reworded variant does not.
    const phantom = entries.filter((e) => e.ability === 'Phantom Mount');
    expect(phantom.map((e) => e.shape)).toEqual(['derivedMount', 'derivedMount', null]);
  });

  it('never offers a storm, vision, boulder or debris summon', () => {
    for (const name of ['Call Down the Storm', 'Conjure Storm', 'Sublime Vision', 'Boulder Roll', 'Liberate the Earth', 'Muster Animals']) {
      const entry = entries.find((e) => e.ability === name);
      if (entry) expect(classify(entry)).toBeNull();
    }
  });
});
