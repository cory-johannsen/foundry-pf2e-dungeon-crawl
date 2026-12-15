import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeNpcSelfEntries, executeNpcSelfCandidate, eventHistoryCandidate } from '../scripts/dungeon-combat.mjs';
import { recordCreatureEvent } from '../scripts/combat-leaves-2.mjs';
import { dealtDamageSince, predicateProblems, PREDICATE_TYPES, emptyLog, buildEvent, rollTurn } from '../scripts/creature-events.mjs';
import { validateEventTable, setEventTable, matchEventEntry } from '../scripts/npc-event-history.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { installGlobals, MODULE_ID } from './helpers/feat-execution-fixture.mjs';
import { remainingDuration, installExpirySim } from './helpers/pf2e-expiry-sim.mjs';
import { realPackItem, hashOfItem, realBullysRageEffect, HASHES, BULLYS_RAGE_EFFECT_ID, packsMissing } from './helpers/frenzy-pack-items.mjs';

// #2833: Bully's Rage. Text: "Requirements The bugbear bully has dealt damage to a creature or knocked a creature Prone since the
// start of its previous turn. Effect The bully gains a +2 status bonus to Intimidation checks and damage until the end of its turn."
// The pack Effect: Bully's Rage (a0nJK2mKHwWYzpdG) is a FlatModifier on ["intimidation", "damage"], status +2, UNLIMITED duration.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const { entries: TABLE, problems } = validateEventTable(load('data/npc-event-history-abilities.json'));
const ROW = TABLE.find((e) => e.name === "Bully's Rage");
const ABILITY = "Bully's Rage";

const hitEvent = (over = {}) => ({ round: 2, index: 0, worldTime: 990, kind: 'strike', name: 'morningstar', outcome: 'success', targetIds: ['f1'], damagedIds: ['f1'], ...over });
const missEvent = (over = {}) => hitEvent({ outcome: 'failure', damagedIds: [], ...over });

describe('dealtDamageSince', () => {
  it('is true for a damaging event in current or in previous', () => {
    expect(dealtDamageSince({ current: [hitEvent()], previous: [] })).toBe(true);
    expect(dealtDamageSince({ current: [], previous: [hitEvent()] })).toBe(true);
    expect(dealtDamageSince({ current: [missEvent()], previous: [hitEvent()] })).toBe(true);
  });
  it('is false with neither, with only misses, and for a malformed or empty log', () => {
    expect(dealtDamageSince({ current: [], previous: [] })).toBe(false);
    expect(dealtDamageSince({ current: [missEvent()], previous: [missEvent()] })).toBe(false);
    expect(dealtDamageSince(emptyLog())).toBe(false);
    for (const bad of [null, undefined, {}, 'x', 5, { current: 'x', previous: null }, { current: [null, undefined, {}, { damagedIds: 'f1' }], previous: [] }]) {
      expect(dealtDamageSince(bad), JSON.stringify(bad)).toBe(false);
    }
  });
  it('is part of the predicate vocabulary and takes no fields', () => {
    expect(PREDICATE_TYPES).toContain('dealtDamageSince');
    expect(predicateProblems({ type: 'dealtDamageSince' })).toEqual([]);
    expect(predicateProblems({ type: 'dealtDamageSince', window: 'turn' })).toEqual([expect.stringMatching(/unknown field/)]);
  });
});

// "or knocked a creature Prone": a Trip maneuver that succeeded leaves `knockedProneIds` on its event (the module's own Trip is the one
// origin-carrying Prone site: applyBaseManeuverOutcome(trip) -> increaseCondition("prone") on the target; its result is { outcome, text }).
const tripCandidate = (over = {}) => ({ type: 'maneuver', slug: 'trip', skill: 'athletics', targetId: 'f1', ...over });
const proneEvent = (over = {}) => ({ round: 2, index: 0, worldTime: 990, kind: 'other', name: 'Trip', targetIds: ['f1'], damagedIds: [], knockedProneIds: ['f1'], ...over });

