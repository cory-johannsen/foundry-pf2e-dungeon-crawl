import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable } from '../scripts/npc-check-abilities.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1761 Task 3: the no-roll debuff (Fiery Rhetoric) and the Demoralize-kind ability (Pyre's Mercy), against the real
// pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const TABLE = validateCheckTable(load('data/npc-check-abilities.json')).entries;

let flags;
let demoralizeOutcome;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  demoralizeOutcome = 'success';
  globalThis.game.pf2e = { actions: { demoralize: vi.fn((opts) => { opts.callback({ outcome: demoralizeOutcome }); }) } };
  globalThis.fromUuid = vi.fn(async (uuid) => ({
    slug: `effect-${uuid.split('.').at(-1)}`, name: `Effect ${uuid.split('.').at(-1)}`,
    toObject() { return { _id: 'o', name: `Effect ${uuid.split('.').at(-1)}`, type: 'effect', system: { rules: [], duration: { unit: 'minutes', value: 1 } }, flags: {} }; },
  }));
});
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem(name) {
  const f = SLICE.find((e) => e.name === name);
  const id = `item${nextId++}`;
  return { ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

function foeActor(id, { dc = 20, conditions = [], languages = ['common'], immunities = [] } = {}) {
  const effects = [];
  return {
    id, uuid: `Actor.${id}`, type: 'npc', conditions, itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] }, details: { languages: { value: languages } } },
    attributes: { immunities }, saves: { will: { dc: { value: dc } } },
    increaseCondition: vi.fn(async () => ({})), getCondition: () => null,
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `e${effects.length + i}` }; effects.push(d); return d; })),
  };
}

function world(item, { foes = [], skillRoll = vi.fn() } = {}) {
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: [], items: [item], itemTypes: { action: [item], effect: [] },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
    skills: { intimidation: { roll: skillRoll }, performance: { roll: skillRoll } }, getActiveTokens: () => [{}],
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
  return { combat, npc, actor, skillRoll, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'checkVsDc', itemId: item.id, targetId });
const conditionsOn = (w, id) => w.foe(id).actor.increaseCondition.mock.calls.map(([slug, o]) => `${slug}${o?.value ? ` ${o.value}` : ''}`);

describe('a debuff with no roll: Fiery Rhetoric (#1761)', () => {
  it('is offered per legal foe, nearest first, each named, with no DC needed', async () => {
    const item = realItem('Fiery Rhetoric');
    const w = world(item, { foes: [{ id: 'far', name: 'Far Orc', square: 5, dc: null }, { id: 'near', name: 'Near Orc', square: 2 }] });
    w.foe('far').actor.saves = {};
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');
    expect(entries.map((e) => e.targetId)).toEqual(['near', 'far']);
    expect(entries[0]).toMatchObject({ name: 'Fiery Rhetoric', cost: 1, affectedIds: ['near'] });
    expect(entries[0].summary).toBe('Fiery Rhetoric: debuffs Near Orc (Fiery Rhetoric; no roll)');
  });
  it('applies its effect to the chosen foe only, with no roll, and spends the usage', async () => {
    const item = realItem('Fiery Rhetoric');
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'b', square: 3 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'b'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.skillRoll).not.toHaveBeenCalled();
    expect(w.foe('b').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.foe('a').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(flags.npcAbilityImmunity).toBeUndefined();
  });
  it('no legal foe in range, hearing or sight: not offered and cannot be executed', async () => {
    const item = realItem('Fiery Rhetoric');
    const w = world(item, { foes: [{ id: 'far', square: 7 }, { id: 'deaf', square: 2, conditions: [{ slug: 'deafened' }] }, { id: 'foreign', square: 2, languages: ['orcish'] }] });
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc')).toEqual([]);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'far'))).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('a foe that is out of sight behind a wall is not offered', async () => {
    const item = realItem('Fiery Rhetoric');
    const w = world(item, { foes: [{ id: 'a', square: 4 }] });
    w.combat.scene.walls.contents = [{ c: [200, -1000, 200, 1000], move: 20, door: 0, ds: 0 }];
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
  });
});

describe('Pyre\'s Mercy runs the existing Demoralize and adds only its rider (#1761)', () => {
  const setup = (opts = {}) => {
    const item = realItem('Pyre\'s Mercy');
    return { item, w: world(item, { foes: [{ id: 'a', name: 'Orc', square: 2, ...opts }] }) };
  };
  it('a success applies Demoralize\'s Frightened 1 and the fire-weakness effect', async () => {
    const { item, w } = setup();
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(globalThis.game.pf2e.actions.demoralize).toHaveBeenCalledTimes(1);
    expect(globalThis.game.pf2e.actions.demoralize.mock.calls[0][0].actors).toEqual([w.actor]);
    expect(conditionsOn(w, 'a')).toEqual(['frightened 1']);
    expect(w.foe('a').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/success/);
  });
  it('a critical success applies Frightened 2 and the effect once', async () => {
    demoralizeOutcome = 'criticalSuccess';
    const { item, w } = setup();
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(conditionsOn(w, 'a')).toEqual(['frightened 2']);
    expect(w.foe('a').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it('a failure and a critical failure apply no rider', async () => {
    for (const outcome of ['failure', 'criticalFailure']) {
      demoralizeOutcome = outcome;
      const { item, w } = setup();
      const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
      expect(r.performed).toBe(true);
      expect(conditionsOn(w, 'a')).toEqual([]);
      expect(w.foe('a').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it('Demoralize\'s own 10-minute immunity is recorded once, by the existing path, and no second window is written', async () => {
    const { item, w } = setup();
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(flags.demoralizeImmunity).toEqual({ c1: { a: 1600 } });
    expect(w.combat.setFlag.mock.calls.filter(([, k]) => k === 'demoralizeImmunity')).toHaveLength(1);
    expect(flags.npcAbilityImmunity).toBeUndefined();
  });
  it('a foe immune to Demoralize (fear) or inside the Demoralize window is not offered', async () => {
    const { item, w } = setup({ immunities: [{ type: 'fear-effects' }] });
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
    const item2 = realItem('Pyre\'s Mercy');
    const w2 = world(item2, { foes: [{ id: 'a', square: 2 }] });
    flags.demoralizeImmunity = { c1: { a: 1600 } };
    expect(await checkAbilityCandidates(w2.combat, w2.npc, item2)).toEqual([]);
    expect(await executeNpcSelfCandidate(w2.combat, w2.npc, cand(item2, 'a'))).toEqual({ performed: false });
    expect(globalThis.game.pf2e.actions.demoralize).not.toHaveBeenCalled();
  });
  it('a Demoralize that produces no result spends nothing', async () => {
    demoralizeOutcome = null;
    const { item, w } = setup();
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(w.foe('a').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('plain NPC abilities are untouched (#1761)', () => {
  it('a creature with none of the table items gets no checkVsDc entry', async () => {
    const item = { ...realItem('Fiery Rhetoric'), name: 'Rhetoric', slug: null };
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc')).toEqual([]);
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
  });
});
