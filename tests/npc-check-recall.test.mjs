import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable, checkEntryFor, describeCheckEntry, LEFT_OUT } from '../scripts/npc-check-abilities.mjs';
import { bestRecallSkill, recallDcOf, applyNpcRecallCheck } from '../scripts/npc-check-recall.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #3266: a Recall Knowledge check kind and Sage's Analysis. Rule (pf2e 8.7.2 Sage's Analysis, quoted): "The sage studies a creature,
// attempting an Arcana, Nature, Occultism, Religion, or Society check against the creature's Recall Knowledge DC. On a success, the sage
// gains a +2 circumstance bonus to attack rolls and AC against that creature and deals an additional 2d6 damage to the creature with
// weapon attacks. These benefits last for 1 minute or until the sage uses this ability again."
//
// LIVE SHAPES mirrored (the same ones tests/magus-analysis-exec.test.mjs documents, read from the pf2e 8.7.2 bundle): `game.pf2e.actions
// .get("recall-knowledge").use({ actors, statistic, target, rollOptions })` fills a hidden DC from the target NPC's `identificationDCs`
// (an NPC getter returning { skills: Array, standard: { dc }, lore }) and resolves to an Array of { actor, message, outcome, roll };
// `actor.skills[slug]` is a Statistic with a numeric `mod`. A target with no `identificationDCs` has no DC.
// UNVERIFIED LIVE (Task 1 Step 1, the ops-verifier's read-only query on a zz Sage and a zz target): identificationDCs on a live NPC.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const RAW = load('data/npc-check-abilities.json');
const TABLE = validateCheckTable(RAW).entries;
const MOD = 'pf2e-dungeon-crawl';
const SAGE_SKILLS = ['arcana', 'nature', 'occultism', 'religion', 'society'];

describe('the recallKnowledge check kind validates', () => {
  const base = () => structuredClone(TABLE.find((e) => e.name === "Sage's Analysis"));
  const problems = (check) => validateCheckTable({ entries: [{ ...base(), check }] }).problems.join();
  it("Sage's Analysis is in the shipped table and the table has no problems", () => {
    expect(TABLE.find((e) => e.name === "Sage's Analysis")?.check).toEqual({ kind: 'recallKnowledge', skills: SAGE_SKILLS });
    expect(validateCheckTable(RAW).problems).toEqual([]);
  });
  it('rejects an empty list, a duplicate, a non-slug, extra fields and a missing list', () => {
    expect(problems({ kind: 'recallKnowledge', skills: [] })).toMatch(/skills/);
    expect(problems({ kind: 'recallKnowledge', skills: ['arcana', 'arcana'] })).toMatch(/distinct/);
    expect(problems({ kind: 'recallKnowledge', skills: ['Not A Slug'] })).toMatch(/slug/);
    expect(problems({ kind: 'recallKnowledge', skills: ['arcana'], dc: 'will' })).toMatch(/unknown field/);
    expect(problems({ kind: 'recallKnowledge' })).toMatch(/skills/);
    expect(problems({ kind: 'recallKnowledge', skills: ['arcana'] })).toBe('');
  });
  it('is a foe check: a self entry cannot use it', () => {
    const e = { ...base(), targets: { mode: 'self' } };
    expect(validateCheckTable({ entries: [e] }).problems.join()).toMatch(/self/);
  });
  it('the mark outcome may say it replaces the caster\'s earlier marks of the ability', () => {
    const e = base();
    expect(e.outcomes.success[0]).toMatchObject({ kind: 'mark', replaces: true });
    e.outcomes.success[0].replaces = 'yes';
    expect(validateCheckTable({ entries: [e] }).problems.join()).toMatch(/replaces/);
  });
  it('the wording names the five skills and the Recall Knowledge DC', () => {
    expect(describeCheckEntry(base(), ['Orc'])).toMatch(/arcana, nature, occultism, religion or society against Orc's Recall Knowledge DC/);
  });
});

describe('bestRecallSkill: the listed skill with the highest live modifier', () => {
  const actor = (skills) => ({ skills, getStatistic: () => null });
  it('picks the highest, breaks a tie by list order, and is null when none is readable', () => {
    expect(bestRecallSkill(actor({ arcana: { mod: 3 }, society: { mod: 9 }, nature: { mod: 5 } }), SAGE_SKILLS)).toBe('society');
    expect(bestRecallSkill(actor({ nature: { mod: 7 }, religion: { mod: 7 } }), SAGE_SKILLS)).toBe('nature');
    expect(bestRecallSkill(actor({}), SAGE_SKILLS)).toBeNull();
    expect(bestRecallSkill(actor({ arcana: { mod: 'x' } }), SAGE_SKILLS)).toBeNull();
    expect(bestRecallSkill(null, SAGE_SKILLS)).toBeNull();
  });
  it('a Sage with none of the five trained still rolls the highest listed modifier (an untrained skill has a modifier)', () => {
    expect(bestRecallSkill(actor({ arcana: { mod: 1 }, nature: { mod: 2 }, occultism: { mod: 0 }, religion: { mod: -1 }, society: { mod: 2 } }), SAGE_SKILLS)).toBe('nature');
  });
});

describe('recallDcOf reads the live identificationDCs getter and fails closed', () => {
  it('the standard DC, or null for none, a non-number or a throwing getter', () => {
    expect(recallDcOf({ actor: { identificationDCs: { skills: ['arcana'], standard: { dc: 21 }, lore: { dc: 19 } } } })).toBe(21);
    expect(recallDcOf({ actor: {} })).toBeNull();
    expect(recallDcOf({ actor: { identificationDCs: { standard: { dc: 'x' } } } })).toBeNull();
    expect(recallDcOf({ actor: { get identificationDCs() { throw new Error('boom'); } } })).toBeNull();
    expect(recallDcOf(null)).toBeNull();
  });
});

describe("Sage's Analysis matches the real text by name and hash", () => {
  it('the real item matches; a changed text matches nothing', () => {
    const f = SLICE.find((e) => e.name === "Sage's Analysis");
    expect(checkEntryFor(f.item, TABLE)?.key).toBe('check-vs-dc|sages-analysis');
    const changed = structuredClone(f.item);
    changed.system.description.value = changed.system.description.value.replace('2d6', '3d6');
    expect(checkEntryFor(changed, TABLE)).toBeNull();
  });
  it('is no longer left out', () => {
    expect(LEFT_OUT.find((l) => l.name === "Sage's Analysis")).toBeUndefined();
  });
});

let outcome;
let use;
let flags;
const effectSources = [];
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  outcome = 'success';
  use = vi.fn(async () => [{ actor: {}, outcome }]);
  globalThis.game.pf2e = { actions: { get: vi.fn((slug) => (slug === 'recall-knowledge' ? { use } : undefined)), has: (slug) => slug === 'recall-knowledge' } };
  globalThis.fromUuid = vi.fn(async () => ({
    slug: 'effect-sa', name: "Effect: Sage's Analysis",
    toObject() { return { _id: 'o', name: "Effect: Sage's Analysis", type: 'effect', flags: {}, system: { rules: [{ key: 'TokenMark', slug: 'sages-analysis' }], duration: { unit: 'minutes', value: 1 } } }; },
  }));
});
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); effectSources.length = 0; });

