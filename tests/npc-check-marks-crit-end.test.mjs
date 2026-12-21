import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { recordCreatureEvent } from '../scripts/combat-leaves-2.mjs';
import { validateCheckTable, setCheckTable, checkEntryFor, marksOf, LEFT_OUT } from '../scripts/npc-check-abilities.mjs';
import { usedRecently, recordUse, endMarksOnCritHit, applyMarkOutcomes, DAY_SECONDS } from '../scripts/npc-check-marks.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #3268: marks that end on a critical hit, with a once-per-creature-per-day limit. Rules (pf2e 8.7.2, quoted):
//  - Conduct the Experiment (Fleshwarper): "They attempt a Medicine check against the Fortitude DC of one living creature they can see within 60
//    feet. On a success, the fleshwarper's melee Strikes deal an extra 2d8 precision damage against that creature for 1 minute or until the
//    fleshwarper critically hits that creature, whichever comes first. Using this action again designates a new target and ends the effect for any
//    previous target. A fleshwarper can target an individual no more than once per day with this ability."
//  - Medical Malpractice (Surgeon): the same shape; "an extra 1d6 precision damage against that creature (2d6 on a critical success) until 1 minute
//    passes or the surgeon critically hits that creature"; the item links no effect, the pack's Effect: Medical Malpractice carries a ChoiceSet
//    (flag medicalMalpractice, 2 = critical success, 1 = success) that the module bakes in.
// LIVE SHAPES: the day limit is the #1817 actor flag `npcAbilityImmunity` { "<token uuid, dots as _>": { "<slug>": <world-time expiry> } } held by the
// caster, keyed by the foe's SCENE TOKEN uuid (two tokens of one monster are two individuals); a mark effect carries flags[MODULE] { agentSelfEffect,
// markTargetTokenUuid, markedBy, markCasterId, endsOnCritHit }; strike records are { slug, targetId (a combatant id), outcome }.
// UNVERIFIED LIVE (plan Task 3 Step 1, the ops-verifier's read-only query): two unlinked tokens of one monster have different `token.document.uuid`.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const RAW = load('data/npc-check-abilities.json');
const TABLE = validateCheckTable(RAW).entries;
const MOD = 'pf2e-dungeon-crawl';
const NOW = 1000;

describe('the new fields validate', () => {
  const base = () => structuredClone(TABLE.find((e) => e.name === 'Conduct the Experiment'));
  const problems = (mutate) => { const e = base(); mutate(e); return validateCheckTable({ entries: [e] }).problems.join(); };
  it('both entries are in the shipped table and the table has no problems', () => {
    expect(validateCheckTable(RAW).problems).toEqual([]);
    expect(TABLE.find((e) => e.name === 'Conduct the Experiment')).toMatchObject({ cost: 1, check: { kind: 'skill', skill: 'medicine', dc: 'fortitude' }, targets: { mode: 'one', rangeFeet: 60, living: true, sees: true }, oncePerCreaturePerDay: true });
    expect(TABLE.find((e) => e.name === 'Medical Malpractice')).toMatchObject({ cost: 1, check: { kind: 'skill', skill: 'medicine', dc: 'fortitude' }, targets: { mode: 'one', rangeFeet: 60, living: true, sees: true }, oncePerCreaturePerDay: true });
  });
  it('rejects non-boolean flags and a malformed selection', () => {
    expect(problems((e) => { e.oncePerCreaturePerDay = 'yes'; })).toMatch(/oncePerCreaturePerDay/);
    expect(problems((e) => { e.targets.living = 1; })).toMatch(/living/);
    expect(problems((e) => { e.targets.sees = 'x'; })).toMatch(/sees/);
    expect(problems((e) => { e.outcomes.success[0].endsOnCritHit = 'x'; })).toMatch(/endsOnCritHit/);
    expect(problems((e) => { e.outcomes.success[0].selection = { flag: 'f' }; })).toMatch(/selection/);
    expect(problems(() => {})).toBe('');
  });
  it('the day limit and the foe conditions belong to a foe entry, not a self entry', () => {
    const e = base();
    e.targets = { mode: 'self' };
    expect(validateCheckTable({ entries: [e] }).problems.join()).toMatch(/self/);
  });
  it('match the real texts by name and hash; a changed text matches nothing; the stale LEFT_OUT rows are gone', () => {
    for (const name of ['Conduct the Experiment', 'Medical Malpractice']) {
      const f = SLICE.find((e) => e.name === name);
      expect(checkEntryFor(f.item, TABLE)?.name).toBe(name);
      const changed = structuredClone(f.item);
      changed.system.description.value = changed.system.description.value.replace('60 feet', '90 feet');
      expect(checkEntryFor(changed, TABLE)).toBeNull();
      expect(LEFT_OUT.find((l) => l.name === name)).toBeUndefined();
    }
  });
  it('marksOf carries replaces, endsOnCritHit and the selection', () => {
    const mm = TABLE.find((e) => e.name === 'Medical Malpractice');
    expect(marksOf(mm.outcomes.criticalSuccess)).toEqual([expect.objectContaining({ replaces: true, endsOnCritHit: true, selection: { flag: 'medicalMalpractice', value: 2 } })]);
    expect(marksOf(mm.outcomes.success)).toEqual([expect.objectContaining({ selection: { flag: 'medicalMalpractice', value: 1 } })]);
  });
});

