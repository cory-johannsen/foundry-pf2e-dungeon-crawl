import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  computeNpcSelfEntries, executeNpcSelfCandidate, markedTargetCandidates, removeMarksTargeting, endMarksOnCombatantGone, cleanupAgentSelfEffects,
} from '../scripts/dungeon-combat.mjs';
import { validateMarkedTable, setMarkedTable } from '../scripts/npc-marked-target.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1760 Task 3: the ally half of the marked-target abilities (the same TokenMark, bound to the same foe, on each
// ally who hears or sees the caster) and the mark lifecycle (foe defeated or gone, re-designation, combat end).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-marked-target-slice.json').entries;
const TABLE = validateMarkedTable(load('data/npc-marked-target-abilities.json')).entries;
const MOD = 'pf2e-dungeon-crawl';

let markSlug;
let failFor;
beforeEach(() => {
  installGlobals();
  setMarkedTable(TABLE);
  markSlug = 'denounce';
  failFor = new Set();
  globalThis.fromUuid = vi.fn(async (uuid) => ({
    slug: `effect-${uuid.split('.').at(-1)}`, name: 'Effect',
    toObject() { return { _id: 'o', name: 'Effect', type: 'effect', system: { rules: [{ key: 'TokenMark', slug: markSlug }], duration: { unit: 'unlimited' } } }; },
  }));
});
afterEach(() => { setMarkedTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem(name, hash = null) {
  const f = SLICE.find((e) => e.name === name && (!hash || e.descriptionHash === hash));
  const id = `item${nextId++}`;
  return {
    ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value']; }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

function actorOf(id, { conditions = [], languages = ['common'], existing = [], hp = 20, max = 20, fail = false } = {}) {
  const effects = [...existing];
  const actor = {
    id, uuid: `Actor.${id}`, type: 'npc', flags: {}, conditions, items: [],
    itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: hp, max } }, traits: { value: [] }, details: { languages: { value: languages } } },
    attributes: { immunities: [] }, saves: { will: { mod: 5 } },
    getCondition: () => null,
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      if (fail || failFor.has(id)) throw new Error('boom');
      return sources.map((s, i) => { const doc = { ...s, id: `${id}-new${effects.length + i}` }; effects.push(doc); return doc; });
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const eid of ids) { const i = effects.findIndex((e) => e.id === eid); if (i >= 0) effects.splice(i, 1); } }),
  };
  return actor;
}

/** foes: { id, square }; allies: { id, square, conditions?, languages?, existing?, side? }. */
function world(item, { foes = [], allies = [], walls = [], casterConditions = [], casterLanguages = ['common'] } = {}) {
  const actor = actorOf('c1', { conditions: casterConditions, languages: casterLanguages, hp: 10 });
  actor.items = [item];
  actor.itemTypes.action = [item];
  actor.getActiveTokens = () => [{}];
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const foeCombatants = foes.map((f) => ({
    id: f.id, name: f.name ?? f.id, isDefeated: false, actor: actorOf(f.id),
    token: { id: `t-${f.id}`, uuid: `Scene.s.Token.${f.id}`, x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1 },
  }));
  const allyCombatants = allies.map((a) => ({
    id: a.id, name: a.name ?? a.id, isDefeated: false, actor: actorOf(a.id, a),
    token: { id: `t-${a.id}`, uuid: `Scene.s.Token.${a.id}`, x: a.square * 100, y: 0, width: 1, height: 1, disposition: -1 },
  }));
  const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } },
    combatants: [npc, ...foeCombatants, ...allyCombatants], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}),
  };
  combat.turns = combat.combatants;
  const by = (id) => combat.combatants.find((c) => c.id === id);
  return { combat, npc, actor, by, effects: (id) => by(id).actor.itemTypes.effect };
}
const wallBetween = (square) => ({ c: [square * 100, -1000, square * 100, 1000], move: 20, door: 0, ds: 0 });
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'markedTarget', itemId: item.id, targetId });
const marksOn = (w, id) => w.effects(id).filter((e) => e.flags?.[MOD]?.markedBy);
const ally = (id, square, extra = {}) => ({ id, square, ...extra });

