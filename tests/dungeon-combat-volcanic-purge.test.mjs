import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  computeNpcSelfEntries, executeNpcSelfCandidate, consumeVolcanicPurge, dropVolcanicPurge, handlePersistentFireEnded, endProseTogglesAtCombatEnd,
} from '../scripts/dungeon-combat.mjs';
import { validateRiderTable, setRiderTable } from '../scripts/npc-spell-weapon-riders.mjs';
import { getAbilityMemory } from '../scripts/ability-memory.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1700 Task 4: Volcanic Purge (Veshumirix, the Magma Dragons): offered only with the named breath ready and a
// target; sets a pending entry the next breath consumes (persistent fire plus the speed-penalty effect on each
// creature that fails its save); any other action clears it.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-spell-weapon-riders-slice.json');
const TABLE = validateRiderTable(load('data/npc-spell-weapon-riders.json')).entries;
const MODULE = 'pf2e-dungeon-crawl';
const KEY = 'volcanic-purge';

let nextId = 0;
const itemFrom = (data, extra = {}) => {
  const id = `item${nextId++}`;
  return {
    ...structuredClone(data), id, uuid: `Actor.c1.Item.${id}`, slug: null, type: 'action', ...extra,
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
};
const purgeItem = (actor) => itemFrom(SLICE.entries.find((e) => e.actors.includes(actor)).item);
const breathItem = (actor) => itemFrom(SLICE.breaths.find((b) => b.actor === actor).item);

let templateContains;
let applied;
beforeEach(() => {
  installGlobals();
  nextId = 0;
  setRiderTable(TABLE);
  templateContains = () => true;
  globalThis.game.users = { activeGM: { isSelf: true } };
  applied = [];
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: (x, y) => templateContains(x, y) } }) } };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 14; return this; }
  }];
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const id = uuid.split('.').at(-1);
    const eff = SLICE.effects.find((e) => e._id === id);
    return { slug: `effect-${id}`, name: eff?.name ?? 'Effect', toObject: () => ({ _id: id, name: eff?.name ?? 'Effect', type: 'effect', system: { rules: structuredClone(eff?.system.rules ?? []), duration: structuredClone(eff?.system.duration ?? {}) }, flags: {} }) };
  });
});
afterEach(() => { setRiderTable(null); });

function foeActor(id) {
  const actor = {
    id, uuid: `Actor.${id}`, type: 'npc', flags: {}, items: [], conditions: [], itemTypes: { effect: [] },
    system: { attributes: { hp: { value: 50, max: 50 } }, traits: { value: [] } },
    applyDamage: vi.fn(async ({ damage, outcome }) => { applied.push({ id, formula: damage.formula, outcome }); }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { actor.itemTypes.effect.push(...docs.map((d) => ({ ...d, id: `fx${id}`, flags: d.flags }))); return docs; }),
  };
  return actor;
}

/** A dragon world: `purge` and `breath` actor names pick the real items; foes at `squares`. */
function world({ purge = 'Veshumirix', breath = purge, withBreath = true, foes = [3], remaining = 3, recharge = null, pending = null, extraItems = [] } = {}) {
  const items = [purgeItem(purge), ...(withBreath ? [breathItem(breath)] : []), ...extraItems];
  const flags = {
    agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: remaining, lastAction: null },
    creatureEvents: { c1: { current: [], previous: [], heldHpAtTurnEnd: {} } },
    ...(recharge ? { abilityRecharge: { c1: recharge } } : {}),
    ...(pending ? { abilityMemory: { c1: { [KEY]: pending } } } : {}),
  };
  const actor = {
    id: 'a1', uuid: 'Actor.a1', type: 'npc', flags: {}, items, conditions: [], itemTypes: { action: items, effect: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] }, actions: [] },
    createEmbeddedDocuments: vi.fn(async () => []),
  };
  actor.items.get = (id) => items.find((i) => i.id === id);
  const npc = { id: 'c1', name: 'Dragon', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Token.t1' } };
  const foeList = foes.map((sq, i) => ({ id: `f${i + 1}`, name: `Foe${i + 1}`, isDefeated: false, actor: foeActor(`f${i + 1}`), token: { x: sq * 100, y: 0, width: 1, height: 1, disposition: 1, uuid: `Token.f${i + 1}` } }));
  const scene = { id: 'scene1', grid: { size: 100, distance: 5 }, createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `tpl${i}` }))), deleteEmbeddedDocuments: vi.fn(async () => {}) };
  globalThis.game.scenes = { viewed: { id: 'scene1' } };
  const combat = {
    id: 'combat1', round: 2, turn: 0, scene, combatants: [npc, ...foeList],
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, items, flags, foes: foeList, scene };
}
const offered = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.npc, remaining)).filter((e) => e.family === 'weaponRider');
const purgeCandidate = (w) => ({ type: 'npcSelf', family: 'weaponRider', itemId: w.items[0].id, targetId: null });