describe('knocked a creature Prone', () => {
  it('buildEvent records the target of a Trip that succeeded or critically succeeded', () => {
    for (const outcome of ['success', 'criticalSuccess']) {
      const e = buildEvent(tripCandidate(), { outcome, text: 'target is Prone', targetWasProne: false }, { round: 2 });
      expect(e, outcome).toMatchObject({ kind: 'other', targetIds: ['f1'], knockedProneIds: ['f1'] });
    }
  });
  it('a failed Trip, a critical failure (the attacker falls), no check result, a Shove and a Grapple knock nobody Prone', () => {
    for (const outcome of ['failure', 'criticalFailure', null]) {
      expect(buildEvent(tripCandidate(), { outcome, text: 'x' }, { round: 2 })?.knockedProneIds ?? [], String(outcome)).toEqual([]);
    }
    for (const slug of ['shove', 'grapple', 'disarm']) {
      expect(buildEvent(tripCandidate({ slug }), { outcome: 'success', text: 'x' }, { round: 2 })?.knockedProneIds ?? [], slug).toEqual([]);
    }
  });
  it('buildEvent: a Trip against a target already Prone, or with no pre-state read, knocks nobody down', () => {
    for (const outcome of ['success', 'criticalSuccess']) {
      expect(buildEvent(tripCandidate(), { outcome, text: 'x', targetWasProne: true }, { round: 2 })?.knockedProneIds ?? [], outcome).toEqual([]);
      expect(buildEvent(tripCandidate(), { outcome, text: 'x' }, { round: 2 })?.knockedProneIds ?? [], `${outcome} unread`).toEqual([]);
    }
  });
  it('dealtDamageSince accepts a Prone event in this turn or the previous one, and ignores a malformed list', () => {
    expect(dealtDamageSince({ current: [], previous: [proneEvent()] })).toBe(true);
    expect(dealtDamageSince({ current: [proneEvent()], previous: [] })).toBe(true);
    expect(dealtDamageSince({ current: [proneEvent({ knockedProneIds: [] })], previous: [missEvent()] })).toBe(false);
    expect(dealtDamageSince({ current: [proneEvent({ knockedProneIds: 'f1' })], previous: [] })).toBe(false);
  });
});

describe.skipIf(packsMissing)("the Bully's Rage row", () => {
  it('loads with no problems, is pinned to the real item hash and matches the real item (a changed text drops it)', () => {
    expect(problems).toEqual([]);
    expect(ROW).toMatchObject({ key: 'event-history|bullys-rage', name: ABILITY, descriptionHash: HASHES.bully, cost: 1, requirements: [{ type: 'dealtDamageSince' }] });
    expect(ROW.effect).toEqual({ uuid: `Compendium.pf2e.bestiary-effects.Item.${BULLYS_RAGE_EFFECT_ID}`, until: 'endOfTurn' });
    const item = realPackItem('Bugbear Bully', ABILITY);
    expect(hashOfItem(item)).toBe(HASHES.bully);
    expect(item.system.actions.value).toBe(1);
    expect(matchEventEntry(TABLE, item)).toBe(ROW);
    const changed = realPackItem('Bugbear Bully', ABILITY);
    changed.system.description.value = changed.system.description.value.replace('+2 status', '+3 status');
    expect(matchEventEntry(TABLE, changed)).toBeNull();
    expect(ROW.reviewer).toMatch(/real pf2e 8\.7\.2 item/);
    expect(ROW.reviewer).toMatch(/Prone/);
  });
  it('the real pack effect is the +2 status Intimidation and damage modifier with an unlimited duration (why the row ends it at turn end)', () => {
    const effect = realBullysRageEffect();
    expect(effect._id).toBe(BULLYS_RAGE_EFFECT_ID);
    expect(effect.system.rules).toEqual([{ key: 'FlatModifier', selector: ['intimidation', 'damage'], type: 'status', value: 2 }]);
    expect(effect.system.duration.unit).toBe('unlimited');
  });
  it('validation: until must be endOfTurn and effect keeps no other field', () => {
    const base = structuredClone(ROW);
    expect(validateEventTable({ version: 1, entries: [{ ...base, effect: { ...base.effect, until: 'never' } }] }).entries).toEqual([]);
    expect(validateEventTable({ version: 1, entries: [{ ...base, effect: { ...base.effect, extra: 1 } }] }).entries).toEqual([]);
    expect(validateEventTable({ version: 1, entries: [{ ...base, effect: { uuid: base.effect.uuid } }] }).entries).toHaveLength(1);
  });
  it('the schema lists the predicate and the effect.until field', () => {
    const text = readFileSync(new URL('../data/schema/npc-event-history-abilities.schema.json', import.meta.url), 'utf8');
    expect(text).toMatch(/dealtDamageSince/);
    expect(text).toMatch(/endOfTurn/);
  });
});

// --- offering and executing on the real item -------------------------------------------------------------------

