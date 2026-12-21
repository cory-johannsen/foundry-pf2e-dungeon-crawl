import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  executeNpcSelfCandidate, grabSaveCandidates, consumeVolcanicPurge, handlePersistentFireEnded,
} from '../scripts/dungeon-combat.mjs';
import { validateGrabSaveTable, setGrabSaveTable } from '../scripts/npc-grab-save.mjs';
import { validateRiderTable, setRiderTable } from '../scripts/npc-spell-weapon-riders.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { validateOngoingTable, setOngoingTable } from '../scripts/npc-ongoing-effects.mjs';
import { executeOngoing, ONGOING_FAMILY } from '../scripts/npc-ongoing-execute.mjs';
import { removeCurse } from '../scripts/curse.mjs';
import { onAttacked } from '../scripts/ongoing-schedule.mjs';
import { board } from './helpers/ongoing-fixture.mjs';
import { cleanupAgentSelfEffectsPass } from '../scripts/combat-leaves-3.mjs';
import { createNpcMarkEffect, removeMarksTargeting } from '../scripts/combat-leaves.mjs';

// #3479: the foe/victim effect creators of #3445's follow-up. pf2e puts a troop on the grid as several unlinked tokens, each with its own
// synthetic actor and its own items. LIVE (ops-verifier, Oprak Firestorm Battalion): `combatant.tokens` holds ONE entry; the other segments'
// actors are only reachable as the Array `actor.otherSegments` (own excluded). An effect whose TARGET is a troop must reach every segment.
const MOD = 'pf2e-dungeon-crawl';
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));

/**
 * A segment actor in the LIVE shape: itemTypes.effect a real Array that a create pushes into (a create resolving [] means pf2e dropped it),
 * `otherSegments` set by troopOf. `troop: false` is the plain shape (no troop trait, otherSegments []).
 */
function segmentActor(id, { troop = true, immune = false, type = 'npc', extra = {} } = {}) {
  const effects = [];
  const actor = {
    id, uuid: `Scene.s.Token.${id}.Actor.${id}`, name: `Seg ${id}`, type, flags: {},
    system: { attributes: { hp: { value: 50, max: 50 } }, traits: { value: troop ? ['troop', 'humanoid'] : ['humanoid'] } },
    items: [], conditions: [],
    itemTypes: { effect: effects, action: [] },
    otherSegments: [],
    created: [],
    applyDamage: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      if (immune) return [];
      const made = sources.map((s, i) => ({ ...structuredClone(s), id: `${id}-fx${actor.created.length + i}`, parent: actor }));
      actor.created.push(...made);
      effects.push(...made);
      return made;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } }),
    ...extra,
  };
  return actor;
}

/** shape 'live': one `tokens` entry, the others only through `actor.otherSegments` (own excluded). n = 1 is the plain shape. */
function troopOf(n, opts = {}) {
  const actors = Array.from({ length: n }, (_, i) => segmentActor(`${opts.prefix ?? 'a'}${i}`, { troop: n > 1, ...opts }));
  for (const a of actors) a.otherSegments = n > 1 ? actors.filter((x) => x !== a) : [];
  const own = actors[0];
  const token = { id: `t-${own.id}`, uuid: `Scene.s.Token.t-${own.id}`, actor: own, x: 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined };
  const combatant = { id: opts.combatantId ?? 'v1', name: 'Victim', isDefeated: false, actor: own, token, tokens: [token] };
  return { combatant, actors, own };
}

