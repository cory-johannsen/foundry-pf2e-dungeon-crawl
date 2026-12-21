import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable } from '../scripts/npc-check-abilities.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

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

function foeActor(id, { hp = 20, max = 20, dc = 20, conditions = [], languages = ['common'], immunities = [] } = {}) {
  const effects = [];
  return {
    id, uuid: `Actor.${id}`, type: 'npc', conditions, itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: hp, max } }, traits: { value: [] }, details: { languages: { value: languages } } },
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

describe('checkAbilityCandidates and the vocabulary (#1761)', () => {
  it('Call to Halt is ONE entry covering every foe in range, naming them, with its cost', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'far', name: 'Far Orc', square: 5 }, { id: 'near', name: 'Near Orc', square: 2 }, { id: 'out', name: 'Out Orc', square: 7 }] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: 'Call to Halt', cost: 2, tier: 2, targetId: 'near', affectedIds: ['near', 'far'] });
    expect(entries[0].summary).toMatch(/Near Orc, Far Orc/);
    expect(entries[0].summary).not.toMatch(/Out Orc/);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 1)).filter((e) => e.family === 'checkVsDc')).toEqual([]);
  });
  it('Goblin Song covers the nearest two foes that hear and share a language; the rest are not offered', async () => {
    const item = realItem('Goblin Song');
    const w = world(item, { skill: 'performance', foes: [
      { id: 'a', square: 2 }, { id: 'b', square: 3 }, { id: 'c', square: 4 },
      { id: 'mute', square: 1, languages: ['orcish'] }, { id: 'deaf', square: 1, conditions: [{ slug: 'deafened' }] },
    ] });
    const [found] = await checkAbilityCandidates(w.combat, w.npc, item);
    expect(found.targets.map((t) => t.id)).toEqual(['a', 'b']);
  });
  it('a silenced caster cannot use an auditory ability: nothing is offered', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2 }], casterConditions: [{ slug: 'silenced' }] });
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
  });
  it('a foe immune to emotion, mental or auditory effects is not a target', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2, immunities: [{ type: 'mental' }] }, { id: 'b', square: 3, immunities: [{ type: 'auditory' }] }, { id: 'c', square: 4 }] });
    const [found] = await checkAbilityCandidates(w.combat, w.npc, item);
    expect(found.targets.map((t) => t.id)).toEqual(['c']);
  });
  it('a foe inside an active immunity window is skipped; all immune offers nothing', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2 }, { id: 'b', square: 3 }] });
    flags.npcAbilityImmunity = { [item.id]: { a: 1000 + 600 } };
    const [found] = await checkAbilityCandidates(w.combat, w.npc, item);
    expect(found.targets.map((t) => t.id)).toEqual(['b']);
    flags.npcAbilityImmunity = { [item.id]: { a: 1600, b: 1600 } };
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
    flags.npcAbilityImmunity = { [item.id]: { a: 999, b: 1000 } }; // the windows have run out
    expect((await checkAbilityCandidates(w.combat, w.npc, item))[0].targets).toHaveLength(2);
  });
  it('a foe with an unreadable DC is not offered for a roll; a changed description offers nothing', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    w.foe('a').actor.saves = {};
    expect(await checkAbilityCandidates(w.combat, w.npc, item)).toEqual([]);
    const changed = realItem('Call to Halt');
    changed.system.description.value += '<p>Extra.</p>';
    const w2 = world(changed, { foes: [{ id: 'a', square: 2 }] });
    expect(await checkAbilityCandidates(w2.combat, w2.npc, changed)).toEqual([]);
  });
});

