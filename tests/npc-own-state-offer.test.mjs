import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable, withWornMeleeFallback, oneHandedWeaponHandFree, onlyWielding } from '../scripts/npc-own-state.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, realItem, weapon, meleeStrike, shield, gear, world, installEffectDocs } from './helpers/own-state-world.mjs';

// #1686 Task 3: which own-state abilities are offered, against the real pf2e 8.7.2 items and the reviewed table.
beforeEach(() => {
  installGlobals();
  installEffectDocs();
  setOwnStateTable(TABLE);
});
afterEach(() => {
  setOwnStateTable(null);
  vi.restoreAllMocks();
});

const offered = async (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.npc, remaining);
const names = (out) => out.map((e) => e.name);

describe('Dueling Dance (Vorens)', () => {
  it('is offered with a one-handed weapon held and the other hand free', async () => {
    const item = realItem('Dueling Dance');
    const out = await offered(world({ items: [item, weapon('Rapier')] }));
    expect(out).toEqual([expect.objectContaining({ itemId: item.id, name: 'Dueling Dance', family: 'ownState', cost: 1 })]);
    expect(out[0].summary).toEqual(expect.any(String));
  });
  it('is not offered with a shield in the other hand, a two-handed grip, or nothing held', async () => {
    const item = realItem('Dueling Dance');
    expect(await offered(world({ items: [item, weapon('Rapier'), shield()] }))).toEqual([]);
    expect(await offered(world({ items: [item, weapon('Rapier', { hands: 2 })] }))).toEqual([]);
    expect(await offered(world({ items: [item] }))).toEqual([]);
  });
  it('is not offered with no action left', async () => {
    const item = realItem('Dueling Dance');
    expect(await offered(world({ items: [item, weapon('Rapier')] }), 0)).toEqual([]);
  });
  it('is offered by the worn-weapon fallback for the real Vorens sheet (a worn Rapier, handsHeld 0, plus a melee Strike)', async () => {
    const item = realItem('Dueling Dance');
    const w = world({ items: [item, weapon('Rapier', { carry: 'worn', hands: 0, traits: ['deadly-d8', 'disarm', 'finesse'] }), meleeStrike('Rapier')] });
    expect(names(await offered(w))).toEqual(['Dueling Dance']);
  });
});

describe('Aldori Parry (Jamandi Aldori)', () => {
  const sword = (over = {}) => weapon('Aldori Dueling Sword', over);
  it('is offered wielding only the Aldori dueling sword', async () => {
    const item = realItem('Aldori Parry');
    expect(names(await offered(world({ items: [item, sword()] })))).toEqual(['Aldori Parry']);
  });
  it('is not offered with another weapon or a shield also held, or a different single weapon', async () => {
    const item = realItem('Aldori Parry');
    expect(await offered(world({ items: [item, sword(), weapon('Dagger')] }))).toEqual([]);
    expect(await offered(world({ items: [item, sword(), shield()] }))).toEqual([]);
    expect(await offered(world({ items: [item, weapon('Rapier')] }))).toEqual([]);
  });
  it('is offered by the worn-weapon fallback for the real Jamandi sheet (worn sword, handsHeld 0, melee Strike, worn armor)', async () => {
    const item = realItem('Aldori Parry');
    const breastplate = { id: 'arm', type: 'armor', name: 'Breastplate', system: { equipped: { carryType: 'worn', handsHeld: 0 }, traits: { value: [] } } };
    const w = world({ items: [item, sword({ carry: 'worn', hands: 0 }), breastplate, meleeStrike('Aldori Dueling Sword')] });
    expect(names(await offered(w))).toEqual(['Aldori Parry']);
  });
});

describe('the worn-weapon fallback (#1686, removable)', () => {
  const worn = (name, extra = {}) => weapon(name, { carry: 'worn', hands: 0, ...extra });
  const via = (items) => withWornMeleeFallback(items.filter((i) => i.system.equipped.carryType === 'held'), items);
  it('treats a single worn melee weapon as one-handed held when nothing is held', () => {
    expect(oneHandedWeaponHandFree(via([worn('Rapier')]))).toBe(true);
    expect(onlyWielding(via([worn('Aldori Dueling Sword')]), 'aldori dueling sword')).toBe(true);
  });
  it('does nothing when anything is held', () => {
    expect(oneHandedWeaponHandFree(via([worn('Rapier'), shield()]))).toBe(false);
    expect(onlyWielding(via([worn('Aldori Dueling Sword'), weapon('Dagger')]), 'aldori dueling sword')).toBe(false);
  });
  it('does nothing with several worn melee weapons or a worn ranged one', () => {
    expect(oneHandedWeaponHandFree(via([worn('Rapier'), worn('Dagger')]))).toBe(false);
    expect(oneHandedWeaponHandFree(via([worn('Longbow', { range: 100 })]))).toBe(false);
    expect(oneHandedWeaponHandFree(via([]))).toBe(false);
  });
  it('is not used for wieldingTwoMelee: two worn weapons are not two held ones', async () => {
    const item = realItem('Twin Parry', 'Dmiri Yoltosha');
    expect(await offered(world({ items: [item, worn('Shortsword'), worn('Dagger')] }))).toEqual([]);
  });
});

