import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  troopSegmentActors, actorIsDeafened, createOnEachSegment, createCopiesOnEachSegment, deleteOnEachSegment, snapshotSegmentCopies, mirrorOfTimedSelfState,
} from '../scripts/troop-segments.mjs';
import { createTimedEffectFromRules } from '../scripts/save-outcome-effects.mjs';
import { applyBestiaryEffect } from '../scripts/combat-leaves.mjs';
import { applyNpcSelfEffect, applyTeleportExtras, settleTimedSelfState, applyNpcWeaponRider, applyNpcCorpseTempHp } from '../scripts/combat-leaves-2.mjs';
import { cleanupAgentSelfEffectsPass } from '../scripts/combat-leaves-3.mjs';
import { recheckOwnStateParry } from '../scripts/combat-leaves-4.mjs';
import { allyMatchesBuffFilter } from '../scripts/combat-leaves-2.mjs';
import { handleDeafenedCreated } from '../scripts/troop-defence-hooks.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #3445: a troop is several unlinked tokens, each with its own synthetic actor and its own items. LIVE (ops-verifier, Oprak Firestorm
// Battalion): combatant.tokens has ONE entry; the other segments' actors are only reachable as the Array `actor.otherSegments`
// (pf2e.mjs ~37847, TokenDocumentPF2e#segments excludes the token itself). Every module self-effect family must reach them all.
const MOD = 'pf2e-dungeon-crawl';

function fakeActor(id, { troop = true, effects = [], immune = false } = {}) {
  const store = effects;
  const actor = {
    id, uuid: `Scene.s.Token.${id}.Actor.${id}`, name: `Troop ${id}`, type: 'npc', level: 3, flags: {},
    system: { traits: { value: troop ? ['troop', 'humanoid'] : ['humanoid'] }, attributes: { hp: { value: 20, max: 20 } } },
    itemTypes: { effect: store },
    items: { get: (i) => store.find((e) => e.id === i) ?? null, contents: store },
    otherSegments: null,
    created: [],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      if (immune) return [];
      const made = sources.map((s, i) => ({ ...s, id: `${id}-fx${actor.created.length + i}`, slug: s.slug ?? null, flags: s.flags ?? {}, parent: actor, delete: vi.fn(async () => {}), setFlag: vi.fn(async () => {}) }));
      actor.created.push(...made);
      store.push(...made);
      return made;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) { const k = store.findIndex((e) => e.id === i); if (k >= 0) store.splice(k, 1); } }),
  };
  return actor;
}

/** shape 'live': combatant.tokens ONE entry, actor.otherSegments the others (own excluded). */
function troop(n = 4, opts = {}) {
  const actors = Array.from({ length: n }, (_, i) => fakeActor(`a${i}`, opts));
  const own = actors[0];
  for (const a of actors) a.otherSegments = actors.filter((x) => x !== a); // live: each segment actor lists the OTHERS
  const token = { id: 't0', uuid: 'Scene.s.Token.t0', actor: own };
  const combatant = { id: 'c1', name: 'Troop', actor: own, token, tokens: [token], initiative: 12, getFlag: () => undefined };
  return { combatant, actors, own };
}

const effectDoc = (name = 'Effect: Test') => ({ name, slug: 'effect-test', toObject: () => ({ name, type: 'effect', system: { rules: [], duration: { value: 1, unit: 'rounds', expiry: 'turn-end', sustained: false } }, flags: {} }) });
const item = (extra = {}) => ({ id: 'it1', uuid: 'Actor.a0.Item.it1', name: 'Rally', img: 'x.svg', system: { traits: { value: [] } }, getOriginData: () => ({ rollOptions: [] }), ...extra });

beforeEach(() => {
  installGlobals();
  globalThis.game.combat = null;
});
afterEach(() => vi.restoreAllMocks());

