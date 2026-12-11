import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable } from '../scripts/npc-own-state.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, MODULE_ID, realItem, weapon, meleeStrike, shield, gear, world, installEffectDocs } from './helpers/own-state-world.mjs';

// #1686 Task 3: executing the own-state abilities.
let rollTotal;
beforeEach(() => {
  installGlobals();
  installEffectDocs();
  setOwnStateTable(TABLE);
  rollTotal = 7;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = rollTotal; return this; }
    async toMessage() {}
  };
});
afterEach(() => {
  setOwnStateTable(null);
  vi.restoreAllMocks();
});

async function run(w, item, { offerRemaining = 3 } = {}) {
  const out = await computeNpcSelfEntries(w.combat, w.npc, offerRemaining);
  const entry = out.find((e) => e.itemId === item.id);
  expect(entry, 'must be offered before executing').toBeTruthy();
  const candidate = { type: 'npcSelf', family: entry.family, itemId: item.id, targetId: entry.targetId ?? null };
  return { candidate, result: await executeNpcSelfCandidate(w.combat, w.npc, candidate) };
}
const created = (w) => w.actor.created;
const acBonus = (src) => src.system.rules.find((r) => r.selector === 'ac')?.value;

describe('Dueling Dance', () => {
  it('creates its linked +2 circumstance AC effect (1 round, to the start of the next turn), no parry flag, posts the card', async () => {
    const item = realItem('Dueling Dance');
    const w = world({ items: [item, weapon('Rapier')] });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: 'success' });
    expect(created(w)).toHaveLength(1);
    const [src] = created(w);
    expect(acBonus(src)).toBe(2);
    expect(src.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-start' });
    expect(src.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(src.flags[MODULE_ID].parry).toBeUndefined();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('refuses with nothing spent when the requirement stopped holding between offer and execution', async () => {
    const item = realItem('Dueling Dance');
    const w = world({ items: [item, weapon('Rapier')] });
    const { candidate } = await run(w, item);
    created(w).length = 0;
    w.actor.items.push(shield());
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(result.performed).toBe(false);
    expect(created(w)).toHaveLength(0);
    expect(item.toMessage).toHaveBeenCalledTimes(1); // only the first, real use
  });
});

describe('Aldori Parry', () => {
  it('creates the linked effect and sets the parry flag { entryKey, itemId } on it', async () => {
    const item = realItem('Aldori Parry');
    const w = world({ items: [item, weapon('Aldori Dueling Sword')] });
    const { result } = await run(w, item);
    expect(result.performed).toBe(true);
    const [src] = created(w);
    expect(acBonus(src)).toBe(2);
    expect(src.flags[MODULE_ID].parry).toEqual({ entryKey: 'own-state|aldori-parry-jamandi', itemId: item.id });
  });
  it('works through the worn-weapon fallback and refuses when a second item gets held', async () => {
    const item = realItem('Aldori Parry');
    const sword = weapon('Aldori Dueling Sword', { carry: 'worn', hands: 0 });
    const w = world({ items: [item, sword, meleeStrike('Aldori Dueling Sword')] });
    const { candidate, result } = await run(w, item);
    expect(result.performed).toBe(true);
    w.actor.items.push(weapon('Dagger'));
    created(w).length = 0;
    expect((await executeNpcSelfCandidate(w.combat, w.npc, candidate)).performed).toBe(false);
    expect(created(w)).toHaveLength(0);
  });
  it('a repeat use replaces the previous parry effect', async () => {
    const item = realItem('Aldori Parry');
    const w = world({ items: [item, weapon('Aldori Dueling Sword')] });
    await run(w, item);
    const first = created(w)[0].id;
    const second = await run(w, item);
    expect(second.result.performed).toBe(true);
    expect(created(w)).toHaveLength(2);
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', [first]);
    expect(w.actor.itemTypes.effect.filter((e) => e.flags?.[MODULE_ID]?.parry)).toHaveLength(1);
  });
});

describe('Twin Parry', () => {
  const pair = (a = [], b = []) => [weapon('Shortsword', { traits: a }), weapon('Dagger', { traits: b })];
  it('Dmiri: +1 without a parry weapon (plain effect eu2HidLHaGKe4MPn)', async () => {
    const item = realItem('Twin Parry', 'Dmiri Yoltosha');
    const w = world({ items: [item, ...pair()] });
    await run(w, item);
    expect(acBonus(created(w)[0])).toBe(1);
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.feat-effects.Item.eu2HidLHaGKe4MPn');
    expect(created(w)[0].flags[MODULE_ID].parry).toEqual({ entryKey: 'own-state|twin-parry-dmiri', itemId: item.id });
  });
  it('Dmiri: +2 when either weapon has the parry trait (EDpjey6SCdvIYqEc)', async () => {
    for (const [a, b] of [[['parry'], []], [[], ['parry']]]) {
      const item = realItem('Twin Parry', 'Dmiri Yoltosha');
      const w = world({ items: [item, ...pair(a, b)] });
      await run(w, item);
      expect(acBonus(created(w)[0])).toBe(2);
      expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.feat-effects.Item.EDpjey6SCdvIYqEc');
    }
  });
  it('Ilora and the Prince apply the plain +1 effect only, even with a parry weapon', async () => {
    for (const who of ['Ilora Nuski', 'The Prince of Wolves']) {
      const item = realItem('Twin Parry', who);
      const w = world({ items: [item, ...pair(['parry'], [])] });
      await run(w, item);
      expect(acBonus(created(w)[0])).toBe(1);
      expect(created(w)[0].flags[MODULE_ID].parry.itemId).toBe(item.id);
    }
  });
  it("Ameon's entry carries its own +2 circumstance AC, one round, tracked", async () => {
    const item = realItem('Twin Parry', 'Ameon Trask');
    const w = world({ items: [item, ...pair()] });
    const { result } = await run(w, item);
    expect(result.performed).toBe(true);
    const [src] = created(w);
    expect(src.system.rules).toEqual([expect.objectContaining({ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: 2 })]);
    expect(src.system.duration).toMatchObject({ unit: 'rounds', value: 1 });
    expect(src.flags[MODULE_ID].parry).toEqual({ entryKey: 'own-state|twin-parry-ameon', itemId: item.id });
    expect(src.flags[MODULE_ID].agentSelfEffect).toBe(true);
  });
  it('refuses with nothing spent when a weapon was put away between offer and execution', async () => {
    const item = realItem('Twin Parry', 'Dmiri Yoltosha');
    const w = world({ items: [item, ...pair()] });
    const { candidate } = await run(w, item);
    created(w).length = 0;
    w.actor.items.find((i) => i.name === 'Dagger').system.equipped = { carryType: 'worn', handsHeld: 0 };
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(result.performed).toBe(false);
    expect(created(w)).toHaveLength(0);
  });
});

describe('Chug', () => {
  const brewer = () => { const item = realItem('Chug'); return { item, w: world({ items: [item, gear('Flagon'), meleeStrike('Flagon')] }) }; };
  it('applies the linked effect (1 minute) and Clumsy 1 with the same one-minute expiry; the Flagon is kept', async () => {
    const { item, w } = brewer();
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(created(w)[0].system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(w.actor.condStore.get('clumsy').value).toBe(1);
    const expiry = w.flags.npcAbilityExpiry ?? [];
    expect(expiry).toHaveLength(1);
    expect(expiry[0]).toMatchObject({ targetId: 'c1', conditionSlug: 'clumsy', expiresAtWorldTime: 1000 + 60, source: 'Chug' });
    expect(expiry[0].expiry.untilRoundTurn.round).toBe(2 + 10);
    expect(w.actor.items.some((i) => i.name === 'Flagon')).toBe(true);
    expect(w.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(created(w)[0].flags[MODULE_ID].parry).toBeUndefined();
  });
  it('an existing Clumsy 1 is not raised twice and gets no expiry that would remove it early', async () => {
    const { item, w } = brewer();
    w.actor.condStore.set('clumsy', { slug: 'clumsy', value: 1, flags: {}, setFlag: vi.fn() });
    const { result } = await run(w, item);
    expect(result.performed).toBe(true);
    expect(w.actor.increaseCondition).not.toHaveBeenCalled();
    expect(w.flags.npcAbilityExpiry ?? []).toHaveLength(0);
  });
  it('refuses with nothing spent when the flagon is gone', async () => {
    const { item, w } = brewer();
    const { candidate } = await run(w, item);
    created(w).length = 0;
    w.actor.condStore.clear();
    w.actor.items.splice(w.actor.items.findIndex((i) => i.name === 'Flagon'), 1);
    w.actor.itemTypes.melee.length = 0;
    expect((await executeNpcSelfCandidate(w.combat, w.npc, candidate)).performed).toBe(false);
    expect(created(w)).toHaveLength(0);
  });
});

describe('No Retreat', () => {
  const kobold = (over = {}) => { const item = realItem('No Retreat'); return { item, w: world({ items: [item], hp: 8, max: 30, foes: [{ id: 'f1', square: 1 }], ...over }) }; };
  it('regains 2d6 (rolled formula), once per day, decremented exactly once', async () => {
    const { item, w } = kobold();
    rollTotal = 9;
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 9, attacks: 0 });
    expect(w.actor.system.attributes.hp.value).toBe(17);
    expect(item.system.frequency.value).toBe(0);
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('is not offered again, and a stale second execution is refused, once spent', async () => {
    const { item, w } = kobold();
    const { candidate } = await run(w, item);
    w.actor.system.attributes.hp.value = 5;
    expect(await computeNpcSelfEntries(w.combat, w.npc, 3)).toEqual([]);
    expect((await executeNpcSelfCandidate(w.combat, w.npc, candidate)).performed).toBe(false);
  });
  it('refuses with nothing spent when HP rose to 12 or the enemy left between offer and execution', async () => {
    const a = kobold();
    const { candidate: c1 } = await run(a.w, a.item);
    // run() already used it once; use a fresh kobold for the stale checks
    for (const mutate of [(w) => { w.actor.system.attributes.hp.value = 12; }, (w) => { w.combat.combatants.pop(); }]) {
      const { item, w } = kobold();
      const out = await computeNpcSelfEntries(w.combat, w.npc, 3);
      const candidate = { type: 'npcSelf', family: out[0].family, itemId: item.id, targetId: null };
      mutate(w);
      const result = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
      expect(result.performed).toBe(false);
      expect(item.update).not.toHaveBeenCalled();
      expect(item.system.frequency.value).toBe(1);
    }
    expect(c1.itemId).toBe(a.item.id);
  });
});

describe('Overtake Soul', () => {
  it('a killSave candidate with no Grabbed target is refused with nothing spent (tests/overtake-soul.test.mjs covers the rest)', async () => {
    const item = realItem('Overtake Soul');
    const w = world({ items: [item] });
    const result = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'ownState', itemId: item.id, targetId: null });
    expect(result.performed).toBe(false);
    expect(created(w)).toHaveLength(0);
  });
});
