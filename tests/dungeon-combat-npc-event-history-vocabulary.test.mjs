// tests/dungeon-combat-npc-event-history-vocabulary.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, strikeRecordsOf } from '../scripts/dungeon-combat.mjs';
import { validateEventTable, setEventTable } from '../scripts/npc-event-history.mjs';
import { buildEvent, appendEvent, emptyLog } from '../scripts/creature-events.mjs';
import { parseBreathWeaponEffect } from '../scripts/agent-candidates.mjs';
import { parseSaveAbility } from '../scripts/npc-ability-parse.mjs';

// #1688 Task 4: the event-history abilities are offered exactly when the creature's own event log
// says what their Requirements name, against the real pf2e 8.7.2 items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-event-history-slice.json').entries;
const TABLE = validateEventTable(load('data/npc-event-history-abilities.json')).entries;

let nextId = 0;
function realItem(name, nth = 0, overrides = {}) {
  const f = SLICE.filter((e) => e.name === name)[nth];
  if (!f) throw new Error(`fixture has no ${name} #${nth}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return { ...item, id, uuid: `Actor.npc1.Item.${id}`, slug: null, ...overrides, system: { ...item.system, ...(overrides.system ?? {}) } };
}

const EFFECT_DOCS = {};
beforeEach(() => {
  nextId = 0;
  setEventTable(TABLE);
  globalThis.fromUuid = vi.fn(async (uuid) => EFFECT_DOCS[uuid] ?? { slug: `effect-${uuid.split('.').at(-1)}`, name: 'Effect', system: { rules: [] } });
  globalThis.game = { time: { worldTime: 1000 } };
});
afterEach(() => {
  setEventTable(null);
  delete globalThis.game;
});

function npc({ items = [], hp = 10, maxHp = 20, effects = [], conditions = [], flags = {} } = {}) {
  return {
    type: 'npc', items, flags,
    itemTypes: { action: items, effect: effects },
    conditions,
    system: { attributes: { hp: { value: hp, max: maxHp }, immunities: [] }, traits: { value: [] } },
  };
}
const foe = (conditions = [], extra = {}) => ({ type: 'character', conditions, itemTypes: { effect: [] }, flags: {}, system: { attributes: { immunities: [] }, traits: { value: [] } }, ...extra });

/** `log` is the combatant's creature log; `foes` and `allies` are { id, actor, square }. */
function setup(actor, { log = null, foes = [], allies = [], flags = {}, round = 2 } = {}) {
  const combatant = { id: 'c1', actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
  const tok = (c, disposition) => ({ id: c.id, actor: c.actor, name: c.id, isDefeated: c.defeated ?? false, token: { x: c.square * 100, y: 0, width: 1, height: 1, disposition } });
  const others = [...foes.map((c) => tok(c, 1)), ...allies.map((c) => tok(c, -1))];
  const all = { ...flags, ...(log ? { creatureEvents: { c1: log } } : {}) };
  const combat = {
    round,
    scene: { grid: { size: 100, distance: 5 } },
    combatants: [combatant, ...others],
    getFlag: (_m, key) => all[key],
  };
  return { combat, combatant };
}

const ev = (over) => ({ round: 2, index: 0, worldTime: 990, kind: 'strike', name: 'jaws', outcome: 'success', targetIds: ['f1'], damagedIds: ['f1'], ...over });
const logOf = (...events) => ({ current: events, previous: [], heldHpAtTurnEnd: {} });
const FOE = { id: 'f1', actor: foe(), square: 1 };
const offered = async (actor, opts, remaining = 3) => {
  const { combat, combatant } = setup(actor, opts);
  return computeNpcSelfEntries(combat, combatant, remaining);
};

describe("Paracountess's Parry (#1688)", () => {
  const arcane = ev({ kind: 'ability', name: 'Arcane Strike', targetIds: [], damagedIds: [] });
  it('is offered after Arcane Strike, as eventHistory, with the entry', async () => {
    const item = realItem("Paracountess's Parry");
    const out = await offered(npc({ items: [item] }), { log: logOf(arcane) });
    expect(out).toEqual([expect.objectContaining({ itemId: item.id, name: "Paracountess's Parry", family: 'eventHistory', cost: 1 })]);
    expect(out[0].summary).toEqual(expect.any(String));
  });
  it('is not offered with an empty log, a stale (previous-turn) log, or another last action', async () => {
    const item = realItem("Paracountess's Parry");
    expect(await offered(npc({ items: [item] }), { log: null })).toEqual([]);
    expect(await offered(npc({ items: [item] }), { log: { current: [], previous: [arcane], heldHpAtTurnEnd: {} } })).toEqual([]);
    expect(await offered(npc({ items: [item] }), { log: logOf(arcane, ev({ kind: 'move', name: 'stride', targetIds: [], damagedIds: [], move: { mode: 'land', feet: 25 } })) })).toEqual([]);
  });
  it('is not offered when its cost does not fit, or its effect is already active', async () => {
    const item = realItem("Paracountess's Parry");
    expect(await offered(npc({ items: [item] }), { log: logOf(arcane) }, 0)).toEqual([]);
    const active = { slug: 'effect-Ahn0Nqsus9vyPiN9', system: {} };
    expect(await offered(npc({ items: [item], effects: [active] }), { log: logOf(arcane) })).toEqual([]);
  });
  it('a changed description is not offered as an event-history ability', async () => {
    const item = realItem("Paracountess's Parry");
    item.system.description.value = item.system.description.value.replace('Arcane Strike', 'Arcane Strikes');
    const out = await offered(npc({ items: [item] }), { log: logOf(arcane) });
    expect(out.filter((e) => e.family === 'eventHistory')).toEqual([]);
  });
  it('an unloaded table offers nothing', async () => {
    setEventTable([]);
    const item = realItem("Paracountess's Parry");
    const out = await offered(npc({ items: [item] }), { log: logOf(arcane) });
    expect(out.filter((e) => e.family === 'eventHistory')).toEqual([]);
  });
});

describe('Rime Shield (#1688)', () => {
  const fly = (feet, mode = 'fly') => ev({ kind: 'move', name: 'stride', targetIds: [], damagedIds: [], move: { mode, feet } });
  it('is a free action, offered after a 40 ft Fly with no actions left', async () => {
    const item = realItem('Rime Shield', 0);
    const out = await offered(npc({ items: [item] }), { log: logOf(fly(40)) }, 0);
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', cost: 0, name: 'Rime Shield' })]);
  });
  it('is not offered after 35 ft, a land Stride, or a Strike', async () => {
    const item = realItem('Rime Shield', 0);
    for (const l of [logOf(fly(35)), logOf(fly(60, 'land')), logOf(ev())]) expect(await offered(npc({ items: [item] }), { log: l })).toEqual([]);
  });
  it("each of the four texts carries its own temporary HP in the summary", async () => {
    const seen = [];
    for (let n = 0; n < 4; n++) {
      const item = realItem('Rime Shield', n);
      const [entry] = await offered(npc({ items: [item] }), { log: logOf(fly(40)) });
      seen.push(entry.summary);
    }
    const hps = seen.map((t) => Number(/(\d+) temporary HP/.exec(t)?.[1])).sort((a, b) => a - b);
    expect(hps).toEqual([5, 10, 15, 20]);
  });
});

describe('Soulfire Inhalation (#1688)', () => {
  const breath = (damagedIds) => ev({ kind: 'ability', name: 'Soulfire Breath', outcome: undefined, targetIds: ['f1', 'f2', 'f3'], damagedIds });
  it('is offered when the last action was Soulfire Breath and at least one creature was damaged', async () => {
    const item = realItem('Soulfire Inhalation', 0);
    const out = await offered(npc({ items: [item], hp: 20, maxHp: 20 }), { log: logOf(breath(['f1', 'f2'])) });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Soulfire Inhalation', cost: 1 })]);
    expect(out[0].summary).toContain('20'); // 10 per damaged creature
  });
  it('is not offered when nobody was damaged, or the last action was another ability', async () => {
    const item = realItem('Soulfire Inhalation', 1);
    expect(await offered(npc({ items: [item] }), { log: logOf(breath([])) })).toEqual([]);
    expect(await offered(npc({ items: [item] }), { log: logOf(breath(['f1']), ev({ kind: 'ability', name: 'Other', targetIds: [], damagedIds: [] })) })).toEqual([]);
  });
  it('compares the name slug-normalized, and reads the last Soulfire Breath entry', async () => {
    const item = realItem('Soulfire Inhalation', 0);
    const out = await offered(npc({ items: [item] }), { log: logOf({ ...breath(['f1']), name: 'soulfire  breath' }) });
    expect(out).toHaveLength(1);
  });
  it('the real Soulfire Breath is a breathWeapon (cone, basic Reflex), not an npcAbility save', () => {
    const description = '<p>The vavakia exhales ghostly green fire in a @Template[cone|distance:60].</p>\n<p>Living creatures in the area take @Damage[20d6[void]|options:area-damage] damage (@Check[reflex|dc:42|basic|options:area-effect,inflicts:stupefied] save).</p>\n<p>The vavakia can\'t use Soulfire Breath again for [[/gmr 1d4 #Recharge Soulfire Breath]]{1d4 rounds}.</p>';
    expect(parseBreathWeaponEffect(description)).toMatchObject({ areaType: 'cone', distanceFeet: 60, save: 'reflex', dc: 42 });
    expect(parseSaveAbility({ name: 'Soulfire Breath', type: 'action', system: { category: 'offensive', actionType: { value: 'action' }, actions: { value: 2 }, traits: { value: [] }, description: { value: description } } })).toBeNull();
    // the breathWeapon executor's [{ targetId, outcome }] result becomes the event's damagedIds
    const event = buildEvent({ type: 'breathWeapon', itemId: 'b1', affectedIds: ['f1', 'f2', 'f3'] }, [
      { targetId: 'f1', outcome: 'failure' }, { targetId: 'f2', outcome: 'success' }, { targetId: 'f3', outcome: 'criticalSuccess' },
    ], { name: 'Soulfire Breath', round: 2, index: 0 });
    expect(event).toMatchObject({ kind: 'ability', name: 'Soulfire Breath', damagedIds: ['f1', 'f2'] });
  });
});

describe('Feed on Blood (#1688)', () => {
  const tendril = (over) => ev({ limb: 'feeding tendril', name: 'feeding tendril', ...over });
  it('is offered after a successful feeding tendril Strike on a live target, targeting it', async () => {
    const item = realItem('Feed on Blood');
    const out = await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(tendril()), foes: [FOE] });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Feed on Blood', targetId: 'f1', affectedIds: ['f1'] })]);
  });
  it('is not offered after a miss, another limb, or when the target is gone', async () => {
    const item = realItem('Feed on Blood');
    const a = npc({ items: [item] });
    expect(await offered(a, { log: logOf(tendril({ outcome: 'failure', damagedIds: [] })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(tendril({ limb: 'claw' })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(tendril()), foes: [{ ...FOE, defeated: true }] })).toEqual([]);
    expect(await offered(a, { log: logOf(tendril()), foes: [] })).toEqual([]);
  });
});

describe('Feast on Illness (#1688)', () => {
  const pseudopod = ev({ limb: 'pseudopod', name: 'pseudopod' });
  it('is offered only against a Sickened target', async () => {
    const item = realItem('Feast on Illness');
    const sick = { ...FOE, actor: foe([{ slug: 'sickened' }]) };
    expect(await offered(npc({ items: [item] }), { log: logOf(pseudopod), foes: [sick] })).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Feast on Illness' })]);
    expect(await offered(npc({ items: [item] }), { log: logOf(pseudopod), foes: [FOE] })).toEqual([]);
  });
});

describe('Suck Blood, the Giant Flea (#1587)', () => {
  const proboscis = (over) => ev({ limb: 'proboscis', name: 'proboscis', ...over });
  it('is offered after a successful proboscis Strike on a live target, targeting it', async () => {
    const item = realItem('Suck Blood');
    const out = await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(proboscis()), foes: [FOE] });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Suck Blood', cost: 1, targetId: 'f1', affectedIds: ['f1'] })]);
    expect(out[0].summary).toMatch(/regains 5 HP/);
    expect(out[0].summary).toMatch(/drained 1/);
  });
  it('is offered after a critical hit too', async () => {
    const item = realItem('Suck Blood');
    const out = await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(proboscis({ outcome: 'criticalSuccess' })), foes: [FOE] });
    expect(out).toHaveLength(1);
  });
  it('is not offered after a miss, another limb, another last action or with an empty log', async () => {
    const item = realItem('Suck Blood');
    const a = npc({ items: [item], hp: 5, maxHp: 20 });
    expect(await offered(a, { log: logOf(proboscis({ outcome: 'failure', damagedIds: [] })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(proboscis({ outcome: 'criticalFailure', damagedIds: [] })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(proboscis({ limb: 'claw', name: 'claw' })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(proboscis(), ev({ kind: 'move', name: 'stride', targetIds: [], damagedIds: [], move: { mode: 'land', feet: 20 } })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: null, foes: [FOE] })).toEqual([]);
  });
  it('is not offered when the target is dead, gone or immune to the ability', async () => {
    const item = realItem('Suck Blood');
    const a = npc({ items: [item], hp: 5, maxHp: 20 });
    expect(await offered(a, { log: logOf(proboscis()), foes: [{ ...FOE, defeated: true }] })).toEqual([]);
    expect(await offered(a, { log: logOf(proboscis()), foes: [] })).toEqual([]);
    const immune = { ...FOE, actor: foe([], { flags: { 'pf2e-dungeon-crawl': { abilityImmunity: { 'suck-blood': 5000 } } } }) };
    expect(await offered(a, { log: logOf(proboscis()), foes: [immune] })).toEqual([]);
  });
  it('is not offered when its text has changed', async () => {
    const item = realItem('Suck Blood');
    item.system.description.value = item.system.description.value.replace('regains', 'regains an extra');
    expect(await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(proboscis()), foes: [FOE] })).toEqual([]);
  });
  it('is still offered at full HP: the victim is drained whatever the flea regains', async () => {
    const item = realItem('Suck Blood');
    expect(await offered(npc({ items: [item], hp: 20, maxHp: 20 }), { log: logOf(proboscis()), foes: [FOE] })).toHaveLength(1);
  });
  it('reads the live token and Set-shaped conditions of the foe', async () => {
    const item = realItem('Suck Blood');
    const live = { ...FOE, actor: foe([], { conditions: new Set(), system: { traits: { value: new Set(['humanoid']) } } }) };
    const out = await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(proboscis()), foes: [live] });
    expect(out).toHaveLength(1);
  });
});

describe("Suck Blood, the Flea Swarm (#2799)", () => {
  const bites = (damagedIds, over) => ev({ kind: 'ability', name: 'Swarming Bites', outcome: undefined, targetIds: ['f1', 'f2', 'f3'], damagedIds, ...over });
  const F = (id, square, extra = {}) => ({ id, actor: foe(), square, ...extra });
  const swarm = (over = {}) => npc({ items: [realItem('Suck Blood', 1)], hp: 20, maxHp: 55, ...over });
  it('is offered after a Swarming Bites that damaged one or two enemies, as eventHistory, with the damaged ids as victims', async () => {
    const out = await offered(swarm(), { log: logOf(bites(['f1', 'f2'])), foes: [F('f1', 1), F('f2', 2), F('f3', 3)] });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Suck Blood', cost: 1 })]);
    expect(out[0].summary).toMatch(/regains 6 HP/);
    expect(out[0].summary).toMatch(/drained 1/);
    const one = await offered(swarm(), { log: logOf(bites(['f2'])), foes: [F('f1', 1), F('f2', 2)] });
    expect(one[0].summary).toMatch(/regains 3 HP/);
  });
  it('is not offered after a Swarming Bites that damaged nobody, after another action, after another ability named differently, or with an empty log', async () => {
    const foes = [F('f1', 1)];
    expect(await offered(swarm(), { log: logOf(bites([])), foes })).toEqual([]);
    expect(await offered(swarm(), { log: logOf(bites(['f1']), ev({ kind: 'move', name: 'stride', targetIds: [], damagedIds: [], move: { mode: 'land', feet: 10 } })), foes })).toEqual([]);
    expect(await offered(swarm(), { log: logOf(bites(['f1'], { name: 'Swarming Bite' })), foes })).toEqual([]);
    expect(await offered(swarm(), { log: logOf(bites(['f1'], { name: 'Other Bites' })), foes })).toEqual([]);
    expect(await offered(swarm(), { log: null, foes })).toEqual([]);
  });
  it('is not offered when every damaged victim has since died or is immune to the ability; one survivor is enough', async () => {
    expect(await offered(swarm(), { log: logOf(bites(['f1', 'f2'])), foes: [F('f1', 1, { defeated: true }), F('f2', 2, { defeated: true })] })).toEqual([]);
    expect(await offered(swarm(), { log: logOf(bites(['f1', 'f2'])), foes: [] })).toEqual([]);
    const immune = { id: 'f1', square: 1, actor: foe([], { flags: { 'pf2e-dungeon-crawl': { abilityImmunity: { 'suck-blood': 5000 } } } }) };
    expect(await offered(swarm(), { log: logOf(bites(['f1'])), foes: [immune] })).toEqual([]);
    const some = await offered(swarm(), { log: logOf(bites(['f1', 'f2'])), foes: [F('f1', 1, { defeated: true }), F('f2', 2)] });
    expect(some).toHaveLength(1);
    expect(some[0].summary).toMatch(/regains 3 HP/); // only the survivor is drained and counted
  });
  it('an undamaged enemy that was only in the space is not a victim', async () => {
    const out = await offered(swarm(), { log: logOf(bites(['f2'])), foes: [F('f1', 1), F('f2', 2), F('f3', 3)] });
    expect(out[0].summary).toMatch(/regains 3 HP/);
  });
  it('is not offered when its text has changed, and the Giant Flea text is not mistaken for it', async () => {
    const item = realItem('Suck Blood', 1);
    item.system.description.value = item.system.description.value.replace('3', '4');
    expect(await offered(npc({ items: [item], hp: 20, maxHp: 55 }), { log: logOf(bites(['f1'])), foes: [F('f1', 1)] })).toEqual([]);
    expect(await offered(npc({ items: [realItem('Suck Blood', 0)], hp: 5, maxHp: 20 }), { log: logOf(bites(['f1'])), foes: [F('f1', 1)] })).toEqual([]);
  });
  it('the creature log written by the real builder for an executed Swarming Bites feeds it (live-shaped event: damagedIds, targetIds)', async () => {
    const event = buildEvent({ type: 'npcSelf', family: 'swarmingBites', name: 'Swarming Bites', affectedIds: ['f1', 'f2'] }, { performed: true, damagedIds: ['f2'] }, { round: 2, index: 0, worldTime: 990, name: 'Swarming Bites' });
    const out = await offered(swarm(), { log: appendEvent(emptyLog(), event), foes: [F('f1', 1), F('f2', 2)] });
    expect(out).toHaveLength(1);
  });
});

describe('Feed, the Vampire Rival Necromancer (#1587)', () => {
  const fangs = (over) => ev({ limb: 'fangs', name: 'fangs', ...over });
  it('is offered after a successful fangs Strike that damaged a live target, targeting it', async () => {
    const item = realItem('Feed');
    const out = await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(fangs()), foes: [FOE] });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Feed', cost: 1, targetId: 'f1', affectedIds: ['f1'] })]);
    expect(out[0].summary).toMatch(/minimum Strike damage/);
    expect(out[0].summary).toMatch(/regains 10 HP/);
  });
  it('is not offered after a miss, a hit that dealt no damage, a dagger Strike or another action', async () => {
    const item = realItem('Feed');
    const a = npc({ items: [item], hp: 5, maxHp: 20 });
    expect(await offered(a, { log: logOf(fangs({ outcome: 'failure', damagedIds: [] })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(fangs({ damagedIds: [] })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(fangs({ limb: 'dagger', name: 'dagger' })), foes: [FOE] })).toEqual([]);
    expect(await offered(a, { log: logOf(fangs(), ev({ kind: 'ability', name: 'Other', targetIds: [], damagedIds: [] })), foes: [FOE] })).toEqual([]);
  });
  it('is still offered at full HP (the minimum damage lands whatever it regains)', async () => {
    const item = realItem('Feed');
    expect(await offered(npc({ items: [item], hp: 20, maxHp: 20 }), { log: logOf(fangs()), foes: [FOE] })).toHaveLength(1);
  });
  it('is not offered when the victim is dead or gone, or when the text has changed', async () => {
    const item = realItem('Feed');
    expect(await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(fangs()), foes: [{ ...FOE, defeated: true }] })).toEqual([]);
    expect(await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(fangs()), foes: [] })).toEqual([]);
    item.system.description.value = item.system.description.value.replace('minimum', 'maximum');
    expect(await offered(npc({ items: [item], hp: 5, maxHp: 20 }), { log: logOf(fangs()), foes: [FOE] })).toEqual([]);
  });
});

describe('Keep Up With Me! (#1688)', () => {
  const strike = ev();
  const ally = (id, square, extra = {}) => ({ id, square, actor: { ...foe(), type: 'npc', ...extra } });
  const troop = (id, square) => ally(id, square, { system: { attributes: { immunities: [] }, traits: { value: ['troop'] } } });
  it('picks the nearest eligible ally within 30 ft', async () => {
    const item = realItem('Keep Up With Me!');
    const out = await offered(npc({ items: [item] }), { log: logOf(strike), foes: [FOE], allies: [ally('far', 5), ally('near', 2)] });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', targetId: 'near', affectedIds: ['near'] })]);
  });
  it('never picks a troop, even when it is the nearest', async () => {
    const item = realItem('Keep Up With Me!');
    const out = await offered(npc({ items: [item] }), { log: logOf(strike), foes: [FOE], allies: [troop('t', 1), ally('soldier', 4)] });
    expect(out[0].targetId).toBe('soldier');
    expect(await offered(npc({ items: [item] }), { log: logOf(strike), foes: [FOE], allies: [troop('t', 1)] })).toEqual([]);
  });
  it('is not offered with no ally within 30 ft, after a miss, or when the ally already has the effect', async () => {
    const item = realItem('Keep Up With Me!');
    expect(await offered(npc({ items: [item] }), { log: logOf(strike), foes: [FOE], allies: [ally('far', 9)] })).toEqual([]);
    expect(await offered(npc({ items: [item] }), { log: logOf(ev({ outcome: 'failure', damagedIds: [] })), foes: [FOE], allies: [ally('near', 2)] })).toEqual([]);
    const has = { slug: 'effect-TMxGd734w9od0C8O', system: {} };
    expect(await offered(npc({ items: [item] }), { log: logOf(strike), foes: [FOE], allies: [ally('near', 2, { itemTypes: { effect: [has] } })] })).toEqual([]);
  });
});

describe('Rampant Growth (#1688)', () => {
  const swallows = { s1: { swallowerId: 'c1' } };
  const held = { id: 's1', square: 0, actor: foe([], { system: { attributes: { hp: { value: 5, max: 30 } }, traits: { value: [] } } }) };
  const snapshot = (hp) => ({ current: [], previous: [], heldHpAtTurnEnd: { s1: hp } });
  it('is offered when a swallowed creature took damage since the last turn and HP is missing', async () => {
    const item = realItem('Rampant Growth');
    const out = await offered(npc({ items: [item], hp: 40, maxHp: 90 }), { log: snapshot(20), allies: [], foes: [held], flags: { swallows } });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', name: 'Rampant Growth' })]);
  });
  it('is not offered at full HP, with no damage since the snapshot, after another action, or with no snapshot', async () => {
    const item = realItem('Rampant Growth');
    const o = { allies: [], foes: [held], flags: { swallows } };
    expect(await offered(npc({ items: [item], hp: 90, maxHp: 90 }), { ...o, log: snapshot(20) })).toEqual([]);
    expect(await offered(npc({ items: [item], hp: 40, maxHp: 90 }), { ...o, log: snapshot(5) })).toEqual([]);
    expect(await offered(npc({ items: [item], hp: 40, maxHp: 90 }), { ...o, log: { current: [ev()], previous: [], heldHpAtTurnEnd: { s1: 20 } } })).toEqual([]);
    expect(await offered(npc({ items: [item], hp: 40, maxHp: 90 }), { ...o, log: null })).toEqual([]);
  });
});

describe('Consume Thoughts (#1688)', () => {
  const hand = ev({ limb: 'hand', name: 'hand' });
  it('is offered after a successful hand Strike, targeting its target', async () => {
    const item = realItem('Consume Thoughts');
    const out = await offered(npc({ items: [item] }), { log: logOf(hand), foes: [FOE] });
    expect(out).toEqual([expect.objectContaining({ family: 'eventHistory', targetId: 'f1', affectedIds: ['f1'] })]);
  });
  it('is not offered again while the target carries its minute of immunity', async () => {
    const item = realItem('Consume Thoughts');
    const immune = { ...FOE, actor: foe([], { flags: { 'pf2e-dungeon-crawl': { abilityImmunity: { 'consume-thoughts': 1030 } } } }) };
    expect(await offered(npc({ items: [item] }), { log: logOf(hand), foes: [immune] })).toEqual([]);
    const expired = { ...FOE, actor: foe([], { flags: { 'pf2e-dungeon-crawl': { abilityImmunity: { 'consume-thoughts': 900 } } } }) };
    expect(await offered(npc({ items: [item] }), { log: logOf(hand), foes: [expired] })).toHaveLength(1);
  });
});

describe('Drain Dreams (#1688)', () => {
  const jaws = ev({ limb: 'jaws', name: 'jaws' });
  it('is offered after a successful jaws Strike that damaged', async () => {
    const item = realItem('Drain Dreams', 0, { system: { frequency: { max: 1, per: 'round' } } });
    expect(await offered(npc({ items: [item] }), { log: logOf(jaws), foes: [FOE] })).toEqual([expect.objectContaining({ family: 'eventHistory', targetId: 'f1' })]);
  });
  it('is not offered when the hit damaged nothing', async () => {
    const item = realItem('Drain Dreams');
    expect(await offered(npc({ items: [item] }), { log: logOf({ ...jaws, damagedIds: [] }), foes: [FOE] })).toEqual([]);
  });
  it('respects once per round: not offered when it was already used this turn', async () => {
    const item = realItem('Drain Dreams');
    const used = ev({ kind: 'ability', name: 'Drain Dreams', outcome: undefined, targetIds: ['f1'], damagedIds: [] });
    expect(await offered(npc({ items: [item] }), { log: logOf(used, jaws), foes: [FOE] })).toEqual([]);
    // used on its previous turn: a new round, offered again
    expect(await offered(npc({ items: [item] }), { log: { current: [jaws], previous: [used], heldHpAtTurnEnd: {} }, foes: [FOE] })).toHaveLength(1);
  });
});

describe('the pure seam (#1688; #3058 measures the damage in applyAgentDecision, tests/strike-damage-dealt.test.mjs)', () => {
  it('the Strike executors report only an outcome string, so strikeRecordsOf carries no `damaged` and the pure builder reads a hit as damaging until it is annotated', () => {
    const records = strikeRecordsOf({ type: 'strike', actionSlug: 'jaws', targetId: 'f1' }, 'success');
    expect(records).toEqual([{ slug: 'jaws', targetId: 'f1', outcome: 'success' }]); // no `damaged: false` is ever carried
    const event = buildEvent({ type: 'strike', actionSlug: 'jaws', targetId: 'f1' }, 'success', { strikeRecords: records, name: 'jaws' });
    // an unannotated record reads as damaging; applyAgentDecision annotates `damaged: false` for a hit that resistance or immunity absorbed
    expect(event.damagedIds).toEqual(['f1']);
    // the pure builder does honour an explicit damaged: false, which strike-damage-dealt.mjs sets (#3058)
    expect(buildEvent({ type: 'strike' }, 'success', { strikeRecords: [{ ...records[0], damaged: false }] }).damagedIds).toEqual([]);
    expect(appendEvent(emptyLog(), event).current).toHaveLength(1);
  });
});