describe('Twin Parry', () => {
  const two = (a = {}, b = {}) => [weapon('Shortsword', a), weapon('Dagger', b)];
  it.each(['Dmiri Yoltosha', 'Ilora Nuski', 'The Prince of Wolves', 'Ameon Trask'])('%s: offered holding two one-handed melee weapons', async (who) => {
    const item = realItem('Twin Parry', who);
    expect(names(await offered(world({ items: [item, ...two()] })))).toEqual(['Twin Parry']);
  });
  it('is not offered with one weapon, a two-handed weapon, a shield plus weapon, or a ranged plus a melee weapon', async () => {
    const item = realItem('Twin Parry', 'Dmiri Yoltosha');
    expect(await offered(world({ items: [item, weapon('Shortsword')] }))).toEqual([]);
    expect(await offered(world({ items: [item, weapon('Greatsword', { hands: 2 })] }))).toEqual([]);
    expect(await offered(world({ items: [item, weapon('Shortsword'), shield()] }))).toEqual([]);
    expect(await offered(world({ items: [item, weapon('Shortsword'), weapon('Shortbow', { range: 60 })] }))).toEqual([]);
  });
});

describe('Chug (Crooked Coffin Brewer)', () => {
  it('is offered with its Flagon (worn, with a Flagon Strike)', async () => {
    const item = realItem('Chug');
    expect(names(await offered(world({ items: [item, gear('Flagon'), meleeStrike('Flagon')] })))).toEqual(['Chug']);
  });
  it('is not offered with no flagon', async () => {
    const item = realItem('Chug');
    expect(await offered(world({ items: [item, weapon('Dagger')] }))).toEqual([]);
  });
  it('is not offered while its effect is already on the creature', async () => {
    const item = realItem('Chug');
    const effects = [{ id: 'e1', slug: 'effect-zBbmuudbWY8FaOwZ', system: { context: { origin: { item: item.uuid } } } }];
    expect(await offered(world({ items: [item, gear('Flagon'), meleeStrike('Flagon')], effects }))).toEqual([]);
  });
});

describe('No Retreat (Dark Talon Kobold)', () => {
  const foe = (square) => ({ id: 'f1', square });
  it('is offered below 12 HP with an adjacent enemy', async () => {
    const item = realItem('No Retreat');
    const out = await offered(world({ items: [item], hp: 11, max: 30, foes: [foe(1)] }));
    expect(out).toEqual([expect.objectContaining({ itemId: item.id, name: 'No Retreat', family: 'ownState', frequencyLabel: expect.any(String) })]);
  });
  it('is not offered at 11 HP with no adjacent enemy, or with the enemy two squares away', async () => {
    const item = realItem('No Retreat');
    expect(await offered(world({ items: [item], hp: 11, max: 30, foes: [] }))).toEqual([]);
    expect(await offered(world({ items: [item], hp: 11, max: 30, foes: [foe(2)] }))).toEqual([]);
  });
  it('is not offered at 12 HP', async () => {
    const item = realItem('No Retreat');
    expect(await offered(world({ items: [item], hp: 12, max: 30, foes: [foe(1)] }))).toEqual([]);
  });
  it('is not offered once its daily use is spent', async () => {
    const item = realItem('No Retreat');
    item.system.frequency.value = 0;
    expect(await offered(world({ items: [item], hp: 5, max: 30, foes: [foe(1)] }))).toEqual([]);
  });
});

describe('Overtake Soul and the empty table', () => {
  it('Overtake Soul (killSave) is not offered without a Grabbed living target (tests/overtake-soul.test.mjs covers the rest)', async () => {
    const item = realItem('Overtake Soul');
    expect(await offered(world({ items: [item], foes: [{ id: 'f1', square: 1 }] }))).toEqual([]);
  });
  it('offers nothing while the table is not loaded', async () => {
    setOwnStateTable(null);
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [name, who, items] of [
      ['Dueling Dance', null, [weapon('Rapier')]],
      ['Twin Parry', 'Dmiri Yoltosha', [weapon('A'), weapon('B')]],
      ['Chug', null, [gear('Flagon'), meleeStrike('Flagon')]],
    ]) {
      expect(await offered(world({ items: [realItem(name, who), ...items] }))).toEqual([]);
    }
    delete globalThis.fetch;
  });
  it('loads the shipped table itself before offering (production starts with an empty cache)', async () => {
    setOwnStateTable(null);
    globalThis.fetch = vi.fn(async (url) => (String(url).includes('npc-own-state-abilities') ? { ok: true, json: async () => ({ version: 1, entries: TABLE }) } : { ok: false, status: 404 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = realItem('Dueling Dance');
    expect(names(await offered(world({ items: [item, weapon('Rapier')] })))).toEqual(['Dueling Dance']);
    delete globalThis.fetch;
  });
});
