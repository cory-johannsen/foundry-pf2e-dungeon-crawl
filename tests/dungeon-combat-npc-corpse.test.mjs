// tests/dungeon-combat-npc-corpse.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, applyDefeatIfReducedToZero, autoDefeatZeroHpNpcs } from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';

// #982: the corpse-aware halves of the npcSelf vocabulary and executor, on
// real compiled Consume Flesh / Feed text (the #934 coverage slice).
const { entries: SLICE } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const MODULE = 'pf2e-dungeon-crawl';
const FEED_UUID = 'Compendium.pf2e.bestiary-effects.Item.wPW6kVscJgBLPVKZ';

function realItem(actor, name, id = 'ab1') {
  const entry = SLICE.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`fixture has no ${actor}: ${name}`);
  const item = structuredClone(entry.item);
  return { ...item, id, slug: null, uuid: `Actor.ghoul.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
}

function corpseToken(id, x, y, record) {
  let flag = record;
  return {
    id, x, y, width: 1, height: 1,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    get flag() { return flag; },
  };
}
const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Goblin Warrior', traits: ['goblin'], consumedBy: [], ...extra });

let worldTime;
let docs;
beforeEach(() => {
  worldTime = 10_000;
  globalThis.game = { get time() { return { worldTime }; }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s, mergeObject: (a, b) => ({ ...a, ...b, flags: { ...a.flags, ...b.flags }, system: { ...a.system, ...b.system } }) } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.Roll = class {
    constructor(formula, data) { this.formula = formula; this.data = data; Roll.last = this; }
    async evaluate() { this.total = 5; return this; }
    async toMessage() {}
  };
  docs = {
    [FEED_UUID]: {
      slug: 'effect-ghonhatine-feed', name: 'Effect: Ghonhatine Feed',
      system: { rules: [{ key: 'FastHealing', value: 5 }, { key: 'FlatModifier', selector: 'damage', type: 'status', value: 2 }], duration: { unit: 'minutes', value: 1, expiry: 'turn-start' } },
      toObject() { return { _id: 'x', name: this.name, type: 'effect', system: { rules: this.system.rules, duration: this.system.duration } }; },
    },
  };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
});
afterEach(() => { delete globalThis.game; });

function scene(items, { hp = 10, maxHp = 30, tokens = [], effects = [] } = {}) {
  const actor = {
    type: 'npc', name: 'Ghoul', uuid: 'Actor.ghoul', level: 5,
    items, itemTypes: { action: items, effect: effects, melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp } } },
    getRollData: () => ({ actor: { level: 5 } }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(maxHp, actor.system.attributes.hp.value - damage); }),
    createEmbeddedDocuments: vi.fn(async function (_type, sources = []) { const docs = sources.map((s, i) => ({ ...s, id: `fx${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }), // live shape: the created documents (#3445)
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', x: 0, y: 0, width: 1, height: 1, disposition: -1 };
  const combatant = { id: 'c1', name: 'Ghoul', actor, token, isDefeated: false };
  const combat = {
    round: 1, scene: { grid: { size: 100, distance: 5 }, tokens }, combatants: [combatant],
    getFlag: () => undefined, setFlag: vi.fn(),
  };
  return { combat, combatant, actor };
}

