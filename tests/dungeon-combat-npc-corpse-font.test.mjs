// tests/dungeon-combat-npc-corpse-font.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  computeNpcSelfEntries, executeNpcSelfCandidate, readInfusedCorpse, clearInfusedCorpses, applyDefeatIfReducedToZero,
} from '../scripts/dungeon-combat.mjs';
import { corpsesNear } from '../scripts/corpses.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

// #1063: Font of Death on the real Tomb Giant text (10d8, Fortitude DC 32).
const slice = JSON.parse(readFileSync(new URL('./fixtures/npc-corpse-targeting-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const G = 100;
const DEGREES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const NOW = 100_000;

const fontItem = () => ({
  ...structuredClone(slice['Font of Death'].find((r) => r.sample === 'Tomb Giant').item),
  id: 'fd1', slug: null, uuid: 'Actor.giant.Item.fd1', update: vi.fn(), toMessage: vi.fn(async () => {}),
});

function flagStore(initial = {}) {
  const store = { ...initial };
  return {
    store,
    getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete store[k]; }),
  };
}

function creature(id, gx, gy, { disposition = 1, outcome = 'failure', hp = 30 } = {}) {
  const actor = {
    type: 'npc', uuid: `Actor.${id}`, name: id, traits: new Set(),
    system: { attributes: { hp: { value: hp, max: 30 } }, traits: { value: [] } },
    getCondition: () => null,
    applyDamage: vi.fn(async () => {}),
    saves: { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } },
  };
  const token = { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, uuid: `Scene.s.Token.t-${id}`, getFlag: () => undefined };
  return { id, name: id, isDefeated: false, actor, token, getFlag: () => undefined };
}

function corpse(id, gx, gy, { age = 100, traits = [], infusedBy, consumedBy = [] } = {}) {
  const record = { diedAtWorldTime: NOW - age, x: gx * G, y: gy * G, name: `Corpse ${id}`, level: 3, traits, consumedBy };
  const tokenFlags = flagStore(infusedBy ? { infusedBy } : {});
  let rec = record;
  return {
    id, x: gx * G, y: gy * G, width: 1, height: 1, uuid: `Scene.s.Token.${id}`,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? rec : tokenFlags.getFlag(m, k))),
    setFlag: vi.fn(async (m, k, v) => { if (k === 'corpse') rec = v; else await tokenFlags.setFlag(m, k, v); }),
    unsetFlag: tokenFlags.unsetFlag,
    get record() { return rec; },
    tokenFlags,
  };
}

