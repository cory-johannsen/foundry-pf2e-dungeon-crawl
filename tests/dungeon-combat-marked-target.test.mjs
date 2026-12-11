import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, markedTargetCandidates } from '../scripts/dungeon-combat.mjs';
import { validateMarkedTable, setMarkedTable } from '../scripts/npc-marked-target.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1760 Task 2: the caster half of the marked-target abilities (one entry per legal foe, the TokenMark bound
// to the foe's token, one mark at a time), against the real pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-marked-target-slice.json').entries;
const TABLE = validateMarkedTable(load('data/npc-marked-target-abilities.json')).entries;
const MOD = 'pf2e-dungeon-crawl';

let markSlug;
let demoralizeMode;
beforeEach(() => {
  installGlobals();
  setMarkedTable(TABLE);
  markSlug = 'hunted-prey';
  demoralizeMode = 'success';
  globalThis.game.pf2e = { actions: { demoralize: vi.fn((opts) => {
    if (demoralizeMode === 'throw') throw new Error('no macro');
    opts.callback({ outcome: demoralizeMode });
  }) } };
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
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value']; }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

function foeActor(id, { hp = 20, max = 20, conditions = [] } = {}) {
  return {
    id, uuid: `Actor.${id}`, type: 'npc', conditions, itemTypes: { action: [], effect: [] },
    system: { attributes: { hp: { value: hp, max } }, traits: { value: [] } },
    attributes: { immunities: [] },
    saves: { will: { mod: 5 } },
    increaseCondition: vi.fn(async () => {}),
    getCondition: () => null,
  };
}

/** foes: { id, square, hp?, max?, name? }; walls: wall rectangles; casterConditions: conditions on the caster. */
function world(item, { foes = [], walls = [], casterConditions = [], activeTokens = true, existing = [] } = {}) {
  const effects = [...existing];
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: casterConditions, items: [item],
    itemTypes: { action: [item], effect: effects },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] } },
    getActiveTokens: () => (activeTokens ? [{}] : []),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => {
      const doc = { ...s, id: `new${effects.length + i}` };
      effects.push(doc);
      return doc;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1); }),
  };
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const foeCombatants = foes.map((f) => ({
    id: f.id, name: f.name ?? f.id, isDefeated: false, actor: foeActor(f.id, f),
    token: { id: `t-${f.id}`, uuid: `Scene.s.Token.${f.id}`, x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1 },
  }));
  const flags = {
    agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null },
  };
  const combat = {
    round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } },
    combatants: [npc, ...foeCombatants], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, effects, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const wallBetween = (square) => ({ c: [square * 100, -1000, square * 100, 1000], move: 20, door: 0, ds: 0 });
const cand = (item, targetId) => ({ type: 'npcSelf', family: 'markedTarget', itemId: item.id, targetId });

describe('markedTargetCandidates and the vocabulary (#1760)', () => {
  it('offers one entry per legal foe, each naming the foe, nearest first', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'far', name: 'Far Orc', square: 5 }, { id: 'near', name: 'Near Orc', square: 2 }] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'markedTarget');
    expect(entries.map((e) => e.targetId)).toEqual(['near', 'far']);
    expect(entries[0]).toMatchObject({ name: 'Denounce', cost: 1, tier: 2, affectedIds: ['near'] });
    expect(entries[0].summary).toMatch(/Near Orc/);
    expect(entries[1].summary).toMatch(/Far Orc/);
  });
  it('ties on distance go to the lower HP fraction', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2, hp: 20, max: 20 }, { id: 'b', square: 2, hp: 5, max: 20 }] });
    expect((await markedTargetCandidates(w.combat, w.npc, item)).map((c) => c.target.id)).toEqual(['b', 'a']);
  });
  it('a foe beyond the entry range is not offered', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'in', square: 6 }, { id: 'out', square: 7 }] }); // 30 ft and 35 ft
    expect((await markedTargetCandidates(w.combat, w.npc, item)).map((c) => c.target.id)).toEqual(['in']);
  });
  it('Challenge Foe needs sight: a foe behind a wall is not offered', async () => {
    markSlug = 'challenge-foe';
    const item = realItem('Challenge Foe');
    const w = world(item, { foes: [{ id: 'seen', square: 2 }, { id: 'hidden', square: 6 }], walls: [wallBetween(4)] });
    expect((await markedTargetCandidates(w.combat, w.npc, item)).map((c) => c.target.id)).toEqual(['seen']);
  });
  it('Hunt Prey (see or hear): a foe behind a wall is offered while the caster can hear, not once it is deafened or unreadable', async () => {
    const item = realItem('Hunt Prey');
    const make = (casterConditions) => world(item, { foes: [{ id: 'f', square: 6 }], walls: [wallBetween(4)], casterConditions });
    const heard = make([]);
    expect((await markedTargetCandidates(heard.combat, heard.npc, item)).map((c) => c.target.id)).toEqual(['f']);
    const deaf = make([{ slug: 'deafened' }]);
    expect(await markedTargetCandidates(deaf.combat, deaf.npc, item)).toEqual([]);
    const unreadable = make(null);
    expect(await markedTargetCandidates(unreadable.combat, unreadable.npc, item)).toEqual([]);
  });
  it('the foe this ability already marks is not offered again', async () => {
    const item = realItem('Denounce');
    markSlug = 'denounce';
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'b', square: 3 }], existing: [
      { id: 'm1', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'denounce', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a' } } },
    ] });
    expect((await markedTargetCandidates(w.combat, w.npc, item)).map((c) => c.target.id)).toEqual(['b']);
  });
  it('no active token on the canvas: nothing is offered', async () => {
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2 }], activeTokens: false });
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'markedTarget')).toEqual([]);
  });
  it('a spent frequency and an action cost beyond the remaining actions offer nothing', async () => {
    const item = realItem('Denounce');
    item.system.frequency = { value: 0, max: 1, per: 'day' };
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
    const item2 = realItem('Denounce');
    const w2 = world(item2, { foes: [{ id: 'a', square: 2 }] });
    expect((await computeNpcSelfEntries(w2.combat, w2.npc, 0)).filter((e) => e.family === 'markedTarget')).toEqual([]);
  });
  it('a changed description is not an entry: nothing is offered', async () => {
    const item = realItem('Denounce');
    item.system.description.value += '<p>Extra.</p>';
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
  });
  it('Davai! (allies only) with no ally to receive the mark is not offered (its ally half is in dungeon-combat-marked-target-allies.test.mjs)', async () => {
    const item = realItem('Davai!');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await markedTargetCandidates(w.combat, w.npc, item)).toEqual([]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.name === 'Davai!')).toEqual([]);
  });
});

