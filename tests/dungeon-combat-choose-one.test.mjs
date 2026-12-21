// tests/dungeon-combat-choose-one.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, chooseOneCandidate } from '../scripts/dungeon-combat.mjs';
import { validateChooseOneTable, setChooseOneTable } from '../scripts/npc-choose-one.mjs';
import { buildEvent, lastActionWas, predicateProblems } from '../scripts/creature-events.mjs';
import { noteStrikeOffGuard, annotateStrikeRecords } from '../scripts/npc-own-event.mjs';
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from '../scripts/agent-candidates.mjs';
import { installGlobals, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

// #1701 Task 3: Wicked Bite (a requirement text) and Thrune Agent are offered per option by the creature's event log,
// executed with one Fortitude save, against the real pf2e items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-choose-one-slice.json').entries;
const TABLE = validateChooseOneTable(load('data/npc-choose-one-abilities.json')).entries;

let nextId = 0;
let rollTotals;
let saveDegree; // index into DEGREE_OUTCOMES: 0 critical failure, 1 failure, 2 success, 3 critical success
let rolledWith;

beforeEach(() => {
  installGlobals();
  nextId = 0;
  rollTotals = {};
  saveDegree = 1;
  rolledWith = [];
  setChooseOneTable(TABLE);
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = rollTotals[this.formula] ?? (Number(this.formula) || 7); return this; }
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

/** A stateful actor: HP, conditions with values, effect items, flags. */
function actorOf(id, { hp = 20, max = 20, conds = {}, type = 'npc', effects = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, mkCond(slug, value)]));
  function mkCond(slug, value) {
    const c = { slug, value, flags: {}, delete: vi.fn(async () => { store.delete(slug); }) };
    c.setFlag = vi.fn(async () => {});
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
    saves: { fortitude: { roll: vi.fn(async (args) => { rolledWith.push(args); return { degreeOfSuccess: saveDegree }; }) } },
  };
  Object.defineProperty(actor, 'conditions', { get: () => [...store.values()] });
  actor.condStore = store;
  return actor;
}

const ev = (over) => ({ round: 2, index: 0, worldTime: 990, kind: 'strike', name: 'jaws', limb: 'jaws', outcome: 'success', targetIds: ['f1'], damagedIds: ['f1'], ...over });
const logOf = (...events) => ({ current: events, previous: [], heldHpAtTurnEnd: {} });

function world(item, { log, npcActor = {}, foes = [{ id: 'f1' }], round = 2 } = {}) {
  const actor = actorOf('c1', npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const flags = { creatureEvents: log === undefined ? {} : { c1: log } };
  const tok = (c, i) => ({ x: (c.square ?? i + 1) * 100, y: 0, width: 1, height: 1, disposition: 1, uuid: `Scene.s.Token.${c.id}` });
  const mk = (c, i) => ({ id: c.id, name: c.id, isDefeated: c.defeated ?? false, token: tok(c, i), actor: c.actor ?? actorOf(c.id, { type: 'character', ...(c.opts ?? {}) }) });
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Scene.s.Token.c1' } };
  const foeList = foes.map(mk);
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...foeList], turns: [npc, ...foeList],
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { combat, npc, actor, foe: (id) => foeList.find((c) => c.id === id), flags };
}

const offered = (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.npc, remaining);
const chooseOnes = (out) => out.filter((e) => e.family === 'chooseOne');