beforeEach(() => { installGlobals(); });
afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------------------------------------------------------------------------
// (1) the grabbed victim's effect (Crush Chitin's -2 AC)
describe('grabbed victim effect (applyNpcGrabSave applyEffect)', () => {
  const SLICE = load('tests/fixtures/npc-grab-save-slice.json').entries;
  const TABLE = validateGrabSaveTable(load('data/npc-grab-save-abilities.json')).entries;
  let outcome;
  beforeEach(() => {
    setGrabSaveTable(TABLE);
    outcome = 'failure';
    globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; }
      async evaluate() { this.total = 10; return this; }
      async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); return r; }
      async toMessage() {}
    }];
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ type: 'effect', name: 'Effect: Crush Chitin', flags: {}, system: { rules: [], duration: { value: 1, unit: 'rounds', expiry: 'turn-start' } } }), slug: 'effect-crush-chitin', system: { rules: [] } }));
  });
  afterEach(() => { setGrabSaveTable(null); });

  let nextId = 0;
  function realItem() {
    const f = SLICE.find((e) => e.name === 'Crush Chitin' && e.actor === 'Khravgodon');
    const id = `item${nextId++}`;
    const item = structuredClone(f.item);
    return { ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...item.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
  }
  /** victim: a combatant made by troopOf whose actors get the grab state (grabbed 1) and a Fortitude roll. */
  function world(victim) {
    const item = realItem();
    const actor = {
      id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, items: [item], itemTypes: { action: [item], effect: [], melee: [], condition: [] },
      system: { attributes: { hp: { value: 20, max: 50, temp: 0 } }, traits: { value: [] } }, attributes: { resistances: [], weaknesses: [], immunities: [] },
      get conditions() { return []; }, getCondition: () => null, getRollData: () => ({}), update: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => []), saves: {},
    };
    const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
    const all = [victim.own, ...victim.own.otherSegments];
    for (const a of all) {
      Object.assign(a, {
        attributes: { resistances: [], weaknesses: [], immunities: [] }, getRollData: () => ({}), update: vi.fn(async () => {}), toggleStatusEffect: vi.fn(async () => {}),
        getCondition: (slug) => (slug === 'grabbed' ? { slug, value: 1 } : null),
        conditions: [{ slug: 'grabbed', value: 1, system: {} }],
        saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) } },
        applyDamage: vi.fn(async ({ damage }) => { a.system.attributes.hp.value -= damage.total; }),
      });
      a.system.attributes.hp.temp = 0;
    }
    const flags = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: { c1: { targets: [{ targetId: victim.combatant.id, round: 1 }] } }, abilityRecharge: {} };
    const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, { ...victim.combatant, toggleDefeated: vi.fn(async () => {}) }], getFlag: (m, k) => (m === MOD ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
    combat.turns = combat.combatants;
    return { combat, npc, item };
  }
  const run = async (w, targetId = 'v1') => {
    const live = await grabSaveCandidates(w.combat, w.npc, w.item);
    expect(live.map((l) => l.target.id), 'Crush Chitin must be offered before executing').toContain(targetId);
    return executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'grabSave', itemId: w.item.id, targetId });
  };
  const fx = (a) => a.created.filter((e) => e.name === 'Effect: Crush Chitin');

  it('a troop victim: every segment actor gets the -2 AC effect (live shape: one token, otherSegments)', async () => {
    const v = troopOf(4);
    await run(world(v));
    for (const a of v.actors) expect(fx(a), a.id).toHaveLength(1);
    expect(fx(v.own)[0].flags[MOD].agentSelfEffect).toBe(true); // the combat-end sweep takes every copy
  });
  it('plain shape: a one-actor victim gets exactly one', async () => {
    const v = troopOf(1, { type: 'character' });
    await run(world(v));
    expect(fx(v.own)).toHaveLength(1);
  });
  it('the own segment dropping it (immune, create resolves []) is reported as not applied, and no other segment gets it', async () => {
    const v = troopOf(3);
    v.own.createEmbeddedDocuments = vi.fn(async () => []);
    const r = await run(world(v));
    expect(r.performed).toBe(true); // the damage still landed
    for (const a of v.actors.slice(1)) expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(JSON.stringify(r)).toMatch(/could not be applied/);
  });
  it('a success applies no effect on any segment', async () => {
    outcome = 'success';
    const v = troopOf(3);
    await run(world(v));
    for (const a of v.actors) expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// (2) Volcanic Purge on a foe that is a troop
describe('Volcanic Purge on a troop foe (consumeVolcanicPurge, handlePersistentFireEnded)', () => {
  const SLICE = load('tests/fixtures/npc-spell-weapon-riders-slice.json');
  const TABLE = validateRiderTable(load('data/npc-spell-weapon-riders.json')).entries;
  let nextId = 0;
  beforeEach(() => {
    nextId = 0;
    setRiderTable(TABLE);
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 14; return this; } }];
    globalThis.fromUuid = vi.fn(async (uuid) => {
      const id = uuid.split('.').at(-1);
      const eff = SLICE.effects.find((e) => e._id === id);
      return { slug: `effect-${id}`, name: eff?.name ?? 'Effect', toObject: () => ({ _id: id, name: eff?.name ?? 'Effect', type: 'effect', system: { rules: structuredClone(eff?.system.rules ?? []), duration: structuredClone(eff?.system.duration ?? {}) }, flags: {} }) };
    });
  });
  afterEach(() => { setRiderTable(null); });

  function dragon(foe) {
    const f = SLICE.entries.find((e) => e.actors.includes('Veshumirix')).item;
    const id = `item${nextId++}`;
    const item = { ...structuredClone(f), id, uuid: `Actor.a1.Item.${id}`, slug: null, type: 'action', toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
    const actor = { id: 'a1', uuid: 'Actor.a1', type: 'npc', flags: {}, items: [item], conditions: [], itemTypes: { action: [item], effect: [] }, system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] }, actions: [] }, createEmbeddedDocuments: vi.fn(async () => []) };
    const npc = { id: 'c1', name: 'Dragon', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Token.t1' } };
    const flags = { abilityMemory: { c1: { 'volcanic-purge': 'breath-weapon' } } };
    const combat = { id: 'combat1', round: 2, turn: 0, scene: { id: 's', grid: { size: 100, distance: 5 } }, combatants: [npc, foe], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }), unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }) };
    combat.turns = combat.combatants;
    return { combat, npc };
  }
  const purgeOf = (a) => a.created.filter((e) => e.flags?.[MOD]?.volcanicPurge);
  const fail = [{ targetId: 'v1', outcome: 'failure' }];

  it('a troop foe that fails: persistent fire once (own actor), the -10 Speed effect on EVERY segment actor', async () => {
    const t = troopOf(4);
    const w = dragon(t.combatant);
    const r = await consumeVolcanicPurge(w.combat, w.npc, 'breath-weapon', fail, [t.combatant]);
    expect(r.applied).toEqual(['v1']);
    expect(t.own.applyDamage).toHaveBeenCalledTimes(1);
    for (const a of t.actors) expect(purgeOf(a), a.id).toHaveLength(1);
    expect(purgeOf(t.own)[0].name).toBe('Effect: Volcanic Purge');
  });
  it('plain shape: a one-actor foe gets exactly one effect', async () => {
    const t = troopOf(1);
    const w = dragon(t.combatant);
    await consumeVolcanicPurge(w.combat, w.npc, 'breath-weapon', fail, [t.combatant]);
    expect(purgeOf(t.own)).toHaveLength(1);
  });
  it('a foe that already carries the purge on its own actor gets no second one on any segment', async () => {
    const t = troopOf(3);
    t.own.itemTypes.effect.push({ id: 'old', name: 'Effect: Volcanic Purge', flags: { [MOD]: { volcanicPurge: true } } });
    const w = dragon(t.combatant);
    await consumeVolcanicPurge(w.combat, w.npc, 'breath-weapon', fail, [t.combatant]);
    for (const a of t.actors) expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('the own segment dropping the effect (immune, resolves []): the fire still counts, the foe is reported as not slowed, and no other segment gets the effect', async () => {
    const t = troopOf(3);
    t.own.createEmbeddedDocuments = vi.fn(async () => []);
    const w = dragon(t.combatant);
    const r = await consumeVolcanicPurge(w.combat, w.npc, 'breath-weapon', fail, [t.combatant]);
    expect(r.applied).toEqual(['v1']);
    expect(r.unslowed).toEqual(['v1']);
    for (const a of t.actors.slice(1)) expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('removal: the persistent fire ending on the own actor ends the purge on every segment', async () => {
    const t = troopOf(4);
    const w = dragon(t.combatant);
    await consumeVolcanicPurge(w.combat, w.npc, 'breath-weapon', fail, [t.combatant]);
    for (const a of t.actors) a.itemTypes.effect.push({ id: `${a.id}-keep`, name: 'Other', system: { context: { origin: { item: 'zzz' } } } });
    await handlePersistentFireEnded({ slug: 'persistent-damage', system: { persistent: { damageType: 'fire' } }, parent: t.own });
    for (const a of t.actors) expect(a.itemTypes.effect.map((e) => e.name), a.id).toEqual(['Other']);
  });
  it('removal, plain shape: a one-actor foe loses its purge', async () => {
    const t = troopOf(1);
    const w = dragon(t.combatant);
    await consumeVolcanicPurge(w.combat, w.npc, 'breath-weapon', fail, [t.combatant]);
    await handlePersistentFireEnded({ slug: 'persistent-damage', system: { persistent: { damageType: 'fire' } }, parent: t.own });
    expect(t.own.itemTypes.effect).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// (3) npc-ongoing-execute: the pack effect an ability grants beside its record (Wrath of Fate's roll-twice toggle)
describe('ongoing grantEffect on a troop target (Wrath of Fate)', () => {
  const ONGOING = validateOngoingTable(load('data/npc-ongoing-effects.json')).entries;
  beforeEach(() => setOngoingTable(ONGOING));
  afterEach(() => setOngoingTable(null));

  /** the board's t1 becomes a troop of n segment actors (live shape): own = the board's own t1 actor. */
  function troopTarget(b, n, { dropOwn = false } = {}) {
    const t1 = b.byId('t1');
    const own = t1.actor;
    const wire = (a, immune) => {
      a.createEmbeddedDocuments = vi.fn(async (_t, sources) => {
        if (immune) return [];
        const made = sources.map((src, i) => ({ ...structuredClone(src), id: a === own ? `granted-t1-${i}` : `${a.id}-g${i}`, name: src.name, parent: a }));
        a.itemTypes.effect = [...a.itemTypes.effect, ...made];
        return made;
      });
    };
    const others = Array.from({ length: n - 1 }, (_, i) => segmentActor(`s${i + 1}`));
    own.system.traits = { ...own.system.traits, value: ['troop'] };
    own.type = 'npc';
    wire(own, dropOwn);
    for (const o of others) { o.createEmbeddedDocuments = vi.fn(o.createEmbeddedDocuments); }
    own.otherSegments = others;
    for (const o of others) o.otherSegments = [own, ...others.filter((x) => x !== o)];
    return { own, others };
  }
  const runWrath = (b) => executeOngoing(b.combat, b.src, b.item, { type: 'npcSelf', family: ONGOING_FAMILY, itemId: b.item.id, targetId: 't1', cost: 2 }, b.core);
  const wrath = (a) => a.itemTypes.effect.filter((e) => e.name === 'Effect: Wrath of Fate');

  it('a troop target: the roll-twice toggle lands on every segment; the record lists the own actor id', async () => {
    const b = board({ ability: 'wrath', live: true, degrees: { t1: 'failure' } });
    const { own, others } = troopTarget(b, 4);
    const r = await runWrath(b);
    expect(r.performed).toBe(true);
    expect(wrath(own)).toHaveLength(1);
    for (const o of others) expect(wrath(o), o.id).toHaveLength(1);
    expect(b.effectsOn('t1').find((e) => e.flags?.[MOD]?.curse).flags[MOD].curse.grantedItemIds).toContain('granted-t1-0');
  });
  it('plain shape: a one-actor target gets exactly one', async () => {
    const b = board({ ability: 'wrath', live: false, degrees: { t1: 'failure' } });
    const { own } = troopTarget(b, 1);
    await runWrath(b);
    expect(wrath(own)).toHaveLength(1);
  });
  it('the own actor dropping it (resolves []) records no grant and no other segment gets one', async () => {
    const b = board({ ability: 'wrath', live: true, degrees: { t1: 'failure' } });
    const { own, others } = troopTarget(b, 3, { dropOwn: true });
    await runWrath(b);
    expect(wrath(own)).toHaveLength(0);
    for (const o of others) expect(o.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(b.effectsOn('t1').find((e) => e.flags?.[MOD]?.curse).flags[MOD].curse.grantedItemIds).not.toContain('granted-t1-0');
  });
  it('removal (counteract / curse lifted): the toggle and the record copies end on every segment', async () => {
    const b = board({ ability: 'wrath', live: true, degrees: { t1: 'failure' } });
    const { own, others } = troopTarget(b, 3);
    await runWrath(b);
    const record = b.effectsOn('t1').find((e) => e.flags?.[MOD]?.curse);
    // #3445 makes the record effect on every segment; the board's core only makes the own one
    for (const o of others) o.itemTypes.effect.push({ id: `${o.id}-rec`, name: record.name, system: {}, flags: structuredClone(record.flags) });
    expect(await removeCurse(record, { reason: 'test' }, {})).toBe(true);
    for (const a of [own, ...others]) expect(a.itemTypes.effect.filter((e) => e.name === 'Effect: Wrath of Fate' || e.name === record.name), a.id).toEqual([]);
  });
  it('removal by a new save / attack (endOngoing): the toggle ends on every segment', async () => {
    const b = board({ ability: 'wrath', live: true, degrees: { t1: 'failure' } });
    const { own, others } = troopTarget(b, 3);
    await runWrath(b);
    const record = b.effectsOn('t1').find((e) => e.flags?.[MOD]?.curse);
    delete record.flags[MOD].curse; // a non-curse record ends through the delete path
    for (const o of others) o.itemTypes.effect.push({ id: `${o.id}-rec`, name: record.name, system: {}, flags: structuredClone(record.flags) });
    await onAttacked(b.combat, b.byId('t1'), 'src', { post: vi.fn(), entryByKey: () => ({ attacked: { failure: 'free', criticalFailure: 'free' } }) });
    expect(own.itemTypes.effect.some((e) => e.id === record.id)).toBe(false);
    for (const a of [own, ...others]) expect(a.itemTypes.effect.filter((e) => e.name === 'Effect: Wrath of Fate' || e.name === record.name), a.id).toEqual([]);
  });
  it('combat end: a record that ends with the encounter takes the granted toggle with it on every segment', async () => {
    const t = troopOf(3);
    const grant = (a) => ({ id: `${a.id}-grant`, name: 'Effect: Wrath of Fate', system: { context: { origin: { item: 'it1' } } }, flags: {} });
    for (const a of t.actors) a.itemTypes.effect.push(grant(a));
    t.own.itemTypes.effect.push({ id: 'rec', name: 'Wrath of Fate (cursed)', system: { duration: { unit: 'rounds' } }, flags: { [MOD]: { agentSelfEffect: true, endsWithCombat: true, ongoing: { endsWithCombat: true, grantedItemIds: ['a0-grant'] } } } });
    await cleanupAgentSelfEffectsPass({ combatants: [t.combatant] });
    for (const a of t.actors) expect(a.itemTypes.effect.map((e) => e.name), a.id).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// (5) the mark effect an ability puts on a recipient, bound to a marked foe's token (createNpcMarkEffect / removeMarksTargeting)
describe('mark effect on a troop recipient (createNpcMarkEffect, removeMarksTargeting)', () => {
  const FOE_TOKEN = 'Scene.s.Token.prey';
  const markDoc = { toObject: () => ({ name: 'Effect: Prey', type: 'effect', system: { rules: [{ key: 'TokenMark', slug: 'prey' }], duration: { value: 1, unit: 'rounds', expiry: 'turn-start', sustained: false } }, flags: {} }) };
  const user = { id: 'u1', name: 'Ranger', actor: { uuid: 'Actor.ranger' }, token: { uuid: 'Scene.s.Token.ranger' } };
  const item = { name: 'Hunt Prey', uuid: 'Actor.ranger.Item.hp', system: { traits: { value: [] } }, getOriginData: () => ({ rollOptions: [] }) };
  const prey = { id: 'p1', name: 'Prey', token: { uuid: FOE_TOKEN } };
  beforeEach(() => {
    globalThis.fromUuid = vi.fn(async () => markDoc);
    globalThis.foundry = { utils: { mergeObject: (a, b) => { const out = { ...a }; for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? { ...out[k], ...v } : v; return out; } } };
  });
  const make = (recipient) => createNpcMarkEffect(user, item, recipient, prey, { effectUuid: 'Compendium.x.Item.y', markSlug: 'prey' });
  const marks = (a) => a.itemTypes.effect.filter((e) => e.flags?.[MOD]?.markTargetTokenUuid === FOE_TOKEN);

  it('a troop recipient: every segment actor carries the mark; the own actor\'s document is returned', async () => {
    const t = troopOf(4);
    const created = await make(t.combatant);
    expect(created?.id).toBe(marks(t.own)[0].id);
    for (const a of t.actors) expect(marks(a), a.id).toHaveLength(1);
  });
  it('plain shape: a one-actor recipient gets exactly one', async () => {
    const t = troopOf(1, { type: 'character' });
    expect(await make(t.combatant)).toBeTruthy();
    expect(marks(t.own)).toHaveLength(1);
  });
  it('the own actor dropping it (resolves []) gives null (not applied) and no other segment gets one', async () => {
    const t = troopOf(3);
    t.own.createEmbeddedDocuments = vi.fn(async () => []);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await make(t.combatant)).toBeNull();
    for (const a of t.actors.slice(1)) expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('removal (the marked foe defeated or left): the mark ends on every segment of a troop recipient', async () => {
    const t = troopOf(4);
    await make(t.combatant);
    for (const a of t.actors) a.itemTypes.effect.push({ id: `${a.id}-keep`, name: 'Other', flags: {} });
    await removeMarksTargeting({ combatants: [t.combatant] }, FOE_TOKEN);
    for (const a of t.actors) expect(a.itemTypes.effect.map((e) => e.name), a.id).toEqual(['Other']);
  });
});
