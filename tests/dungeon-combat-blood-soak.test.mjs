import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setCorpseTable } from '../scripts/npc-corpse-table.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { corpseToken, rec, scene, installGlobals } from './helpers/corpse-exception-harness.mjs';

// #2088: Blood Soak through the reviewed corpse table, on the real 8.7.2 items (tests/fixtures/blood-soak-items.json).
const FIX = JSON.parse(readFileSync(new URL('./fixtures/blood-soak-items.json', import.meta.url), 'utf8')).entries;
const BLOOD_UUID = 'Compendium.pf2e.bestiary-effects.Item.Effect: Blood Soak';
const bloodDoc = {
  slug: 'effect-blood-soak', name: 'Effect: Blood Soak',
  system: { rules: [{ key: 'FlatModifier', selector: 'damage', type: 'status', value: 4 }], duration: { unit: 'minutes', value: 1, expiry: 'turn-start', sustained: false } },
  toObject() { return { _id: 'x', name: this.name, type: 'effect', slug: this.slug, system: { rules: this.system.rules, duration: this.system.duration } }; },
};
const itemFor = (variant, id = 'bs1') => {
  const f = FIX.find((e) => e.variant === variant);
  return { ...structuredClone(f.item), id, slug: null, uuid: `Actor.npc.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
};

let state;
beforeEach(() => { state = installGlobals({ [BLOOD_UUID]: bloodDoc }); });
afterEach(() => { setCorpseTable(null); delete globalThis.game; });

/** A scene: the Redcap is combatant `c1` (disposition -1); each corpse is a defeated combatant with its own token. */
function board(item, corpses, opts = {}) {
  const tokens = corpses.map((c) => corpseToken(c.id, c.x ?? 100, c.y ?? 0, c.record ?? rec(state.worldTime - 30, { helpedKillBy: ['c1'] })));
  const ctx = scene([item], { hp: 30, tokens, ...opts });
  for (const c of corpses) {
    ctx.combat.combatants.push({ id: `cb-${c.id}`, tokenId: c.id, token: { id: c.id, disposition: c.disposition ?? 1 }, isDefeated: true, actor: { type: 'npc' } });
  }
  return { ...ctx, tokens };
}
const offered = async (ctx) => (await computeNpcSelfEntries(ctx.combat, ctx.combatant, 3)).map((e) => e.targetId);

describe('Blood Soak table entries (#2088)', () => {
  it('"their" (Redcap) and "its" (Carl) parse to their own entries; the Redcap Brigade text matches neither', () => {
    setCorpseTable(JSON.parse(readFileSync(new URL('../data/npc-corpse-abilities.json', import.meta.url), 'utf8')).entries);
    expect(parseSelfAbility(itemFor('their'))).toMatchObject({ family: 'corpseSelfEffect', cost: 1, params: { effectUuid: BLOOD_UUID }, corpse: { maxAgeSeconds: 60, oncePerCorpse: false, helpedKillBySelf: true, foeOnly: true, destroysCorpse: false } });
    expect(parseSelfAbility(itemFor('their')).corpseEntryKey).toBe('blood-soak-their');
    expect(parseSelfAbility(itemFor('its')).corpseEntryKey).toBe('blood-soak-its');
    expect(parseSelfAbility(itemFor('brigade'))?.family).not.toBe('corpseSelfEffect');
  });
});

describe('Blood Soak eligibility (#2088, Review Focus)', () => {
  it('a foe killed 30 s ago that the user helped kill is offered; 60 s (inclusive) too; 90 s ago is not', async () => {
    const t = state.worldTime;
    const ctx = board(itemFor('their'), [
      { id: 'k30', record: rec(t - 30, { helpedKillBy: ['c1'] }) },
      { id: 'k60', record: rec(t - 60, { helpedKillBy: ['c1'] }) },
      { id: 'k90', record: rec(t - 90, { helpedKillBy: ['c1'] }) },
    ]);
    expect(await offered(ctx)).toEqual(['k30', 'k60']);
  });
  it('a foe the user never damaged is not offered; one another creature killed but the user helped is', async () => {
    const t = state.worldTime;
    const ctx = board(itemFor('its'), [
      { id: 'never', record: rec(t - 30, { helpedKillBy: ['other'] }) },
      { id: 'unknown', record: rec(t - 30) },
      { id: 'helped', record: rec(t - 30, { helpedKillBy: ['other', 'c1'] }) },
    ]);
    expect(await offered(ctx)).toEqual(['helped']);
  });
  it('a corpse that is not adjacent is not offered', async () => {
    const ctx = board(itemFor('their'), [{ id: 'far', x: 300, y: 0 }, { id: 'near', x: 100, y: 100 }]);
    expect(await offered(ctx)).toEqual(['near']);
  });
  it('an ally corpse (same disposition) the user damaged is not offered, nor is a corpse with no combatant', async () => {
    const ctx = board(itemFor('their'), [{ id: 'ally', disposition: -1 }, { id: 'foe', disposition: 1 }]);
    ctx.tokens.push(corpseToken('orphan', 100, 0, rec(state.worldTime - 30, { helpedKillBy: ['c1'] })));
    ctx.combat.scene.tokens = ctx.tokens;
    expect(await offered(ctx)).toEqual(['foe']);
  });
  it('is not offered while Effect: Blood Soak is active (no stacking)', async () => {
    const item = itemFor('their');
    const ctx = board(item, [{ id: 'k' }], { effects: [{ slug: 'effect-blood-soak', system: { context: { origin: { item: item.uuid } } } }] });
    expect(await offered(ctx)).toEqual([]);
  });
  it('a changed description (hash) disables it', async () => {
    const item = itemFor('their');
    item.system.description.value = item.system.description.value.replace('+4', '+5');
    expect(await offered(board(item, [{ id: 'k' }]))).toEqual([]);
  });
  it('offers an entry whose summary names the effect', async () => {
    const [entry] = await computeNpcSelfEntries(...(() => { const c = board(itemFor('their'), [{ id: 'k' }]); return [c.combat, c.combatant, 3]; })());
    expect(entry).toMatchObject({ family: 'corpseSelfEffect', slug: 'blood-soak', targetId: 'k' });
    expect(entry.summary).toMatch(/damage/);
    expect(entry.summary).toMatch(/lasts .*minute/);
  });
});

describe('Blood Soak execution (#2088)', () => {
  const cand = (item, targetId) => ({ type: 'npcSelf', itemId: item.id, family: 'corpseSelfEffect', targetId });
  it('applies the linked effect (+4 status to damage, 1 minute), no temporary HP, does not mark the corpse', async () => {
    const item = itemFor('their');
    const ctx = board(item, [{ id: 'k' }]);
    const result = await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(item, 'k'));
    expect(result.performed).toBe(true);
    expect(ctx.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = ctx.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules).toEqual([{ key: 'FlatModifier', selector: 'damage', type: 'status', value: 4 }]);
    expect(source.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(ctx.actor.update).not.toHaveBeenCalled();
    expect(ctx.tokens[0].setFlag).not.toHaveBeenCalled();
  });
  it('refuses a corpse that no longer qualifies (90 s old) and spends nothing', async () => {
    const item = itemFor('its');
    const ctx = board(item, [{ id: 'k', record: rec(state.worldTime - 90, { helpedKillBy: ['c1'] }) }]);
    expect(await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(item, 'k'))).toEqual({ performed: false });
    expect(ctx.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('a failed effect creation spends nothing', async () => {
    const item = itemFor('their');
    const ctx = board(item, [{ id: 'k' }]);
    ctx.actor.createEmbeddedDocuments.mockRejectedValue(new Error('x'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await executeNpcSelfCandidate(ctx.combat, ctx.combatant, cand(item, 'k'))).performed).toBe(false);
  });
});