let created;
beforeEach(() => {
  installGlobals();
  setEventTable(TABLE);
  created = [];
  globalThis.fromUuid = vi.fn(async (uuid) => {
    if (!uuid.endsWith(BULLYS_RAGE_EFFECT_ID)) return null;
    const pack = realBullysRageEffect();
    return { slug: 'effect-bullys-rage', name: pack.name, uuid, toObject: () => structuredClone({ ...pack, _id: pack._id }) };
  });
});
afterEach(() => setEventTable(null));

function bully(item, { log = null, round = 3, initiative = 18 } = {}) {
  const actor = {
    id: 'a1', uuid: 'Actor.a1', type: 'npc', flags: {}, items: [item], conditions: [],
    itemTypes: { action: [item], effect: [] },
    system: { attributes: { hp: { value: 20, max: 20, temp: 0 } }, traits: { value: [] } },
    createEmbeddedDocuments: vi.fn(async (_t, sources) => { created.push(...sources); return sources; }),
    getRollData: () => ({}),
  };
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, initiative, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Scene.s.Token.c1' } };
  const foeActor = { type: 'character', conditions: [], itemTypes: { effect: [] }, flags: {}, system: { traits: { value: [] } } };
  const foe = { id: 'f1', name: 'f1', isDefeated: false, actor: foeActor, token: { x: 100, y: 0, width: 1, height: 1, disposition: 1, uuid: 'Scene.s.Token.f1' } };
  const flags = { ...(log ? { creatureEvents: { c1: log } } : {}) };
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, foe], turns: [npc, foe],
    getFlag: (_m, key) => flags[key], setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { actor, npc, combat };
}
const bullyItem = () => realPackItem('Bugbear Bully', ABILITY);

describe.skipIf(packsMissing)("Bully's Rage is offered by the creature's own event log", () => {
  const offered = async (log) => {
    const w = bully(bullyItem(), { log });
    return (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'eventHistory');
  };
  it('after a damaging strike this turn, and after one last turn', async () => {
    expect(await offered({ current: [hitEvent()], previous: [], heldHpAtTurnEnd: {} })).toHaveLength(1);
    const out = await offered({ current: [], previous: [hitEvent()], heldHpAtTurnEnd: {} });
    expect(out).toEqual([expect.objectContaining({ name: ABILITY, family: 'eventHistory', cost: 1 })]);
  });
  // The funnel's own write (applyAgentDecision -> recordCreatureEvent) for a Trip the bully used last turn, rolled to "previous" at its turn
  // start, then the real offer on the real item.
  const afterTrip = async (outcome, prone = false) => {
    const w = bully(bullyItem(), { log: { current: [], previous: [], heldHpAtTurnEnd: {} } });
    await recordCreatureEvent(w.combat, w.npc, tripCandidate(), { outcome, text: 'x', targetWasProne: prone }, { strikeRecords: [], move: null });
    const rolled = rollTurn(w.combat.getFlag('x', 'creatureEvents').c1);
    w.combat.getFlag = (_m, key) => (key === 'creatureEvents' ? { c1: rolled } : undefined);
    return (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === 'eventHistory');
  };
  it('after a Trip that knocked a creature Prone last turn; not after a Trip that failed', async () => {
    expect(await afterTrip('success')).toEqual([expect.objectContaining({ name: ABILITY, family: 'eventHistory' })]);
    expect(await afterTrip('criticalSuccess')).toHaveLength(1);
    expect(await afterTrip('failure')).toEqual([]);
    expect(await afterTrip('criticalFailure')).toEqual([]);
  });
  it('not after a Trip against a target that was already Prone (nothing was knocked down)', async () => {
    expect(await afterTrip('success', true)).toEqual([]);
    expect(await afterTrip('criticalSuccess', true)).toEqual([]);
  });
  it('not with no events, with only misses, or with a stale log shape', async () => {
    expect(await offered(null)).toEqual([]);
    expect(await offered({ current: [], previous: [], heldHpAtTurnEnd: {} })).toEqual([]);
    expect(await offered({ current: [missEvent()], previous: [missEvent()], heldHpAtTurnEnd: {} })).toEqual([]);
  });
  it('not offered a second time while its effect is already on the creature', async () => {
    const w = bully(bullyItem(), { log: { current: [hitEvent()], previous: [], heldHpAtTurnEnd: {} } });
    w.actor.itemTypes.effect = [{ slug: 'effect-bullys-rage', flags: { [MODULE_ID]: { agentSelfEffect: true } }, system: { context: { origin: { item: w.actor.items[0].uuid } } } }];
    expect(await eventHistoryCandidate(w.combat, w.npc, w.actor.items[0])).toBeNull();
  });
});