describe('the strike event records the target off-guard state (creature-events)', () => {
  const record = (over = {}) => ({ slug: 'jaws', targetId: 'f1', outcome: 'success', ...over });
  it('buildEvent keeps targetOffGuard from the strike record, and omits it when unknown', () => {
    expect(buildEvent({ type: 'strike' }, null, { strikeRecords: [record({ targetOffGuard: true })] }).targetOffGuard).toBe(true);
    expect(buildEvent({ type: 'strike' }, null, { strikeRecords: [record({ targetOffGuard: false })] }).targetOffGuard).toBe(false);
    expect('targetOffGuard' in buildEvent({ type: 'strike' }, null, { strikeRecords: [record()] })).toBe(false);
  });
  it('lastActionWas target.offGuardAtHit needs the recorded state to be true', () => {
    const p = { kind: 'strike', success: true, target: { offGuardAtHit: true } };
    expect(lastActionWas(logOf(ev({ targetOffGuard: true })), p)).toBe(true);
    expect(lastActionWas(logOf(ev({ targetOffGuard: false })), p)).toBe(false);
    expect(lastActionWas(logOf(ev()), p)).toBe(false);
    expect(lastActionWas(logOf(ev({ targetOffGuard: true, outcome: 'failure' })), p)).toBe(false);
  });
  it('the validator accepts offGuardAtHit: true and nothing else for it', () => {
    expect(predicateProblems({ type: 'lastActionWas', kind: 'strike', target: { offGuardAtHit: true } })).toEqual([]);
    expect(predicateProblems({ type: 'lastActionWas', kind: 'strike', target: { offGuardAtHit: false } }).join()).toContain('offGuardAtHit');
  });
  it('the off-guard note annotates the attacker\'s strike records once and is cleared', () => {
    noteStrikeOffGuard('c1', 'f1', true);
    noteStrikeOffGuard('c1', 'f2', false);
    noteStrikeOffGuard('c2', 'f1', true);
    const records = [{ slug: 'jaws', targetId: 'f1', outcome: 'success' }, { slug: 'jaws', targetId: 'f2', outcome: 'failure' }, { slug: 'jaws', targetId: 'f3', outcome: 'success' }];
    expect(annotateStrikeRecords('c1', records)).toEqual([
      { slug: 'jaws', targetId: 'f1', outcome: 'success', targetOffGuard: true },
      { slug: 'jaws', targetId: 'f2', outcome: 'failure', targetOffGuard: false },
      { slug: 'jaws', targetId: 'f3', outcome: 'success' },
    ]);
    expect(annotateStrikeRecords('c1', records)).toEqual(records); // cleared
    expect(annotateStrikeRecords('c2', [records[0]])).toEqual([{ ...records[0], targetOffGuard: true }]);
    expect(annotateStrikeRecords('c1', undefined)).toEqual([]);
  });
});

describe('Wicked Bite is offered only right after a damaging jaws Strike', () => {
  it('after a damaging jaws hit: one candidate per option, family chooseOne, the option in `effect`, the Strike target', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()) });
    const out = chooseOnes(await offered(w));
    expect(out.map((e) => e.effect)).toEqual(['drainBlood', 'drainVitality']);
    for (const e of out) expect(e).toMatchObject({ itemId: item.id, name: 'Wicked Bite', cost: 1, targetId: 'f1', affectedIds: ['f1'], entryKey: 'choose-one|urdefhan-blood-mage-wicked-bite' });
    expect(out[0].summary).toContain('DC 26 Fortitude');
    expect(out[0].summary).toContain('Drained 1 and the user regains 10 HP');
    expect(out[1].summary).toContain('Enfeebled 1');
  });
  it('after a critical jaws hit: only the both-effects candidate', async () => {
    const item = realItem('Urdefhan Hunter');
    const out = chooseOnes(await offered(world(item, { log: logOf(ev({ outcome: 'criticalSuccess' })) })));
    expect(out.map((e) => e.effect)).toEqual(['both']);
    expect(out[0].summary).toContain('one save for both');
  });
  it('is not offered after a miss, a claw Strike, a Strike that dealt no damage, a Stride between, or with no history', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const stride = ev({ kind: 'move', name: 'stride', limb: undefined, outcome: undefined, targetIds: [], damagedIds: [], move: { mode: 'land', feet: 25 } });
    for (const log of [
      logOf(ev({ outcome: 'failure', damagedIds: [] })),
      logOf(ev({ limb: 'claw', name: 'claw' })),
      logOf(ev({ damagedIds: [] })),
      logOf(ev(), stride),
      logOf(),
      null,
      { current: [], previous: [ev()], heldHpAtTurnEnd: {} },
    ]) expect(chooseOnes(await offered(world(item, { log })))).toEqual([]);
  });
  it('is not offered when its cost does not fit, the target is gone, or the table has no entry / the text changed', async () => {
    const item = realItem('Urdefhan Blood Mage');
    expect(chooseOnes(await offered(world(item, { log: logOf(ev()) }), 0))).toEqual([]);
    expect(chooseOnes(await offered(world(item, { log: logOf(ev()), foes: [{ id: 'f1', defeated: true }] })))).toEqual([]);
    expect(chooseOnes(await offered(world(item, { log: logOf(ev({ targetIds: ['ghost'] })) })))).toEqual([]);
    const changed = realItem('Urdefhan Blood Mage');
    changed.system.description.value = changed.system.description.value.replace('jaws Strike', 'jaws Strikes');
    expect(chooseOnes(await offered(world(changed, { log: logOf(ev()) })))).toEqual([]);
    setChooseOneTable([]);
    expect(chooseOnes(await offered(world(item, { log: logOf(ev()) })))).toEqual([]);
  });
  it('a matched entry never falls through to another family (a trigger entry such as Kharostan is not a self action)', async () => {
    const item = realItem('Kharostan');
    expect(await offered(world(item, { log: logOf(ev()) }))).toEqual([]);
  });
  it('after a critical jaws hit the vocabulary and the picked candidates carry only the both-effects option', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const entries = await offered(world(item, { log: logOf(ev({ outcome: 'criticalSuccess' })) }));
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(vocab.map((v) => v.effect)).toEqual(['both']);
    const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: vocab[0].slug, targetId: 'f1' }] });
    expect(candidates.map((c) => c.effect)).toEqual(['both']);
  });
  it('every Wicked Bite requirement text is offered with its own DC', async () => {
    const want = { Khurfel: 28, 'Urdefhan Blood Mage': 26, 'Urdefhan Death Scout': 24, 'Urdefhan Lasher': 25, Vischari: 25, 'Urdefhan Dominator': 33, 'Urdefhan High Tormentor': 29, 'Urdefhan Hunter': 32, 'Urdefhan High Tormentor (PFS 4-11)': 29 };
    for (const [actor, dc] of Object.entries(want)) {
      const item = realItem(actor);
      const out = chooseOnes(await offered(world(item, { log: logOf(ev()) })));
      expect(out, actor).toHaveLength(2);
      expect(out[0].summary, actor).toContain(`DC ${dc} Fortitude`);
    }
  });
  it('the vocabulary and the picked candidates carry one candidate per option with distinct ids', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const entries = await offered(world(item, { log: logOf(ev()) }));
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(vocab.map((v) => v.effect)).toEqual(['drainBlood', 'drainVitality']);
    const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: 'npcSelf', slug: vocab[0].slug, targetId: 'f1' }] });
    expect(new Set(candidates.map((c) => c.id)).size).toBe(2);
    expect(candidates.map((c) => c.effect)).toEqual(['drainBlood', 'drainVitality']);
    expect(candidates.every((c) => c.family === 'chooseOne' && c.targetId === 'f1')).toBe(true);
  });
});

