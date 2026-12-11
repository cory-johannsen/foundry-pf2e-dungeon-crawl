import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, executeOwnEventReaction, castSpellAndApplySave, setOwnEventDeps, __test__castSpellOf as castSpellOf } from '../scripts/dungeon-combat.mjs';
import { collectOwnEventOptions } from '../scripts/npc-own-event.mjs';
import { validateRiderTable, setRiderTable, rollBreachType } from '../scripts/npc-spell-weapon-riders.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

// #1700 Task 3: Breach, Brimstone Blessing, Demon-Touched Weapon (self actions gated by the event log's last
// action) and Divine Weapon (an ownSpellCast free ability), against the real pf2e 8.7.2 items and the table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-spell-weapon-riders-slice.json');
const TABLE = validateRiderTable(load('data/npc-spell-weapon-riders.json')).entries;
const MODULE = 'pf2e-dungeon-crawl';

let nextId = 0;
function realItem(actor) {
  const f = SLICE.entries.find((e) => e.actors.includes(actor));
  if (!f) throw new Error(`fixture has no ${actor}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, type: 'action',
    system: { ...item.system, frequency: item.system.frequency ? { ...item.system.frequency } : null },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

const castEvent = (o = {}) => ({ round: 2, index: 0, worldTime: 1, kind: 'cast', name: 'Fireball', targetIds: [], damagedIds: [], cantrip: false, rank: 3, ...o });
const strikeEvent = () => ({ round: 2, index: 0, worldTime: 1, kind: 'strike', name: 'claw', outcome: 'success', targetIds: ['f1'], damagedIds: ['f1'] });
const moveEvent = () => ({ round: 2, index: 1, worldTime: 2, kind: 'move', name: 'Stride', targetIds: [], damagedIds: [], move: { mode: 'stride', feet: 25 } });
const abilityEvent = (name) => ({ round: 2, index: 1, worldTime: 2, kind: 'ability', name, targetIds: [], damagedIds: [] });

beforeEach(() => {
  installGlobals();
  nextId = 0;
  setRiderTable(TABLE);
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const id = uuid.split('.').at(-1);
    const eff = SLICE.effects.find((e) => e._id === id);
    return {
      slug: `effect-${id}`, name: eff?.name ?? 'Effect',
      toObject: () => ({ _id: id, name: eff?.name ?? 'Effect', type: 'effect', system: { rules: structuredClone(eff?.system.rules ?? []), duration: structuredClone(eff?.system.duration ?? {}) }, flags: {} }),
    };
  });
});
afterEach(() => { setRiderTable(null); });

/** An NPC with `items`, its Strikes, effects, and a world where the creature log holds `current`. */
function world(items, { current = [], previous = [], strikes = [], effects = [], remaining = 3, ownTurn = true, items2 = null } = {}) {
  const actor = {
    id: 'a1', uuid: 'Actor.a1', type: 'npc', flags: {}, items, conditions: [],
    itemTypes: { action: items, effect: effects },
    system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, actions: strikes },
    createEmbeddedDocuments: vi.fn(async (_type, docs) => { effects.push(...docs.map((d, i) => ({ ...d, id: `e${effects.length + i}`, slug: d.name, flags: d.flags }))); return docs; }),
    getRollData: () => ({}),
  };
  const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Token.t1' } };
  const foe = { id: 'f1', name: 'Foe', isDefeated: false, actor: { type: 'npc', items: [], conditions: [], itemTypes: { effect: [] }, system: { attributes: { hp: { value: 10, max: 10 } }, traits: { value: [] } } }, token: { x: 300, y: 0, width: 1, height: 1, disposition: 1 } };
  const flags = {
    agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: remaining, lastAction: null },
    creatureEvents: { c1: { current, previous, heldHpAtTurnEnd: {} } },
  };
  const combat = {
    id: 'combat1', round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, foe], getFlag: (_m, k) => flags[k],
  };
  combat.turns = combat.combatants;
  combat.combatant = ownTurn ? npc : foe;
  return { combat, npc, actor, effects };
}
const offered = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.npc, remaining)).filter((e) => e.family === 'weaponRider');
const trident = { type: 'strike', slug: 'trident', label: 'Trident' };

describe('Breach the Pit / Outer Rifts / Abyss are offered only after a non-cantrip cast', () => {
  for (const actor of ['Gredress Tilnanos', 'Demonologist', 'Orcish Demonologist']) {
    describe(actor, () => {
      const make = (o) => { const item = realItem(actor); return { item, w: world([item], o) }; };
      it('is offered as a free action after a non-cantrip cast, even with no actions left', async () => {
        const { item, w } = make({ current: [castEvent()] });
        const out = await offered(w, 0);
        expect(out).toEqual([expect.objectContaining({ family: 'weaponRider', name: item.name, cost: 0, itemId: item.id, tier: 2, affectedIds: ['c1'] })]);
        expect(out[0].summary).toMatch(/2d6/);
        expect(out[0].summary).toMatch(/d20/);
      });
      it.each([
        ['a cantrip', [castEvent({ cantrip: true, rank: 1 })]],
        ['a Strike', [strikeEvent()]],
        ['no action yet', []],
        ['a cast two actions back', [castEvent(), moveEvent()]],
        ['a cast with no readable rank', [castEvent({ rank: undefined, cantrip: undefined })]],
      ])('is not offered after %s', async (_n, current) => {
        expect(await offered(make({ current }).w)).toEqual([]);
      });
      it('a cast on the previous turn does not count', async () => {
        expect(await offered(make({ current: [], previous: [castEvent()] }).w)).toEqual([]);
      });
      it('is offered again after a second cast, once the first effect is gone', async () => {
        const { w } = make({ current: [castEvent(), abilityEvent('x'), castEvent({ name: 'Heal' })] });
        expect(await offered(w)).toHaveLength(1);
      });
      it('is not offered while its own effect is still on the creature', async () => {
        const item = realItem(actor);
        const entry = TABLE.find((e) => e.name === item.name);
        const w = world([item], { current: [castEvent()], effects: [{ id: 'e0', flags: { [MODULE]: { weaponRider: { entryKey: entry.key } } } }] });
        expect(await offered(w)).toEqual([]);
      });
    });
  }
  it('a changed description is not offered and does not fall through', async () => {
    const item = realItem('Gredress Tilnanos');
    item.system.description = { value: item.system.description.value.replace('last action', 'first action') };
    expect(await offered(world([item], { current: [castEvent()] }))).toEqual([]);
  });
  it('an unloaded table offers nothing', async () => {
    setRiderTable([]);
    expect(await offered(world([realItem('Gredress Tilnanos')], { current: [castEvent()] }))).toEqual([]);
  });
});

describe('Brimstone Blessing needs a trident Strike', () => {
  it('is offered after a cast with a trident Strike', async () => {
    const w = world([realItem('Chelaxian Devilcaster')], { current: [castEvent()], strikes: [trident] });
    expect(await offered(w)).toEqual([expect.objectContaining({ name: 'Brimstone Blessing', cost: 0 })]);
  });
  it('is not offered without one', async () => {
    const w = world([realItem('Chelaxian Devilcaster')], { current: [castEvent()], strikes: [{ type: 'strike', slug: 'dagger' }] });
    expect(await offered(w)).toEqual([]);
  });
});

describe('Demon-Touched Weapon is one action, once per turn', () => {
  it('is offered after a cast, as a 1-action entry with its frequency label', async () => {
    const out = await offered(world([realItem('Shenga Heartrender')], { current: [castEvent()] }));
    expect(out).toEqual([expect.objectContaining({ name: 'Demon-Touched Weapon', cost: 1, frequencyLabel: '1/turn' })]);
  });
  it('is not offered with no action left', async () => {
    expect(await offered(world([realItem('Shenga Heartrender')], { current: [castEvent()] }), 0)).toEqual([]);
  });
  it('is not offered a second time in a turn (the log has it, then another cast)', async () => {
    const w = world([realItem('Shenga Heartrender')], { current: [abilityEvent('Demon-Touched Weapon'), castEvent()] });
    expect(await offered(w)).toEqual([]);
  });
  it('is not offered with the item frequency spent', async () => {
    const item = realItem('Shenga Heartrender');
    item.system.frequency = { max: 1, per: 'turn', value: 0 };
    expect(await offered(world([item], { current: [castEvent()] }))).toEqual([]);
  });
});

const rider = (item) => ({ type: 'npcSelf', family: 'weaponRider', itemId: item.id, targetId: null });

describe('executing a rider', () => {
  it('Breach rolls the seeded d20, creates one 2d6 DamageDice effect of that type and says so in chat', async () => {
    const item = realItem('Gredress Tilnanos');
    const w = world([item], { current: [castEvent()] });
    const result = await executeNpcSelfCandidate(w.combat, w.npc, rider(item));
    const entry = TABLE.find((e) => e.name === 'Breach the Pit');
    const { roll, type } = rollBreachType(entry, { combatId: 'combat1', round: 2, combatantId: 'c1' });
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules).toEqual([{ key: 'DamageDice', selector: 'strike-damage', diceNumber: 2, dieSize: 'd6', damageType: type }]);
    expect(source.system.duration).toMatchObject({ expiry: 'turn-end', unit: 'rounds', value: 0 });
    expect(source.flags[MODULE]).toMatchObject({ agentSelfEffect: true, weaponRider: { entryKey: entry.key, roll, type } });
    expect(source.system.context.origin.item).toBe(item.uuid);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).join('\n')).toMatch(new RegExp(`${roll}.*${type}|${type}.*${roll}`));
  });
  it('rolling twice in the same turn gives the same type', async () => {
    const a = world([realItem('Demonologist')], { current: [castEvent()] });
    const b = world([realItem('Demonologist')], { current: [castEvent()] });
    await executeNpcSelfCandidate(a.combat, a.npc, rider(a.actor.items[0]));
    await executeNpcSelfCandidate(b.combat, b.npc, rider(b.actor.items[0]));
    expect(a.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.rules).toEqual(b.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.rules);
  });
  it('Brimstone Blessing applies the compendium effect, carrying its own rules', async () => {
    const item = realItem('Chelaxian Devilcaster');
    const w = world([item], { current: [castEvent()], strikes: [trident] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, rider(item))).toMatchObject({ performed: true });
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.bestiary-effects.Item.Hmj1N4JkqQHIxb7i');
    const [source] = w.actor.createEmbeddedDocuments.mock.calls[0][1];
    expect(source.name).toBe('Effect: Brimstone Blessing');
    expect(source.system.rules).toHaveLength(3);
    expect(source.flags[MODULE].weaponRider.entryKey).toBe('weapon-rider|brimstone-blessing');
  });
  it("Demon-Touched Weapon: 1d6 bleed for Shenga; the Captain's copy also has the +2 bleed modifier", async () => {
    const shenga = realItem('Shenga Heartrender');
    const a = world([shenga], { current: [castEvent()] });
    await executeNpcSelfCandidate(a.combat, a.npc, rider(shenga));
    const ordinary = a.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(ordinary.system.rules).toEqual([expect.objectContaining({ key: 'DamageDice', damageType: 'bleed', diceNumber: 1 })]);
    const captain = realItem('Captain Shenga Heartrender');
    const b = world([captain], { current: [castEvent()] });
    await executeNpcSelfCandidate(b.combat, b.npc, rider(captain));
    const rules = b.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.rules;
    expect(rules).toHaveLength(2);
    expect(rules[1]).toEqual({ key: 'FlatModifier', selector: 'melee-strike-damage', value: 2, damageType: 'bleed', label: 'Demon-Touched Weapon' });
    // the compendium effect itself is not changed: a fresh load still has one rule
    expect((await globalThis.fromUuid('Compendium.pf2e.bestiary-effects.Item.3PiE6Wka0ylO5V1x')).toObject().system.rules).toHaveLength(1);
  });
  it('a stale history aborts with nothing created or spent', async () => {
    const item = realItem('Shenga Heartrender');
    item.system.frequency = { max: 1, per: 'turn', value: 1 };
    const w = world([item], { current: [strikeEvent()] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, rider(item))).toMatchObject({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
  });
  it('spends a frequency use when the item has one', async () => {
    const item = realItem('Shenga Heartrender');
    item.system.frequency = { max: 1, per: 'turn', value: 1 };
    const w = world([item], { current: [castEvent()] });
    await executeNpcSelfCandidate(w.combat, w.npc, rider(item));
    expect(item.system.frequency.value).toBe(0);
  });
  it('an effect that cannot be loaded aborts with nothing spent', async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const item = realItem('Chelaxian Devilcaster');
    const w = world([item], { current: [castEvent()], strikes: [trident] });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, rider(item))).toMatchObject({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Divine Weapon (an ownSpellCast free ability)', () => {
  const options = (w, ctx = { divineSlot: true }) => collectOwnEventOptions(w.combat, w.npc, 'ownSpellCast', ctx);
  const cleric = (o) => { const item = realItem('Chelaxian Cleric'); item.system.frequency = { max: 1, per: 'turn', value: 1 }; return { item, w: world([item], o) }; };

  it('is a free option after a divine-slot cast on its own turn', () => {
    const { w } = cleric();
    const out = options(w);
    expect(out).toHaveLength(1);
    expect(out[0].def).toMatchObject({ id: 'divine-weapon', kind: 'divineWeapon', free: true });
    expect(out[0].ctx.entry.key).toBe('weapon-rider|divine-weapon-chelaxian-cleric');
  });
  it.each([
    ['an arcane, innate or cantrip cast (no divine slot)', { divineSlot: false }],
    ['a cast with the flag missing', {}],
  ])('does not fire for %s', (_n, ctx) => {
    expect(options(cleric().w, ctx)).toEqual([]);
  });
  it('does not fire for a spell cast off its own turn', () => {
    expect(options(cleric({ ownTurn: false }).w)).toEqual([]);
  });
  it('does not fire a second time in a turn (frequency spent, or the effect still on it)', () => {
    const item = realItem('Chelaxian Cleric');
    item.system.frequency = { max: 1, per: 'turn', value: 0 };
    expect(options(world([item])) ).toEqual([]);
    const { item: fresh } = cleric();
    const entryKey = 'weapon-rider|divine-weapon-chelaxian-cleric';
    const w = world([fresh], { effects: [{ id: 'e0', flags: { [MODULE]: { weaponRider: { entryKey } } } }] });
    expect(options(w)).toEqual([]);
  });
  it('a changed description disables it', () => {
    const { item, w } = cleric();
    item.system.description = { value: `${item.system.description.value} changed` };
    expect(options(w)).toEqual([]);
  });
  it('executing it applies the compendium effect, posts the card and spends the use, with no reaction spent', async () => {
    const { item, w } = cleric();
    const [chosen] = options(w);
    const result = await executeOwnEventReaction(w.combat, chosen);
    expect(result).toMatchObject({ performed: true });
    const [source] = w.actor.createEmbeddedDocuments.mock.calls[0][1];
    expect(source.name).toBe('Effect: Divine Weapon (Chelaxian Cleric)');
    expect(source.system.rules.map((r) => r.key)).toEqual(['DamageDice', 'DamageAlteration', 'AdjustStrike']);
    expect(source.flags[MODULE].weaponRider.entryKey).toBe('weapon-rider|divine-weapon-chelaxian-cleric');
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(item.system.frequency.value).toBe(0);
    expect(w.actor.flags[MODULE]?.reactionUsed).toBeUndefined();
  });
  it('is not a self action: the cleric is offered no weaponRider entry', async () => {
    const { w } = cleric({ current: [castEvent()] });
    expect(await offered(w)).toEqual([]);
  });
});

describe('the cast event reads the spell (castSpellOf)', () => {
  const actorWith = (spell) => ({ spellcasting: { contents: [{ id: 'e1', spells: { contents: [spell] } }] } });
  const cast = { type: 'cast', entryId: 'e1', spellId: 's1' };
  it('reads rank and cantrip from the spell', () => {
    expect(castSpellOf(actorWith({ id: 's1', rank: 3, system: { traits: { value: [] } } }), cast)).toEqual({ rank: 3, cantrip: false });
    expect(castSpellOf(actorWith({ id: 's1', rank: 1, isCantrip: true, system: {} }), cast)).toEqual({ rank: 1, cantrip: true });
    expect(castSpellOf(actorWith({ id: 's1', system: { level: { value: 2 }, traits: { value: ['cantrip'] } } }), cast)).toEqual({ rank: 2, cantrip: true });
  });
  it('is null for a non-cast, a missing spell or an unreadable rank', () => {
    expect(castSpellOf(actorWith({ id: 's1', rank: 3 }), { type: 'strike' })).toBeNull();
    expect(castSpellOf(actorWith({ id: 'other', rank: 3 }), cast)).toBeNull();
    expect(castSpellOf(actorWith({ id: 's1', system: {} }), cast)).toBeNull();
    expect(castSpellOf({}, cast)).toBeNull();
  });
});

describe('the ownSpellCast emitter tells Divine Weapon whether a divine slot was used', () => {
  let seen;
  beforeEach(() => {
    seen = [];
    globalThis.game.settings = { get: () => 0 };
    globalThis.foundry.utils.escapeHTML = (t) => t;
    setOwnEventDeps({ execute: async (_c, chosen) => { seen.push(chosen.ctx.divineSlot); return {}; } });
  });
  afterEach(() => { setOwnEventDeps(null); });

  async function castBy(entryData) {
    const a = makeCombatant({ id: 'cleric', gx: 1, gy: 1, disposition: -1 });
    const t = makeCombatant({ id: 'victim', gx: 3, gy: 1, disposition: 1 });
    const item = realItem('Chelaxian Cleric');
    a.actor.items = [item];
    a.actor.itemTypes = { action: [item], effect: [] };
    t.actor.saves = { reflex: { roll: async () => globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: 'failure' } } } }) } };
    const spell = { id: 'spell1', rank: 3, system: { damage: {}, traits: { value: [] } }, rollDamage: async () => ({ total: 4, instances: [{ type: 'fire' }], alter: async () => ({ total: 4, instances: [{ type: 'fire' }] }) }) };
    a.actor.spellcasting = { contents: [{ id: 'entry1', statistic: { dc: { value: 30 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] }, system: entryData }] };
    const combat = makeCombat(a, [t], { picks: {} });
    for (const c of [a, t]) c.parent = c.combat = combat;
    combat.combatant = a;
    await castSpellAndApplySave(a, t, 'spell1', 'entry1', 'reflex');
  }
  it('a divine prepared cast is a divine-slot cast', async () => {
    await castBy({ tradition: { value: 'divine' }, prepared: { value: 'prepared' } });
    expect(seen).toEqual([true]);
  });
  it('an arcane cast is not (Divine Weapon is not offered)', async () => {
    await castBy({ tradition: { value: 'arcane' }, prepared: { value: 'prepared' } });
    expect(seen).toEqual([]);
  });
  it('an innate divine cast is not', async () => {
    await castBy({ tradition: { value: 'divine' }, prepared: { value: 'innate' } });
    expect(seen).toEqual([]);
  });
});
