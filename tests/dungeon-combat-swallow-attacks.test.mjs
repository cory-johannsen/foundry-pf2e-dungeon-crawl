// tests/dungeon-combat-swallow-attacks.test.mjs
// #1421 Task 5: a swallowed AI creature attacks only the swallower, only with
// unarmed or light weapons, and the swallower is Off-Guard to those attacks
// (just for the attack). The swallower never targets what it swallowed.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getPendingAgentTurn, applyAgentDecision } from '../scripts/dungeon-combat.mjs';
import { installGlobals, makeCombatant, makeCombat, makeStrike } from './helpers/feat-execution-fixture.mjs';

const MODULE = 'pf2e-dungeon-crawl';

const weapon = (id, bulk) => ({ id, slug: id, type: 'weapon', system: { category: 'martial', range: null, bulk: { value: bulk }, equipped: { carryType: 'held', handsHeld: 1 }, traits: { value: [] } } });
const unarmed = (id) => ({ id, slug: id, type: 'melee', system: { range: null, traits: { value: [] } } });

function mk(opts) {
  const c = makeCombatant(opts);
  c.actor.itemTypes.effect = [];
  c.token.elevation = 0;
  return c;
}

/** swallowed (AI party-side) inside swallower (hostile); a second hostile goblin elsewhere. */
async function board({ swallowedStrikes, swallowerStrikes = [], swallowedFlags = {} } = {}) {
  const swallowed = mk({ id: 'prey', gx: 3, gy: 1, disposition: 1, actions: swallowedStrikes });
  const swallower = mk({ id: 'maw', gx: 3, gy: 1, disposition: -1, actions: swallowerStrikes });
  const gob = mk({ id: 'gob', gx: 3, gy: 1, disposition: -1 });
  const created = [];
  swallower.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => docs.map((d, i) => {
    const e = { id: `fx${created.length + i}`, ...d, delete: vi.fn(async () => { swallower.actor.itemTypes.effect = swallower.actor.itemTypes.effect.filter((x) => x !== e); }) };
    created.push(e);
    swallower.actor.itemTypes.effect = [...swallower.actor.itemTypes.effect, e];
    return e;
  }));
  const others = [swallower, gob];
  const combat = makeCombat(swallowed, others, { picks: [] });
  combat.combatants = Object.assign([swallowed, ...others], { get: (id) => [swallowed, ...others].find((c) => c.id === id) });
  for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
  combat.unsetFlag = vi.fn(async () => {});
  await combat.setFlag(MODULE, 'swallows', { prey: { swallowerId: 'maw', damage: '2d6', rupture: 20, size: 'huge', targetSize: 'med', escapeDc: 25, restoreElevation: 0, effectIds: [], appliedConditions: [] } });
  return { swallowed, swallower, gob, combat, created, ...swallowedFlags };
}

const strikes = (pending) => pending.candidates.filter((c) => c.type === 'strike');

beforeEach(() => installGlobals());

describe('a swallowed AI creature attacks (#1421)', () => {
  it('is offered only legal attacks (unarmed, light weapon) and only the swallower as target', async () => {
    const dagger = makeStrike(weapon('dagger', 0.1));
    const fist = makeStrike(unarmed('fist'));
    const greatsword = makeStrike(weapon('greatsword', 2));
    const { combat } = await board({ swallowedStrikes: [dagger, fist, greatsword] });
    const pending = await getPendingAgentTurn(combat);
    const offered = strikes(pending).map((c) => `${c.actionSlug}>${c.targetId}`).sort();
    expect(offered).toEqual(['dagger>maw', 'fist>maw']);
  });

  it('is offered no other target for any candidate, goblin included', async () => {
    const fist = makeStrike(unarmed('fist'));
    const { combat } = await board({ swallowedStrikes: [fist] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.filter((c) => c.targetId === 'gob')).toEqual([]);
    expect(pending.context.opponents.map((o) => o.id)).toEqual(['maw']);
  });

  it('makes the swallower Off-Guard for that Strike only, then removes it', async () => {
    const fist = makeStrike(unarmed('fist'));
    const { swallowed, swallower, combat, created } = await board({ swallowedStrikes: [fist] });
    let during = null;
    fist.variants[0].roll.mockImplementation(async () => {
      during = swallower.actor.itemTypes.effect.map((e) => e.flags?.[MODULE]?.swallowOffGuardOrigin);
    });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, 'prey', 'strike:fist:maw', 'r');
    expect(fist.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(during).toEqual(['prey']);
    expect(created).toHaveLength(1);
    expect(created[0].delete).toHaveBeenCalled();
    expect(swallower.actor.itemTypes.effect).toEqual([]);
    expect(swallowed.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('removes the Off-Guard even when the Strike throws', async () => {
    const fist = makeStrike(unarmed('fist'));
    const { swallower, combat } = await board({ swallowedStrikes: [fist] });
    fist.variants[0].roll.mockRejectedValue(new Error('boom'));
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, 'prey', 'strike:fist:maw', 'r').catch(() => {});
    expect(swallower.actor.itemTypes.effect).toEqual([]);
  });
});

describe('the swallower attacks (#1421)', () => {
  it('is never offered a swallowed creature as a target, other foes remain', async () => {
    const claw = makeStrike(unarmed('claw'));
    const { swallower, combat } = await board({ swallowedStrikes: [], swallowerStrikes: [claw] });
    const other = mk({ id: 'pc2', gx: 3, gy: 1, disposition: 1, type: 'character' });
    combat.combatants.push(other); other.parent = combat; other.combat = combat;
    combat.combatant = swallower;
    combat.getFlag(MODULE, 'agentTurnState').combatantId = 'maw';
    const pending = await getPendingAgentTurn(combat);
    const targets = pending.candidates.map((c) => c.targetId).filter(Boolean);
    expect(targets).not.toContain('prey');
    expect(targets).toContain('pc2');
  });
});
