// tests/aura-linked-dismiss.test.mjs
import { describe, it, expect, vi } from 'vitest';
import {
  shouldDismiss,
  dismissCandidates,
  executeDismiss,
  gmDismiss,
  postDismissCard,
  bindDismissCard,
} from '../scripts/aura-linked-save.mjs';

// #1097: Dismiss for lasting aura effects (the Naiad Queen's blindness).
const MODULE = 'pf2e-dungeon-crawl';
const queenActor = { uuid: 'Actor.queen' };
const queen = { id: 'queen', name: 'Naiad Queen', actor: queenActor, token: { disposition: -1 } };

const dismissibleEffect = (overrides = {}) => ({
  id: 'fx1',
  uuid: 'Actor.pc1.Item.fx1',
  name: 'Focus Beauty: blinded until vision is restored',
  flags: { [MODULE]: { dismissible: { sourceActorUuid: 'Actor.queen', sourceTokenUuid: null, conditions: ['blinded'] } } },
  delete: vi.fn(async () => {}),
  ...overrides,
});
const targetCombatant = (id, disposition, effects, extra = {}) => ({
  id,
  name: id,
  token: { disposition },
  actor: { itemTypes: { effect: effects }, decreaseCondition: vi.fn(async () => {}), ...extra },
});
const combatOf = (...combatants) => ({ combatants: combatants });

describe('shouldDismiss', () => {
  it('a dismissible effect of this source on an ally or a neutral creature', () => {
    expect(shouldDismiss(dismissibleEffect(), queen, targetCombatant('ally', -1, []))).toBe(true);
    expect(shouldDismiss(dismissibleEffect(), queen, targetCombatant('neutral', 0, []))).toBe(true);
  });
  it('never on an enemy: dismissing would only help the enemy', () => {
    expect(shouldDismiss(dismissibleEffect(), queen, targetCombatant('pc', 1, []))).toBe(false);
  });
  it('never a non-dismissible effect, or another source\'s', () => {
    expect(shouldDismiss({ flags: { [MODULE]: {} } }, queen, targetCombatant('ally', -1, []))).toBe(false);
    const other = dismissibleEffect({ flags: { [MODULE]: { dismissible: { sourceActorUuid: 'Actor.other' } } } });
    expect(shouldDismiss(other, queen, targetCombatant('ally', -1, []))).toBe(false);
  });
});

describe('dismissCandidates', () => {
  it('offers one Dismiss (cost 1, concentrate) listing the live effects on allies and neutrals', () => {
    const fx = dismissibleEffect();
    const combat = combatOf(queen, targetCombatant('ally', -1, [fx]), targetCombatant('pc', 1, [dismissibleEffect({ id: 'fx2', uuid: 'Actor.pc.Item.fx2' })]));
    const candidates = dismissCandidates(queen, combat);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ type: 'dismissBeauty', slug: 'dismiss-beauty', cost: 1, traits: ['concentrate'], effectIds: [fx.uuid] });
    expect(candidates[0].summary).toMatch(/ally/);
  });
  it('none when every dismissible effect is on an enemy or there are none', () => {
    const combat = combatOf(queen, targetCombatant('pc', 1, [dismissibleEffect()]));
    expect(dismissCandidates(queen, combat)).toEqual([]);
    expect(dismissCandidates(queen, combatOf(queen))).toEqual([]);
  });
  it('ignores non-dismissible effects', () => {
    const plain = { uuid: 'x', flags: { [MODULE]: {} }, delete: vi.fn() };
    expect(dismissCandidates(queen, combatOf(queen, targetCombatant('ally', -1, [plain])))).toEqual([]);
  });
});

describe('executeDismiss', () => {
  it('removes the effect and the condition it stands for, and announces it', async () => {
    const fx = dismissibleEffect();
    const ally = targetCombatant('ally', -1, [fx]);
    const combat = combatOf(queen, ally);
    const [candidate] = dismissCandidates(queen, combat);
    const announce = vi.fn(async () => {});
    const result = await executeDismiss(queen, candidate, { combat, announce });
    expect(fx.delete).toHaveBeenCalled();
    expect(ally.actor.decreaseCondition).toHaveBeenCalledWith('blinded', { forceRemove: true });
    expect(announce).toHaveBeenCalledWith(expect.stringContaining('Naiad Queen'));
    expect(result).toMatchObject({ performed: true, tone: 'neutral', attacks: 0 });
  });

  it('is not performed when the effect is already gone', async () => {
    const combat = combatOf(queen, targetCombatant('ally', -1, []));
    const result = await executeDismiss(queen, { effectIds: ['Actor.ally.Item.gone'] }, { combat, announce: vi.fn() });
    expect(result).toEqual({ performed: false });
  });
});

describe('gmDismiss', () => {
  it('removes any dismissible effect, whoever the source or target', async () => {
    const fx = dismissibleEffect();
    const parent = { decreaseCondition: vi.fn(async () => {}) };
    fx.parent = parent;
    expect(await gmDismiss(fx)).toBe(true);
    expect(fx.delete).toHaveBeenCalled();
    expect(parent.decreaseCondition).toHaveBeenCalledWith('blinded', { forceRemove: true });
  });
  it('leaves a non-dismissible effect alone', async () => {
    const plain = { flags: { [MODULE]: {} }, delete: vi.fn() };
    expect(await gmDismiss(plain)).toBe(false);
    expect(plain.delete).not.toHaveBeenCalled();
  });
});

describe('the GM card', () => {
  it('posts a whispered card carrying the effect uuid', async () => {
    const createMessage = vi.fn(async () => {});
    const ok = await postDismissCard(dismissibleEffect(), { name: 'Pip', actor: {} }, { createMessage, gmIds: () => ['gm1'] });
    expect(ok).toBe(true);
    const data = createMessage.mock.calls[0][0];
    expect(data.whisper).toEqual(['gm1']);
    expect(data.content).toContain('data-aura-dismiss="Actor.pc1.Item.fx1"');
    expect(data.flags[MODULE].auraDismissCard).toEqual({ effectUuid: 'Actor.pc1.Item.fx1' });
  });

  it('the button dismisses the effect for the GM only', async () => {
    const fx = dismissibleEffect();
    fx.parent = { decreaseCondition: vi.fn(async () => {}) };
    let handler;
    const button = { addEventListener: (_e, fn) => { handler = fn; }, disabled: false };
    const root = { querySelector: (sel) => (sel === '[data-aura-dismiss]' ? button : null), querySelectorAll: () => [] };
    const message = { flags: { [MODULE]: { auraDismissCard: { effectUuid: fx.uuid } } } };
    bindDismissCard(message, root, { isGM: () => true, fromUuid: async () => fx, notify: vi.fn() });
    await handler({ preventDefault() {} });
    expect(fx.delete).toHaveBeenCalled();

    const fx2 = dismissibleEffect();
    let handler2;
    const button2 = { addEventListener: (_e, fn) => { handler2 = fn; } };
    bindDismissCard(message, { querySelector: () => button2, querySelectorAll: () => [] }, { isGM: () => false, fromUuid: async () => fx2, notify: vi.fn() });
    await handler2?.({ preventDefault() {} });
    expect(fx2.delete).not.toHaveBeenCalled();
  });
});