function setup({ others = [], corpses = [], giantFlags = {}, hp = 100 } = {}) {
  const item = fontItem();
  const flags = flagStore(giantFlags);
  const actor = {
    type: 'npc', uuid: 'Actor.giant', name: 'Tomb Giant', traits: new Set(), level: 12,
    items: [item], itemTypes: { action: [item], effect: [], melee: [] },
    system: { attributes: { hp: { value: hp, max: 100 } }, traits: { value: [] } },
    getCondition: () => null, applyDamage: vi.fn(async () => {}),
    ...flags,
  };
  const token = { id: 't-giant', uuid: 'Scene.s.Token.t-giant', x: 0, y: 0, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const giant = { id: 'giant', name: 'Tomb Giant', isDefeated: false, actor, token, getFlag: () => undefined };
  const combatants = [giant, ...others];
  const tokens = [token, ...others.map((c) => c.token), ...corpses];
  const combat = {
    id: 'c', round: 1, turn: 0, combatants, getFlag: () => undefined, setFlag: vi.fn(),
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens },
  };
  giant.parent = combat;
  return { combat, giant, actor, item, flags, tokens };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = {
    PF2E: { actionTraits: {}, effectTraits: {} },
    Dice: { rolls: [class DamageRoll {
      constructor(f) { DamageRoll.formulas.push(f); this.total = 20; }
      async evaluate() { return this; }
      async toMessage() {}
      async alter(m) { return { total: Math.floor(this.total * m) }; }
      static formulas = [];
    }] },
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const infuseCand = (targetId) => ({ type: 'npcSelf', itemId: 'fd1', family: 'corpseInfuse', targetId });
const releaseCand = (targetId) => ({ type: 'npcSelf', itemId: 'fd1', family: 'corpseRelease', slug: 'font-of-death-release', targetId });
const INFUSED = (tokenId, infusedAt = NOW - 100) => ({ infusedCorpse: { tokenId, infusedAt, expiresAt: infusedAt + 3600 } });

describe('Font of Death: infuse entries (#1063)', () => {
  it('offers a corpse that died exactly 24 h ago but not 24 h + 1 s', async () => {
    const { combat, giant } = setup({ corpses: [corpse('fresh', 1, 0, { age: 86400 }), corpse('stale', 0, 1, { age: 86401 })] });
    const entries = await computeNpcSelfEntries(combat, giant, 3);
    expect(entries.map((e) => [e.family, e.targetId])).toEqual([['corpseInfuse', 'fresh']]);
    expect(entries[0]).toMatchObject({ slug: 'font-of-death', cost: 3, summary: 'infuse a fresh corpse' });
  });

  it('needs the full 3 actions, reach, and skips an already-infused or consumed corpse', async () => {
    const corpses = [corpse('near', 1, 0), corpse('far', 3, 0), corpse('infused', 0, 1, { infusedBy: 'Actor.other' }), corpse('used', 1, 1, { consumedBy: ['Scene.s.Token.t-giant:font-of-death'] })];
    const { combat, giant } = setup({ corpses });
    expect((await computeNpcSelfEntries(combat, giant, 3)).map((e) => e.targetId)).toEqual(['near']);
    expect(await computeNpcSelfEntries(combat, giant, 2)).toEqual([]);
  });

  it('allows an undead (non-flesh) corpse, which corpsesNear still excludes by default', async () => {
    const undeadCorpse = corpse('undead', 1, 0, { traits: ['undead'] });
    const { combat, giant } = setup({ corpses: [undeadCorpse] });
    expect((await computeNpcSelfEntries(combat, giant, 3)).map((e) => e.targetId)).toEqual(['undead']);
    const opts = { adjacent: true, now: NOW, gridSize: G };
    expect(corpsesNear([undeadCorpse], giant.token, opts)).toEqual([]);
    expect(corpsesNear([undeadCorpse], giant.token, { ...opts, allowNonFlesh: true })).toHaveLength(1);
  });

  it('a second Font of Death while one corpse is infused is never offered (only the release is)', async () => {
    const infused = corpse('infused', 6, 0);
    const e1 = creature('e1', 7, 0);
    const { combat, giant } = setup({ corpses: [infused, corpse('other', 1, 0)], others: [e1], giantFlags: INFUSED('infused') });
    const entries = await computeNpcSelfEntries(combat, giant, 3);
    expect(entries.map((e) => e.family)).toEqual(['corpseRelease']);
  });
});

describe('Font of Death: release entry (#1063)', () => {
  it('is offered at 1 action from any distance with the burst count', async () => {
    const infused = corpse('infused', 10, 10);
    const { combat, giant } = setup({ corpses: [infused], others: [creature('e1', 11, 10), creature('e2', 10, 12), creature('e3', 10, 14)], giantFlags: INFUSED('infused') });
    const entries = await computeNpcSelfEntries(combat, giant, 1);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'corpseRelease', cost: 1, slug: 'font-of-death-release', targetId: 'infused', itemId: 'fd1' });
    expect(entries[0].summary).toBe('release the infused corpse: 10d8 void burst (~2 enemies)');
  });

  it('is not offered when the burst would hit only allies or nothing', async () => {
    const onlyAllies = setup({ corpses: [corpse('infused', 10, 10)], others: [creature('ally', 11, 10, { disposition: -1 })], giantFlags: INFUSED('infused') });
    expect(await computeNpcSelfEntries(onlyAllies.combat, onlyAllies.giant, 3)).toEqual([]);
    const empty = setup({ corpses: [corpse('infused', 10, 10)], giantFlags: INFUSED('infused') });
    expect(await computeNpcSelfEntries(empty.combat, empty.giant, 3)).toEqual([]);
    const tie = setup({ corpses: [corpse('infused', 10, 10)], others: [creature('e', 11, 10), creature('ally', 9, 10, { disposition: -1 })], giantFlags: INFUSED('infused') });
    expect(await computeNpcSelfEntries(tie.combat, tie.giant, 3)).toEqual([]);
  });

  it('ranks first and survives pick validation', async () => {
    const { combat, giant } = setup({ corpses: [corpse('infused', 10, 10)], others: [creature('e1', 11, 10)], giantFlags: INFUSED('infused') });
    const entries = await computeNpcSelfEntries(combat, giant, 3);
    const vocab = buildNpcSelfVocabulary({
      npcSelfEntries: [{ family: 'selfHeal', itemId: 'h', slug: 'heal', name: 'Heal', cost: 1, hpFraction: 0.1, summary: 's' }, ...entries],
    });
    expect(vocab[0].slug).toBe('font-of-death-release');
    const out = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'font-of-death-release', targetId: 'infused' }] });
    expect(out.map((c) => [c.id, c.family])).toEqual([['npcSelf:fd1:infused', 'corpseRelease']]);
  });
});

