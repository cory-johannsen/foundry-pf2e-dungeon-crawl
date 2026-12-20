// tests/dungeon-combat-pc-corpse-abilities.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { recordCorpseConsumed } from '../scripts/pc-corpses.mjs';

// #1065: corpse abilities treat a fallen party member like any corpse, with
// a display marker, a public feeding line and a GM-only resurrection note.
const { entries: SLICE } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const passives = JSON.parse(readFileSync(new URL('./fixtures/npc-brain-passives.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const GM_IDS = ['gm1'];

function realItem(actor, name, id = 'ab1') {
  const entry = SLICE.find((e) => e.actor === actor && e.name === name);
  const item = structuredClone(entry.item);
  return { ...item, id, slug: null, uuid: `Actor.ghoul.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
}
function collectItem(id = 'cb1') {
  return { ...structuredClone(passives['jah-tohl']['Collect Brain']), id, slug: null, uuid: `Actor.jah.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
}
function corpseToken(id, x, y, record) {
  let flag = record;
  return {
    id, x, y, width: 1, height: 1, uuid: `Scene.s.Token.${id}`,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    unsetFlag: vi.fn(async () => { flag = undefined; }),
    get flag() { return flag; },
  };
}
const pcRec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Seoni', traits: ['human', 'humanoid'], consumedBy: [], pc: true, creatureType: 'humanoid', ...extra });
const monRec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Goblin Warrior', traits: ['goblin'], consumedBy: [], pc: false, ...extra });

let worldTime;
let settingOn;
beforeEach(() => {
  worldTime = 10_000;
  settingOn = true;
  globalThis.game = { get time() { return { worldTime }; }, users: { activeGM: { isSelf: true } }, settings: { get: () => settingOn } };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: vi.fn(() => GM_IDS.map((id) => ({ id }))) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula) || 5; return this; }
    async toMessage() {}
  };
});
afterEach(() => { delete globalThis.game; vi.restoreAllMocks(); });

function scene(items, { tokens = [], hp = 10, maxHp = 30, state } = {}) {
  let flag = state;
  const actor = {
    type: 'npc', name: 'Ghoul', uuid: 'Actor.ghoul', level: 5,
    items, itemTypes: { action: items, effect: [], melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp } } },
    getRollData: () => ({}),
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'brainState' ? flag : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE && k === 'brainState') flag = v; }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value -= damage; }),
    createEmbeddedDocuments: vi.fn(async () => []),
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', x: 0, y: 0, width: 1, height: 1, disposition: -1 };
  const combatant = { id: 'c1', name: 'Ghoul', actor, token, isDefeated: false };
  const combat = { round: 1, scene: { grid: { size: 100, distance: 5 }, tokens }, combatants: [combatant], getFlag: () => undefined, setFlag: vi.fn() };
  return { combat, combatant, actor };
}
const cand = (item, family, targetId) => ({ type: 'npcSelf', itemId: item.id, family, targetId });
const publicLines = () => ChatMessage.create.mock.calls.map(([m]) => m).filter((m) => !m.whisper).map((m) => m.content);
const whispers = () => ChatMessage.create.mock.calls.map(([m]) => m).filter((m) => m.whisper);

describe('vocabulary against a PC corpse (#1065)', () => {
  it('Consume Flesh offers it marked as a fallen party member', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const { combat, combatant } = scene([item], { tokens: [corpseToken('pc', 100, 0, pcRec(worldTime - 60))] });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toContain('Seoni (a fallen party member)');
  });
  it('is not offered with the setting off', async () => {
    settingOn = false;
    const item = realItem('Ghoul', 'Consume Flesh');
    const { combat, combatant } = scene([item], { tokens: [corpseToken('pc', 100, 0, pcRec(worldTime - 60))] });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });
  it('Collect Brain offers it marked', async () => {
    const item = collectItem();
    const { combat, combatant } = scene([item], { state: { filled: 4, destroyed: 0, heldBrain: null }, tokens: [corpseToken('pc', 100, 0, pcRec(worldTime - 20))] });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries[0].summary).toContain('(a fallen party member)');
  });
});

describe('executor against a PC corpse (#1065)', () => {
  it('Consume Flesh posts one public line and one GM whisper and marks consumed', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('pc', 100, 0, pcRec(worldTime - 60));
    const { combat, combatant } = scene([item], { tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'pc'));
    expect(result.performed).toBe(true);
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:consume-flesh']);
    expect(publicLines()).toHaveLength(1);
    expect(publicLines()[0]).toContain("Ghoul feeds on Seoni's remains");
    expect(whispers()).toHaveLength(1);
    expect(whispers()[0]).toMatchObject({ whisper: GM_IDS, content: expect.stringContaining("Seoni's body has been fed on; consider whether it affects resurrection.") });
  });
  it('a monster corpse posts no PC lines', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('m', 100, 0, monRec(worldTime - 60));
    const { combat, combatant } = scene([item], { tokens: [corpse] });
    await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'm'));
    expect(whispers()).toHaveLength(0);
    expect(publicLines().join(' ')).not.toContain('remains');
    expect(publicLines().join(' ')).toContain('Ghoul uses Consume Flesh on the Goblin Warrior corpse.');
  });
  it('a flag-write failure returns gmNote and still posts the lines', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('pc', 100, 0, pcRec(worldTime - 60));
    corpse.setFlag.mockRejectedValue(new Error('race'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { combat, combatant } = scene([item], { tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'pc'));
    expect(result.gmNote).toContain('could not record the corpse as consumed');
    expect(publicLines()).toHaveLength(1);
    expect(whispers()).toHaveLength(1);
  });
  it('a revived PC (record gone) aborts without spending anything', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('pc', 100, 0, pcRec(worldTime - 60));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
    await corpse.unsetFlag(MODULE, 'corpse');
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item, 'selfHeal', 'pc'))).toEqual({ performed: false });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });
  it('Collect Brain on a PC corpse announces and whispers', async () => {
    const item = collectItem();
    const corpse = corpseToken('pc', 100, 0, pcRec(worldTime - 20));
    const { combat, combatant } = scene([item], { state: { filled: 4, destroyed: 0, heldBrain: null }, tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, cand(item, 'corpseCollect', 'pc'));
    expect(result.performed).toBe(true);
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:collect-brain']);
    expect(whispers()).toHaveLength(1);
    expect(publicLines().filter((l) => l.includes("remains"))).toHaveLength(1);
  });
});

describe('recordCorpseConsumed (#1065)', () => {
  it('is silent about a PC when the setting is off', async () => {
    settingOn = false;
    const corpse = corpseToken('pc', 0, 0, pcRec(1));
    const out = await recordCorpseConsumed({}, { name: 'Ghoul', token: { uuid: 'T' } }, { token: corpse, record: corpse.flag }, 'feed', 'Feed');
    expect(out).toEqual({});
    expect(ChatMessage.create).not.toHaveBeenCalled();
    expect(corpse.flag.consumedBy).toEqual(['T:feed']);
  });
});
