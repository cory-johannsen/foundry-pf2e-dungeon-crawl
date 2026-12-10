// tests/dungeon-combat-swallow-offguard-npc.test.mjs
// #1421 Task 5 extension: the swallower is Off-Guard to a swallowed NPC's
// npcStrike and multiStrike attacks too, for that attack only.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getPendingAgentTurn, applyAgentDecision } from '../scripts/dungeon-combat.mjs';
import { ability, strike, opponent, setup, installStrikeGlobals } from './helpers/npc-strike-fixture.mjs';

const MODULE = 'pf2e-dungeon-crawl';

/** The swallowed NPC (hostile side) sits in "maw" (party side); returns what the swallower had mid-attack. */
async function swallow(combat, npc, maw, strikes) {
  maw.actor.itemTypes.effect = [];
  maw.token.elevation = 0;
  const created = [];
  maw.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => docs.map((d) => {
    const e = { id: `fx${created.length}`, ...d, delete: vi.fn(async () => { maw.actor.itemTypes.effect = maw.actor.itemTypes.effect.filter((x) => x !== e); }) };
    created.push(e);
    maw.actor.itemTypes.effect = [...maw.actor.itemTypes.effect, e];
    return e;
  }));
  combat.combatants = Object.assign([...combat.combatants], { get: (id) => combat.combatants.find((c) => c.id === id) });
  for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
  combat.unsetFlag = vi.fn(async () => {});
  await combat.setFlag(MODULE, 'swallows', { npc: { swallowerId: 'maw', damage: '2d6', rupture: 20, size: 'huge', targetSize: 'med', escapeDc: 25, restoreElevation: 0, effectIds: [], appliedConditions: [] } });
  const seen = [];
  for (const s of strikes) for (const v of s.variants) {
    const inner = v.roll;
    v.roll = vi.fn(async (...a) => { seen.push(maw.actor.itemTypes.effect.map((e) => e.flags?.[MODULE]?.swallowOffGuardOrigin)); return inner(...a); });
  }
  return { created, seen };
}

beforeEach(() => installStrikeGlobals());

describe('swallowed NPC attacks make the swallower Off-Guard (#1421)', () => {
  it('npcStrike (each in reach): every Strike lands while Off-Guard, effect gone afterwards', async () => {
    const spike = strike('spike');
    const item = ability({ name: 'Spike Storm', description: '<p>The mithral golem makes a spike Strike against each target within its reach. These attacks count toward the mithral golem\'s multiple attack penalty, but its multiple attack penalty doesn\'t increase until after all the attacks.</p>', cost: 3 });
    const maw = opponent('maw', 1, 1);
    const { combat, npc } = setup({ item, strikes: [spike], opponents: [maw], picks: [{ type: 'npcStrike', slug: 'spike-storm', targetId: 'maw' }] });
    const { created, seen } = await swallow(combat, npc, maw, [spike]);
    const pending = await getPendingAgentTurn(combat);
    const cand = pending.candidates.find((c) => c.type === 'npcStrike');
    expect(cand).toBeTruthy();
    await applyAgentDecision(combat, 'npc', cand.id, 'r');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.includes('npc'))).toBe(true);
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((e) => e.delete.mock.calls.length === 1)).toBe(true);
    expect(maw.actor.itemTypes.effect).toEqual([]);
  });

  it('multiStrike bundle: the Strikes land while Off-Guard, effect gone afterwards', async () => {
    const claw = strike('claw');
    const item = ability({ name: 'Frenzy', description: '<p>The creature makes two claw Strikes in any order.</p>', cost: 2 });
    const maw = opponent('maw', 1, 1);
    const { combat, npc } = setup({ item, strikes: [claw], opponents: [maw], picks: [] });
    const { created, seen } = await swallow(combat, npc, maw, [claw]);
    const pending = await getPendingAgentTurn(combat);
    const cand = pending.candidates.find((c) => c.type === 'multiStrike');
    expect(cand).toBeTruthy();
    await applyAgentDecision(combat, 'npc', cand.id, 'r');
    expect(seen.length).toBe(2);
    expect(seen.every((s) => s.includes('npc'))).toBe(true);
    expect(created.every((e) => e.delete.mock.calls.length === 1)).toBe(true);
    expect(maw.actor.itemTypes.effect).toEqual([]);
  });
});