describe('Thrune Agent is offered per option after a successful Strike on a target that was Off-Guard at the hit', () => {
  const hit = (over) => ev({ limb: 'sword', name: 'sword', targetOffGuard: true, ...over });
  it('offers Speed and Enfeebled as free actions', async () => {
    const item = realItem('Thrune Agent');
    const out = chooseOnes(await offered(world(item, { log: logOf(hit()) }), 0));
    expect(out.map((e) => e.effect)).toEqual(['speed', 'enfeebled']);
    expect(out.every((e) => e.cost === 0 && e.targetId === 'f1')).toBe(true);
  });
  it('a successful Strike needs no damage', async () => {
    const item = realItem('Thrune Agent');
    expect(chooseOnes(await offered(world(item, { log: logOf(hit({ damagedIds: [] })) })))).toHaveLength(2);
  });
  it('is not offered when the target was not Off-Guard, the state is unknown, the Strike missed, or the history is empty', async () => {
    const item = realItem('Thrune Agent');
    for (const log of [logOf(hit({ targetOffGuard: false })), logOf(hit({ targetOffGuard: undefined })), logOf(hit({ outcome: 'failure' })), logOf(), null]) {
      expect(chooseOnes(await offered(world(item, { log })))).toEqual([]);
    }
  });
  it('does not offer a debilitation the target already carries from this creature', async () => {
    const item = realItem('Thrune Agent');
    const held = { slug: 'effect-x', flags: { [MODULE_ID]: { debilitation: { key: 'speed', source: 'Actor.c1' } } } };
    const w = world(item, { log: logOf(hit()), foes: [{ id: 'f1', opts: { effects: [held] } }] });
    expect(chooseOnes(await offered(w)).map((e) => e.effect)).toEqual(['enfeebled']);
    const w2 = world(item, { log: logOf(hit()), foes: [{ id: 'f1', opts: { conds: { enfeebled: 1 } } }] });
    expect(chooseOnes(await offered(w2)).map((e) => e.effect)).toEqual(['speed']);
  });
});

