import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable, LEFT_OUT } from '../scripts/npc-check-abilities.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1761 Task 4: a check-first mark (Unbelievable Connection): the NPC rolls a skill against the target's DC and on a
// success takes a #1760 mark bound to that foe (plus the condition). The four marks split off from #1760 whose
// payoff the module cannot express are left out and listed (the audit test).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const TABLE = validateCheckTable(load('data/npc-check-abilities.json')).entries;
const MOD = 'pf2e-dungeon-crawl';

let rollResult;
let markSlug;
let flags;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  rollResult = { total: 25, natural: 10 };
  markSlug = 'unbelievable-connection';
  globalThis.fromUuid = vi.fn(async (uuid) => ({
    slug: 'effect-uc', name: 'Effect: Unbelievable Connection',
    toObject() { return { _id: 'o', name: 'Effect: Unbelievable Connection', type: 'effect', flags: {}, system: { rules: [{ key: 'TokenMark', slug: markSlug }], duration: { unit: 'minutes', value: 1 } } }; },
  }));
});
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem(name) {
  const f = SLICE.find((e) => e.name === name);
  const id = `item${nextId++}`;
  return { ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

function foeActor(id, { dc = 20 } = {}) {
  return {
    id, uuid: `Actor.${id}`, type: 'npc', conditions: [], itemTypes: { action: [], effect: [] },
    system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
    attributes: { immunities: [] }, saves: { will: { dc: { value: dc } } },
    increaseCondition: vi.fn(async () => ({})), getCondition: () => null, createEmbeddedDocuments: vi.fn(async () => []),
  };
}

function world(item, { foes = [] } = {}) {
  const effects = [];
  const roll = vi.fn(async () => ({ total: rollResult.total, dice: [{ faces: 20, total: rollResult.natural }] }));
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: [], items: [item], itemTypes: { action: [item], effect: effects },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
    skills: { occultism: { roll } }, getActiveTokens: () => [{}],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `new${effects.length + i}` }; effects.push(d); return d; })),
  };
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const foeCombatants = foes.map((f) => ({
    id: f.id, name: f.name ?? f.id, isDefeated: false, actor: foeActor(f.id, f),
    token: { id: `t-${f.id}`, uuid: `Scene.s.Token.${f.id}`, x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1 },
  }));
  flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } },
    combatants: [npc, ...foeCombatants], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, effects, roll, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'checkVsDc', itemId: item.id, targetId });
const conditionsOn = (w, id) => w.foe(id).actor.increaseCondition.mock.calls.map(([slug, o]) => `${slug}${o?.value ? ` ${o.value}` : ''}`);

describe('Unbelievable Connection (#1761)', () => {
  it('is offered per legal foe: an occultism check against Will, named in the summary', async () => {
    const item = realItem('Unbelievable Connection');
    const w = world(item, { foes: [{ id: 'a', name: 'Orc', square: 2 }, { id: 'far', square: 7 }] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: 'Unbelievable Connection', cost: 2, targetId: 'a' });
    expect(entries[0].summary).toMatch(/occultism against Orc's will DC/);
    expect(entries[0].summary).toMatch(/stupefied 1 for 1 min and marks the creature/);
  });
  it('a success creates the mark on the caster bound to the foe token, with the family flags, and applies Stupefied 1', async () => {
    const item = realItem('Unbelievable Connection');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.roll).toHaveBeenCalledTimes(1);
    expect(conditionsOn(w, 'a')).toEqual(['stupefied 1']);
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(source.system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'unbelievable-connection', uuid: 'Scene.s.Token.a' });
    expect(source.flags[MOD]).toEqual({ agentSelfEffect: true, markTargetTokenUuid: 'Scene.s.Token.a', markedBy: 'unbelievable-connection', markCasterId: 'c1' });
    expect(source.system.context.origin).toMatchObject({ actor: 'Actor.c1', token: 'Scene.s.Token.c1', item: item.uuid });
    expect(source.system.context.target).toMatchObject({ actor: 'Actor.c1' });
    expect(r.text).toMatch(/marked/);
  });
  it('a critical success creates exactly one mark; a failure and a critical failure create none and no condition', async () => {
    const crit = realItem('Unbelievable Connection');
    rollResult = { total: 40, natural: 15 };
    const wc = world(crit, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    await executeNpcSelfCandidate(wc.combat, wc.npc, cand(crit, 'a'));
    expect(wc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    for (const total of [15, 5]) {
      rollResult = { total, natural: 8 };
      const item = realItem('Unbelievable Connection');
      const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
      const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
      expect(r.performed).toBe(true); // the check was rolled: the action is spent
      expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(conditionsOn(w, 'a')).toEqual([]);
    }
  });
  it('an effect with no bindable TokenMark applies the condition, creates no mark and tells the GM', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    markSlug = 'something-else';
    const item = realItem('Unbelievable Connection');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(conditionsOn(w, 'a')).toEqual(['stupefied 1']);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(r.text).toMatch(/FAILED -- apply by hand/);
  });
  it('the mark is a #1760 mark: it is found by the family lifecycle (agentSelfEffect, markTargetTokenUuid, markedBy)', async () => {
    const item = realItem('Unbelievable Connection');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    const { markEffectsToRemove } = await import('../scripts/npc-marked-target.mjs');
    expect(markEffectsToRemove(w.effects, 'unbelievable-connection', 'c1')).toHaveLength(1);
    expect(markEffectsToRemove(w.effects, 'unbelievable-connection', 'someone-else')).toHaveLength(0);
  });
});

describe('the other check-first marks are left out and listed (#1761)', () => {
  it('Conduct the Experiment, Medical Malpractice and Accelerating Inquest have no entry and a recorded reason (Sage\'s Analysis has one since #3266)', () => {
    for (const name of ['Conduct the Experiment', 'Medical Malpractice', 'Accelerating Inquest']) {
      expect(TABLE.find((e) => e.name === name), name).toBeUndefined();
      expect(LEFT_OUT.find((l) => l.name === name)?.reason.length, name).toBeGreaterThan(40);
    }
  });
});