describe('allied marks (#1760)', () => {
  it('Denounce: each ally who hears gets the effect bound to the same foe, flagged like the caster\'s', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [ally('x', -2), ally('y', -4)] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toMatchObject({ performed: true });
    for (const id of ['c1', 'x', 'y']) {
      const [m] = marksOn(w, id);
      expect(m.system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'denounce', uuid: 'Scene.s.Token.a' });
      expect(m.flags[MOD]).toEqual({ agentSelfEffect: true, markTargetTokenUuid: 'Scene.s.Token.a', markedBy: 'denounce', markCasterId: 'c1' });
      expect(m.system.context.origin).toMatchObject({ actor: 'Actor.c1', token: 'Scene.s.Token.c1', item: item.uuid });
    }
    expect(marksOn(w, 'x')[0].system.context.target).toMatchObject({ actor: 'Actor.x' });
    expect(r.text).toMatch(/x/);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('skips a deaf, out-of-range, unconscious, dying, defeated and already-marked ally', async () => {
    const item = realItem('Denounce');
    const prior = { id: 'P', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'denounce', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a' } } };
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [
      ally('ok', -2), ally('deaf', -2, { conditions: [{ slug: 'deafened' }] }), ally('far', -7), ally('ko', -2, { conditions: [{ slug: 'unconscious' }] }),
      ally('dying', -2, { conditions: [{ slug: 'dying' }] }), ally('dead', -2), ally('marked', -2, { existing: [prior] }),
    ] });
    w.by('dead').isDefeated = true;
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(marksOn(w, 'ok')).toHaveLength(1);
    for (const id of ['deaf', 'far', 'ko', 'dying', 'dead']) expect(marksOn(w, id)).toEqual([]);
    expect(w.effects('marked').map((e) => e.id)).toEqual(['P']); // not doubled, and the same-foe mark is not removed
  });
  it('a silenced caster is heard by no one; the caster still marks the foe', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [ally('x', -2)], casterConditions: [{ slug: 'silenced' }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(marksOn(w, 'x')).toEqual([]);
    expect(marksOn(w, 'c1')).toHaveLength(1);
  });
  it('hear audiences hear through a wall; understanding is not required for Denounce', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [ally('behind', -4, { languages: ['orc'] })], walls: [wallBetween(-2)] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(marksOn(w, 'behind')).toHaveLength(1);
  });
  it('Magnificent...! requires understanding for hearing: an ally with no shared language is skipped unless it sees', async () => {
    markSlug = 'magnificent';
    const item = realItem('Magnificent…!');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [
      ally('shared', -2), ally('noLang', -2, { languages: ['orc'] }), ally('noLangWall', -6, { languages: ['orc'] }),
    ], walls: [wallBetween(-4)] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(marksOn(w, 'shared')).toHaveLength(1);
    expect(marksOn(w, 'noLang')).toHaveLength(1); // sees the caster (hearOrSee)
    expect(marksOn(w, 'noLangWall')).toEqual([]); // neither understands nor sees
  });
  it('hearOrSee accepts a deaf ally that sees the caster, and drops a deaf ally behind a wall', async () => {
    markSlug = 'guiding-words';
    const item = realItem('Guiding Words', '094ade6cd1a58d');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [
      ally('deafSees', -2, { conditions: [{ slug: 'deafened' }] }), ally('deafWall', -6, { conditions: [{ slug: 'deafened' }] }),
      ally('blindDeaf', -2, { conditions: [{ slug: 'deafened' }, { slug: 'blinded' }] }),
    ], walls: [wallBetween(-4)] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(marksOn(w, 'deafSees')).toHaveLength(1);
    expect(marksOn(w, 'deafWall')).toEqual([]);
    expect(marksOn(w, 'blindDeaf')).toEqual([]);
  });
  it('one failed creation never stops the rest and adds a GM note', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [ally('bad', -1), ally('good', -2)] });
    failFor.add('bad');
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(marksOn(w, 'good')).toHaveLength(1);
    expect(marksOn(w, 'bad')).toEqual([]);
    expect(r.gmNote).toMatch(/bad/);
  });
  it('the offer names the foe and the allies who receive the mark (the same audience as execution)', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', name: 'Orc', square: 3 }], allies: [ally('x', -2, {}), ally('deaf', -2, { conditions: [{ slug: 'deafened' }] })] });
    const [e] = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((x) => x.family === 'markedTarget');
    expect(e.summary).toMatch(/Orc/);
    expect(e.summary).toMatch(/\bx\b/);
    expect(e.summary).not.toMatch(/deaf/);
    const none = world(realItem('Denounce'), { foes: [{ id: 'a', name: 'Orc', square: 3 }] });
    const [e2] = (await computeNpcSelfEntries(none.combat, none.npc, 3)).filter((x) => x.family === 'markedTarget');
    expect(e2.summary).toMatch(/Orc/);
    expect(e2.summary).not.toMatch(/allies who/);
  });
});

