// tests/npc-dying-abilities.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { recognizeDyingAbility, describeDyingAbility, soulReturnCandidates, readTrapSoulGems, useTrapSoulGem, soulAbilityPolicy, targetIsPc, readSoulMode, readSoulTimeoutS } from '../scripts/npc-dying-abilities.mjs';
import { parseSelfAbility, describeNpcSelfAbility, splitAbilityBlocks } from '../scripts/npc-self-parse.mjs';

// #1064: real compiled text of the soul eater's Drain Soul and the demilich's
// / Teyam Ishtori's Trap Soul (read from the pf2e packs via the #982 audit).
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-dying-abilities-slice.json', import.meta.url), 'utf8'));
const withText = (item, html) => ({ ...item, system: { ...item.system, description: { value: html } } });
const html = (item) => item.system.description.value;
const recognize = (item) => recognizeDyingAbility(item, { splitAbilityBlocks });

describe('Drain Soul (#1064)', () => {
  const item = slice['Drain Soul'][0].item;
  it('parses the soul eater text with its own numbers', () => {
    expect(recognize(item)).toEqual({
      family: 'dyingDrain',
      params: {
        save: 'will', dc: 25, adjacentFeet: 5,
        doomedByDegree: { criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 },
        restrictRank: 8, soulReturn: { feet: 100, seconds: 60 },
      },
    });
    expect(parseSelfAbility(item)).toMatchObject({ family: 'dyingDrain', cost: 3, frequency: null, requirements: [], corpse: null, params: { dc: 25 } });
  });
  it('is null for edited text', () => {
    const t = html(item);
    for (const edited of [
      t.replace('</p>', ' It also heals.</p>'),
      t.replace('Doomed 3}', 'Doomed 4}'),
      t.replace('1 minute', '1 hour'),
      t.replace('8th rank', 'banana rank'),
      t.replace('100 feet', 'a mile'),
      t.replace('@Check[will', '@Check[fortitude'),
      t.replace('adjacent to a', 'within 30 feet of a'),
      t.replace('creature</p>', 'creature or a corpse</p>'),
      t.replace(', or increases its doomed value by 1 if it was already doomed', ''),
    ]) expect(recognize(withText(item, edited))).toBeNull();
  });
  it('reads a changed DC and window from the text', () => {
    const r = recognize(withText(item, html(item).replace('dc:25', 'dc:30').replace('1 minute', '2 minutes')));
    expect(r.params.dc).toBe(30);
    expect(r.params.soulReturn.seconds).toBe(120);
  });
});

describe('Trap Soul (#1064)', () => {
  it.each([['Demilich', 38], ['Teyam Ishtori', 43]])('%s parses with its own DC and reports no frequency', (sample, dc) => {
    const row = slice['Trap Soul'].find((r) => r.sample === sample);
    expect(recognize(row.item)).toEqual({
      family: 'dyingTrap',
      params: { save: 'fortitude', dc, drained: 2, levelCap: 17, gems: 10 },
    });
    // the generic once-per-day gate would block the whole ability after one gem
    expect(row.item.system.frequency).toMatchObject({ max: 1, per: 'day' });
    expect(parseSelfAbility(row.item)).toMatchObject({ family: 'dyingTrap', cost: 1, frequency: null, requirements: [], params: { dc, gems: 10 } });
  });
  const item = slice['Trap Soul'][0].item;
  it('is null for edited text', () => {
    const t = html(item);
    for (const edited of [
      t.replace(' When the soul of a creature gets trapped, the creature\'s body swiftly turns to dust.', ''),
      t.replace('</p>', ' It also heals.</p>'),
      t.replace('@Check[fortitude', '@Check[reflex'),
      t.replace('up to 17th level', 'up to level eighteen'),
      t.replace('Ten blight', 'Many blight'),
      t.replace('Drained 2}', 'Drained 5}'),
      t.replace('once per day per gem', 'once per hour'),
    ]) expect(recognize(withText(item, edited))).toBeNull();
  });
  it('reads a changed level cap and gem count from the text', () => {
    const r = recognize(withText(item, html(item).replace('17th level', '18th level').replace('Ten blight', 'Twelve blight')));
    expect(r.params.levelCap).toBe(18);
    expect(r.params.gems).toBe(12);
  });
});

describe('describe (#1064)', () => {
  it('states the target, side and stakes', () => {
    const drain = { family: 'dyingDrain', params: { dc: 25 } };
    const trap = { family: 'dyingTrap', params: { dc: 38 } };
    expect(describeDyingAbility(drain, { targetName: 'Seoni', side: 'party member', dying: 2 }))
      .toBe('devour the soul of Seoni (party member, dying 2): raises Doomed (death risk) and may cause an unrestorable death');
    expect(describeNpcSelfAbility(trap, { targetName: 'Orc', side: 'enemy', dying: 1 }))
      .toBe('trap the soul of Orc (enemy, dying 1): traps the soul; body turns to dust (Fort DC 38)');
  });
});

