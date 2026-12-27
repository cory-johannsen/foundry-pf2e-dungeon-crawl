// #2143: the offered-options log through the REAL own-event decision path: emitOwnEvent -> collectOwnEventOptions -> resolveReactions
// -> decideReaction, with real Kharostan / Nai Yan Fei items, the reviewed choose-one table, and a combat whose flags are a real store,
// so the record is read back from `agentLog` exactly as the AI Action Log reads it. (Lesson of #2663: the test fails if the call is removed.)
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveReactions, executeOwnEventReaction } from '../scripts/dungeon-combat.mjs';
import { emitOwnEvent } from '../scripts/npc-own-event.mjs';
import { validateChooseOneTable, setChooseOneTable, loadChooseOneTable } from '../scripts/npc-choose-one.mjs';
import { visibleRecords } from '../scripts/ui/ai-action-log-view.mjs';
import { logNotOffered } from '../scripts/offered-options-log.mjs';
import { appendAgentActionRecord, renderAgentTurnCard } from '../scripts/combat-leaves.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { readScriptText } from './helpers/combat-source.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-choose-one-slice.json').entries;
const TABLE = validateChooseOneTable(load('data/npc-choose-one-abilities.json')).entries;
const MODULE_ID = 'pf2e-dungeon-crawl';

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
    id: 'combat-1', round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...foeList], turns: [npc, ...foeList],
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { combat, npc, actor, item, foe: (id) => foeList.find((c) => c.id === id), flags };
}

const pick = (suffix) => async ({ candidates }) => ({ candidateId: candidates.find((c) => c.id.endsWith(`:${suffix}`))?.id ?? 'decline' });
const declineAnswer = async () => ({ candidateId: 'decline' });

/** Emits ownStrikeHit through the real dispatcher; `answer(request)` plays the agent service (null: no service). */
async function strikeHit(w, { answer = pick('drainVitality'), outcome = 'success', limb = 'jaws', damaged = 7, offGuardBefore = false, withNotOffered = true } = {}) {
  const deps = {
    resolveReactions: (combat, event, execute) => resolveReactions(combat, event, execute, {
      requestDecisionFor: () => (answer ? async (req) => { seen.push(req); return answer(req); } : null),
    }),
    execute: executeOwnEventReaction,
    loadTriggerTable: async () => { await loadChooseOneTable(); },
    distanceFeet: () => 5,
    // what ownEventDeps() in dungeon-combat.mjs supplies (pinned below)
    ...(withNotOffered ? { logNotOffered: (combat, reactor, trigger, labels) => logNotOffered({ combat, reactor, trigger, labels }, { append: appendAgentActionRecord, render: renderAgentTurnCard }) } : {}),
  };
  return emitOwnEvent(w.combat, w.npc, 'ownStrikeHit', { target: w.foe('f1'), damageTypes: ['piercing'], offGuardBefore, damaged, outcome, limb }, deps);
}
const log = (w) => (w.flags.agentLog ?? []).filter((r) => r.type === 'offeredOptions');

describe('a decision through the real dispatcher logs what was offered (#2143)', () => {
  it('Kharostan, a jaws hit: both drains offered, the model chose one', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { answer: pick('drainVitality') });
    expect(log(w)).toHaveLength(1);
    const [r] = log(w);
    expect(r).toMatchObject({ combatantId: 'c1', round: 2, type: 'offeredOptions', visibility: 'gm', source: 'model' });
    expect(r.offered).toHaveLength(2);
    expect(r.offered.every((n) => n.startsWith('Wicked Bite ('))).toBe(true);
    expect(r.summary).toBe(`Wicked Bite: offered ${r.offered.join(', ')}; chose ${r.chosen} (model)`);
    expect(r.chosen).toBe(r.offered[1]);
  });
  it('a critical jaws hit offers one option; declining is logged as declined, not as not offered', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { outcome: 'criticalSuccess', answer: async () => ({ candidateId: 'decline' }) });
    expect(log(w)).toHaveLength(1);
    expect(log(w)[0].summary).toMatch(/^Wicked Bite: offered Wicked Bite \(.+\); declined \(model\)$/);
    expect(log(w)[0].offered).toHaveLength(1);
    expect(log(w)[0].chosen).toBeNull();
  });
  it('no agent service: the options were still offered and none was chosen', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { answer: null });
    expect(log(w)).toHaveLength(1);
    expect(log(w)[0].offered.length).toBeGreaterThan(0);
    expect(log(w)[0].chosen).toBeNull();
  });
  it('a hit whose gates fail (a claw hit) logs not offered, once; a creature with no row logs nothing', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w, { limb: 'claw' });
    expect(log(w).map((r) => r.summary)).toEqual(['Wicked Bite: not offered (no option passed its gates)']);
    expect(seen).toEqual([]);
    const none = world({ ...realItem('Kharostan'), name: 'Plain', system: { ...realItem('Kharostan').system, description: { value: '<p>nothing</p>' } } });
    await strikeHit(none, { limb: 'claw' });
    expect(log(none)).toEqual([]);
  });
  it('the records are GM-only: a non-GM sees none of them', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w);
    await strikeHit(w, { limb: 'claw' });
    expect(log(w)).toHaveLength(2);
    expect(visibleRecords(w.flags.agentLog, false)).toEqual([]);
    expect(visibleRecords(w.flags.agentLog, true)).toHaveLength(2);
  });
  it('a failing log write never stops the reaction', async () => {
    const w = world(realItem('Kharostan'));
    const setFlag = w.combat.setFlag;
    w.combat.setFlag = vi.fn(async (m, key, value) => { if (key === 'agentLog') throw new Error('flag write failed'); return setFlag(m, key, value); });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ran = await strikeHit(w, { answer: pick('drainVitality') });
    err.mockRestore();
    expect(ran).toHaveLength(1);
  });
  it('the agent turn card is not whispered because an offered record came first', async () => {
    const w = world(realItem('Kharostan'));
    await strikeHit(w);
    globalThis.ChatMessage.create.mockClear();
    await appendAgentActionRecord(w.combat, { combatantId: 'c1', round: 2, type: 'npcStrike', summary: 'Jaws', result: { text: 'hit', tone: 'success' }, visibility: 'all' });
    await renderAgentTurnCard(w.combat, 'c1', 2);
    const created = globalThis.ChatMessage.create.mock.calls[0][0];
    expect(created.whisper).toBeUndefined();
    expect(created.content).toContain('Jaws');
  });
});

describe('the production wiring (#2143)', () => {
  const read = (rel) => readScriptText(new URL(`../${rel}`, import.meta.url), 'utf8');
  it('resolveReactions logs after the decision and ownEventDeps supplies logNotOffered', () => {
    const leaves3 = read('scripts/combat-leaves-3.mjs');
    const call = leaves3.indexOf('logOfferedOptions(');
    expect(call).toBeGreaterThan(leaves3.indexOf('const decision = await decideReaction('));
    expect(call).toBeLessThan(leaves3.indexOf('if (!decision.choice) continue;'));
    expect(read('scripts/dungeon-combat.mjs')).toMatch(/logNotOffered: \(combat, reactor, trigger, labels\) => logNotOffered\(\{ combat, reactor, trigger, labels \}, \{ append: appendAgentActionRecord, render: renderAgentTurnCard \}\)/);
  });
});