describe('the once-per-creature-per-day record (the caster holds { token key: { slug: expiry } })', () => {
  const holder = (flags = {}) => {
    const store = { ...flags };
    return { store, getFlag: vi.fn((_m, k) => store[k]), setFlag: vi.fn(async (_m, k, v) => { store[k] = { ...(store[k] ?? {}), ...v }; }) };
  };
  const foe = (n) => ({ actor: { uuid: `Actor.${n}` }, token: { uuid: `Scene.s.Token.${n}` } });
  it('a use is recorded against that token for 24 hours; another token, another ability and a later time are free', async () => {
    const me = holder();
    expect(usedRecently(me, foe('a'), 'conduct', NOW)).toBe(false);
    expect(await recordUse(me, foe('a'), 'conduct', NOW)).toBe(true);
    expect(me.store.npcAbilityImmunity.Scene_s_Token_a.conduct).toBe(NOW + DAY_SECONDS);
    expect(usedRecently(me, foe('a'), 'conduct', NOW + 1)).toBe(true);
    expect(usedRecently(me, foe('a'), 'conduct', NOW + DAY_SECONDS - 1)).toBe(true);
    expect(usedRecently(me, foe('a'), 'conduct', NOW + DAY_SECONDS)).toBe(false);
    expect(usedRecently(me, foe('b'), 'conduct', NOW + 1)).toBe(false); // a different token of the same monster is a different individual
    expect(usedRecently(me, foe('a'), 'malpractice', NOW + 1)).toBe(false);
  });
  it('a record older than the window is pruned by the next write', async () => {
    const me = holder({ npcAbilityImmunity: { Scene_s_Token_old: { conduct: NOW - 5 } } });
    await recordUse(me, foe('a'), 'conduct', NOW);
    expect(me.setFlag.mock.calls[0][2]['-=Scene_s_Token_old']).toBeNull();
  });
  it('fails closed: a foe with no token or actor uuid counts as used, and a write that fails is reported false, never thrown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(usedRecently(holder(), { actor: {}, token: {} }, 'conduct', NOW)).toBe(true);
    const bad = holder();
    bad.setFlag = vi.fn(async () => { throw new Error('boom'); });
    expect(await recordUse(bad, foe('a'), 'conduct', NOW)).toBe(false);
    expect(await recordUse(null, foe('a'), 'conduct', NOW)).toBe(false);
  });
});