describe('troopSegmentActors (#3445)', () => {
  it('own actor first, then otherSegments, deduplicated (own included in otherSegments, repeated tokens)', () => {
    const { combatant, actors, own } = troop(4);
    expect(troopSegmentActors(combatant).map((e) => e.actor)).toEqual(actors);
    own.otherSegments = [own, ...actors.slice(1), actors[2]];
    combatant.tokens = [combatant.token, combatant.token, { id: 't9', actor: actors[3] }];
    expect(troopSegmentActors(combatant).map((e) => e.actor)).toEqual(actors);
  });
  it('a non-troop, a null or [] otherSegments gives only the own actor', () => {
    for (const other of [null, [], undefined]) {
      const { combatant, own } = troop(3);
      own.otherSegments = other;
      expect(troopSegmentActors(combatant).map((e) => e.actor)).toEqual([own]);
    }
    const { combatant, own } = troop(3);
    own.system.traits.value = ['humanoid'];
    expect(troopSegmentActors(combatant).map((e) => e.actor)).toEqual([own]);
  });
  it('plain shape: extra troopTokens actors count too', () => {
    const { combatant, actors, own } = troop(3);
    own.otherSegments = null;
    combatant.tokens = [combatant.token, { id: 't1', actor: actors[1] }, { id: 't2', actor: actors[2] }];
    expect(troopSegmentActors(combatant).map((e) => e.actor)).toEqual(actors);
  });
});