let nextId = 0;
function realItem() {
  const f = SLICE.find((e) => e.name === "Sage's Analysis");
  const id = `item${nextId++}`;
  return { ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}
const foeActor = (id, { ids = { skills: SAGE_SKILLS, standard: { dc: 22 } } } = {}) => ({
  id, uuid: `Actor.${id}`, type: 'npc', conditions: [], itemTypes: { action: [], effect: [] },
  system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
  attributes: { immunities: [] }, saves: { will: { dc: { value: 20 } } },
  ...(ids ? { identificationDCs: ids } : {}),
  increaseCondition: vi.fn(async () => ({})), getCondition: () => null, createEmbeddedDocuments: vi.fn(async () => []),
});
function world(item, { foes = [], skills = { arcana: { mod: 4 }, nature: { mod: 6 }, occultism: { mod: 2 }, religion: { mod: 3 }, society: { mod: 9 } }, existing = [] } = {}) {
  const effects = [...existing];
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: [], items: [item], itemTypes: { action: [item], effect: effects },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
    skills, getActiveTokens: () => [{}],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `new${effects.length + i}` }; effects.push(d); effectSources.push(s); return d; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = effects.findIndex((e) => e.id === id); if (i >= 0) effects.splice(i, 1); } return []; }),
  };
  const npc = { id: 'c1', name: 'Sage', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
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
  return { combat, npc, actor, effects, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'checkVsDc', itemId: item.id, targetId });

describe("Sage's Analysis is offered", () => {
  it('per visible foe, one action, naming the check and the DC wording', async () => {
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', name: 'Orc', square: 2 }, { id: 'b', square: 3 }] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');
    expect(entries.map((e) => e.targetId)).toEqual(['a', 'b']);
    expect(entries[0]).toMatchObject({ name: "Sage's Analysis", cost: 1 });
    expect(entries[0].summary).toMatch(/Recall Knowledge DC/);
  });
  it('not at all when the target has no readable identification DC (fail closed), or the Sage reads none of the five skills', async () => {
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', square: 2, ids: null }] });
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
    const w2 = world(item, { foes: [{ id: 'a', square: 2 }], skills: {} });
    expect(await checkAbilityCandidates(w2.combat, w2.npc, item)).toEqual([]);
  });
  it('a foe with no DC is skipped while another is offered; a changed text is not offered', async () => {
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', square: 2, ids: null }, { id: 'b', square: 3 }] });
    expect((await checkAbilityCandidates(w.combat, w.npc, item)).map((c) => c.targets[0].id)).toEqual(['b']);
    const changed = realItem();
    changed.system.description.value += '<p>Extra.</p>';
    const w2 = world(changed, { foes: [{ id: 'a', square: 2 }] });
    expect(await checkAbilityCandidates(w2.combat, w2.npc, changed)).toEqual([]);
  });
});