describe('endMarksOnCritHit (the caster critically hits the marked creature)', () => {
  const mark = (id, over = {}) => ({ id, flags: { [MOD]: { agentSelfEffect: true, markTargetTokenUuid: 'Scene.s.Token.a', markedBy: 'conduct-the-experiment', markCasterId: 'c1', endsOnCritHit: true, ...over } } });
  const board = (effects) => {
    const casterActor = { itemTypes: { effect: effects }, deleteEmbeddedDocuments: vi.fn(async () => []) };
    const caster = { id: 'c1', actor: casterActor, token: { uuid: 'Scene.s.Token.c1' } };
    const a = { id: 'a', token: { uuid: 'Scene.s.Token.a' } };
    const b = { id: 'b', token: { uuid: 'Scene.s.Token.b' } };
    return { combat: { combatants: [caster, a, b] }, caster, casterActor };
  };
  const strike = (targetId, outcome) => ({ slug: 'scalpel', targetId, outcome });
  it("removes the caster's endsOnCritHit mark on the creature it critically hit, and says how many", async () => {
    const { combat, caster, casterActor } = board([mark('m1')]);
    expect(await endMarksOnCritHit(combat, caster, [strike('a', 'criticalSuccess')])).toBe(1);
    expect(casterActor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['m1']);
  });
  it.each([
    ['an ordinary hit', [{ slug: 's', targetId: 'a', outcome: 'success' }]],
    ['a critical hit on another creature', [{ slug: 's', targetId: 'b', outcome: 'criticalSuccess' }]],
    ['a miss', [{ slug: 's', targetId: 'a', outcome: 'failure' }]],
    ['no strikes', []],
  ])('keeps the mark after %s', async (_n, records) => {
    const { combat, caster, casterActor } = board([mark('m1')]);
    expect(await endMarksOnCritHit(combat, caster, records)).toBe(0);
    expect(casterActor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("keeps another caster's mark, a mark with no endsOnCritHit (Sage's Analysis) and one on another creature", async () => {
    const { combat, caster, casterActor } = board([mark('other', { markCasterId: 'c9' }), mark('plain', { endsOnCritHit: undefined }), mark('elsewhere', { markTargetTokenUuid: 'Scene.s.Token.b' })]);
    expect(await endMarksOnCritHit(combat, caster, [strike('a', 'criticalSuccess')])).toBe(0);
    expect(casterActor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('never throws: a failed removal is logged and reports 0', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { combat, caster, casterActor } = board([mark('m1')]);
    casterActor.deleteEmbeddedDocuments.mockRejectedValue(new Error('boom'));
    expect(await endMarksOnCritHit(combat, caster, [strike('a', 'criticalSuccess')])).toBe(0);
    expect(await endMarksOnCritHit(null, null, null)).toBe(0);
  });
  it('is reached from the creature-event funnel: a critical Strike recorded there ends the mark', async () => {
    const { combat, caster, casterActor } = board([mark('m1')]);
    combat.round = 2;
    combat.getFlag = () => undefined;
    combat.setFlag = vi.fn(async () => {});
    await recordCreatureEvent(combat, caster, { type: 'strike', targetId: 'a' }, { outcome: 'criticalSuccess' }, { strikeRecords: [strike('a', 'criticalSuccess')], move: null });
    expect(casterActor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['m1']);
  });
});

describe('applyMarkOutcomes', () => {
  it("passes the selection and the endsOnCritHit flag to the mark, and the caster's earlier marks of the ability go once the new one exists", async () => {
    const mm = TABLE.find((e) => e.name === 'Medical Malpractice');
    const old = { id: 'old', flags: { [MOD]: { markedBy: 'medical-malpractice', markCasterId: 'c1' } } };
    const actor = { itemTypes: { effect: [old] }, deleteEmbeddedDocuments: vi.fn(async () => []) };
    const host = { createMark: vi.fn(async () => ({ id: 'n' })) };
    const parts = await applyMarkOutcomes({ combatant: { id: 'c1', actor }, item: { name: 'Medical Malpractice' }, target: { id: 'a' }, outcomes: mm.outcomes.criticalSuccess }, host);
    expect(parts).toEqual(['marked']);
    expect(host.createMark.mock.calls[0][4]).toMatchObject({ markSlug: 'medical-malpractice', selection: { flag: 'medicalMalpractice', value: 2 }, flags: { markedBy: 'medical-malpractice', markCasterId: 'c1', endsOnCritHit: true } });
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old']);
  });
});

// ---- the real entry points ----
let rollTotal;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  rollTotal = 25;
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const mm = uuid.endsWith('m8RWVvhQ3LCMGQzs');
    return {
      slug: mm ? 'effect-mm' : 'effect-cte', name: mm ? 'Effect: Medical Malpractice' : 'Effect: Conduct the Experiment',
      toObject() {
        return {
          _id: 'o', name: this.name, type: 'effect', flags: {},
          system: { rules: mm
            ? [{ key: 'TokenMark', slug: 'medical-malpractice' }, { key: 'ChoiceSet', flag: 'medicalMalpractice', choices: [{ value: 2 }, { value: 1 }] }]
            : [{ key: 'TokenMark', slug: 'conduct-the-experiment' }], duration: { unit: 'minutes', value: 1 } },
        };
      },
    };
  });
});
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem(name) {
  const f = SLICE.find((e) => e.name === name);
  const id = `item${nextId++}`;
  return { ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}
const foeActor = (id, { dc = 20, type = 'npc', traits = ['humanoid'] } = {}) => ({
  id, uuid: `Actor.${id}`, type, conditions: [], itemTypes: { action: [], effect: [] },
  system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: traits }, details: { languages: { value: ['common'] } } },
  traits: new Set(traits), attributes: { immunities: [] }, saves: { fortitude: { dc: { value: dc } } },
  increaseCondition: vi.fn(async () => ({})), getCondition: () => null, createEmbeddedDocuments: vi.fn(async () => []),
});
function world(item, { foes = [], casterConditions = [], flagStore = {} } = {}) {
  const effects = [];
  const store = { ...flagStore };
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: casterConditions, items: [item], itemTypes: { action: [item], effect: effects },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
    skills: { medicine: { roll: vi.fn(async () => ({ total: rollTotal, dice: [{ faces: 20, total: 10 }] })) } }, getActiveTokens: () => [{}],
    getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = { ...(store[k] ?? {}), ...v }; }),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `new${effects.length + i}` }; effects.push(d); return d; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = effects.findIndex((e) => e.id === id); if (i >= 0) effects.splice(i, 1); } return []; }),
  };
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const foeCombatants = foes.map((f) => ({
    id: f.id, name: f.name ?? f.id, isDefeated: false, actor: foeActor(f.id, f),
    token: { id: `t-${f.id}`, uuid: `Scene.s.Token.${f.id}`, x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1 },
  }));
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } },
    combatants: [npc, ...foeCombatants], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, effects, store };
}
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'checkVsDc', itemId: item.id, targetId });
const offered = async (w, item) => (await checkAbilityCandidates(w.combat, w.npc, item)).map((c) => c.targets[0].id);