describe.skipIf(packsMissing)("Bully's Rage resolves as the text says", () => {
  const run = async (w, item) => {
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    expect(live, 'must be offered before executing').not.toBeNull();
    return executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
  };
  const started = async () => {
    const item = bullyItem();
    const w = bully(item, { log: { current: [], previous: [hitEvent()], heldHpAtTurnEnd: {} } });
    const result = await run(w, item);
    return { w, item, result };
  };
  it('creates Effect: Bully\'s Rage on the bully with its origin context', async () => {
    const { result, item } = await started();
    expect(result).toMatchObject({ performed: true, tone: 'success' });
    expect(created).toHaveLength(1);
    expect(created[0].name).toBe("Effect: Bully's Rage");
    expect(created[0].system.rules).toEqual([{ key: 'FlatModifier', selector: ['intimidation', 'damage'], type: 'status', value: 2 }]);
    expect(created[0].system.context.origin.actor).toBe('Actor.a1');
    expect(created[0].flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("the effect is gone at the end of the bully's turn, by pf2e's own expiry rule (it is not unlimited)", async () => {
    await started();
    const [source] = created;
    expect(source.system.duration).toMatchObject({ unit: 'rounds', value: 0, expiry: 'turn-end', sustained: false });
    expect(source.system.start).toMatchObject({ initiative: 18 });
    const effect = { system: { ...source.system, start: { ...source.system.start, value: 1000 } }, parent: null };
    // during the bully's own turn (the current combatant is the bully at initiative 18): still on
    expect(remainingDuration(effect, 1000, { initiative: 18, actor: 'bully' }).expired).toBe(false);
    // after the turn passes to the next (lower) initiative: expired
    expect(remainingDuration(effect, 1000, { initiative: 12, actor: 'other' }).expired).toBe(true);
    // the pack's own copy would never have ended (the reason for the override)
    const pack = realBullysRageEffect();
    expect(remainingDuration({ system: { ...pack.system, start: { value: 1000, initiative: 18 } } }, 1000, { initiative: 12, actor: 'other' }).expired).toBe(false);
  });
  // A real combat-turn advance. The removal itself is pf2e's own engine, which cannot run in vitest: EncounterPF2e#_onUpdate calls
  // game.pf2e.effectTracker.refresh() on every combat update (pf2e.mjs 27297), which deletes each effect whose calculateRemainingDuration
  // (pf2e.mjs 47412, copied READ-ONLY into tests/helpers/pf2e-expiry-sim.mjs) says expired. Here the module's own executor creates the
  // effect on a live-shaped actor (documents with ids, deleted through deleteEmbeddedDocuments), and the turn advance runs that refresh.
  // UNVERIFIED LIVE: the real EffectTracker/updateCombat run and the start.initiative pf2e stamps on a created effect.
  it("the effect, created by the real executor on the bully's turn, is deleted by the turn-end refresh when the turn passes", async () => {
    const item = bullyItem();
    const w = bully(item, { log: { current: [], previous: [hitEvent()], heldHpAtTurnEnd: {} } });
    const state = { worldTime: 1000 };
    const turn = { initiative: 18, actor: w.actor }; // game.combat.combatant: the bully, then the next combatant
    w.actor.effects = [];
    w.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { w.actor.effects = w.actor.effects.filter((e) => !ids.includes(e.id)); });
    w.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((src, i) => {
      const doc = { id: `fx${i}`, name: src.name, system: structuredClone(src.system), parent: w.actor, flags: src.flags };
      doc.system.start = { ...doc.system.start, value: state.worldTime }; // pf2e stamps the start time on creation
      w.actor.effects.push(doc);
      return doc;
    }));
    const sim = installExpirySim(w.actor, state, { combatant: turn });
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
    expect(w.actor.effects.map((e) => e.name)).toEqual(["Effect: Bully's Rage"]);
    await sim.tick(); // a combat update during its own turn
    expect(w.actor.effects).toHaveLength(1);
    turn.initiative = 12; turn.actor = { id: 'foe' }; // nextTurn: the foe acts (lower initiative)
    await sim.tick();
    expect(w.actor.effects).toEqual([]);
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it('a failed effect creation spends nothing', async () => {
    const item = bullyItem();
    const w = bully(item, { log: { current: [hitEvent()], previous: [], heldHpAtTurnEnd: {} } });
    w.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await run(w, item);
    expect(result.performed).toBe(false);
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});