describe('Volcanic Purge is offered only with its breath ready, a target and the actions', () => {
  it('is offered as a 1-action entry naming the breath', async () => {
    const w = world();
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ family: 'weaponRider', name: 'Volcanic Purge', cost: 1, itemId: w.items[0].id })]);
    expect(out[0].summary).toMatch(/Breath Weapon/);
  });
  it('is not offered with the breath on recharge', async () => {
    expect(await offered(world({ recharge: { 'breath-weapon': { availableAtRound: 5 } } }))).toEqual([]);
  });
  it('is offered again once the recharge has run out', async () => {
    expect(await offered(world({ recharge: { 'breath-weapon': { availableAtRound: 2 } } }))).toHaveLength(1);
  });
  it('is not offered with no target in the breath', async () => {
    templateContains = () => false;
    expect(await offered(world())).toEqual([]);
    expect(await offered(world({ foes: [] }))).toEqual([]);
  });
  it('is not offered without the actions for both (1 + the breath cost of 2)', async () => {
    expect(await offered(world({ remaining: 2 }), 2)).toEqual([]);
    expect(await offered(world(), 3)).toHaveLength(1);
  });
  it('is not offered for a creature with no breath of that name', async () => {
    expect(await offered(world({ withBreath: false }))).toEqual([]);
  });
  it('is not offered while a purge is already pending', async () => {
    expect(await offered(world({ pending: 'breath-weapon' }))).toEqual([]);
  });
  it('a changed description is not offered', async () => {
    const w = world();
    w.items[0].system.description = { value: w.items[0].system.description.value.replace('4d6', '5d6') };
    expect(await offered(w)).toEqual([]);
  });
  it.each([
    ['Magma Dragon (Adult)', 'Magma Dragon (Adult, Spellcaster)'],
    ['Magma Dragon (Ancient)', 'Magma Dragon (Ancient, Spellcaster)'],
    ['Magma Archdragon', 'Magma Archdragon (Spellcaster)'],
  ])('%s: Pyroclastic Breath is a breath candidate now (#2096), so Volcanic Purge is offered naming it', async (purge, breath) => {
    const w = world({ purge, breath });
    expect(w.items[1].system.description.value).toContain('Pyroclastic Breath');
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ family: 'weaponRider', name: 'Volcanic Purge', cost: 1, itemId: w.items[0].id })]);
    expect(out[0].summary).toMatch(/Pyroclastic Breath/);
  });
  it('a Magma Dragon with no target in the cone is not offered the purge', async () => {
    templateContains = () => false;
    expect(await offered(world({ purge: 'Magma Dragon (Adult)', breath: 'Magma Dragon (Adult, Spellcaster)' }))).toEqual([]);
  });
});

describe('using Volcanic Purge sets the pending entry', () => {
  it('stores the breath slug, posts the card and reports performed', async () => {
    const w = world();
    const result = await executeNpcSelfCandidate(w.combat, w.npc, purgeCandidate(w));
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBe('breath-weapon');
    expect(w.items[0].toMessage).toHaveBeenCalledTimes(1);
  });
  it('a stale offer (the breath now on recharge) sets nothing', async () => {
    const w = world({ recharge: { 'breath-weapon': { availableAtRound: 5 } } });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, purgeCandidate(w))).toMatchObject({ performed: false });
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBeNull();
    expect(w.items[0].toMessage).not.toHaveBeenCalled();
  });
});