describe('executing a check (#1761)', () => {
  it('rolls ONCE and compares the total to each target DC: critical success, success and failure from one roll', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }, { id: 'b', square: 3, dc: 30 }, { id: 'c', square: 4, dc: 12 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.roll).toHaveBeenCalledTimes(1);
    expect(w.roll.mock.calls[0][0]).toMatchObject({ createMessage: true });
    expect(conditionsOn(w, 'a')).toEqual(['frightened 1']); // success
    expect(conditionsOn(w, 'b')).toEqual([]); // failure: nothing
    expect(conditionsOn(w, 'c')).toEqual(['paralyzed', 'frightened 2']); // critical success
    expect(w.foe('a').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1); // Effect: Call to Halt (Success)
    expect(w.foe('b').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.foe('c').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/success/);
  });
  it('the natural 20 and 1 step the degree per target', async () => {
    const item = realItem('Call to Halt');
    rollResult = { total: 25, natural: 20 };
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(conditionsOn(w, 'a')).toEqual(['paralyzed', 'frightened 2']); // success stepped up to critical success
  });
  it('the paralysis of a critical success is timed (60 seconds) and tracked for removal', async () => {
    const item = realItem('Call to Halt');
    rollResult = { total: 40, natural: 15 };
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    const expiry = flags.npcAbilityExpiry ?? [];
    expect(expiry).toHaveLength(1);
    expect(expiry[0]).toMatchObject({ targetId: 'a', conditionSlug: 'paralyzed', expiresAtWorldTime: 1060 });
  });
  it('Call to Halt writes its 10-minute window on every target after ANY result', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }, { id: 'b', square: 3, dc: 40 }] }); // 25 vs 40: failure
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(windowOf(item, 'a')).toBe(1600);
    expect(windowOf(item, 'b')).toBe(1600);
  });
  it('Goblin Song writes its 1-hour window only on a critical failure', async () => {
    const item = realItem('Goblin Song');
    rollResult = { total: 5, natural: 5 };
    const w = world(item, { skill: 'performance', foes: [{ id: 'a', square: 2, dc: 20 }, { id: 'b', square: 3, dc: 4 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(windowOf(item, 'a')).toBe(4600); // 5 vs 20: critical failure
    expect(windowOf(item, 'b')).toBeUndefined(); // 5 vs 4: success
    expect(w.foe('b').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1); // the 1-round effect
  });
  it('an immune target is skipped (nothing applied, no window rewritten); with every target immune nothing is rolled', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }, { id: 'b', square: 3, dc: 20 }] });
    flags.npcAbilityImmunity = { [item.id]: { a: 1600 } };
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(conditionsOn(w, 'a')).toEqual([]);
    expect(conditionsOn(w, 'b')).toEqual(['frightened 1']);
    expect(windowOf(item, 'a')).toBe(1600);
    const item2 = realItem('Call to Halt');
    const w2 = world(item2, { foes: [{ id: 'a', square: 2 }] });
    flags.npcAbilityImmunity = { [item2.id]: { a: 1600 } };
    expect(await executeNpcSelfCandidate(w2.combat, w2.npc, cand(item2, 'a'))).toEqual({ performed: false });
    expect(w2.roll).not.toHaveBeenCalled();
    expect(item2.toMessage).not.toHaveBeenCalled();
  });
  it('a gate that fails at execution (the foe stepped out of range) spends nothing and rolls nothing', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2 }] });
    w.foe('a').token.x = 900;
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toEqual({ performed: false });
    expect(w.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });
  it('a skill that cannot be rolled performs nothing and spends nothing', async () => {
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2 }], rollable: false });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'))).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(flags.npcAbilityImmunity).toBeUndefined();
  });
  it('one failing outcome never stops the others: the effect cannot be created, the condition still lands, the GM is told', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.fromUuid = vi.fn(async () => null);
    const item = realItem('Call to Halt');
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(conditionsOn(w, 'a')).toEqual(['frightened 1']);
    expect(r.text).toMatch(/FAILED -- apply by hand/);
  });
  it('Remember, You\'re Under Oath presets the effect\'s Lie penalty from the degree and writes its 24-hour window', async () => {
    const item = realItem('Remember, You\'re Under Oath');
    globalThis.fromUuid = vi.fn(async () => ({
      slug: 'effect-oath', name: 'Effect: Remember, You\'re Under Oath',
      toObject() {
        return { _id: 'o', name: 'Effect: Remember, You\'re Under Oath', type: 'effect', flags: {}, system: { duration: { unit: 'minutes', value: 10 }, rules: [
          { key: 'ChoiceSet', flag: 'penalty', choices: [{ label: 'x', value: -2 }, { label: 'y', value: -4 }] },
          { key: 'FlatModifier', selector: 'deception', value: '@item.flags.system.rulesSelections.penalty' },
        ] } };
      },
    }));
    rollResult = { total: 40, natural: 15 }; // 40 vs 20: critical success
    const w = world(item, { foes: [{ id: 'a', square: 2, dc: 20 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    const [, [source]] = w.foe('a').actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0].selection).toBe(-4);
    expect(source.flags.pf2e.rulesSelections.penalty).toBe(-4);
    expect(source.flags.system.rulesSelections.penalty).toBe(-4);
    expect(windowOf(item, 'a')).toBe(1000 + 86400);
  });
  it('the roll is the caster\'s own skill: Goblin Song rolls Performance', async () => {
    const item = realItem('Goblin Song');
    const w = world(item, { skill: 'performance', foes: [{ id: 'a', square: 2 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'a'));
    expect(r.performed).toBe(true);
    expect(w.roll).toHaveBeenCalledTimes(1);
  });
});

// #3215: Devrin's Cunning Stance and Strategist Stance as self check entries, through the real executor. The feats are the real
// pf2e 8.7.2 texts (the slice) and the effects carry their real rules (the ChoiceSet flag auraRadius, the numbers 20 and 15).
describe('the marshal stances: a self check against the level-standard DC (#3215)', () => {
  const EFFECT_ID = { "Devrin's Cunning Stance": 'kyrvZfZfzKK1vx9b', 'Strategist Stance': 'z6oLNlBs724PCcR6' };
  const SLICE_FX = load('tests/fixtures/npc-check-abilities-slice.json').effects;

  function marshalWorld(item, { skills, level = 4, foes = [{ id: 'f1', square: 2 }], effects = [] } = {}) {
    const rollOf = (skill) => vi.fn(async () => ({ total: rollResult.total, dice: [{ faces: 20, total: rollResult.natural }], skill }));
    const rolls = {};
    const sk = Object.fromEntries(Object.entries(skills).map(([slug, mod]) => [slug, { mod, roll: (rolls[slug] = rollOf(slug)) }]));
    const w = world(item, { foes, skill: 'unused' });
    Object.assign(w.actor, { level, skills: sk, itemTypes: { action: [item], effect: effects } });
    w.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `m${effects.length + i}` }; effects.push(d); return d; }));
    w.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { w.actor.itemTypes.effect = w.actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    globalThis.fromUuid = vi.fn(async (uuid) => {
      const id = uuid.split('.').at(-1);
      const fx = SLICE_FX[id];
      return { slug: `stance-${id}`, name: fx.name, toObject() { return { _id: 'o', name: fx.name, type: 'effect', flags: {}, system: { traits: { value: ['stance'] }, duration: fx.duration, rules: structuredClone(fx.rules) } }; } };
    });
    return { ...w, rolls, effects };
  }
  const offered = async (w) => (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'checkVsDc');

  it('is offered as one entry for the marshal itself, with no foe, costing one action', async () => {
    const item = realItem("Devrin's Cunning Stance");
    const w = marshalWorld(item, { skills: { deception: 8 } });
    const entries = await offered(w);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "Devrin's Cunning Stance", cost: 1, targetId: 'c1', affectedIds: ['c1'] });
    expect(entries[0].summary).toMatch(/level-standard DC/);
  });
  it('rolls Deception once; a total of 29 vs the level-4 DC 19 is a critical success: the effect with aura 20, on the marshal only', async () => {
    const item = realItem("Devrin's Cunning Stance");
    rollResult = { total: 29, natural: 10 };
    const w = marshalWorld(item, { skills: { deception: 8, society: 20 } });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'c1'));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.rolls.deception).toHaveBeenCalledTimes(1);
    expect(w.rolls.society).not.toHaveBeenCalled();
    const [, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.name).toBe("Stance: Devrin's Cunning Stance");
    expect(source.system.rules.find((x) => x.key === 'ChoiceSet').selection).toBe(20);
    expect(source.flags.system.rulesSelections.auraRadius).toBe(20);
    expect(w.foe('f1').actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.foe('f1').actor.increaseCondition).not.toHaveBeenCalled();
    expect(windowOf(item, 'c1')).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('a success (19 vs 19) grants aura 15; a failure (12) nothing; a critical failure (8) nothing and a 60 s lockout', async () => {
    const run = async (total, natural = 10) => {
      const item = realItem("Devrin's Cunning Stance");
      rollResult = { total, natural };
      const w = marshalWorld(item, { skills: { deception: 8 } });
      const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'c1'));
      return { item, w, r };
    };
    const ok = await run(19);
    expect(ok.w.actor.createEmbeddedDocuments.mock.calls[0][1][0].flags.system.rulesSelections.auraRadius).toBe(15);
    const fail = await run(12);
    expect(fail.r.performed).toBe(true);
    expect(fail.w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(windowOf(fail.item, 'c1')).toBeUndefined();
    const crit = await run(8);
    expect(crit.r.performed).toBe(true);
    expect(crit.w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(windowOf(crit.item, 'c1')).toBe(1060);
  });
  it('after a critical failure the stance is not offered for 60 seconds of world time and is offered again after', async () => {
    const item = realItem("Devrin's Cunning Stance");
    rollResult = { total: 8, natural: 10 };
    const w = marshalWorld(item, { skills: { deception: 8 } });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'c1'));
    expect(await offered(w)).toEqual([]);
    globalThis.game.time.worldTime = 1059;
    expect(await offered(w)).toEqual([]);
    globalThis.game.time.worldTime = 1060;
    expect(await offered(w)).toHaveLength(1);
    globalThis.game.time.worldTime = 1000;
  });
  it('Strategist Stance rolls Warfare Lore when it beats Society, and Society alone when there is no Lore', async () => {
    const item = realItem('Strategist Stance');
    rollResult = { total: 25, natural: 10 };
    const w = marshalWorld(item, { skills: { society: 5, 'warfare-lore': 9 } });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'c1'));
    expect(w.rolls['warfare-lore']).toHaveBeenCalledTimes(1);
    expect(w.rolls.society).not.toHaveBeenCalled();
    expect(w.actor.createEmbeddedDocuments.mock.calls[0][1][0].name).toBe('Stance: Strategist Stance');
    const item2 = realItem('Strategist Stance');
    const w2 = marshalWorld(item2, { skills: { society: 5 } });
    await executeNpcSelfCandidate(w2.combat, w2.npc, cand(item2, 'c1'));
    expect(w2.rolls.society).toHaveBeenCalledTimes(1);
  });
  it('a marshal with neither skill, or one already in the stance, is not offered it', async () => {
    const item = realItem('Strategist Stance');
    expect(await offered(marshalWorld(item, { skills: { athletics: 5 } }))).toEqual([]);
    const item2 = realItem("Devrin's Cunning Stance");
    const inIt = [{ id: 'e1', name: "Stance: Devrin's Cunning Stance", system: { context: { origin: { item: item2.uuid } } } }];
    expect(await offered(marshalWorld(item2, { skills: { deception: 8 }, effects: inIt }))).toEqual([]);
  });
  it('entering a stance ends the one the marshal was in', async () => {
    const item = realItem('Strategist Stance');
    rollResult = { total: 29, natural: 10 };
    const old = { id: 'old1', name: "Stance: Devrin's Cunning Stance", type: 'effect', system: { traits: { value: ['stance'] } } };
    const w = marshalWorld(item, { skills: { society: 8 }, effects: [old] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, 'c1'));
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['old1']);
    expect(w.actor.itemTypes.effect.map((e) => e.name)).toEqual(['Stance: Strategist Stance']);
  });
  it('a changed feat text offers nothing', async () => {
    const item = realItem("Devrin's Cunning Stance");
    item.system.description.value += '<p>Extra.</p>';
    expect(await offered(marshalWorld(item, { skills: { deception: 8 } }))).toEqual([]);
  });
});