describe('Davai! gives the mark to allies only (#1760)', () => {
  const setup = (opts) => { markSlug = 'guiding-words'; const item = realItem('Davai!'); return { item, w: world(item, opts) }; };
  it('is offered when an ally would receive it, and marks allies only', async () => {
    const { item, w } = setup({ foes: [{ id: 'a', name: 'Orc', square: 3 }], allies: [ally('x', -2), ally('deafWall', -5, { conditions: [{ slug: 'deafened' }] })], walls: [wallBetween(-4)] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.name === 'Davai!');
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toMatch(/Orc/);
    expect(entries[0].summary).toMatch(/\bx\b/);
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(marksOn(w, 'c1')).toEqual([]);
    expect(marksOn(w, 'x')).toHaveLength(1);
    expect(marksOn(w, 'x')[0].flags[MOD]).toMatchObject({ markedBy: 'davai', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a', agentSelfEffect: true });
    expect(marksOn(w, 'deafWall')).toEqual([]);
  });
  it('with no ally to receive it the ability is not offered, and executing it spends nothing', async () => {
    const { item, w } = setup({ foes: [{ id: 'a', square: 3 }], allies: [ally('deaf', -2, { conditions: [{ slug: 'deafened' }, { slug: 'blinded' }] })] });
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.name === 'Davai!')).toEqual([]);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toMatchObject({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });
  it('is not offered again for a foe all its allies already carry; a failed creation on every ally spends nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const prior = { id: 'P', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'davai', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a' } } };
    const { item, w } = setup({ foes: [{ id: 'a', square: 3 }], allies: [ally('x', -2, { existing: [prior] })] });
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
    const s2 = setup({ foes: [{ id: 'a', square: 3 }], allies: [ally('x', -2)] });
    failFor.add('x');
    const r = await executeNpcSelfCandidate(s2.w.combat, s2.w.npc, cand(s2.item, 'a'));
    expect(r.performed).toBe(false);
    expect(s2.item.toMessage).not.toHaveBeenCalled();
  });
});

describe('re-designation and lifecycle (#1760)', () => {
  const old = (casterId, slug, foe) => ({ flags: { [MOD]: { agentSelfEffect: true, markedBy: slug, markCasterId: casterId, markTargetTokenUuid: `Scene.s.Token.${foe}` } } });
  it('re-designating on a new foe creates the new marks first, then removes only this ability+caster\'s old marks on every holder', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 3 }, { id: 'b', square: 4 }], allies: [
      ally('x', -2, { existing: [{ id: 'OLDX', ...old('c1', 'denounce', 'a') }, { id: 'THEIRS', ...old('c9', 'denounce', 'a') }, { id: 'OTHERAB', ...old('c1', 'guiding-words', 'a') }] }),
    ] });
    w.actor.itemTypes.effect.push({ id: 'OLDC', ...old('c1', 'denounce', 'a') });
    const order = [];
    const realCreate = w.by('x').actor.createEmbeddedDocuments;
    w.by('x').actor.createEmbeddedDocuments = vi.fn(async (...a) => { order.push('create x'); return realCreate(...a); });
    const realDel = w.by('x').actor.deleteEmbeddedDocuments;
    w.by('x').actor.deleteEmbeddedDocuments = vi.fn(async (...a) => { order.push('delete x'); return realDel(...a); });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'b'));
    expect(r.performed).toBe(true);
    expect(order).toEqual(['create x', 'delete x']);
    expect(w.effects('x').map((e) => e.id).filter((id) => !id.includes('new')).sort()).toEqual(['OTHERAB', 'THEIRS']);
    expect(w.effects('x').filter((e) => e.flags?.[MOD]?.markTargetTokenUuid === 'Scene.s.Token.b')).toHaveLength(1);
    expect(w.effects('c1').map((e) => e.flags[MOD].markTargetTokenUuid)).toEqual(['Scene.s.Token.b']);
  });
  const marked = () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 3 }], allies: [ally('x', -2), ally('y', -3)] });
    return { item, w };
  };
  it('the foe\'s defeat or leaving removes the caster\'s and the allies\' marks (and no one else\'s)', async () => {
    const { item, w } = marked();
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    w.by('y').actor.itemTypes.effect.push({ id: 'KEEP', flags: { [MOD]: { agentSelfEffect: true, markTargetTokenUuid: 'Scene.s.Token.zzz' } } });
    globalThis.game.users = { activeGM: { isSelf: true } };
    await removeMarksTargeting(w.combat, 'Scene.s.Token.a');
    for (const id of ['c1', 'x']) expect(marksOn(w, id)).toEqual([]);
    expect(w.effects('y').map((e) => e.id)).toEqual(['KEEP']);
    expect(typeof endMarksOnCombatantGone).toBe('function');
  });
  it('combat end sweeps the caster\'s and the allies\' marks', async () => {
    const { item, w } = marked();
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    await cleanupAgentSelfEffects(w.combat);
    for (const id of ['c1', 'x', 'y']) expect(marksOn(w, id)).toEqual([]);
  });
});
