import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable } from '../scripts/npc-own-state.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, realItem, weapon, world, installEffectDocs } from './helpers/own-state-world.mjs';

// #3272: Dueling Dance and Close Ranks (the #1686 own-state family) create through the funnel: a second use refreshes the copy the actor
// already has (live: an item in actor.itemTypes.effect, source in sourceId / _stats.compendiumSource / flags.core.sourceId) and never adds a second.
beforeEach(() => {
  installGlobals();
  installEffectDocs();
  setOwnStateTable(TABLE);
});
afterEach(() => {
  setOwnStateTable(null);
  vi.restoreAllMocks();
});

// The offer is the quality gate (it stops offering a second use once the effect is on), so the second use is the candidate the first offer
// made, executed again: the offer racing with another segment's use, or a stale picked candidate.
async function candidateOf(w, item) {
  const entry = (await computeNpcSelfEntries(w.combat, w.npc, 3)).find((e) => e.itemId === item.id);
  expect(entry, 'offered').toBeTruthy();
  return { type: 'npcSelf', family: entry.family, itemId: item.id, targetId: entry.targetId ?? null };
}

describe.each([
  ['Dueling Dance', (item) => world({ items: [item, weapon('Rapier')] })],
  ['Close Ranks', (item) => world({ items: [item] })],
])('%s used twice (#3272)', (name, build) => {
  it('leaves ONE effect, refreshed, and still reports performed', async () => {
    const item = realItem(name);
    const w = build(item);
    const candidate = await candidateOf(w, item);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toMatchObject({ performed: true });
    const [made] = w.actor.itemTypes.effect;
    made.update = vi.fn(async () => {});
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toMatchObject({ performed: true });
    expect(w.actor.created).toHaveLength(1);
    expect(w.actor.itemTypes.effect).toHaveLength(1);
    expect(made.update).toHaveBeenCalledTimes(1);
  });
});