describe("executing Sage's Analysis", () => {
  const markFlags = { agentSelfEffect: true, markTargetTokenUuid: 'Scene.s.Token.a', markedBy: 'sages-analysis', markCasterId: 'c1' };
  it('rolls the best of the five skills through the system Recall Knowledge action against the target', async () => {
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(use).toHaveBeenCalledTimes(1);
    expect(use.mock.calls[0][0]).toMatchObject({ actors: [w.actor], statistic: 'society' });
  });
  it.each(['success', 'criticalSuccess'])('a %s creates the one mark on the Sage, bound to the foe token, with the family flags', async (degree) => {
    outcome = degree;
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [source] = effectSources;
    expect(source.system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'sages-analysis', uuid: 'Scene.s.Token.a' });
    expect(source.flags[MOD]).toEqual(markFlags);
    expect(r.text).toMatch(/marked/);
  });
  it.each(['failure', 'criticalFailure'])('a %s applies nothing, but the action is spent', async (degree) => {
    outcome = degree;
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('a re-use replaces the old mark: the earlier one from this ability and caster is removed, another caster\'s and another ability\'s stay', async () => {
    const item = realItem();
    const old = { id: 'old', flags: { [MOD]: { markedBy: 'sages-analysis', markCasterId: 'c1' } } };
    const other = { id: 'other', flags: { [MOD]: { markedBy: 'sages-analysis', markCasterId: 'c9' } } };
    const different = { id: 'diff', flags: { [MOD]: { markedBy: 'unbelievable-connection', markCasterId: 'c1' } } };
    const w = world(item, { foes: [{ id: 'a', square: 2 }], existing: [old, other, different] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old']);
    expect(w.effects.map((e) => e.id)).toEqual(['other', 'diff', 'new3']); // created first, so a failed creation keeps the old mark
  });
  it('a failed roll (no result at all) spends nothing and applies nothing; a check with no degree is told to the GM', async () => {
    const item = realItem();
    use.mockImplementation(async () => []);
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toMatchObject({ performed: false });
    use.mockImplementation(async () => [{ actor: {}, outcome: null }]);
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(r.text).toMatch(/no DC|by hand/);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('re-reads at execution: a target that lost its identification DC is not rolled against', async () => {
    const item = realItem();
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    delete w.foe('a').actor.identificationDCs;
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toMatchObject({ performed: false });
    expect(use).not.toHaveBeenCalled();
  });
});

describe('applyNpcRecallCheck directly (the executor re-reads, and a failed mark keeps the old one)', () => {
  const entry = () => structuredClone(TABLE.find((e) => e.name === "Sage's Analysis"));
  const mkHost = (over = {}) => ({
    recallKnowledge: vi.fn(async () => ({ rolled: true, outcome: 'success' })),
    applyDegree: vi.fn(async () => 'no effect'),
    createMark: vi.fn(async () => ({ id: 'n' })),
    ...over,
  });
  const caster = () => ({ id: 'c1', actor: { skills: { arcana: { mod: 3 } }, itemTypes: { effect: [{ id: 'old', flags: { [MOD]: { markedBy: 'sages-analysis', markCasterId: 'c1' } } }] }, deleteEmbeddedDocuments: vi.fn(async () => []) } });
  const target = (dc = 20) => ({ id: 'a', name: 'Orc', actor: { identificationDCs: { standard: { dc } } } });
  const run = (host, t = target(), c = caster()) => applyNpcRecallCheck({ combat: {}, combatant: c, item: { name: "Sage's Analysis" }, entry: entry(), target: t }, host).then((r) => ({ r, c }));
  it('a target with no DC now is not rolled against', async () => {
    const host = mkHost();
    const { r } = await run(host, { id: 'a', actor: {} });
    expect(r).toEqual({ performed: false });
    expect(host.recallKnowledge).not.toHaveBeenCalled();
  });
  it('a mark that could not be created leaves the old mark in place', async () => {
    const host = mkHost({ createMark: vi.fn(async () => null) });
    const { r, c } = await run(host);
    expect(r.text).toMatch(/FAILED/);
    expect(c.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