describe('soulReturnCandidates (#1064 pure filter)', () => {
  const params = { feet: 100, seconds: 60, gridSize: 100, gridDistanceFt: 5 };
  const NOW = 10_000;
  const rec = (over = {}) => ({ id: 'r', soulDrained: { by: 'eater', atWorldTime: NOW - 10 }, position: { x: 0, y: 0, width: 1, height: 1 }, ...over });
  const eaterPos = (gx) => ({ x: gx * 100, y: 0, width: 1, height: 1 });
  const run = (records, gx = 10) => soulReturnCandidates(records, 'eater', eaterPos(gx), NOW, params).map((r) => r.id);

  it('keeps a creature dead 60 s but not 61 s', () => {
    expect(run([rec({ soulDrained: { by: 'eater', atWorldTime: NOW - 60 } })])).toEqual(['r']);
    expect(run([rec({ soulDrained: { by: 'eater', atWorldTime: NOW - 61 } })])).toEqual([]);
  });
  it('keeps a body 100 ft away (20 squares) but not 105 ft', () => {
    expect(run([rec()], 20)).toEqual(['r']);
    expect(run([rec()], 21)).toEqual([]);
  });
  it('ignores another soul eater\'s victim, a missing flag and an unreadable clock', () => {
    expect(run([rec({ soulDrained: { by: 'other', atWorldTime: NOW - 5 } })])).toEqual([]);
    expect(run([rec({ soulDrained: null })])).toEqual([]);
    expect(run([rec({ soulDrained: { by: 'eater' } })])).toEqual([]);
    expect(soulReturnCandidates([rec()], 'eater', eaterPos(1), undefined, params)).toEqual([]);
  });
});

describe('Trap Soul gems (#1064)', () => {
  const actorWith = (flag) => {
    const store = { trapSoulGems: flag };
    return { store, getFlag: (_m, k) => store[k], setFlag: async (_m, k, v) => { store[k] = v; } };
  };
  it('counts used gems until the daily reset', async () => {
    const actor = actorWith(undefined);
    expect(readTrapSoulGems(actor, 1000)).toEqual({ used: 0, max: 10, resetAt: null });
    expect(await useTrapSoulGem(actor, 1000)).toEqual({ used: 1, max: 10, resetAt: 1000 + 86400 });
    expect(await useTrapSoulGem(actor, 5000)).toEqual({ used: 2, max: 10, resetAt: 1000 + 86400 });
    expect(readTrapSoulGems(actor, 1000 + 86399).used).toBe(2);
    expect(readTrapSoulGems(actor, 1000 + 86400).used).toBe(0);
    expect(await useTrapSoulGem(actor, 1000 + 86400)).toEqual({ used: 1, max: 10, resetAt: 1000 + 2 * 86400 });
  });
});

// #1188: soul-ability GM confirmation -- the pure policy, who counts as a PC and the settings reads.
describe('soulAbilityPolicy (#1188)', () => {
  const p = (over) => soulAbilityPolicy({ mode: 'automatic', targetIsPc: true, gmPresent: true, alwaysAllowed: false, ...over });
  it.each(['automatic', 'confirm', 'never', 'bogus', undefined])('a non-PC target is offered in mode %s', (mode) => {
    expect(p({ mode, targetIsPc: false, gmPresent: false })).toBe('offer');
  });
  it('automatic offers a PC target with or without a GM', () => {
    expect(p({})).toBe('offer');
    expect(p({ gmPresent: false })).toBe('offer');
  });
  it('confirm asks the GM for a PC target, unless always allowed, and hides it GM-less', () => {
    expect(p({ mode: 'confirm' })).toBe('confirm');
    expect(p({ mode: 'confirm', alwaysAllowed: true })).toBe('offer');
    expect(p({ mode: 'confirm', gmPresent: false })).toBe('hide');
    expect(p({ mode: 'confirm', gmPresent: false, alwaysAllowed: true })).toBe('hide');
  });
  it('never hides a PC target in every case', () => {
    expect(p({ mode: 'never' })).toBe('hide');
    expect(p({ mode: 'never', alwaysAllowed: true })).toBe('hide');
    expect(p({ mode: 'never', gmPresent: false })).toBe('hide');
  });
  it('an unknown mode reads as automatic', () => {
    expect(p({ mode: 'bogus' })).toBe('offer');
    expect(p({ mode: undefined })).toBe('offer');
  });
});

describe('targetIsPc (#1188)', () => {
  const party = [{ id: 'human', type: 'character' }, { id: 'ai', type: 'character' }, { id: 'ally', type: 'npc' }];
  it('is true for party character actors, human- or AI-controlled alike', () => {
    expect(targetIsPc({ id: 'human', type: 'character' }, party)).toBe(true);
    expect(targetIsPc({ id: 'ai', type: 'character' }, party)).toBe(true);
  });
  it('is false for an NPC ally, a monster and a character outside the party', () => {
    expect(targetIsPc({ id: 'ally', type: 'npc' }, party)).toBe(false);
    expect(targetIsPc({ id: 'orc', type: 'npc' }, party)).toBe(false);
    expect(targetIsPc({ id: 'stranger', type: 'character' }, party)).toBe(false);
  });
  it('is false for missing input', () => {
    expect(targetIsPc(null, party)).toBe(false);
    expect(targetIsPc({ id: 'human', type: 'character' }, null)).toBe(false);
  });
});

describe('soul setting reads (#1188)', () => {
  it('readSoulMode returns a valid choice and falls back to automatic', () => {
    expect(readSoulMode(() => 'confirm')).toBe('confirm');
    expect(readSoulMode(() => 'never')).toBe('never');
    expect(readSoulMode(() => 'automatic')).toBe('automatic');
    expect(readSoulMode(() => 'weird')).toBe('automatic');
    expect(readSoulMode(() => undefined)).toBe('automatic');
    expect(readSoulMode(() => { throw new Error('no settings'); })).toBe('automatic');
    expect(readSoulMode(undefined)).toBe('automatic');
  });
  it('readSoulTimeoutS clamps to 15-900 and falls back to 120', () => {
    expect(readSoulTimeoutS(() => 300)).toBe(300);
    expect(readSoulTimeoutS(() => 5)).toBe(15);
    expect(readSoulTimeoutS(() => 5000)).toBe(900);
    expect(readSoulTimeoutS(() => 'abc')).toBe(120);
    expect(readSoulTimeoutS(() => undefined)).toBe(120);
    expect(readSoulTimeoutS(() => { throw new Error('x'); })).toBe(120);
  });
});