describe('the next breath consumes the pending purge', () => {
  const outcomes = [
    { targetId: 'f1', outcome: 'failure' }, { targetId: 'f2', outcome: 'criticalFailure' },
    { targetId: 'f3', outcome: 'success' }, { targetId: 'f4', outcome: 'criticalSuccess' },
  ];
  const run = (w, breathSlug = 'breath-weapon', outs = outcomes) => consumeVolcanicPurge(w.combat, w.npc, breathSlug, outs, w.foes);

  it('persistent fire and the effect go to the creatures that fail, and only to them', async () => {
    const w = world({ pending: 'breath-weapon', foes: [3, 3, 3, 3] });
    const { applied: ids } = await run(w);
    expect(ids).toEqual(['f1', 'f2']);
    expect(applied.map((a) => [a.id, a.formula])).toEqual([['f1', '4d6[persistent,fire]'], ['f2', '4d6[persistent,fire]']]);
    for (const f of w.foes.slice(0, 2)) {
      const [, [source]] = f.actor.createEmbeddedDocuments.mock.calls[0];
      expect(source.name).toBe('Effect: Volcanic Purge');
      expect(source.flags[MODULE]).toMatchObject({ volcanicPurge: true });
      expect(source.system.rules[0]).toMatchObject({ key: 'FlatModifier', selector: 'all-speeds', value: -10 });
    }
    for (const f of w.foes.slice(2)) {
      expect(f.actor.applyDamage).not.toHaveBeenCalled();
      expect(f.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it('the dragons carry their own dice (5d6 Ancient, 6d6 Archdragon)', async () => {
    for (const [purge, dice] of [['Magma Dragon (Ancient)', '5d6'], ['Magma Archdragon', '6d6']]) {
      applied.length = 0;
      const w = world({ purge, breath: 'Magma Dragon (Adult, Spellcaster)', pending: 'pyroclastic-breath', foes: [3] });
      await run(w, 'pyroclastic-breath', [{ targetId: 'f1', outcome: 'failure' }]);
      expect(applied.map((a) => a.formula)).toEqual([`${dice}[persistent,fire]`]);
    }
  });
  it('clears the pending entry once consumed', async () => {
    const w = world({ pending: 'breath-weapon', foes: [3] });
    await run(w, 'breath-weapon', [{ targetId: 'f1', outcome: 'success' }]);
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBeNull();
  });
  it('a breath of a different slug does not consume it, and applies nothing', async () => {
    const w = world({ pending: 'breath-weapon', foes: [3] });
    expect((await run(w, 'frost-breath', [{ targetId: 'f1', outcome: 'failure' }])).applied).toEqual([]);
    expect(applied).toEqual([]);
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBe('breath-weapon');
  });
  it('nothing pending applies nothing', async () => {
    const w = world({ foes: [3] });
    expect((await run(w, 'breath-weapon', [{ targetId: 'f1', outcome: 'failure' }])).applied).toEqual([]);
    expect(applied).toEqual([]);
  });
  it('a target that already has the purge effect does not get a second one (the fire is still applied)', async () => {
    const w = world({ pending: 'breath-weapon', foes: [3] });
    w.foes[0].actor.itemTypes.effect.push({ id: 'old', flags: { [MODULE]: { volcanicPurge: true } } });
    await run(w, 'breath-weapon', [{ targetId: 'f1', outcome: 'failure' }]);
    expect(w.foes[0].actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(applied).toHaveLength(1);
  });
  it('a failing damage application reports nothing applied for that target and does not throw', async () => {
    const w = world({ pending: 'breath-weapon', foes: [3] });
    w.foes[0].actor.applyDamage = vi.fn(async () => { throw new Error('boom'); });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(w, 'breath-weapon', [{ targetId: 'f1', outcome: 'failure' }])).applied).toEqual([]);
    spy.mockRestore();
  });
});

describe('any other action clears the pending purge', () => {
  const clear = (w, candidate) => dropVolcanicPurge(w.combat, w.npc, candidate);
  it.each([
    ['a Strike', { type: 'strike', actionSlug: 'jaws' }],
    ['a Stride', { type: 'stride' }],
    ['another ability', { type: 'npcSelf', family: 'selfHeal', itemId: 'other' }],
    ['a breath of another name', { type: 'breathWeapon', itemId: 'nope' }],
  ])('%s clears it', async (_n, candidate) => {
    const w = world({ pending: 'breath-weapon' });
    await clear(w, candidate);
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBeNull();
  });
  it('the Purge itself keeps it (it was just set)', async () => {
    const w = world({ pending: 'breath-weapon' });
    await clear(w, purgeCandidate(w));
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBe('breath-weapon');
  });
  it('using the Purge a second time leaves one pending entry for the same breath', async () => {
    const w = world();
    await executeNpcSelfCandidate(w.combat, w.npc, purgeCandidate(w)); // a second offer is blocked, so force the executor
    await dropVolcanicPurge(w.combat, w.npc, purgeCandidate(w));
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBe('breath-weapon');
  });
  it('does nothing when nothing is pending', async () => {
    const w = world();
    await clear(w, { type: 'stride' });
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
  it('combat end clears the pending entry', async () => {
    const w = world({ pending: 'breath-weapon' });
    globalThis.game.combats = { ...globalThis.game.combats, has: () => true }; // #4271: this combat is still listed (the flag memories are cleared only on a live combat; a deleted one is gone with them)
    await endProseTogglesAtCombatEnd(w.combat);
    expect(getAbilityMemory(w.combat, 'c1', KEY)).toBeNull();
  });
});

describe('the persistent fire ending removes the module effect', () => {
  const effect = (flagged = true) => ({ id: flagged ? 'fx1' : 'fx2', flags: flagged ? { [MODULE]: { volcanicPurge: true } } : {} });
  const actorWith = (effects) => ({ itemTypes: { effect: effects }, deleteEmbeddedDocuments: vi.fn(async () => {}) });
  const condition = (actor, damageType = 'fire', slug = 'persistent-damage') => ({ type: 'condition', slug, system: { persistent: { damageType } }, parent: actor });

  it('deleting a fire persistent-damage condition removes the flagged effect only', async () => {
    const actor = actorWith([effect(true), effect(false)]);
    await handlePersistentFireEnded(condition(actor));
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith('Item', ['fx1']);
  });
  it('another damage type, another condition or no flagged effect does nothing', async () => {
    const actor = actorWith([effect(true)]);
    await handlePersistentFireEnded(condition(actor, 'bleed'));
    await handlePersistentFireEnded(condition(actor, 'fire', 'frightened'));
    await handlePersistentFireEnded(condition(actorWith([effect(false)])));
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('a client that is not the active GM leaves it alone', async () => {
    globalThis.game.users = { activeGM: { isSelf: false } };
    const actor = actorWith([effect(true)]);
    await handlePersistentFireEnded(condition(actor));
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('an item with no actor is ignored', async () => {
    await expect(handlePersistentFireEnded({ type: 'condition', slug: 'persistent-damage', system: { persistent: { damageType: 'fire' } }, parent: null })).resolves.toBeUndefined();
  });
});

describe('the action funnel (applyAgentDecision) wires the purge in', async () => {
  const { applyAgentDecision, getPendingAgentTurn } = await import('../scripts/dungeon-combat.mjs');
  const { setAbilityMemory } = await import('../scripts/ability-memory.mjs');
  const { makeCombatant, makeCombat, makeStrike, makeWeapon } = await import('./helpers/feat-execution-fixture.mjs');

  function scene({ strikes = [], items = [], foe }) {
    const mover = makeCombatant({ id: 'npc', gx: 0, gy: 1, disposition: -1, action: items, actions: strikes });
    mover.actor.items = items;
    mover.actor.items.get = (id) => items.find((i) => i.id === id);
    const combat = makeCombat(mover, [foe], { picks: [], actionsRemaining: 3 });
    combat.turns = [mover, foe];
    combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `tpl${i}` })));
    combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
    globalThis.game.scenes = { viewed: { id: 's' } };
    globalThis.game.settings = { get: () => 0 };
    return { mover, combat };
  }

  it('a Strike after the purge spends it', async () => {
    const claw = makeStrike(makeWeapon({ id: 'w1', slug: 'claw' }));
    claw.variants[0].roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: 'failure' } } }, rolls: [{ total: 5, dice: [{ faces: 20, results: [{ result: 3, active: true }] }] }] });
    });
    const foe = makeCombatant({ id: 'foe', gx: 1, gy: 1, disposition: 1, type: 'character' });
    const { combat } = scene({ strikes: [claw], foe });
    await setAbilityMemory(combat, 'npc', KEY, 'breath-weapon');
    await applyAgentDecision(combat, 'npc', 'strike:claw:foe', 'r');
    expect(getAbilityMemory(combat, 'npc', KEY)).toBeNull();
  });

  it("the named breath, used next, burns the creatures that fail and spends the entry", async () => {
    const breath = { ...breathItem('Veshumirix'), id: 'b1' };
    const foe = makeCombatant({ id: 'foe', gx: 2, gy: 1, disposition: 1 });
    foe.actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: 'failure' } } } }); }) } };
    foe.actor.itemTypes.effect = [];
    const { mover, combat } = scene({ items: [purgeItem('Veshumirix'), breath], foe });
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 9; return this; } async alter() { return this; } }];
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
    globalThis.game.user = { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) };
    await setAbilityMemory(combat, 'npc', KEY, 'breath-weapon');
    const pending = await getPendingAgentTurn(combat);
    const candidate = pending.candidates.find((c) => c.id.startsWith('breathWeapon:'));
    expect(candidate, 'the breath must be a candidate').toBeTruthy();
    await applyAgentDecision(combat, 'npc', candidate.id, 'r');
    expect(getAbilityMemory(combat, 'npc', KEY)).toBeNull();
    const formulas = foe.actor.applyDamage.mock.calls.map((c) => c[0].damage.formula);
    expect(formulas).toContain('4d6[persistent,fire]');
    expect(foe.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(mover.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