describe('computeNpcSelfEntries: corpse abilities (#982)', () => {
  it('offers one entry per eligible adjacent corpse, youngest first, dropping consumed, stale, far and non-flesh ones', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const tokens = [
      corpseToken('old', 100, 0, rec(worldTime - 1800, { name: 'Old Goblin' })),
      corpseToken('fresh', 0, 100, rec(worldTime - 120, { name: 'Fresh Goblin' })),
      corpseToken('eaten', 100, 100, rec(worldTime - 60, { consumedBy: ['Scene.s.Token.tk:consume-flesh'] })),
      corpseToken('stale', -100, 0, rec(worldTime - 3601)),
      corpseToken('far', 300, 0, rec(worldTime - 60)),
      corpseToken('robot', -100, 100, rec(worldTime - 60, { traits: ['construct'] })),
    ];
    const { combat, combatant } = scene([item], { tokens });
    const entries = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['fresh', 'old']);
    expect(entries[0]).toMatchObject({ family: 'selfHeal', slug: 'consume-flesh', cost: 1 });
    expect(entries[0].summary).toContain('Fresh Goblin corpse (died 2 minutes ago)');
  });

  it('a corpse eaten by a DIFFERENT ability or eater is still offered (once-per-corpse is per eater+ability)', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 60, { consumedBy: ['Scene.s.Token.other:consume-flesh', 'Scene.s.Token.tk:feed'] }))];
    const { combat, combatant } = scene([item], { tokens });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
  });

  it('offers a heal only when hurt, and nothing without a corpse', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 60))];
    const full = scene([item], { hp: 30, tokens });
    expect(await computeNpcSelfEntries(full.combat, full.combatant, 3)).toEqual([]);
    const none = scene([item], { tokens: [] });
    expect(await computeNpcSelfEntries(none.combat, none.combatant, 3)).toEqual([]);
  });

  it('offers Feed only while its buff is not already active', async () => {
    const item = realItem('Ghonhatine', 'Feed');
    const tokens = [corpseToken('c', 100, 0, rec(worldTime - 60))];
    const idle = scene([item], { tokens });
    expect(await computeNpcSelfEntries(idle.combat, idle.combatant, 3)).toEqual([
      expect.objectContaining({ family: 'linkedEffectSelf', targetId: 'c', effectSummary: expect.any(String) }),
    ]);
    const active = scene([item], { tokens, effects: [{ slug: 'effect-ghonhatine-feed', system: {} }] });
    expect(await computeNpcSelfEntries(active.combat, active.combatant, 3)).toEqual([]);
  });

  it('flows through the vocabulary and pick validation with the corpse token as targetId', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const tokens = [corpseToken('a', 100, 0, rec(worldTime - 600)), corpseToken('b', 0, 100, rec(worldTime - 60))];
    const { combat, combatant } = scene([item], { tokens });
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: await computeNpcSelfEntries(combat, combatant, 3), turnState: null });
    expect(vocab.map((v) => v.targetId)).toEqual(['b', 'a']);
    const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: 'consume-flesh', targetId: 'a' }] });
    expect(candidates.map((c) => c.id)).toEqual(['npcSelf:ab1:a']);
  });
});

describe('executeNpcSelfCandidate: corpse abilities (#982)', () => {
  const candidateFor = (item, family, targetId) => ({ type: 'npcSelf', itemId: item.id, family, targetId });

  it('heals with the actor roll data and marks the corpse consumed for this eater+ability; loot untouched', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('c', 100, 0, rec(worldTime - 60));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'selfHeal', 'c'));
    expect(result).toMatchObject({ performed: true, healed: 5 });
    expect(Roll.last.data).toEqual({ actor: { level: 5 } });
    expect(corpse.setFlag).toHaveBeenCalledTimes(1);
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:consume-flesh']);
    expect(ChatMessage.create).toHaveBeenCalledWith({ content: expect.stringMatching(/^Ghoul uses Consume Flesh on the Goblin Warrior corpse\.$/) });
    expect(actor.applyDamage).toHaveBeenCalledTimes(1);
    // the eaten corpse is no longer offered
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });

  it('escapes the eater, the ability name and the corpse name in the feeding line (#2302)', async () => {
    const real = globalThis.foundry.utils.escapeHTML;
    globalThis.foundry.utils.escapeHTML = (v) => `[${v}]`; // marks every value that went through the escaper
    try {
      const item = realItem('Ghoul', 'Consume Flesh');
      const corpse = corpseToken('c', 100, 0, rec(worldTime - 60));
      const { combat, combatant } = scene([item], { tokens: [corpse] });
      await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'selfHeal', 'c'));
      expect(ChatMessage.create).toHaveBeenCalledWith({ content: '[Ghoul] uses [Consume Flesh] on the [Goblin Warrior] corpse.' });
    } finally {
      globalThis.foundry.utils.escapeHTML = real;
    }
  });

  it('re-reads the clock at execution: a corpse that aged out since the vocabulary was built aborts without spending anything (Review Focus)', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('c', 100, 0, rec(worldTime - 60));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toHaveLength(1);
    worldTime += 4000;
    expect(await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'selfHeal', 'c'))).toEqual({ performed: false });
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(corpse.setFlag).not.toHaveBeenCalled();
  });

  it('aborts for a missing, moved-away or already-consumed corpse', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const eaten = corpseToken('c', 100, 0, rec(worldTime - 60, { consumedBy: ['Scene.s.Token.tk:consume-flesh'] }));
    const far = corpseToken('f', 500, 0, rec(worldTime - 60));
    const { combat, combatant } = scene([item], { tokens: [eaten, far] });
    for (const id of ['c', 'f', 'nope']) {
      expect(await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'selfHeal', id))).toEqual({ performed: false });
    }
  });

  it('Feed creates the linked timed effect (tagged agentSelfEffect) and consumes the corpse', async () => {
    const item = realItem('Ghonhatine', 'Feed');
    const corpse = corpseToken('c', 100, 0, rec(worldTime - 60));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    const result = await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'linkedEffectSelf', 'c'));
    expect(result).toMatchObject({ performed: true });
    const [[type, [source]]] = actor.createEmbeddedDocuments.mock.calls;
    expect(type).toBe('Item');
    expect(source.flags[MODULE].agentSelfEffect).toBe(true);
    expect(source.system.rules.map((r) => r.key)).toEqual(['FastHealing', 'FlatModifier']);
    expect(corpse.flag.consumedBy).toEqual(['Scene.s.Token.tk:feed']);
  });

  it('a failed effect creation leaves the corpse unconsumed', async () => {
    const item = realItem('Ghonhatine', 'Feed');
    const corpse = corpseToken('c', 100, 0, rec(worldTime - 60));
    const { combat, combatant, actor } = scene([item], { tokens: [corpse] });
    actor.createEmbeddedDocuments.mockRejectedValue(new Error('no'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'linkedEffectSelf', 'c'))).toMatchObject({ performed: false });
    expect(corpse.setFlag).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('a failed markConsumed is reported but the action stands', async () => {
    const item = realItem('Ghoul', 'Consume Flesh');
    const corpse = corpseToken('c', 100, 0, rec(worldTime - 60));
    corpse.setFlag.mockRejectedValue(new Error('race'));
    const { combat, combatant } = scene([item], { tokens: [corpse] });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await executeNpcSelfCandidate(combat, combatant, candidateFor(item, 'selfHeal', 'c'));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toContain('could not record the corpse as consumed');
    err.mockRestore();
  });
});