describe('create / snapshot / delete on each segment (#3445)', () => {
  it('createCopiesOnEachSegment gives every segment its own copy; an own drop is not ok; another segment throwing is not fatal', async () => {
    const { combatant, actors } = troop(4);
    actors[2].createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    const source = { name: 'X', type: 'effect', flags: {} };
    const r = await createCopiesOnEachSegment(combatant, source);
    expect(r.ok).toBe(true);
    expect(actors[0].created[0]).toMatchObject({ name: 'X' });
    expect(actors[1].created).toHaveLength(1);
    expect(actors[3].created).toHaveLength(1);
    expect(actors[1].createEmbeddedDocuments.mock.calls[0][1][0]).not.toBe(source); // a copy
    const { combatant: c2, own } = troop(2, { immune: true });
    expect((await createCopiesOnEachSegment(c2, source)).ok).toBe(false);
    expect(own.otherSegments[0].createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('deleteOnEachSegment removes the own effect and the matching copies only; snapshot taken before a same-name replacement keeps the new one', async () => {
    const { combatant, actors } = troop(3);
    const mk = (a, name, origin = 'it1') => ({ id: `${a.id}-${name}`, name, system: { context: { origin: { item: origin } } }, _stats: {} });
    for (const a of actors) a.itemTypes.effect.push(mk(a, 'Stance A'), mk(a, 'Other', 'it2'));
    await deleteOnEachSegment(combatant, ['a0-Stance A']);
    for (const a of actors) expect(a.itemTypes.effect.map((e) => e.name)).toEqual(['Other']);
    // same-name replacement made after the snapshot survives
    for (const a of actors) a.itemTypes.effect.push(mk(a, 'Stance B'));
    const copies = snapshotSegmentCopies(combatant, ['a0-Stance B']);
    for (const a of actors) a.itemTypes.effect.push({ ...mk(a, 'Stance B'), id: `${a.id}-new` });
    await deleteOnEachSegment(combatant, ['a0-Stance B'], copies);
    for (const a of actors) expect(a.itemTypes.effect.map((e) => e.id)).toContain(`${a.id}-new`);
    for (const a of actors) expect(a.itemTypes.effect.map((e) => e.id)).not.toContain(`${a.id}-Stance B`);
  });
  it('a failed delete on another segment is logged, not thrown', async () => {
    const { combatant, actors } = troop(2);
    for (const a of actors) a.itemTypes.effect.push({ id: `${a.id}-e`, name: 'E', system: { context: { origin: { item: 'i' } } } });
    actors[1].deleteEmbeddedDocuments = vi.fn(async () => { throw new Error('nope'); });
    await expect(deleteOnEachSegment(combatant, ['a0-e'])).resolves.toBeUndefined();
  });
  it('mirrorOfTimedSelfState drops only the timedSelfState record', () => {
    const src = { flags: { [MOD]: { agentSelfEffect: true, timedSelfState: { entryKey: 'k' } } } };
    const m = mirrorOfTimedSelfState(src);
    expect(m.flags[MOD]).toEqual({ agentSelfEffect: true });
    expect(src.flags[MOD].timedSelfState).toBeTruthy();
  });
});

describe('families reach every segment (#3445)', () => {
  it('createTimedEffectFromRules (timed self-state AC, penalties on a troop target)', async () => {
    const { combatant, actors } = troop(4);
    const made = await createTimedEffectFromRules(combatant, item(), combatant, [{ key: 'FlatModifier', selector: 'ac', value: 1 }], 6);
    expect(made).toBeTruthy();
    for (const a of actors) expect(a.created, a.id).toHaveLength(1);
  });
  it('applyBestiaryEffect: every segment, and false (not success) when the own actor dropped it', async () => {
    const pack = { getIndex: async () => [{ _id: 'E1', name: 'Effect: Mangling Rend' }], getDocument: async () => ({ toObject: () => ({ _id: 'E1', name: 'Effect: Mangling Rend', type: 'effect', system: { rules: [] }, flags: {} }) }) };
    globalThis.game.packs = { get: () => pack };
    const a = troop(4);
    expect(await applyBestiaryEffect(a.combatant, item(), a.combatant, 'Effect: Mangling Rend')).toBe(true);
    for (const x of a.actors) expect(x.created, x.id).toHaveLength(1);
    const b = troop(3, { immune: true });
    expect(await applyBestiaryEffect(b.combatant, item(), b.combatant, 'Effect: Mangling Rend')).toBe(false);
  });
  it('applyNpcSelfEffect: every segment; performed false on an own drop', async () => {
    globalThis.fromUuid = vi.fn(async () => effectDoc());
    const a = troop(4);
    const r = await applyNpcSelfEffect(a.combatant, item(), { params: { effectUuid: 'Compendium.x' } });
    expect(r.performed).toBe(true);
    for (const x of a.actors) expect(x.created, x.id).toHaveLength(1);
    const b = troop(3, { immune: true });
    expect((await applyNpcSelfEffect(b.combatant, item(), { params: { effectUuid: 'Compendium.x' } })).performed).toBe(false);
  });
  it('applyNpcSelfEffect: entering a stance ends the previous stance on every segment, keeping the new copies', async () => {
    globalThis.fromUuid = vi.fn(async () => effectDoc('Stance: Same'));
    const a = troop(3);
    const stance = (x) => ({ id: `${x.id}-old`, name: 'Stance: Same', slug: 'stance-same', system: { context: { origin: { item: 'Actor.a0.Item.it1' } }, traits: { value: ['stance'] } }, flags: {}, delete: vi.fn() });
    for (const x of a.actors) x.itemTypes.effect.push(stance(x));
    const r = await applyNpcSelfEffect(a.combatant, item({ system: { traits: { value: ['stance'] } } }), { params: { effectUuid: 'Compendium.x' } });
    expect(r.performed).toBe(true);
    for (const x of a.actors) expect(x.itemTypes.effect.map((e) => e.id), x.id).toEqual([x.created[0].id]);
  });
  it('applyNpcWeaponRider: every segment; performed false on an own drop', async () => {
    globalThis.fromUuid = vi.fn(async () => effectDoc('Effect: Rider'));
    const entry = { family: 'weaponRider', effectUuid: 'Compendium.x' };
    const a = troop(3);
    expect((await applyNpcWeaponRider({ round: 1 }, a.combatant, item(), entry)).performed).toBe(true);
    for (const x of a.actors) expect(x.created, x.id).toHaveLength(1);
    const b = troop(3, { immune: true });
    expect((await applyNpcWeaponRider({ round: 1 }, b.combatant, item(), entry)).performed).toBe(false);
  });
  it('applyNpcCorpseTempHp: the effect on every segment, the earlier copy of this ability removed from every segment, performed false on an own drop', async () => {
    globalThis.fromUuid = vi.fn(async () => effectDoc('Effect: Organ'));
    const a = troop(3);
    for (const x of a.actors) x.itemTypes.effect.push({ id: `${x.id}-old`, name: 'Effect: Organ', slug: 'effect-test', system: { context: { origin: { item: 'Actor.a0.Item.it1' } } } });
    a.actors[0].update = vi.fn(async () => {});
    const r = await applyNpcCorpseTempHp(a.combatant, item(), { params: { amount: 0, effectUuid: 'Compendium.x' } });
    expect(r.performed).toBe(true);
    for (const x of a.actors) expect(x.itemTypes.effect.map((e) => e.id), x.id).toEqual([x.created[0].id]);
    const b = troop(3, { immune: true });
    expect((await applyNpcCorpseTempHp(b.combatant, item(), { params: { amount: 0, effectUuid: 'Compendium.x' } })).performed).toBe(false);
  });
  it('applyTeleportExtras: the granted effect lands on every segment', async () => {
    globalThis.fromUuid = vi.fn(async () => effectDoc('Effect: Fly'));
    const a = troop(3);
    const out = await applyTeleportExtras({ round: 2 }, a.combatant, item(), { extras: { grantEffect: true, effectUuid: 'u', entryKey: 'k' } }, {});
    expect(out.gmNote).toBeNull();
    for (const x of a.actors) expect(x.created, x.id).toHaveLength(1);
    expect(a.actors[0].created[0].flags[MOD].timedSelfState).toBeTruthy();
  });
});

describe('removal and expiry (#3445)', () => {
  it('the combat-end sweep removes the swept effects from every segment, leaves the others', async () => {
    const { combatant, actors } = troop(3);
    for (const a of actors) a.itemTypes.effect.push(
      { id: `${a.id}-u`, name: 'U', flags: { [MOD]: { agentSelfEffect: true } }, system: { duration: { unit: 'unlimited' } }, parent: a },
      { id: `${a.id}-t`, name: 'T', flags: { [MOD]: { agentSelfEffect: true } }, system: { duration: { unit: 'rounds' } }, parent: a },
    );
    await cleanupAgentSelfEffectsPass({ combatants: [combatant] });
    for (const a of actors) expect(a.itemTypes.effect.map((e) => e.id), a.id).toEqual([`${a.id}-t`]);
  });
  it('settleTimedSelfState deletes the mirrors on the other segments with the own effect', async () => {
    const { combatant, actors } = troop(3);
    const mk = (a, flags) => ({ id: `${a.id}-ts`, name: 'Form', flags, system: { context: { origin: { item: 'Actor.a0.Item.it1' } } }, parent: a, setFlag: vi.fn(async () => {}) });
    actors.forEach((a, i) => {
      const e = mk(a, i === 0 ? { [MOD]: { timedSelfState: { entryKey: 'nope' } } } : { [MOD]: {} });
      e.delete = vi.fn(async () => { a.itemTypes.effect.splice(a.itemTypes.effect.indexOf(e), 1); });
      a.itemTypes.effect.push(e);
    });
    const own = actors[0].itemTypes.effect[0];
    expect(await settleTimedSelfState(own, { reason: 'earlyEnd', combat: null })).toBe(true);
    for (const a of actors) expect(a.itemTypes.effect, a.id).toHaveLength(0);
  });
  it('recheckOwnStateParry: a parry whose requirements no longer hold ends on every segment', async () => {
    const { setOwnStateTable } = await import('../scripts/npc-own-state.mjs');
    const { TABLE } = await import('./helpers/own-state-world.mjs');
    setOwnStateTable(TABLE);
    try {
      const { combatant, actors } = troop(3);
      globalThis.ChatMessage.create = vi.fn(async () => {});
      for (const a of actors) {
        a.items = { get: () => null, contents: [], [Symbol.iterator]: function* () {} };
        a.itemTypes.weapon = [];
        a.itemTypes.effect.push({ id: `${a.id}-p`, name: 'Aldori Parry', flags: { [MOD]: { parry: { entryKey: 'own-state|aldori-parry-jamandi', itemId: 'w1' } } }, system: { context: { origin: { item: 'Actor.a0.Item.it1' } } } });
      }
      globalThis.game.combat = { combatants: { find: (f) => [combatant].find(f) } };
      expect(await recheckOwnStateParry(actors[0])).toBe('removed'); // nothing is held: the Aldori sword requirement fails
      for (const a of actors) expect(a.itemTypes.effect, a.id).toHaveLength(0);
    } finally {
      setOwnStateTable(null);
    }
  });
  it('recheckOwnStateParry: a Twin Parry that becomes a parry-trait pair is swapped on every segment', async () => {
    const { setOwnStateTable } = await import('../scripts/npc-own-state.mjs');
    const { TABLE } = await import('./helpers/own-state-world.mjs');
    setOwnStateTable(TABLE);
    try {
      const entry = TABLE.find((e) => e.effect?.kind === 'twinParry');
      const { combatant, actors } = troop(3);
      const wield = (id, traits) => ({ id, type: 'weapon', name: id, system: { range: null, equipped: { carryType: 'held', handsHeld: 1 }, traits: { value: traits } } });
      const held = [wield('w1', ['parry']), wield('w2', [])];
      held.get = (i) => held.find((x) => x.id === i) ?? null;
      for (const a of actors) {
        a.items = held;
        a.itemTypes.effect.push({ id: `${a.id}-p`, name: 'Twin Parry', sourceId: entry.effect.plainUuid, flags: { [MOD]: { parry: { entryKey: entry.key, itemId: 'w1' } } }, system: { context: { origin: { item: 'Actor.a0.Item.it1' } } } });
      }
      globalThis.fromUuid = vi.fn(async (uuid) => ({ ...effectDoc('Effect: Twin Parry (parry)'), uuid }));
      globalThis.game.combat = { combatants: { find: (f) => [combatant].find(f) } };
      globalThis.ChatMessage.create = vi.fn(async () => {});
      expect(await recheckOwnStateParry(actors[0])).toBe('upgraded');
      for (const a of actors) expect(a.itemTypes.effect.map((e) => e.name), a.id).toEqual(['Effect: Twin Parry (parry)']);
    } finally {
      setOwnStateTable(null);
    }
  });
});

describe('createOnEachSegment is shared by Close Ranks too (#3445)', () => {
  it('a source maker is called once per segment actor with that actor and token', async () => {
    const { combatant, actors } = troop(3);
    const seen = [];
    await createOnEachSegment(combatant, (a, t) => { seen.push(a.id); return { name: 'N', type: 'effect', t: t?.id ?? null }; });
    expect(seen).toEqual(actors.map((a) => a.id));
  });
});

describe('a Deafened troop segment (#3402 / #3445)', () => {
  const deafen = (a) => { a.conditions = [{ slug: 'deafened', id: `${a.id}-d` }]; };
  const plain = (a) => { a.conditions = []; };
  it('actorIsDeafened reads every segment: the condition lives on one segment actor only', () => {
    const { actors } = troop(3);
    actors.forEach(plain);
    expect(actors.map(actorIsDeafened)).toEqual([false, false, false]);
    deafen(actors[2]);
    expect(actors.map(actorIsDeafened)).toEqual([true, true, true]); // from whichever segment actor the reader holds
  });
  it('a non-troop only reads its own conditions; an unreadable one is not deafened', () => {
    const lone = fakeActor('x', { troop: false });
    lone.otherSegments = [Object.assign(fakeActor('y'), { conditions: [{ slug: 'deafened' }] })];
    lone.conditions = [];
    expect(actorIsDeafened(lone)).toBe(false);
    expect(actorIsDeafened(null)).toBe(false);
  });
  it("the Call Dancers 'notDeafened' filter excludes a troop deafened on another segment", () => {
    const { actors } = troop(3);
    actors.forEach(plain);
    expect(allyMatchesBuffFilter({ type: 'notDeafened' }, actors[0], {})).toBe(true);
    deafen(actors[1]);
    expect(allyMatchesBuffFilter({ type: 'notDeafened' }, actors[0], {})).toBe(false);
  });
  it('becoming Deafened ends the earshot effects on every segment, not only the deafened one', async () => {
    const { actors } = troop(3);
    const earshot = (a) => ({ id: `${a.id}-e`, name: 'Effect: Shout', flags: { [MOD]: { endsWhenDeafened: true } }, system: { context: { origin: { item: 'Actor.z.Item.1' } } } });
    for (const a of actors) { a.itemTypes.effect.push(earshot(a)); a.conditions = []; }
    deafen(actors[1]);
    await handleDeafenedCreated({ type: 'condition', slug: 'deafened', parent: actors[1] }, { isActiveGm: () => true });
    for (const a of actors) expect(a.itemTypes.effect, a.id).toHaveLength(0);
  });
});