describe.each(['Conduct the Experiment', 'Medical Malpractice'])('%s offered', (name) => {
  it('per living foe it can see within 60 feet, one action', async () => {
    const item = realItem(name);
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'far', square: 14 }] });
    expect(await offered(w, item)).toEqual(['a']);
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');
    expect(entries[0]).toMatchObject({ name, cost: 1, targetId: 'a' });
  });
  it('not for a creature that is not living (undead, construct), and not when the caster is Blinded', async () => {
    const item = realItem(name);
    const dead = world(item, { foes: [{ id: 'z', square: 2, traits: ['undead'] }, { id: 'g', square: 3, traits: ['construct'] }, { id: 'a', square: 4 }] });
    expect(await offered(dead, item)).toEqual(['a']);
    const blind = world(item, { foes: [{ id: 'a', square: 2 }], casterConditions: [{ slug: 'blinded' }] });
    expect(await offered(blind, item)).toEqual([]);
    const unreadable = world(item, { foes: [{ id: 'a', square: 2 }] });
    unreadable.actor.conditions = null; // fail closed: a caster whose conditions cannot be read is not known to see
    expect(await offered(unreadable, item)).toEqual([]);
  });
  it('once per creature per day: not again on that token within 24 hours, free on another token, free after the day', async () => {
    const item = realItem(name);
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'b', square: 3 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(await offered(w, item)).toEqual(['b']); // the same monster's other token stays offered
    globalThis.game.time.worldTime += DAY_SECONDS - 1;
    expect(await offered(w, item)).toEqual(['b']);
    globalThis.game.time.worldTime += 1;
    expect((await offered(w, item)).sort()).toEqual(['a', 'b']);
  });
  it('a failed check still counts as the day\'s use on that creature', async () => {
    rollTotal = 5;
    const item = realItem(name);
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(w.effects).toHaveLength(0);
    expect(await offered(w, item)).toEqual([]);
  });
});

describe('executing', () => {
  it('Conduct the Experiment: a success creates the one mark with the end-on-critical-hit flag; using it on a new target ends the old one', async () => {
    const item = realItem('Conduct the Experiment');
    const old = { id: 'old', flags: { [MOD]: { markedBy: 'conduct-the-experiment', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.b' } } };
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    w.effects.push(old);
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    const made = w.effects.find((e) => e.id !== 'old');
    expect(made.system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'conduct-the-experiment', uuid: 'Scene.s.Token.a' });
    expect(made.flags[MOD]).toMatchObject({ markedBy: 'conduct-the-experiment', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a', endsOnCritHit: true });
    expect(w.effects.find((e) => e.id === 'old')).toBeUndefined();
  });
  it('Medical Malpractice: a success bakes 1d6 (selection 1), a critical success 2d6 (selection 2) into the effect the module creates', async () => {
    for (const [total, want] of [[25, 1], [40, 2]]) {
      rollTotal = total;
      const item = realItem('Medical Malpractice');
      const w = world(item, { foes: [{ id: 'a', square: 2 }] });
      await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
      const [made] = w.effects;
      expect(made.system.rules.find((r) => r.key === 'ChoiceSet')).toMatchObject({ flag: 'medicalMalpractice', selection: want });
      expect(made.flags.pf2e.rulesSelections.medicalMalpractice).toBe(want);
      expect(made.flags[MOD]).toMatchObject({ markedBy: 'medical-malpractice', endsOnCritHit: true });
    }
  });
  it('a failure creates nothing', async () => {
    rollTotal = 5;
    const item = realItem('Medical Malpractice');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(w.effects).toHaveLength(0);
  });
});
