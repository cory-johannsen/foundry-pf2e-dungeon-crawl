// tests/dungeon-combat-choose-one-reactions.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveReactions, executeOwnEventReaction, getReactionUsed, rollAndApplyStrike, setOwnEventDeps } from '../scripts/dungeon-combat.mjs';
import { emitOwnEvent } from '../scripts/npc-own-event.mjs';
import { reactionItemsFor, reactionCandidateId, decideReaction } from '../scripts/npc-reactions.mjs';
import { validateChooseOneTable, setChooseOneTable, loadChooseOneTable } from '../scripts/npc-choose-one.mjs';
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

// #1701 Task 4: Kharostan's Wicked Bite and the Strike-hit debilitations are free decision reactions on
// ownStrikeHit, one reaction option per available option, against the real pf2e items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-choose-one-slice.json').entries;
const TABLE = validateChooseOneTable(load('data/npc-choose-one-abilities.json')).entries;

let nextId = 0;
let saveDegree;
let seen;
beforeEach(() => {
  installGlobals();
  nextId = 0;
  saveDegree = 1;
  seen = [];
  setChooseOneTable(TABLE);
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula) || 7; return this; }
    async toMessage() {}
  };
});
afterEach(() => setChooseOneTable(null));

function realItem(actorName, overrides = {}) {
  const f = SLICE.find((e) => e.actor.startsWith(actorName));
  if (!f) throw new Error(`fixture has no ${actorName}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, ...overrides,
    system: { ...item.system, ...(overrides.system ?? {}) },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

function actorOf(id, { hp = 20, max = 20, conds = {}, type = 'npc', effects = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, mkCond(slug, value)]));
  function mkCond(slug, value) {
    const c = { slug, value, flags: {}, delete: vi.fn(async () => { store.delete(slug); }), setFlag: vi.fn(async () => {}) };
    return c;
  }
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: effects, condition: [] },
    system: { attributes: { hp: { value: hp, max, temp: 0 } }, traits: { value: [] } },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? mkCond(slug, 0);
      c.value = (c.value ?? 0) + (slug === 'off-guard' ? 0 : value);
      store.set(slug, c);
      return c;
    }),
    decreaseCondition: vi.fn(async (slug) => { store.delete(slug); }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - damage));
    }),
    update: vi.fn(async () => {}),
    setFlag: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { for (const d of docs) actor.itemTypes.effect.push({ ...d, slug: d.system?.slug ?? null, flags: d.flags }); return docs; }),
    getRollData: () => ({}),
    saves: { fortitude: { roll: vi.fn(async () => ({ degreeOfSuccess: saveDegree })) } },
  };
  Object.defineProperty(actor, 'conditions', { get: () => [...store.values()] });
  actor.condStore = store;
  return actor;
}

function world(item, { npcActor = {}, foes = [{ id: 'f1' }], round = 2 } = {}) {
  const actor = actorOf('c1', npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const flags = {};
  const mk = (c, i) => ({
    id: c.id, name: c.id, isDefeated: c.defeated ?? false,
    token: { x: (i + 1) * 100, y: 0, width: 1, height: 1, disposition: 1, uuid: `Scene.s.Token.${c.id}` },
    actor: actorOf(c.id, { type: 'character', ...(c.opts ?? {}) }),
  });
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Scene.s.Token.c1' } };
  const foeList = foes.map(mk);
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...foeList], turns: [npc, ...foeList],
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { combat, npc, actor, item, foe: (id) => foeList.find((c) => c.id === id), flags };
}

const pick = (suffix) => async ({ candidates }) => ({ candidateId: candidates.find((c) => c.id.endsWith(`:${suffix}`))?.id ?? 'decline' });
const declineAnswer = async () => ({ candidateId: 'decline' });

/** Emits ownStrikeHit; `answer(request)` plays the agent service (null: no service). */
async function strikeHit(w, { answer = pick('speed'), outcome = 'success', limb = 'sword', damaged = 7, offGuardBefore = true, target = null } = {}) {
  const deps = {
    resolveReactions: (combat, event, execute) => resolveReactions(combat, event, execute, {
      requestDecisionFor: () => (answer ? async (req) => { seen.push(req); return answer(req); } : null),
    }),
    execute: executeOwnEventReaction,
    loadTriggerTable: async () => { await loadChooseOneTable(); },
    distanceFeet: () => 5,
  };
  const t = target ?? w.foe('f1');
  return emitOwnEvent(w.combat, w.npc, 'ownStrikeHit', { target: t, damageTypes: ['piercing'], offGuardBefore, damaged, outcome, limb }, deps);
}
const ids = () => seen.flatMap((r) => r.candidates.map((c) => c.id));
const SPEED_EFFECT = (uuid) => ({ slug: 'effect-x', uuid, toObject() { return { _id: 'o', name: 'Effect', type: 'effect', system: { rules: [], duration: {} } }; } });

describe('candidate ids', () => {
  it('an option key joins the id; an unkeyed id is unchanged', () => {
    expect(reactionCandidateId('frenzy', 'c1')).toBe('reaction:frenzy:c1');
    expect(reactionCandidateId('debilitating-strike', 'c1', 'speed')).toBe('reaction:debilitating-strike:c1:speed');
    expect(reactionCandidateId('frenzy', 'c1', null)).toBe('reaction:frenzy:c1');
  });
  it('two options of one def are two candidates, each pickable', async () => {
    const def = { id: 'd', label: 'D', priority: 1, policy: () => true, decision: true };
    const options = [{ def, ctx: {}, option: { optionKey: 'a' } }, { def, ctx: {}, option: { optionKey: 'b' } }];
    let sent;
    const out = await decideReaction(options, { reactorId: 'r1', requestDecision: async ({ candidates }) => { sent = candidates; return { candidateId: 'reaction:d:r1:b' }; } });
    expect(sent.map((c) => c.id)).toEqual(['reaction:d:r1:a', 'reaction:d:r1:b', 'decline']);
    expect(out.choice).toBe(options[1]);
  });
  it('a lone keyed option of a decision def still asks and declines on every fallback', async () => {
    const def = { id: 'd', label: 'D', priority: 1, policy: () => true, decision: true };
    const out = await decideReaction([{ def, ctx: {}, option: { optionKey: 'a' } }], { reactorId: 'r1', requestDecision: null });
    expect(out.choice).toBeNull();
  });
});

describe('the reaction rows', () => {
  const row = (name, id) => reactionItemsFor({ items: [realItem(name)] }).find((x) => x.def.id === id);
  it('Debilitating Strike and Precise Debilitations are one free decision row on ownStrikeHit', () => {
    for (const name of ['Nai Yan Fei', 'Scarlet Triad Agent', 'Drandle Dreng', 'Sizkmi', 'Thrune Agent']) {
      expect(row(name, 'debilitating-strike').def, name).toMatchObject({ kind: 'debilitate', triggers: ['ownStrikeHit'], free: true, decision: true });
    }
  });
  it("Wicked Bite's row is a free decision row on ownStrikeHit", () => {
    expect(row('Kharostan', 'kharostan-wicked-bite').def).toMatchObject({ kind: 'chooseOneStrike', triggers: ['ownStrikeHit'], free: true, decision: true });
  });
});

describe('Debilitating Strike (Nai Yan Fei)', () => {
  it('after a hit that dealt damage to an Off-Guard creature: Speed and Enfeebled, one candidate each, plus decline', async () => {
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, { answer: declineAnswer });
    expect(seen).toHaveLength(1);
    expect(ids()).toEqual(['reaction:debilitating-strike:c1:speed', 'reaction:debilitating-strike:c1:enfeebled', 'decline']);
    expect(seen[0].candidates[0].summary).toContain('-10 ft status penalty to Speeds');
    expect(seen[0].candidates[1].summary).toContain('Enfeebled 1');
    expect(seen[0].candidates[1].summary).toContain('until the end of the user');
  });
  it.each([
    ['a miss', { outcome: 'failure' }],
    ['a target that was not Off-Guard before the hit', { offGuardBefore: false }],
    ['a hit that dealt no damage', { damaged: 0 }],
  ])('is not offered after %s', async (_n, opts) => {
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, opts);
    expect(seen).toEqual([]);
  });
  it('is not offered when the text is not the reviewed one, or the table is unloaded', async () => {
    const item = realItem('Nai Yan Fei');
    item.system.description.value = item.system.description.value.replace('lasts', 'endures');
    await strikeHit(world(item));
    expect(seen).toEqual([]);
    setChooseOneTable([]);
    await strikeHit(world(realItem('Nai Yan Fei')));
    expect(seen).toEqual([]);
  });
  it("Thrune Agent's requirement text offers nothing on the hit (the log offers it as a self action)", async () => {
    await strikeHit(world(realItem('Thrune Agent')));
    expect(seen).toEqual([]);
  });
  it('choosing Enfeebled raises it on the target until the end of the user\'s next turn and leaves the reaction unused', async () => {
    const w = world(realItem('Nai Yan Fei'));
    const ran = await strikeHit(w, { answer: pick('enfeebled') });
    expect(ran).toHaveLength(1);
    expect(ran[0].decision.source).toBe('model');
    expect(w.foe('f1').actor.getCondition('enfeebled').value).toBe(1);
    expect(w.flags.npcAbilityExpiry).toEqual([expect.objectContaining({ targetId: 'f1', conditionSlug: 'enfeebled', debilitation: { by: 'c1', key: 'enfeebled' } })]);
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(getReactionUsed(w.combat, 'c1', w.combat.round)).toBeFalsy();
  });
  it('choosing the Speed penalty creates the compendium effect on the target', async () => {
    globalThis.fromUuid = vi.fn(async (uuid) => SPEED_EFFECT(uuid));
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, { answer: pick('speed') });
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy');
    const [, [source]] = w.foe('f1').actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.flags[MODULE_ID].debilitation).toMatchObject({ key: 'speed', source: 'Actor.c1' });
    expect(source.system.context.origin.actor).toBe('Actor.c1');
  });
  it.each([
    ['a decline', declineAnswer],
    ['an unknown answer', async () => ({ candidateId: 'reaction:nope:c1' })],
    ['a null answer', async () => null],
    ['an error', async () => { throw new Error('boom'); }],
    ['no agent service', null],
  ])('%s applies nothing and keeps the reaction', async (_n, answer) => {
    globalThis.fromUuid = vi.fn(async (uuid) => SPEED_EFFECT(uuid));
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, { answer });
    expect(w.foe('f1').actor.condStore.size).toBe(0);
    expect(w.foe('f1').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.flags.npcAbilityExpiry).toBeUndefined();
    expect(w.item.toMessage).not.toHaveBeenCalled();
    expect(getReactionUsed(w.combat, 'c1', w.combat.round)).toBeFalsy();
  });
  it('a second hit does not offer, or stack, a debilitation the target already carries from this creature', async () => {
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, { answer: pick('enfeebled') });
    seen = [];
    await strikeHit(w, { answer: pick('enfeebled') });
    expect(ids()).toEqual(['reaction:debilitating-strike:c1:speed', 'decline']);
    expect(w.foe('f1').actor.getCondition('enfeebled').value).toBe(1);
    expect(w.flags.npcAbilityExpiry).toHaveLength(1);
  });
  it('the executor refuses a debilitation applied between the offer and the answer', async () => {
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, { answer: async (req) => { await w.foe('f1').actor.increaseCondition('enfeebled', { value: 1 }); return pick('enfeebled')(req); } });
    expect(w.foe('f1').actor.getCondition('enfeebled').value).toBe(1);
    expect(w.flags.npcAbilityExpiry).toBeUndefined();
    expect(w.item.toMessage).not.toHaveBeenCalled();
  });
  it('a defeated target gets nothing', async () => {
    const w = world(realItem('Nai Yan Fei'));
    await strikeHit(w, { answer: async (req) => { w.foe('f1').isDefeated = true; return pick('enfeebled')(req); } });
    expect(w.foe('f1').actor.condStore.size).toBe(0);
  });
});

describe('the other debilitation lists', () => {
  const keys = () => seen[0].candidates.map((c) => c.id.split(':').at(-1));
  it("Scarlet Triad Agent's Precise Debilitations offers Low Blow, Hamstring and Brow Gash, not Deep Cut", async () => {
    await strikeHit(world(realItem('Scarlet Triad Agent')), { answer: declineAnswer });
    expect(keys()).toEqual(['enfeebled', 'speed', 'offGuard', 'decline']);
  });
  it('Brow Gash makes the target Off-Guard, Hamstring uses Effect: Hamstring', async () => {
    const w = world(realItem('Scarlet Triad Agent'));
    await strikeHit(w, { answer: pick('offGuard') });
    expect(w.foe('f1').actor.getCondition('off-guard')).toBeTruthy();
    globalThis.fromUuid = vi.fn(async (uuid) => SPEED_EFFECT(uuid));
    const w2 = world(realItem('Scarlet Triad Agent'));
    await strikeHit(w2, { answer: pick('speed') });
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.bestiary-effects.Item.otUESSH8BDdPKHtb');
  });
  it('Drandle Dreng and Sizkmi offer Speed and Enfeebled only', async () => {
    for (const name of ['Drandle Dreng', 'Sizkmi']) {
      seen = [];
      await strikeHit(world(realItem(name)), { answer: declineAnswer });
      expect(keys(), name).toEqual(['speed', 'enfeebled', 'decline']);
    }
  });
  it('an option that would change nothing (already Off-Guard, already Enfeebled 1) is not offered', async () => {
    await strikeHit(world(realItem('Scarlet Triad Agent'), { foes: [{ id: 'f1', opts: { conds: { 'off-guard': 1, enfeebled: 1 } } }] }), { answer: declineAnswer });
    expect(keys()).toEqual(['speed', 'decline']);
  });
});

describe("Kharostan's Wicked Bite", () => {
  const jaws = { limb: 'jaws' };
  it('after a damaging jaws hit: Drain Blood and Drain Vitality, plus decline', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { ...jaws, offGuardBefore: false, answer: declineAnswer });
    expect(ids()).toEqual(['reaction:kharostan-wicked-bite:c1:drainBlood', 'reaction:kharostan-wicked-bite:c1:drainVitality', 'decline']);
    expect(seen[0].candidates[0].summary).toContain('DC 37 Fortitude');
    expect(seen[0].candidates[0].summary).toContain('Doomed 1 and Drained 1 and the user regains 20 HP');
  });
  it('after a critical jaws hit: both too', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { ...jaws, outcome: 'criticalSuccess', answer: declineAnswer });
    expect(ids().map((i) => i.split(':').at(-1))).toEqual(['drainBlood', 'drainVitality', 'both', 'decline']);
  });
  it.each([
    ['a claw hit', { limb: 'claw' }],
    ['a miss', { limb: 'jaws', outcome: 'failure' }],
    ['a hit that dealt no damage', { limb: 'jaws', damaged: 0 }],
    ['an unknown limb', { limb: undefined }],
  ])('is not offered after %s', async (_n, opts) => {
    await strikeHit(world(realItem('Kharostan')), opts);
    expect(seen).toEqual([]);
  });
  it('is once per round: with the frequency spent it is not offered', async () => {
    const item = realItem('Kharostan');
    item.system.frequency.value = 0;
    await strikeHit(world(item), jaws);
    expect(seen).toEqual([]);
  });
  it('Drain Blood on a failure: Doomed 1 and Drained 1, +20 HP, one save at DC 37, the card posted and the frequency spent', async () => {
    const item = realItem('Kharostan');
    const w = world(item, { npcActor: { hp: 30, max: 100 } });
    const ran = await strikeHit(w, { ...jaws, answer: pick('drainBlood') });
    expect(ran).toHaveLength(1);
    const t = w.foe('f1').actor;
    expect(t.getCondition('doomed').value).toBe(1);
    expect(t.getCondition('drained').value).toBe(1);
    expect(w.actor.system.attributes.hp.value).toBe(50);
    expect(t.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(item.system.frequency.value).toBe(0);
    expect(getReactionUsed(w.combat, 'c1', w.combat.round)).toBeFalsy();
  });
  it('Drain Blood on a critical failure: Doomed 2, Drained 2, +40 HP', async () => {
    saveDegree = 0;
    const w = world(realItem('Kharostan'), { npcActor: { hp: 30, max: 100 } });
    await strikeHit(w, { ...jaws, answer: pick('drainBlood') });
    expect(w.foe('f1').actor.getCondition('doomed').value).toBe(2);
    expect(w.foe('f1').actor.getCondition('drained').value).toBe(2);
    expect(w.actor.system.attributes.hp.value).toBe(70);
  });
  it('Drain Vitality: Enfeebled 2 on a failure and 3 on a critical failure', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { ...jaws, answer: pick('drainVitality') });
    expect(w.foe('f1').actor.getCondition('enfeebled').value).toBe(2);
    saveDegree = 0;
    const w2 = world(realItem('Kharostan'));
    await strikeHit(w2, { ...jaws, answer: pick('drainVitality') });
    expect(w2.foe('f1').actor.getCondition('enfeebled').value).toBe(3);
  });
  it('both after a critical hit: one save for every effect', async () => {
    const w = world(realItem('Kharostan'), { npcActor: { hp: 30, max: 100 } });
    await strikeHit(w, { ...jaws, outcome: 'criticalSuccess', answer: pick('both') });
    const t = w.foe('f1').actor;
    expect(t.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect([t.getCondition('doomed').value, t.getCondition('drained').value, t.getCondition('enfeebled').value]).toEqual([1, 1, 2]);
  });
  it('a success applies nothing but the use is spent', async () => {
    saveDegree = 2;
    const item = realItem('Kharostan');
    const w = world(item);
    await strikeHit(w, { ...jaws, answer: pick('drainBlood') });
    expect(w.foe('f1').actor.condStore.size).toBe(0);
    expect(item.system.frequency.value).toBe(0);
  });
  it('a decline or no service applies nothing and spends nothing', async () => {
    for (const answer of [declineAnswer, null]) {
      const item = realItem('Kharostan');
      const w = world(item);
      await strikeHit(w, { ...jaws, answer });
      expect(w.foe('f1').actor.saves.fortitude.roll).not.toHaveBeenCalled();
      expect(item.system.frequency.value).toBe(1);
      expect(item.toMessage).not.toHaveBeenCalled();
    }
  });
  it("a requirement-text Wicked Bite (an Urdefhan's) offers nothing on the hit", async () => {
    await strikeHit(world(realItem('Urdefhan Hunter')), jaws);
    expect(seen).toEqual([]);
  });
});

describe('rollAndApplyStrike emits the limb, outcome and damage with the hit', () => {
  it('carries the strike slug as the limb', async () => {
    const emitted = [];
    setOwnEventDeps({ resolveReactions: async (_c, event) => { for (const o of event.options) emitted.push(o.ctx); return []; }, loadTriggerTable: async () => { await loadChooseOneTable(); } });
    try {
      const a = makeCombatant({ id: 'kharostan', gx: 1, gy: 1, disposition: -1 });
      a.actor.items = [realItem('Kharostan')];
      const t = makeCombatant({ id: 'foe', gx: 2, gy: 1, disposition: 1 });
      t.actor.system.attributes.hp = { value: 40, max: 100, temp: 0 };
      t.actor.applyDamage = vi.fn(async ({ damage }) => { t.actor.system.attributes.hp.value -= damage.total ?? 0; });
      t.toggleDefeated = vi.fn(async () => {});
      const combat = makeCombat(a, [t], { picks: {} });
      for (const c of [a, t]) c.parent = c.combat = combat;
      globalThis.game.settings = { get: (_m, key) => (key === 'movementStepDelayMs' ? 0 : undefined) };
      globalThis.game.pf2e = { Modifier: class {} };
      globalThis.foundry.utils.escapeHTML = (s) => s;
      const s = makeStrike(makeWeapon({ id: 'w1', slug: 'jaws' }));
      const roll = { total: 9, instances: [{ type: 'piercing' }], alter: async () => roll };
      for (const v of s.variants) {
        v.roll = vi.fn(async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: 'criticalSuccess' } } }, rolls: [{ total: 30, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); });
      }
      s.damage = vi.fn(async () => roll);
      s.critical = vi.fn(async () => roll);
      a.actor.system.actions = [s];
      await rollAndApplyStrike(combat, a, t);
      expect(emitted.map((c) => c.option.key)).toEqual(['drainBlood', 'drainVitality', 'both']);
      expect(emitted[0]).toMatchObject({ limb: 'jaws', outcome: 'criticalSuccess', damaged: 9, trigger: 'ownStrikeHit' });
    } finally {
      setOwnEventDeps(null);
    }
  });
});
