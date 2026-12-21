import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runRecallKnowledge } from '../scripts/combat-leaves.mjs';
import { applyNpcRecallCheck, bestRecallSkill } from '../scripts/npc-check-recall.mjs';

// #3266 live failure: against a Goblin Warrior (live identificationDCs { skills: ['society'], standard: { dc: 13 } }) the Sage's best
// skill was nature; the system's own Recall Knowledge variant (pf2e 8.7.2, RecallKnowledgeActionVariant#use) sets the hidden DC only when
// the rolled statistic is in identificationDCs.skills, so the roll had no DC and nothing applied. RAW (sage.json): "attempting an arcana,
// nature, occultism, religion, or society check against the creature's Recall Knowledge DC": any of the five against the standard DC.
// The variant honours a caller-supplied `difficultyClass: { value, visible }` (`!e.difficultyClass` guard), so the module passes it.
const GOBLIN = { skills: ['society'], standard: { dc: 13 }, lore: { dc: 11 } };
const WOLF = { skills: ['nature'], standard: { dc: 15 }, lore: { dc: 13 } };

describe('runRecallKnowledge passes the DC it is given as a hidden difficultyClass', () => {
  let use;
  beforeEach(() => {
    use = vi.fn(async () => [{ outcome: 'success' }]);
    globalThis.game = { user: { flags: {}, update: vi.fn(async () => {}) }, pf2e: { actions: { get: () => ({ use }) } } };
    globalThis.foundry = globalThis.foundry ?? { utils: {} };
  });
  afterEach(() => { delete globalThis.game; });
  const target = { token: { object: { id: 'tok' } }, actor: {} };
  it('a numeric dc rides on difficultyClass { value, visible: false }', async () => {
    await runRecallKnowledge({}, target, { statistic: 'nature', dc: 13 });
    expect(use.mock.calls[0][0].difficultyClass).toEqual({ value: 13, visible: false });
  });
  it('no dc leaves it to the system (Magus\'s Analysis)', async () => {
    await runRecallKnowledge({}, target, { statistic: 'nature' });
    expect('difficultyClass' in use.mock.calls[0][0]).toBe(false);
  });
  it('a non-numeric dc is not passed', async () => {
    await runRecallKnowledge({}, target, { statistic: 'nature', dc: NaN });
    expect('difficultyClass' in use.mock.calls[0][0]).toBe(false);
  });
});

describe('the Sage rolls its best skill against the standard DC whatever the target lists', () => {
  const entry = { abilitySlug: 'sages-analysis', check: { kind: 'recallKnowledge', skills: ['arcana', 'nature', 'occultism', 'religion', 'society'] }, outcomes: { success: [], criticalSuccess: [] } };
  const sage = () => ({ id: 'c1', actor: { skills: { arcana: { mod: 3 }, nature: { mod: 9 }, occultism: { mod: 1 }, religion: { mod: 2 }, society: { mod: 4 } }, itemTypes: { effect: [] } } });
  const foe = (ids) => ({ id: 'a', name: 'Foe', actor: { identificationDCs: ids } });
  it.each([['Goblin Warrior', GOBLIN, 13], ['Wolf', WOLF, 15]])('%s: nature (best) is rolled against standard.dc %i', async (_n, ids, dc) => {
    const host = { recallKnowledge: vi.fn(async () => ({ rolled: true, outcome: 'success' })), applyDegree: vi.fn(async () => 'no effect'), createMark: vi.fn(async () => ({ id: 'n' })) };
    expect(bestRecallSkill(sage().actor, entry.check.skills)).toBe('nature');
    const r = await applyNpcRecallCheck({ combat: {}, combatant: sage(), item: { name: "Sage's Analysis" }, entry, target: foe(ids) }, host);
    expect(host.recallKnowledge).toHaveBeenCalledWith(expect.anything(), expect.anything(), { statistic: 'nature', dc });
    expect(r.tone).toBe('success');
  });
});