describe('executing Wicked Bite', () => {
  async function run(w, item, key, over = {}) {
    const live = await chooseOneCandidate(w.combat, w.npc, item);
    expect(live, 'the ability must be offered before executing').not.toBeNull();
    const candidate = { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: key, targetId: live.targetId, ...over };
    return executeNpcSelfCandidate(w.combat, w.npc, candidate);
  }
  const cond = (w, slug) => w.foe('f1').actor.getCondition(slug);

  it('Drain Blood on a failed save: Drained 1, the failure heal, one Fortitude save at the entry DC, the card posted', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()), npcActor: { hp: 5, max: 40 } });
    const result = await run(w, item, 'drainBlood');
    expect(result).toMatchObject({ performed: true, attacks: 0, healed: 10 });
    expect(cond(w, 'drained').value).toBe(1);
    expect(w.actor.system.attributes.hp.value).toBe(15);
    expect(w.foe('f1').actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(rolledWith[0].dc).toEqual({ value: 26 });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('Drain Blood on a critical failure: Drained 2 and the critical heal (5 / 10 text)', async () => {
    const item = realItem('Urdefhan Hunter');
    saveDegree = 0;
    const w = world(item, { log: logOf(ev()), npcActor: { hp: 5, max: 40 } });
    await run(w, item, 'drainBlood');
    expect(cond(w, 'drained').value).toBe(2);
    expect(w.actor.system.attributes.hp.value).toBe(15);
  });
  it('a success or critical success applies nothing but spends the action (the card still posts)', async () => {
    for (const degree of [2, 3]) {
      const item = realItem('Urdefhan Blood Mage');
      saveDegree = degree;
      const w = world(item, { log: logOf(ev()), npcActor: { hp: 5, max: 40 } });
      const result = await run(w, item, 'drainBlood');
      expect(result.performed).toBe(true);
      expect(cond(w, 'drained')).toBeNull();
      expect(w.actor.system.attributes.hp.value).toBe(5);
      expect(item.toMessage).toHaveBeenCalledTimes(1);
    }
  });
  it('Drain Vitality: Enfeebled 1 on a failure, 2 on a critical failure, recorded to end in an hour; the Blood Mage roll carries necromancy', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()) });
    await run(w, item, 'drainVitality');
    expect(cond(w, 'enfeebled').value).toBe(1);
    expect(rolledWith[0].extraRollOptions).toContain('necromancy');
    const expiry = w.flags.npcAbilityExpiry;
    expect(expiry).toHaveLength(1);
    expect(expiry[0]).toMatchObject({ targetId: 'f1', conditionSlug: 'enfeebled', expiresAtWorldTime: 1000 + 3600 });
    const item2 = realItem('Urdefhan Blood Mage');
    saveDegree = 0;
    const w2 = world(item2, { log: logOf(ev()) });
    await run(w2, item2, 'drainVitality');
    expect(cond(w2, 'enfeebled').value).toBe(2);
  });
  it("Khurfel's and Vischari's Drain Vitality roll carries no necromancy trait", async () => {
    for (const name of ['Khurfel', 'Vischari']) {
      const item = realItem(name);
      const w = world(item, { log: logOf(ev()) });
      await run(w, item, 'drainVitality');
      expect(rolledWith.at(-1).extraRollOptions ?? [], name).not.toContain('necromancy');
    }
  });
  it('both rolls one save and applies both effects with it', async () => {
    const item = realItem('Urdefhan Lasher');
    const w = world(item, { log: logOf(ev({ outcome: 'criticalSuccess' })), npcActor: { hp: 5, max: 40 } });
    const result = await run(w, item, 'both');
    expect(result.performed).toBe(true);
    expect(w.foe('f1').actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(cond(w, 'drained').value).toBe(1);
    expect(cond(w, 'enfeebled').value).toBe(1);
    expect(w.actor.system.attributes.hp.value).toBe(15);
    expect(rolledWith[0].extraRollOptions).toContain('necromancy');
  });
  it('both is refused when the jaws Strike was not a critical hit (the offer is re-resolved live)', async () => {
    const item = realItem('Urdefhan Lasher');
    const w = world(item, { log: logOf(ev()) });
    const candidate = { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: 'both', targetId: 'f1' };
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toEqual({ performed: false });
    expect(w.foe('f1').actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('an already more Drained target is not lowered', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()), foes: [{ id: 'f1', opts: { conds: { drained: 2 } } }] });
    await run(w, item, 'drainBlood');
    expect(cond(w, 'drained').value).toBe(2);
  });
  it('the heal is capped at the maximum HP', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()), npcActor: { hp: 38, max: 40 } });
    const result = await run(w, item, 'drainBlood');
    expect(w.actor.system.attributes.hp.value).toBe(40);
    expect(result.healed).toBe(2);
  });
  it('a stale history or target aborts with nothing spent', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()) });
    const live = await chooseOneCandidate(w.combat, w.npc, item);
    const candidate = { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: 'drainBlood', targetId: live.targetId };
    w.flags.creatureEvents.c1 = logOf(ev({ outcome: 'failure', damagedIds: [] })); // the history no longer holds
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toEqual({ performed: false });
    w.flags.creatureEvents.c1 = logOf(ev());
    expect(await executeNpcSelfCandidate(w.combat, w.npc, { ...candidate, targetId: 'someone-else' })).toEqual({ performed: false });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, { ...candidate, effect: 'bogus' })).toEqual({ performed: false });
    w.foe('f1').isDefeated = true;
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidate)).toEqual({ performed: false });
    expect(w.foe('f1').actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(w.actor.system.attributes.hp.value).toBe(20);
  });
  it('a save that cannot be rolled spends nothing', async () => {
    const item = realItem('Urdefhan Blood Mage');
    const w = world(item, { log: logOf(ev()) });
    w.foe('f1').actor.saves.fortitude = undefined;
    const live = await chooseOneCandidate(w.combat, w.npc, item);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: 'drainBlood', targetId: live.targetId });
    expect(result).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('executing Thrune Agent', () => {
  const hit = (over) => ev({ limb: 'sword', name: 'sword', targetOffGuard: true, ...over });
  async function run(w, item, key) {
    const live = await chooseOneCandidate(w.combat, w.npc, item);
    return executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: key, targetId: live.targetId });
  }
  it('Enfeebled 1 until the end of the agent\'s next turn, recorded in the expiry store with its debilitation key', async () => {
    const item = realItem('Thrune Agent');
    const w = world(item, { log: logOf(hit()) });
    const result = await run(w, item, 'enfeebled');
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(w.foe('f1').actor.getCondition('enfeebled').value).toBe(1);
    expect(w.flags.npcAbilityExpiry).toEqual([expect.objectContaining({ targetId: 'f1', conditionSlug: 'enfeebled', expiry: { untilRoundTurn: expect.any(Object) }, debilitation: { by: 'c1', key: 'enfeebled' } })]);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('the Speed penalty is the compendium effect created on the target with the agent as origin, flagged', async () => {
    const item = realItem('Thrune Agent');
    globalThis.fromUuid = vi.fn(async (uuid) => ({ slug: 'effect-debilitating-strike', toObject() { return { _id: 'o', name: 'Effect: Debilitating Strike', type: 'effect', system: { rules: [], duration: {} } }; }, uuid }));
    const w = world(item, { log: logOf(hit()) });
    const result = await run(w, item, 'speed');
    expect(result.performed).toBe(true);
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy');
    const [, [source]] = w.foe('f1').actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.context.origin.actor).toBe('Actor.c1');
    expect(source.system.context.target.actor).toBe('Actor.f1');
    expect(source.flags[MODULE_ID].debilitation).toMatchObject({ key: 'speed', source: 'Actor.c1' });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('#3445: the Speed penalty on a troop target lands on every one of its segment actors (live shape: otherSegments)', async () => {
    const item = realItem('Thrune Agent');
    globalThis.fromUuid = vi.fn(async (uuid) => ({ slug: 'effect-debilitating-strike', toObject() { return { _id: 'o', name: 'Effect: Debilitating Strike', type: 'effect', system: { rules: [], duration: {} } }; }, uuid }));
    const w = world(item, { log: logOf(hit()) });
    const foe = w.foe('f1');
    foe.actor.system.traits.value = ['troop'];
    const seg = { id: 'f1b', uuid: 'Scene.s.Token.f1b.Actor.f1b', type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, createEmbeddedDocuments: vi.fn(async (_t, src) => src.map((x, i) => ({ ...x, id: `s${i}` }))) };
    foe.actor.otherSegments = [seg];
    foe.actor.type = 'npc';
    foe.tokens = [foe.token];
    expect((await run(w, item, 'speed')).performed).toBe(true);
    expect(foe.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(seg.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it('the same debilitation does not stack, a stale history applies nothing, and it spends no frequency', async () => {
    const item = realItem('Thrune Agent');
    const w = world(item, { log: logOf(hit()) });
    await run(w, item, 'enfeebled');
    const again = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: 'enfeebled', targetId: 'f1' });
    expect(again).toEqual({ performed: false });
    expect(w.flags.npcAbilityExpiry).toHaveLength(1);
    w.flags.creatureEvents.c1 = logOf(hit({ targetOffGuard: false }));
    expect(await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'chooseOne', itemId: item.id, effect: 'speed', targetId: 'f1' })).toEqual({ performed: false });
  });
});