describe('defeat seam writes the corpse record (#982)', () => {
  function defeatable(type = 'npc', { alreadyDefeated = false } = {}) {
    const setFlag = vi.fn();
    const combatant = {
      id: 'c9', isDefeated: alreadyDefeated, parent: null,
      actor: { type, name: 'Goblin', system: { attributes: { hp: { value: 0 } }, details: { level: { value: 1 } }, traits: { value: ['goblin'] } }, increaseCondition: vi.fn() },
      token: { x: 100, y: 200, getFlag: () => undefined, setFlag },
      toggleDefeated: vi.fn(async function () { this.isDefeated = !this.isDefeated; }),
    };
    return { combatant, setFlag };
  }
  beforeEach(() => {
    globalThis.game = { time: { worldTime: 777 }, combat: { round: 2 }, users: { activeGM: { isSelf: true } }, combats: [] };
    globalThis.Hooks = globalThis.Hooks ?? { callAll: vi.fn() };
  });

  it('records a newly defeated NPC', async () => {
    const { combatant, setFlag } = defeatable();
    await applyDefeatIfReducedToZero(combatant);
    expect(setFlag).toHaveBeenCalledWith(MODULE, 'corpse', expect.objectContaining({ diedAtWorldTime: 777, x: 100, y: 200, name: 'Goblin' }));
  });

  it('never records a party character', async () => {
    const { combatant, setFlag } = defeatable('character');
    await applyDefeatIfReducedToZero(combatant);
    expect(combatant.actor.increaseCondition).toHaveBeenCalledWith('dying');
    expect(setFlag).not.toHaveBeenCalled();
  });
});

describe('system-applied defeat fallback writes the corpse record (#982)', () => {
  it('records a corpse for an NPC the system already defeated', async () => {
    const setFlag = vi.fn();
    const actor = { id: 'a1', type: 'npc', name: 'Goblin', system: { attributes: { hp: { value: 0 } }, traits: { value: [] } } };
    const combatant = { id: 'c9', actorId: 'a1', actor, isDefeated: true, parent: null, token: { x: 5, y: 6, getFlag: () => undefined, setFlag } };
    const combat = { id: 'k', round: 1, combatants: [combatant], getFlag: (_m, k) => (k === 'dungeonSlot' ? 1 : undefined) };
    globalThis.game = { time: { worldTime: 42 }, users: { activeGM: { isSelf: true } }, combats: [combat] };
    globalThis.game.combats.filter = Array.prototype.filter.bind(globalThis.game.combats);
    await autoDefeatZeroHpNpcs(actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(setFlag).toHaveBeenCalledWith(MODULE, 'corpse', expect.objectContaining({ diedAtWorldTime: 42 }));
  });
});
