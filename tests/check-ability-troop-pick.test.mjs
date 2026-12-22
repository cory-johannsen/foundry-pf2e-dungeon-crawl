import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable } from '../scripts/npc-check-abilities.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #3491 live FAIL: a troop is never a target of a single-creature (one / two) check ability; the pick takes the next legal foe.
// #1761 Task 2: the checkVsDc family (one skill roll compared to each target's DC, per-degree outcomes through the
// existing degree machinery, the temporary-immunity windows) against the real pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const TABLE = validateCheckTable(load('data/npc-check-abilities.json')).entries;
const MOD = 'pf2e-dungeon-crawl';

let rollResult;
let flags;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  rollResult = { total: 25, natural: 10 };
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
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

function foeActor(id, { hp = 20, max = 20, dc = 20, conditions = [], languages = ['common'], immunities = [], traits = [] } = {}) {
  const effects = [];
  return {
    id, uuid: `Actor.${id}`, type: 'npc', conditions, itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: hp, max } }, traits: { value: traits }, details: { languages: { value: languages } } },
    attributes: { immunities },
    saves: { will: { dc: { value: dc }, mod: dc - 10 }, fortitude: { dc: { value: dc } } },
    increaseCondition: vi.fn(async () => ({})),
    getCondition: () => null,
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `e${effects.length + i}` }; effects.push(d); return d; })),
  };
}

/** foes: { id, square, dc?, hp?, max?, name?, languages?, conditions?, immunities? }. */
function world(item, { foes = [], skill = 'intimidation', casterConditions = [], rollable = true } = {}) {
  const roll = vi.fn(async () => ({ total: rollResult.total, dice: [{ faces: 20, total: rollResult.natural }] }));
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: casterConditions, items: [item],
    itemTypes: { action: [item], effect: [] },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
    skills: rollable ? { [skill]: { roll } } : {},
    getActiveTokens: () => [{}],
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
  return { combat, npc, actor, roll, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'checkVsDc', itemId: item.id, targetId });
const conditionsOn = (w, id) => w.foe(id).actor.increaseCondition.mock.calls.map(([slug, o]) => `${slug}${o?.value ? ` ${o.value}` : ''}`);
const windowOf = (item, targetId) => flags.npcAbilityImmunity?.[item.id]?.[targetId];


const checkEntries = async (w) => (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');

describe('a troop is not picked for a one/two-target check ability (#3491)', () => {
  it('Goblin Song (two): the troop nearest the caster is skipped and the next-best foe takes its place', async () => {
    const w = world(realItem('Goblin Song'), { skill: 'performance', foes: [{ id: 'troop', name: 'zz Troop', square: 1, traits: ['troop'] }, { id: 'h1', name: 'zz H1', square: 2 }, { id: 'h2', name: 'zz H2', square: 3 }] });
    const entries = await checkEntries(w);
    expect(entries).toHaveLength(1);
    expect(entries[0].affectedIds).toEqual(['h1', 'h2']);
    expect(entries[0].summary).not.toMatch(/Troop/);
  });
  it('Goblin Song: a troop identified by hp thresholds (no trait) is skipped too', async () => {
    const w = world(realItem('Goblin Song'), { skill: 'performance', foes: [{ id: 'troop', square: 1 }, { id: 'h1', square: 2 }] });
    w.foe('troop').actor.system.attributes.hp.thresholds = [{ value: 10 }];
    expect((await checkEntries(w))[0].affectedIds).toEqual(['h1']);
  });
  it('Goblin Song with only a troop in range offers nothing', async () => {
    const w = world(realItem('Goblin Song'), { skill: 'performance', foes: [{ id: 'troop', square: 1, traits: ['troop'] }] });
    expect(await checkEntries(w)).toEqual([]);
  });
  it('a one-foe row (Fiery Rhetoric) never offers the troop, and the live re-resolve cannot reach it either', async () => {
    const item = realItem('Fiery Rhetoric');
    const w = world(item, { skill: 'intimidation', foes: [{ id: 'troop', square: 1, traits: ['troop'] }, { id: 'h1', square: 2 }] });
    const entries = await checkEntries(w);
    expect(entries.map((e) => e.targetId)).toEqual(['h1']);
    expect((await checkAbilityCandidates(w.combat, w.npc, item)).flatMap((l) => l.targets.map((t) => t.id))).toEqual(['h1']);
  });
  it('Call to Halt (every foe in range) is unchanged: the troop stays', async () => {
    const w = world(realItem('Call to Halt'), { foes: [{ id: 'troop', square: 1, traits: ['troop'] }, { id: 'h1', square: 2 }] });
    expect((await checkEntries(w))[0].affectedIds).toEqual(['troop', 'h1']);
  });
  it('a row whose effect is not on the target (effectOnTarget false, as a Recall Knowledge mark) still offers the troop', async () => {
    const item = realItem('Fiery Rhetoric');
    setCheckTable(structuredClone(TABLE).map((e) => (e.name === 'Fiery Rhetoric' ? { ...e, effectOnTarget: false } : e)));
    const w = world(item, { skill: 'intimidation', foes: [{ id: 'troop', square: 1, traits: ['troop'] }] });
    expect((await checkAbilityCandidates(w.combat, w.npc, item)).flatMap((l) => l.targets.map((t) => t.id))).toEqual(['troop']);
  });
});