describe('readInfusedCorpse expiry (#1063)', () => {
  it('is valid at 3599 s, cleared at 3600 s', () => {
    const { actor, combat } = setup({ corpses: [corpse('infused', 2, 0)], giantFlags: INFUSED('infused', NOW - 3599) });
    expect(readInfusedCorpse(actor, combat.scene, NOW)).toMatchObject({ tokenId: 'infused' });
    expect(actor.unsetFlag).not.toHaveBeenCalled();
    expect(readInfusedCorpse(actor, combat.scene, NOW + 1)).toBeNull();
    expect(actor.unsetFlag).toHaveBeenCalledWith(MODULE, 'infusedCorpse');
  });

  it('is cleared when the corpse token no longer exists on the scene', async () => {
    const { actor, combat, giant } = setup({ others: [creature('e', 1, 0)], giantFlags: INFUSED('gone') });
    expect(readInfusedCorpse(actor, combat.scene, NOW)).toBeNull();
    expect(actor.unsetFlag).toHaveBeenCalled();
    expect((await computeNpcSelfEntries(combat, giant, 3)).filter((e) => e.family === 'corpseRelease')).toEqual([]);
  });

  it('ignores a malformed flag', () => {
    const { actor, combat } = setup({ giantFlags: { infusedCorpse: { tokenId: 5 } } });
    expect(readInfusedCorpse(actor, combat.scene, NOW)).toBeNull();
  });

  it('combat end and the giant being defeated clear it', async () => {
    const infused = corpse('infused', 2, 0, { infusedBy: 'Actor.giant' });
    const a = setup({ corpses: [infused], giantFlags: INFUSED('infused') });
    await clearInfusedCorpses(a.combat);
    expect(a.flags.store.infusedCorpse).toBeUndefined();
    expect(infused.tokenFlags.store.infusedBy).toBeUndefined();

    const infused2 = corpse('infused', 2, 0, { infusedBy: 'Actor.giant' });
    const b = setup({ corpses: [infused2], giantFlags: INFUSED('infused'), hp: 0 });
    b.giant.toggleDefeated = vi.fn(async () => { b.giant.isDefeated = true; });
    await applyDefeatIfReducedToZero(b.giant);
    expect(b.flags.store.infusedCorpse).toBeUndefined();
    expect(infused2.tokenFlags.store.infusedBy).toBeUndefined();
  });
});

describe('Font of Death execution (#1063)', () => {
  it('infuse writes the actor and token flags and announces', async () => {
    const target = corpse('fresh', 1, 0);
    const { combat, giant, flags, item } = setup({ corpses: [target] });
    const result = await executeNpcSelfCandidate(combat, giant, infuseCand('fresh'));
    expect(result).toMatchObject({ performed: true, tone: 'neutral' });
    expect(flags.store.infusedCorpse).toEqual({ tokenId: 'fresh', infusedAt: NOW, expiresAt: NOW + 3600 });
    expect(target.tokenFlags.store.infusedBy).toBe('Actor.giant');
    expect(ChatMessage.create).toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalled();
    expect(target.record.consumedBy).toEqual([]);
  });

  it('infuse of a stale or already-infused corpse is performed:false', async () => {
    const stale = corpse('stale', 1, 0, { age: 90000 });
    const a = setup({ corpses: [stale] });
    expect(await executeNpcSelfCandidate(a.combat, a.giant, infuseCand('stale'))).toEqual({ performed: false });
    const fresh = corpse('fresh', 1, 0);
    const b = setup({ corpses: [fresh, corpse('other', 5, 5)], giantFlags: INFUSED('other') });
    expect(await executeNpcSelfCandidate(b.combat, b.giant, infuseCand('fresh'))).toEqual({ performed: false });
    expect(b.flags.setFlag).not.toHaveBeenCalled();
  });

  it('release bursts with the parsed formula/DC, clears state and marks the corpse consumed', async () => {
    const infused = corpse('infused', 10, 10, { infusedBy: 'Actor.giant' });
    const e1 = creature('e1', 11, 10, { outcome: 'failure' });
    const e2 = creature('e2', 10, 12, { outcome: 'success' });
    const far = creature('far', 10, 20);
    const { combat, giant, flags } = setup({ corpses: [infused], others: [e1, e2, far], giantFlags: INFUSED('infused') });
    const result = await executeNpcSelfCandidate(combat, giant, releaseCand('infused'));
    expect(result).toMatchObject({ performed: true, tone: 'success' });
    expect(CONFIG.Dice.rolls[0].formulas).toEqual(['(10d8)[void]']);
    expect(e1.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(32);
    expect(e1.actor.applyDamage.mock.calls[0][0].damage.total).toBe(20);
    expect(e2.actor.applyDamage.mock.calls[0][0].damage.total).toBe(10);
    expect(far.actor.applyDamage).not.toHaveBeenCalled();
    expect(flags.store.infusedCorpse).toBeUndefined();
    expect(infused.tokenFlags.store.infusedBy).toBeUndefined();
    expect(infused.record.consumedBy).toEqual(['Scene.s.Token.t-giant:font-of-death']);
  });

  it('release with the corpse gone from the scene clears the flag and is performed:false', async () => {
    const { combat, giant, flags } = setup({ others: [creature('e1', 11, 10)], giantFlags: INFUSED('infused') });
    expect(await executeNpcSelfCandidate(combat, giant, releaseCand('infused'))).toEqual({ performed: false });
    expect(flags.store.infusedCorpse).toBeUndefined();
  });

  it('release without an infusion is performed:false', async () => {
    const { combat, giant } = setup({ corpses: [corpse('c', 10, 10)], others: [creature('e1', 11, 10)] });
    expect(await executeNpcSelfCandidate(combat, giant, releaseCand('c'))).toEqual({ performed: false });
  });
});
