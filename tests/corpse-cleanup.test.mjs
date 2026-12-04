// tests/corpse-cleanup.test.mjs -- #902
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { isLootEmpty, corpseAbilitiesOf, isCorpseUsable, isRemovableCorpse } from '../scripts/corpse-cleanup.mjs';

const { entries: SLICE } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const passives = JSON.parse(readFileSync(new URL('./fixtures/npc-brain-passives.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';

const consumeFlesh = () => structuredClone(SLICE.find((e) => e.actor === 'Ghoul' && e.name === 'Consume Flesh').item);
const collectBrain = () => structuredClone(passives['jah-tohl']['Collect Brain']);

const lootActor = (items = [], coins = {}) => ({
  id: 'loot1', type: 'loot', items, inventory: { coins: { pp: 0, gp: 0, sp: 0, cp: 0, ...coins } },
});
const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, traits: [], consumedBy: [], ...extra });
const corpse = (record, actor = lootActor()) => ({
  id: 'c1', actor, getFlag: (m, k) => (m === MODULE && k === 'corpse' ? record : undefined),
});
const living = (items, id = 'g1') => ({ id, uuid: `Scene.s.Token.${id}`, actor: { uuid: `Actor.${id}`, items } });

describe('isLootEmpty', () => {
  it('is empty with no items and zero coins', () => expect(isLootEmpty(lootActor())).toBe(true));
  it('is not empty with a lootable item', () => expect(isLootEmpty(lootActor([{ type: 'weapon' }]))).toBe(false));
  it('is not empty with coins only', () => expect(isLootEmpty(lootActor([], { gp: 3 }))).toBe(false));
  it('ignores non-lootable items', () => expect(isLootEmpty(lootActor([{ type: 'effect' }, { type: 'melee' }]))).toBe(true));
  it('reads coins through toObject when present', () => {
    const a = lootActor();
    a.inventory.coins = { toObject: () => ({ gp: 1 }) };
    expect(isLootEmpty(a)).toBe(false);
  });
});

describe('corpseAbilitiesOf', () => {
  it('returns the 60 s window for Collect Brain', () => {
    const out = corpseAbilitiesOf({ items: [collectBrain()] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ maxAgeSeconds: 60, oncePerCorpse: true });
  });
  it('returns the 3600 s window for Consume Flesh', () => {
    const out = corpseAbilitiesOf({ items: [consumeFlesh()] });
    expect(out[0]).toMatchObject({ slug: 'consume-flesh', maxAgeSeconds: 3600, oncePerCorpse: true });
  });
  it('is empty for unrelated items', () => {
    expect(corpseAbilitiesOf({ items: [{ type: 'melee', name: 'Fist', system: {} }] })).toEqual([]);
  });
});

describe('isCorpseUsable', () => {
  const token = corpse(rec(1000));
  it('is usable while a living creature window covers the age', () => {
    expect(isCorpseUsable(token, [living([consumeFlesh()])], 1000 + 3600)).toBe(true);
  });
  it('is not usable one second past the window', () => {
    expect(isCorpseUsable(token, [living([consumeFlesh()])], 1000 + 3601)).toBe(false);
  });
  it('is not usable when this eater already consumed it', () => {
    const t = corpse(rec(1000, { consumedBy: ['Scene.s.Token.g1:consume-flesh'] }));
    expect(isCorpseUsable(t, [living([consumeFlesh()])], 1100)).toBe(false);
  });
  it('is not usable with no capable creature', () => {
    expect(isCorpseUsable(token, [living([])], 1100)).toBe(false);
    expect(isCorpseUsable(token, [], 1100)).toBe(false);
  });
  it('is not usable when the clock is unreadable', () => {
    expect(isCorpseUsable(token, [living([consumeFlesh()])], undefined)).toBe(false);
  });
});

describe('isRemovableCorpse', () => {
  it('is removable when empty, recorded and unusable', () => {
    expect(isRemovableCorpse(corpse(rec(0)), [], 100)).toBe(true);
  });
  it('is kept while usable', () => {
    expect(isRemovableCorpse(corpse(rec(0)), [living([consumeFlesh()])], 100)).toBe(false);
  });
  it('never removes a party corpse', () => {
    expect(isRemovableCorpse(corpse(rec(0, { pc: true })), [], 100)).toBe(false);
  });
  it('never removes a token with no corpse record (prop)', () => {
    expect(isRemovableCorpse(corpse(undefined), [], 100)).toBe(false);
  });
  it('keeps a non-empty corpse', () => {
    expect(isRemovableCorpse(corpse(rec(0), lootActor([{ type: 'armor' }])), [], 100)).toBe(false);
  });
  it('skips a token whose actor is gone', () => {
    expect(isRemovableCorpse({ ...corpse(rec(0)), actor: null }, [], 100)).toBe(false);
  });
});