describe('executing a mark (#1760)', () => {
  it('creates the effect with the TokenMark bound to the foe token and the family flags, then spends the usage', async () => {
    markSlug = 'denounce';
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', name: 'Orc', square: 2 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(source.system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'denounce', uuid: 'Scene.s.Token.a' });
    expect(source.flags[MOD]).toEqual({ agentSelfEffect: true, markTargetTokenUuid: 'Scene.s.Token.a', markedBy: 'denounce', markCasterId: 'c1' });
    expect(source.system.context.origin).toMatchObject({ actor: 'Actor.c1', token: 'Scene.s.Token.c1', item: item.uuid });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('re-using it on a second foe leaves exactly one mark: the new one is created first, then the old one deleted', async () => {
    markSlug = 'denounce';
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'b', square: 3 }] });
    const order = [];
    w.actor.createEmbeddedDocuments.mockImplementation(async (_t, sources) => { order.push('create'); const d = { ...sources[0], id: 'N1' }; w.effects.push(d); return [d]; });
    w.actor.deleteEmbeddedDocuments.mockImplementation(async (_t, ids) => { order.push(`delete ${ids}`); for (const id of ids) w.effects.splice(w.effects.findIndex((e) => e.id === id), 1); });
    w.effects.push({ id: 'OLD', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'denounce', markCasterId: 'c1', markTargetTokenUuid: 'Scene.s.Token.a' } } });
    // another ability's mark and another caster's mark are left alone
    w.effects.push({ id: 'OTHER', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'hunt-prey', markCasterId: 'c1' } } });
    w.effects.push({ id: 'THEIRS', flags: { [MOD]: { agentSelfEffect: true, markedBy: 'denounce', markCasterId: 'c9' } } });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'b'));
    expect(r.performed).toBe(true);
    expect(order).toEqual(['create', 'delete OLD']);
    expect(w.effects.map((e) => e.id).sort()).toEqual(['N1', 'OTHER', 'THEIRS']);
  });
  it('a foe that moved out of range or out of sight since the offer is refused and nothing is spent', async () => {
    markSlug = 'denounce';
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    w.foe('a').token.x = 900; // 45 ft
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });
  it('a candidate naming a foe that is not legal now is refused', async () => {
    markSlug = 'denounce';
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'zzz'))).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('no caster token on the canvas: performed false, nothing created', async () => {
    markSlug = 'denounce';
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2 }], activeTokens: false });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('an effect with no bindable TokenMark is refused with nothing spent', async () => {
    markSlug = 'something-else';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = realItem('Denounce');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('Davai! with no ally to receive the mark cannot be executed and spends nothing', async () => {
    const item = realItem('Davai!');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toMatchObject({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Challenge Foe runs the Demoralize through the existing machinery (#1760)', () => {
  const setup = () => {
    markSlug = 'challenge-foe';
    const item = realItem('Challenge Foe');
    return { item, w: world(item, { foes: [{ id: 'a', name: 'Orc', square: 2 }] }) };
  };
  it('marks the foe, runs the demoralize against it, and notes the unmodeled devotion-spell drawback', async () => {
    const { item, w } = setup();
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(globalThis.game.pf2e.actions.demoralize).toHaveBeenCalledTimes(1);
    expect(globalThis.game.pf2e.actions.demoralize.mock.calls[0][0].actors).toEqual([w.actor]);
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(r.gmNote).toMatch(/devotion spells/i);
  });
  it('an immune foe is still marked, with no demoralize and a GM note', async () => {
    const { item, w } = setup();
    w.foe('a').actor.attributes.immunities = [{ type: 'fear-effects' }];
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(globalThis.game.pf2e.actions.demoralize).not.toHaveBeenCalled();
    expect(r.gmNote).toMatch(/Demoralize/);
  });
  it('a demoralize that cannot run still performs the mark, with a GM note', async () => {
    demoralizeMode = 'throw';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { item, w } = setup();
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(r.gmNote).toMatch(/Demoralize/);
  });
});
