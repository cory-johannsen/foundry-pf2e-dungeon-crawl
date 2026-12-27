// tests/dungeon-combat-npc-event-history-execution.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeNpcSelfCandidate, eventHistoryCandidate, computeNpcSelfEntries, applyAgentDecision } from '../scripts/dungeon-combat.mjs';
import { validateEventTable, setEventTable } from '../scripts/npc-event-history.mjs';
import { setIncomingEndsTable, validateIncomingEndsTable } from '../scripts/incoming-attack-lifecycle.mjs';
import { appendEvent, rollTurn, buildEvent } from '../scripts/creature-events.mjs';
import { applyEventHistory } from '../scripts/npc-event-history-apply.mjs';
import { stashHp, handleHpRise } from '../scripts/until-healed.mjs'; // #2773: the shared ends-when-healed pair replaced the #1688 one
import { conditionItemUuid } from '../scripts/condition-uuid.mjs';
import { DISTRACTING_HALFLING_TEXT } from '../scripts/tumble-through.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

// #1688 Task 5: executing the event-history abilities, against the real pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-event-history-slice.json').entries;
const TABLE = validateEventTable(load('data/npc-event-history-abilities.json')).entries;

const NOW = 1000;
let rollTotals;
let saveDegree;

beforeEach(() => {
  installGlobals();
  setEventTable(TABLE);
  rollTotals = {};
  saveDegree = 1;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = rollTotals[this.formula] ?? (Number(this.formula) || 7); return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async (uuid) => ({
    slug: `effect-${uuid.split('.').at(-1)}`, name: `Effect ${uuid.split('.').at(-1)}`,
    toObject() { return { _id: 'o', name: this.name, type: 'effect', system: { rules: [], duration: {} } }; },
  }));
});
afterEach(() => setEventTable(null));

/** A stateful actor: HP/temp HP, conditions with values, flags, effect creation. */
function actorOf(id, { hp = 20, max = 20, temp = 0, conds = {}, type = 'npc', traits = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, mkCond(slug, value)]));
  function mkCond(slug, value) {
    const c = { slug, value, flags: {}, delete: vi.fn(async () => { store.delete(slug); }) };
    c.setFlag = vi.fn(async (m, k, v) => { c.flags[m] = { ...(c.flags[m] ?? {}), [k]: v }; });
    return c;
  }
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp }, immunities: [] }, traits: { value: traits } },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? mkCond(slug, 0);
      c.value += value;
      store.set(slug, c);
      return c;
    }),
    decreaseCondition: vi.fn(async (slug, { forceRemove = false } = {}) => {
      const c = store.get(slug);
      if (!c) return;
      c.value -= 1;
      if (forceRemove || c.value <= 0) store.delete(slug);
    }),
    applyDamage: vi.fn(async ({ damage }) => {
      const h = actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - damage));
    }),
    update: vi.fn(async (changes) => {
      if ('system.attributes.hp.temp' in changes) actor.system.attributes.hp.temp = changes['system.attributes.hp.temp'];
    }),
    setFlag: vi.fn(async (m, k, v) => { actor.flags[m] = { ...(actor.flags[m] ?? {}), [k]: v }; }),
    createEmbeddedDocuments: vi.fn(async function (_type, sources = []) { const docs = sources.map((s, i) => ({ ...s, id: `fx${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }), // live shape: the created documents (#3445)
    getRollData: () => ({}),
    saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: saveDegree })) } },
  };
  Object.defineProperty(actor, 'conditions', { get: () => [...store.values()] });
  actor.itemTypes.condition = { get contents() { return [...store.values()]; } };
  actor.condStore = store;
  return actor;
}

let nextId = 0;
function realItem(name, nth = 0, overrides = {}) {
  const f = SLICE.filter((e) => e.name === name)[nth];
  if (!f) throw new Error(`fixture has no ${name} #${nth}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return {
    ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, ...overrides,
    system: { ...item.system, ...(overrides.system ?? {}) },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) {
      if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value'];
    }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

const ev = (over) => ({ round: 2, index: 0, worldTime: 990, kind: 'strike', name: 'jaws', outcome: 'success', targetIds: ['f1'], damagedIds: ['f1'], ...over });
const logOf = (...events) => ({ current: events, previous: [], heldHpAtTurnEnd: {} });

function world(item, { log, npcActor = {}, foes = [{ id: 'f1' }], allies = [], swallows = null, round = 2 } = {}) {
  const actor = actorOf('c1', npcActor);
  actor.items = [item];
  actor.itemTypes.action = [item];
  const flags = { creatureEvents: { c1: log }, ...(swallows ? { swallows } : {}) };
  const tok = (c, disposition, i) => ({ x: (c.square ?? i + 1) * 100, y: 0, width: 1, height: 1, disposition, uuid: `Scene.s.Token.${c.id}` });
  const mk = (c, disposition, i) => ({
    id: c.id, name: c.id, isDefeated: c.defeated ?? false, token: tok(c, disposition, i),
    actor: c.actor ?? actorOf(c.id, { type: disposition > 0 ? 'character' : 'npc', ...(c.opts ?? {}) }),
  });
  const npc = { id: 'c1', name: 'c1', isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: 'Scene.s.Token.c1' } };
  const foeList = foes.map((c, i) => mk(c, 1, i));
  const allyList = allies.map((c, i) => mk(c, -1, i + 1));
  const combat = {
    round, turn: 0, scene: { grid: { size: 100, distance: 5 } },
    combatants: [npc, ...foeList, ...allyList], turns: [npc, ...foeList, ...allyList],
    getFlag: (_m, key) => flags[key],
    setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }),
  };
  return { combat, npc, actor, foe: (id) => foeList.find((c) => c.id === id), ally: (id) => allyList.find((c) => c.id === id), flags };
}

async function run(w, item) {
  const live = await eventHistoryCandidate(w.combat, w.npc, item);
  expect(live, 'the ability must be offered before executing').not.toBeNull();
  const candidate = { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId };
  return { candidate, result: await executeNpcSelfCandidate(w.combat, w.npc, candidate) };
}

const troopSeg = (id) => ({ id, uuid: `Scene.s.Token.${id}.Actor.${id}`, type: 'npc', system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, createEmbeddedDocuments: vi.fn(async function (_t, src) { const docs = (src ?? []).map((x, i) => ({ ...x, id: `${id}-fx${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }) });
const arcane = ev({ kind: 'ability', name: 'Arcane Strike', targetIds: [], damagedIds: [] });
const fly = (feet = 40) => ev({ kind: 'move', name: 'stride', targetIds: [], damagedIds: [], move: { mode: 'fly', feet } });

describe("effect-only entries (#1688)", () => {
  it("Paracountess's Parry creates its effect on the user with origin context, posts the card, spends the frequency-less ability", async () => {
    const item = realItem("Paracountess's Parry");
    const w = world(item, { log: logOf(arcane) });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, attacks: 0, tone: 'success' });
    const [type, [source]] = w.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(source.system.context.origin.actor).toBe('Actor.c1');
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.bestiary-effects.Item.Ahn0Nqsus9vyPiN9');
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });

  it("#3445: a troop's Paracountess's Parry lands on every segment actor (live shape: otherSegments)", async () => {
    const item = realItem("Paracountess's Parry");
    const w = world(item, { log: logOf(arcane) });
    const segs = [troopSeg('s2'), troopSeg('s3')];
    w.actor.system.traits.value = [...(w.actor.system.traits.value ?? []), 'troop'];
    w.actor.otherSegments = segs;
    w.npc.tokens = [w.npc.token];
    expect((await run(w, item)).result).toMatchObject({ performed: true });
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    for (const sg of segs) expect(sg.createEmbeddedDocuments, sg.id).toHaveBeenCalledTimes(1);
  });

  it('Rime Shield gives its own temp HP (5/10/15/20 across its four texts) and the effect', async () => {
    const seen = [];
    for (let n = 0; n < 4; n++) {
      const item = realItem('Rime Shield', n);
      const w = world(item, { log: logOf(fly()) });
      const { result } = await run(w, item);
      expect(result.performed).toBe(true);
      seen.push(w.actor.system.attributes.hp.temp);
      expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    }
    expect(seen.sort((a, b) => a - b)).toEqual([5, 10, 15, 20]);
  });

  it('Rime Shield keeps a larger existing temp HP and replaces a smaller one', async () => {
    const big = realItem('Rime Shield', 1);
    const wBig = world(big, { log: logOf(fly()), npcActor: { temp: 14 } });
    await run(wBig, big);
    expect(wBig.actor.system.attributes.hp.temp).toBe(14);
    const small = realItem('Rime Shield', 1);
    const wSmall = world(small, { log: logOf(fly()), npcActor: { temp: 3 } });
    await run(wSmall, small);
    expect(wSmall.actor.system.attributes.hp.temp).toBe(10);
  });

  it('Feast on Illness gives 30 temp HP (never lowering a larger value) and its effect', async () => {
    const item = realItem('Feast on Illness');
    const sick = { id: 'f1', opts: { conds: { sickened: 1 } } };
    const w = world(item, { log: logOf(ev({ limb: 'pseudopod', name: 'pseudopod' })), foes: [sick] });
    expect((await run(w, item)).result.performed).toBe(true);
    expect(w.actor.system.attributes.hp.temp).toBe(30);
    expect(w.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const item2 = realItem('Feast on Illness');
    const w2 = world(item2, { log: logOf(ev({ limb: 'pseudopod', name: 'pseudopod' })), foes: [sick], npcActor: { temp: 45 } });
    await run(w2, item2);
    expect(w2.actor.system.attributes.hp.temp).toBe(45);
  });

  it('a failed effect creation spends nothing for an effect-only entry', async () => {
    const item = realItem("Paracountess's Parry");
    const w = world(item, { log: logOf(arcane) });
    w.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = await run(w, item);
    expect(result.performed).toBe(false);
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Soulfire Inhalation (#1688)', () => {
  const breath = (damagedIds) => ev({ kind: 'ability', name: 'Soulfire Breath', outcome: undefined, targetIds: ['f1', 'f2', 'f3'], damagedIds });
  it('heals 10 per damaged creature and gives the excess as temp HP', async () => {
    const item = realItem('Soulfire Inhalation', 0);
    const w = world(item, { log: logOf(breath(['f1', 'f2', 'f3'])), npcActor: { hp: 85, max: 100 } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 15 });
    expect(w.actor.system.attributes.hp.value).toBe(100);
    expect(w.actor.system.attributes.hp.temp).toBe(15);
  });
  it('heals only what is missing when nothing is in excess, and leaves temp HP alone', async () => {
    const item = realItem('Soulfire Inhalation', 1);
    const w = world(item, { log: logOf(breath(['f1', 'f2'])), npcActor: { hp: 50, max: 100 } });
    const { result } = await run(w, item);
    expect(result.healed).toBe(20);
    expect(w.actor.system.attributes.hp.value).toBe(70);
    expect(w.actor.system.attributes.hp.temp).toBe(0);
  });
  it('never lowers a larger existing temp HP', async () => {
    const item = realItem('Soulfire Inhalation', 0);
    const w = world(item, { log: logOf(breath(['f1', 'f2'])), npcActor: { hp: 100, max: 100, temp: 25 } });
    await run(w, item);
    expect(w.actor.system.attributes.hp.temp).toBe(25);
  });
  it('at full HP, the whole heal is temp HP', async () => {
    const item = realItem('Soulfire Inhalation', 0);
    const w = world(item, { log: logOf(breath(['f1'])), npcActor: { hp: 100, max: 100 } });
    const { result } = await run(w, item);
    expect(result.healed).toBe(0);
    expect(w.actor.system.attributes.hp.temp).toBe(10);
  });
});

describe('Feed on Blood (#1688)', () => {
  const tendril = ev({ limb: 'feeding tendril', name: 'feeding tendril' });
  it('regains 4 and gives the target Drained 1 flagged endsOnHealing', async () => {
    const item = realItem('Feed on Blood');
    const w = world(item, { log: logOf(tendril), npcActor: { hp: 10, max: 20 } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 4 });
    expect(w.actor.system.attributes.hp.value).toBe(14);
    const drained = w.foe('f1').actor.getCondition('drained');
    expect(drained.value).toBe(1);
    expect(drained.setFlag).toHaveBeenCalledWith(MODULE_ID, 'endsOnHealing', true);
  });

  describe('the endsOnHealing hook', () => {
    const asHealer = () => ({ users: { activeGM: { isSelf: true } } });
    function drainedTarget(hp = 10) {
      const actor = actorOf('f1', { hp, max: 30, conds: { drained: 1 } });
      actor.condStore.get('drained').flags[MODULE_ID] = { endsOnHealing: true };
      actor.items = [actor.condStore.get('drained')];
      actor.condStore.get('drained').type = 'condition';
      // #2773: the shared pair deletes through the actor (one deleteEmbeddedDocuments), not the item's own delete().
      actor.condStore.get('drained').id = 'drained1';
      actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { if (ids.includes('drained1')) actor.condStore.delete('drained'); });
      return actor;
    }
    async function update(actor, hp) {
      const changes = { system: { attributes: { hp: { value: hp } } } };
      const options = {};
      stashHp(actor, changes, options);
      actor.system.attributes.hp.value = hp;
      return handleHpRise({ actor, changes, options, deps: { isActiveGm: () => asHealer().users.activeGM.isSelf } });
    }
    it('removes the flagged condition when HP rises, by any amount', async () => {
      const t = drainedTarget(10);
      await update(t, 11);
      expect(t.getCondition('drained')).toBeNull();
    });
    it('does not end on unrelated HP loss, and still ends on the next healing', async () => {
      const t = drainedTarget(10);
      await update(t, 4);
      expect(t.getCondition('drained')).not.toBeNull();
      await update(t, 4); // no change
      expect(t.getCondition('drained')).not.toBeNull();
      await update(t, 9);
      expect(t.getCondition('drained')).toBeNull();
    });
    it('leaves an unflagged Drained alone', async () => {
      const t = drainedTarget(10);
      delete t.condStore.get('drained').flags[MODULE_ID];
      await update(t, 20);
      expect(t.getCondition('drained')).not.toBeNull();
    });
    it('temp HP changes are not healing', async () => {
      const t = drainedTarget(10);
      const changes = { system: { attributes: { hp: { temp: 8 } } } };
      const options = {};
      stashHp(t, changes, options);
      await handleHpRise({ actor: t, changes, options, deps: { isActiveGm: () => asHealer().users.activeGM.isSelf } });
      expect(t.getCondition('drained')).not.toBeNull();
    });
  });
});

describe('Suck Blood, the Giant Flea (#1587)', () => {
  const proboscis = ev({ limb: 'proboscis', name: 'proboscis' });
  it('regains 5 and gives the victim Drained 1, with no endsOnHealing flag (its text has no until-healed clause)', async () => {
    const item = realItem('Suck Blood');
    const w = world(item, { log: logOf(proboscis), npcActor: { hp: 10, max: 20 } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 5 });
    expect(w.actor.system.attributes.hp.value).toBe(15);
    const drained = w.foe('f1').actor.getCondition('drained');
    expect(drained.value).toBe(1);
    expect(drained.setFlag).not.toHaveBeenCalled();
  });
  it('caps the healing at maximum HP', async () => {
    const item = realItem('Suck Blood');
    const w = world(item, { log: logOf(proboscis), npcActor: { hp: 17, max: 20 } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 3 });
    expect(w.actor.system.attributes.hp.value).toBe(20);
  });
  it('at full HP the victim is still drained and nothing is regained', async () => {
    const item = realItem('Suck Blood');
    const w = world(item, { log: logOf(proboscis), npcActor: { hp: 20, max: 20 } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 0 });
    expect(w.foe('f1').actor.getCondition('drained').value).toBe(1);
  });
  it('a victim already Drained 1 keeps it (no second application, no error) and the flea still heals', async () => {
    const item = realItem('Suck Blood');
    const victim = actorOf('f1', { type: 'character', conds: { drained: 1 } });
    const w = world(item, { log: logOf(proboscis), npcActor: { hp: 10, max: 20 }, foes: [{ id: 'f1', actor: victim }] });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 5 });
    expect(victim.increaseCondition).not.toHaveBeenCalled();
    expect(victim.getCondition('drained').value).toBe(1);
  });
  it('a victim already Drained 2 is left at 2', async () => {
    const item = realItem('Suck Blood');
    const victim = actorOf('f1', { type: 'character', conds: { drained: 2 } });
    const w = world(item, { log: logOf(proboscis), npcActor: { hp: 10, max: 20 }, foes: [{ id: 'f1', actor: victim }] });
    await run(w, item);
    expect(victim.getCondition('drained').value).toBe(2);
  });
});

describe('Suck Blood, the Flea Swarm (#2799)', () => {
  const bites = (damagedIds, targetIds = ['f1', 'f2', 'f3']) => ev({ kind: 'ability', name: 'Swarming Bites', outcome: undefined, targetIds, damagedIds });
  const swarmWorld = (damagedIds, { hp = 20, max = 55, foes = [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }], targetIds } = {}) => {
    const item = realItem('Suck Blood', 1);
    return { item, w: world(item, { log: logOf(bites(damagedIds, targetIds)), npcActor: { hp, max }, foes }) };
  };
  it('two damaged victims both become Drained 1 and the swarm regains 6; an undamaged enemy in the space is untouched and not counted', async () => {
    const { item, w } = swarmWorld(['f1', 'f2']);
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 6 });
    expect(w.actor.system.attributes.hp.value).toBe(26);
    expect(w.foe('f1').actor.getCondition('drained').value).toBe(1);
    expect(w.foe('f2').actor.getCondition('drained').value).toBe(1);
    expect(w.foe('f3').actor.getCondition('drained')).toBeNull();
    expect(w.foe('f3').actor.increaseCondition).not.toHaveBeenCalled();
    expect(result.text).toMatch(/f1/);
    expect(result.text).toMatch(/f2/);
    expect(result.text).not.toMatch(/f3/);
  });
  it('the heal is capped at maximum HP and no temporary HP result (the swarm has none of that rule)', async () => {
    const { item, w } = swarmWorld(['f1', 'f2'], { hp: 52, max: 55 });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 3 });
    expect(w.actor.system.attributes.hp.value).toBe(55);
    expect(w.actor.system.attributes.hp.temp).toBe(0);
    expect(w.actor.update).not.toHaveBeenCalled();
  });
  it('a victim already Drained 1 still counts as drained (no second application) and the swarm still heals for it', async () => {
    const victim = actorOf('f1', { type: 'character', conds: { drained: 1 } });
    const { item, w } = swarmWorld(['f1', 'f2'], { foes: [{ id: 'f1', actor: victim }, { id: 'f2' }] });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 6 });
    expect(victim.increaseCondition).not.toHaveBeenCalled();
    expect(victim.getCondition('drained').value).toBe(1);
    expect(w.foe('f2').actor.getCondition('drained').value).toBe(1);
  });
  it('a victim already Drained 2 is left at 2; one that died after the bites is skipped and not counted', async () => {
    const heavy = actorOf('f1', { type: 'character', conds: { drained: 2 } });
    const { item, w } = swarmWorld(['f1', 'f2', 'f3'], { foes: [{ id: 'f1', actor: heavy }, { id: 'f2', defeated: true }, { id: 'f3' }] });
    const { result } = await run(w, item);
    expect(heavy.getCondition('drained').value).toBe(2);
    expect(result).toMatchObject({ performed: true, healed: 6 }); // f1 and f3
    expect(w.foe('f2').actor.getCondition('drained')).toBeNull();
  });
  it('the Giant Flea (single target) is unchanged by the victim list: one condition, 5 HP', async () => {
    const item = realItem('Suck Blood', 0);
    const w = world(item, { log: logOf(ev({ limb: 'proboscis', name: 'proboscis' })), npcActor: { hp: 10, max: 20 } });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 5 });
    expect(w.foe('f1').actor.getCondition('drained').value).toBe(1);
  });
  it('applyEventHistory itself: with no victims a perDamaged heal uses the damaged count and a condition rider with targets damaged raises only the victims given', async () => {
    const raised = [];
    const entry = { rider: { kind: 'condition', slug: 'drained', value: 1, targets: 'damaged' }, heal: { perDamaged: 3 }, requirements: [] };
    const deps = { heal: vi.fn(async (f) => ({ performed: true, healed: Number(f) })), raiseCondition: vi.fn(async (a, slug, value) => { raised.push([a.id, slug, value]); return { applied: true }; }) };
    const victims = [{ id: 'v1', name: 'V1', actor: { id: 'a1' } }, { id: 'v2', name: 'V2', actor: { id: 'a2' } }];
    const out = await applyEventHistory({ combatant: { actor: {} }, item: { name: 'Suck Blood' }, entry, target: null, damagedIds: ['v1', 'v2', 'v9'], victims }, deps);
    expect(raised).toEqual([['a1', 'drained', 1], ['a2', 'drained', 1]]);
    expect(deps.heal).toHaveBeenCalledWith('6'); // victims.length * 3 when the victim list is given
    expect(out).toMatchObject({ performed: true, healed: 6 });
  });
});

describe('Feed, the Vampire Rival Necromancer (#1587)', () => {
  const fangs = ev({ limb: 'fangs', name: 'fangs' });
  // The live melee item: a `melee` type item whose damageRolls is a record keyed by id (the compendium shape is the same).
  const melee = (name, slug, damage = '3d4+7', type = 'piercing') => ({ type: 'melee', name, slug, system: { damageRolls: { [`roll-${slug}`]: { damage, damageType: type } } } });
  class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate(opts = {}) {
      this.evaluateOptions = opts;
      const plain = this.formula.replace(/\[[a-z-]+\]/g, '').replace(/[()]/g, '');
      const sum = (f) => f.split('+').reduce((n, part) => n + (Number(part.replace(/\s/g, '').replace(/^(\d+)d\d+$/, opts.minimize ? '$1' : '0')) || 0), 0);
      this.total = sum(plain);
      return this;
    }
    async alter(multiplier) { const scaled = new DamageRoll(this.formula); scaled.total = this.total * multiplier; scaled.evaluateOptions = this.evaluateOptions; return scaled; } // a basic save's success halves, a critical failure doubles
  }
  function victimActor() {
    const v = actorOf('f1', { type: 'character', hp: 40, max: 40 });
    v.applyDamage = vi.fn(async ({ damage }) => { v.system.attributes.hp.value -= damage.total; });
    return v;
  }
  beforeEach(() => { globalThis.CONFIG.Dice.rolls = [DamageRoll]; });

  it('deals the Fangs\' damage at its minimum (3d4+7 -> 10 piercing) and regains 10, capped at maximum HP', async () => {
    const item = realItem('Feed');
    const victim = victimActor();
    const w = world(item, { log: logOf(fangs), npcActor: { hp: 8, max: 30 }, foes: [{ id: 'f1', actor: victim }] });
    w.actor.items = [item, melee('Dagger', 'dagger', '1d4+1', 'slashing'), melee('Fangs', 'fangs')];
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 10 });
    expect(w.actor.system.attributes.hp.value).toBe(18);
    expect(victim.applyDamage).toHaveBeenCalledTimes(1);
    const [{ damage }] = victim.applyDamage.mock.calls[0];
    expect(damage.evaluateOptions).toEqual({ minimize: true });
    expect(victim.applyDamage.mock.calls[0][0].rollOptions, "#3385: a Strike's own damage is not area damage").toBeUndefined();
    expect(damage.formula).toBe('(3d4+7)[piercing]');
    expect(damage.total).toBe(10);
    expect(result.text).toMatch(/takes 10 damage \(the minimum\)/);
    expect(victim.system.attributes.hp.value).toBe(30);
    expect(victim.getCondition('drained')).toBeNull(); // Feed drains nothing
  });
  it('caps the healing at maximum HP', async () => {
    const item = realItem('Feed');
    const w = world(item, { log: logOf(fangs), npcActor: { hp: 25, max: 30 }, foes: [{ id: 'f1', actor: victimActor() }] });
    w.actor.items = [item, melee('Fangs', 'fangs')];
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 5 });
  });
  it('matches the limb by slug or by name', async () => {
    const item = realItem('Feed');
    const victim = victimActor();
    const w = world(item, { log: logOf(fangs), npcActor: { hp: 8, max: 30 }, foes: [{ id: 'f1', actor: victim }] });
    w.actor.items = [item, { ...melee('Fangs', null), slug: undefined }];
    const { result } = await run(w, item);
    expect(result.performed).toBe(true);
    expect(victim.applyDamage).toHaveBeenCalledTimes(1);
  });
  it('applyEventHistory itself deals nothing and heals nothing without a target, or when the dependency deals nothing', async () => {
    const entry = TABLE.find((x) => x.name === 'Feed');
    const heal = vi.fn(async () => ({ performed: true, healed: 10 }));
    const minimumStrikeDamage = vi.fn(async () => ({ performed: true, total: 10 }));
    const combatant = { id: 'c1', actor: {} };
    const ctx = (target) => ({ combatant, item: { name: 'Feed' }, entry, target });
    expect(await applyEventHistory(ctx(null), { heal, minimumStrikeDamage })).toEqual({ performed: false });
    expect(await applyEventHistory(ctx({ id: 'f1' }), { heal, minimumStrikeDamage })).toEqual({ performed: false }); // a target with no actor
    expect(minimumStrikeDamage).not.toHaveBeenCalled();
    const none = vi.fn(async () => ({ performed: false }));
    expect(await applyEventHistory(ctx({ id: 'f1', actor: {} }), { heal, minimumStrikeDamage: none })).toEqual({ performed: false });
    expect(heal).not.toHaveBeenCalled();
    const ok = await applyEventHistory(ctx({ id: 'f1', name: 'Foe', actor: {} }), { heal, minimumStrikeDamage });
    expect(minimumStrikeDamage).toHaveBeenCalledWith(expect.objectContaining({ id: 'f1' }), 'fangs'); // the limb the entry's requirement names
    expect(ok).toMatchObject({ performed: true, healed: 10 });
    expect(ok.text).toMatch(/Foe takes 10 damage/);
  });
  it('spends nothing and heals nothing when the Strike\'s damage cannot be read', async () => {
    for (const items of [
      [], // no melee item at all
      [melee('Dagger', 'dagger')], // not the limb the Strike used
      [{ ...melee('Fangs', 'fangs'), type: 'weapon' }], // only a melee item's damage rolls are read
      [{ type: 'melee', name: 'Fangs', slug: 'fangs', system: { damageRolls: {} } }],
      [{ type: 'melee', name: 'Fangs', slug: 'fangs', system: { damageRolls: { a: { damage: '', damageType: 'piercing' } } } }],
      [{ type: 'melee', name: 'Fangs', slug: 'fangs', system: { damageRolls: { a: { damage: '3d4+7' } } } }],
    ]) {
      const item = realItem('Feed');
      const victim = victimActor();
      const w = world(item, { log: logOf(fangs), npcActor: { hp: 8, max: 30 }, foes: [{ id: 'f1', actor: victim }] });
      w.actor.items = [item, ...items];
      const live = await eventHistoryCandidate(w.combat, w.npc, item);
      const result = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
      expect(result, JSON.stringify(items)).toMatchObject({ performed: false });
      expect(victim.applyDamage).not.toHaveBeenCalled();
      expect(w.actor.system.attributes.hp.value).toBe(8);
    }
  });
});

describe('Keep Up With Me! (#1688)', () => {
  it('puts the effect on the chosen ally, not the sergeant', async () => {
    const item = realItem('Keep Up With Me!');
    const w = world(item, { log: logOf(ev()), allies: [{ id: 'near', square: 2 }] });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true });
    expect(w.ally('near').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const [, [source]] = w.ally('near').actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.context.origin.actor).toBe('Actor.c1');
    expect(source.system.context.target.actor).toBe('Actor.near');
  });
  it('spends nothing when the ally is out of range by execution', async () => {
    const item = realItem('Keep Up With Me!');
    const w = world(item, { log: logOf(ev()), allies: [{ id: 'near', square: 2 }] });
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    w.ally('near').token.x = 20 * 100;
    const out = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
    expect(out).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe('Rampant Growth (#1688)', () => {
  it('regains 3d8, removes Fatigued and Slowed, lowers Enfeebled by 2', async () => {
    const item = realItem('Rampant Growth');
    rollTotals['3d8'] = 12;
    const w = world(item, {
      log: { current: [], previous: [], heldHpAtTurnEnd: { s1: 20 } },
      npcActor: { hp: 40, max: 90, conds: { fatigued: 1, slowed: 2, enfeebled: 3 } },
      foes: [{ id: 's1', square: 0, opts: { hp: 5, max: 30 } }],
      swallows: { s1: { swallowerId: 'c1' } },
    });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 12 });
    expect(w.actor.system.attributes.hp.value).toBe(52);
    expect(w.actor.getCondition('fatigued')).toBeNull();
    expect(w.actor.getCondition('slowed')).toBeNull();
    expect(w.actor.getCondition('enfeebled').value).toBe(1);
  });
  it('removes Enfeebled when it is 2 or less and tolerates absent conditions', async () => {
    const item = realItem('Rampant Growth');
    const w = world(item, {
      log: { current: [], previous: [], heldHpAtTurnEnd: { s1: 20 } },
      npcActor: { hp: 40, max: 90, conds: { enfeebled: 1 } },
      foes: [{ id: 's1', square: 0, opts: { hp: 5, max: 30 } }],
      swallows: { s1: { swallowerId: 'c1' } },
    });
    expect((await run(w, item)).result.performed).toBe(true);
    expect(w.actor.getCondition('enfeebled')).toBeNull();
  });
});

describe('Consume Thoughts (#1688)', () => {
  const hand = ev({ limb: 'hand', name: 'hand' });
  const setup = (foeConds = {}) => {
    const item = realItem('Consume Thoughts');
    const w = world(item, { log: logOf(hand), npcActor: { hp: 10, max: 60 }, foes: [{ id: 'f1', opts: { conds: foeConds } }] });
    return { item, w, target: w.foe('f1').actor };
  };
  const expiryOf = (w) => w.flags.npcAbilityExpiry ?? [];

  it('success: nothing happens but the target is immune for 1 minute; critical success the same', async () => {
    for (const degree of [2, 3]) {
      saveDegree = degree;
      const { item, w, target } = setup();
      const { result } = await run(w, item);
      expect(result.performed).toBe(true);
      expect(target.getCondition('stupefied')).toBeNull();
      expect(w.actor.system.attributes.hp.value).toBe(10);
      expect(target.setFlag).toHaveBeenCalledWith(MODULE_ID, 'abilityImmunity', { 'consume-thoughts': NOW + 60 });
      expect(item.toMessage).toHaveBeenCalledTimes(1);
    }
  });
  it('failure: Stupefied 2 for 1 minute, regains 1d12, immunity set', async () => {
    saveDegree = 1;
    rollTotals['1d12'] = 8;
    const { item, w, target } = setup();
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 8 });
    expect(target.getCondition('stupefied').value).toBe(2);
    expect(w.actor.system.attributes.hp.value).toBe(18);
    expect(target.setFlag).toHaveBeenCalledWith(MODULE_ID, 'abilityImmunity', { 'consume-thoughts': NOW + 60 });
    expect(expiryOf(w)).toEqual([expect.objectContaining({ targetId: 'f1', conditionSlug: 'stupefied', expiresAtWorldTime: NOW + 60 })]);
  });
  it('critical failure: Stupefied 3, regains 2d12, no Confused when it was not already Stupefied', async () => {
    saveDegree = 0;
    rollTotals['2d12'] = 15;
    const { item, w, target } = setup();
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, healed: 15 });
    expect(target.getCondition('stupefied').value).toBe(3);
    expect(target.getCondition('confused')).toBeNull();
  });
  it('critical failure on an already Stupefied target: also Confused for 1 round', async () => {
    saveDegree = 0;
    const { item, w, target } = setup({ stupefied: 1 });
    await run(w, item);
    expect(target.getCondition('stupefied').value).toBe(3);
    expect(target.getCondition('confused')).not.toBeNull();
    expect(expiryOf(w)).toContainEqual(expect.objectContaining({ conditionSlug: 'confused', expiresAtWorldTime: NOW + 6 }));
  });
  it('is not offered again within the minute after use', async () => {
    saveDegree = 2;
    const { item, w } = setup();
    await run(w, item);
    expect(await eventHistoryCandidate(w.combat, w.npc, item)).toBeNull();
  });
  it('a save that cannot be rolled spends nothing', async () => {
    const { item, w, target } = setup();
    target.saves = {};
    const { result } = await run(w, item);
    expect(result.performed).toBe(false);
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(target.setFlag).not.toHaveBeenCalled();
  });
});

describe('Drain Dreams (#1688)', () => {
  const jaws = ev({ limb: 'jaws', name: 'jaws' });
  const expiryOf = (w) => w.flags.npcAbilityExpiry ?? [];
  const setup = (foeConds = {}, freq = 1) => {
    const item = realItem('Drain Dreams', 0, { system: { frequency: { max: 1, per: 'round', value: freq } } });
    const w = world(item, { log: logOf(jaws), npcActor: { hp: 10, max: 100 }, foes: [{ id: 'f1', opts: { conds: foeConds } }] });
    return { item, w, target: w.foe('f1').actor };
  };
  it('success: nothing', async () => {
    saveDegree = 2;
    const { item, w, target } = setup();
    expect((await run(w, item)).result.performed).toBe(true);
    expect(target.getCondition('stupefied')).toBeNull();
    expect(w.actor.system.attributes.hp.value).toBe(10);
  });
  it('failure: Stupefied 1 and regains 32; critical failure: Stupefied 2 and regains 32', async () => {
    for (const [degree, value] of [[1, 1], [0, 2]]) {
      saveDegree = degree;
      const { item, w, target } = setup();
      const { result } = await run(w, item);
      expect(result).toMatchObject({ performed: true, healed: 32 });
      expect(target.getCondition('stupefied').value).toBe(value);
      expect(w.actor.system.attributes.hp.value).toBe(42);
    }
  });
  it('the Stupefied it applies lasts 1 week of world time (#2793)', async () => {
    for (const [degree, value] of [[1, 1], [0, 2]]) {
      saveDegree = degree;
      const { item, w, target } = setup();
      await run(w, item);
      expect(target.getCondition('stupefied').value).toBe(value);
      expect(expiryOf(w)).toEqual([expect.objectContaining({ targetId: 'f1', conditionSlug: 'stupefied', expiresAtWorldTime: NOW + 604800, source: 'Drain Dreams' })]);
    }
  });
  it('a successful save records no expiry; raising an existing Stupefied records no new one (#2793)', async () => {
    saveDegree = 2;
    const a = setup();
    await run(a.w, a.item);
    expect(expiryOf(a.w)).toEqual([]);
    saveDegree = 1;
    const b = setup({ stupefied: 2 });
    await run(b.w, b.item);
    expect(expiryOf(b.w)).toEqual([]);
  });
  it('an already Stupefied target gets no healing and rises by 1', async () => {
    for (const degree of [1, 0]) {
      saveDegree = degree;
      const { item, w, target } = setup({ stupefied: 2 });
      const { result } = await run(w, item);
      expect(result.performed).toBe(true);
      expect(target.getCondition('stupefied').value).toBe(3);
      expect(w.actor.system.attributes.hp.value).toBe(10);
    }
  });
  it('is capped at Stupefied 5', async () => {
    saveDegree = 0;
    const { item, w, target } = setup({ stupefied: 5 });
    await run(w, item);
    expect(target.getCondition('stupefied').value).toBe(5);
    expect(w.actor.system.attributes.hp.value).toBe(10);
    const { item: i4, w: w4, target: t4 } = setup({ stupefied: 4 });
    await run(w4, i4);
    expect(t4.getCondition('stupefied').value).toBe(5);
  });
  it('frequency is decremented once and the usage card posted once', async () => {
    saveDegree = 1;
    const { item, w } = setup({}, 1);
    await run(w, item);
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(item.system.frequency.value).toBe(0);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
});

describe('stale history or target at execution (#1688)', () => {
  it('a history that no longer holds aborts with nothing spent', async () => {
    const item = realItem("Paracountess's Parry");
    const w = world(item, { log: logOf(arcane) });
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    w.flags.creatureEvents.c1 = logOf(ev()); // another action since
    const out = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
    expect(out).toEqual({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('a defeated or changed target aborts with nothing spent', async () => {
    saveDegree = 1;
    const item = realItem('Drain Dreams', 0, { system: { frequency: { max: 1, per: 'round', value: 1 } } });
    const w = world(item, { log: logOf(ev({ limb: 'jaws', name: 'jaws' })) });
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    w.foe('f1').isDefeated = true;
    const out = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
    expect(out).toEqual({ performed: false });
    expect(w.foe('f1').actor.saves.will.roll).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    const wrong = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: 'someone-else' });
    expect(wrong).toEqual({ performed: false });
  });
  it('an unknown item id or a description changed since the offer aborts', async () => {
    const item = realItem("Paracountess's Parry");
    const w = world(item, { log: logOf(arcane) });
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    item.system.description.value += ' changed';
    expect(await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId })).toEqual({ performed: false });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: 'nope', targetId: null })).toEqual({ performed: false });
  });
});

describe('Drain Dreams once per round, end to end through the funnel (#1688)', () => {
  const PICKS = [{ type: 'npcSelf', slug: 'drain-dreams', targetId: 'f1', rationale: 'drain' }];
  it('executing it records an ability event, blocks a second use this turn, and is offered again next turn', async () => {
    saveDegree = 1;
    const item = realItem('Drain Dreams', 0, { id: 'ab1', system: { frequency: { max: 1, per: 'round', value: 1 } } });
    item.uuid = 'Actor.npc.Item.ab1';
    item.id = 'ab1';
    const npc = makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1, action: [item] });
    npc.actor.items = [item];
    npc.actor.system.attributes.hp = { value: 10, max: 100 };
    npc.actor.applyDamage = vi.fn(async ({ damage }) => { const h = npc.actor.system.attributes.hp; h.value = Math.min(h.max, h.value - damage); });
    npc.actor.getRollData = () => ({});
    const foe = makeCombatant({ id: 'f1', gx: 2, gy: 1, disposition: 1, type: 'character' });
    foe.actor.getCondition = () => null;
    foe.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: saveDegree })) } };
    foe.actor.setFlag = vi.fn(async () => {});
    const combat = makeCombat(npc, [foe], { picks: PICKS, actionsRemaining: 3, width: 12 });
    combat.turns = [npc, foe];
    const jaws = ev({ limb: 'jaws', name: 'jaws', round: 1 });
    await combat.setFlag(MODULE_ID, 'creatureEvents', { npc: logOf(jaws) });

    await applyAgentDecision(combat, 'npc', 'npcSelf:ab1:f1', 'drain');

    const afterUse = combat.getFlag(MODULE_ID, 'creatureEvents').npc;
    const recorded = afterUse.current.at(-1);
    expect(recorded).toMatchObject({ kind: 'ability', name: 'Drain Dreams' });
    expect(item.toMessage).toHaveBeenCalledTimes(1);

    // Another successful jaws Strike after it, same turn: the once-per-round gate (the log, not only the item
    // frequency) keeps it unavailable. Restore the item's frequency to show the log alone blocks it.
    item.system.frequency.value = 1;
    const again = appendEvent(afterUse, jaws);
    await combat.setFlag(MODULE_ID, 'creatureEvents', { npc: again });
    expect(await eventHistoryCandidate(combat, npc, item)).toBeNull();
    expect((await computeNpcSelfEntries(combat, npc, 3)).filter((e) => e.family === 'eventHistory')).toEqual([]);

    // Next turn: the log rolls (the use is now in `previous`), PF2e's frequency refresh restores the use.
    const next = appendEvent(rollTurn(again), jaws);
    await combat.setFlag(MODULE_ID, 'creatureEvents', { npc: next });
    expect(await eventHistoryCandidate(combat, npc, item)).not.toBeNull();
    expect((await computeNpcSelfEntries(combat, npc, 3)).filter((e) => e.family === 'eventHistory')).toHaveLength(1);
  });
});

describe('Create Opening (#3609)', () => {
  const INCOMING = validateIncomingEndsTable(load('data/effect-incoming-attack-ends.json')).entries;
  beforeEach(() => setIncomingEndsTable(INCOMING));
  afterEach(() => setIncomingEndsTable(null));
  it.each([0, 1])('is offered after a Strike that hit (the %s text), and lands on the struck opponent, not on the creature', async (n) => {
    const item = realItem('Create Opening', n);
    const w = world(item, { log: logOf(ev()) });
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.foe('f1').actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = w.foe('f1').actor.createEmbeddedDocuments.mock.calls[0];
    expect(globalThis.fromUuid).toHaveBeenCalledWith('Compendium.pf2e.bestiary-effects.Item.IPfr5O7bTwJhRB5v');
    expect(source.system.context.origin.actor).toBe('Actor.c1');
    expect(source.system.context.target.actor).toBe('Actor.f1');
  });
  it('the created effect carries the incoming-attack stamp and the extra-reaction record, both naming the creature (live-shaped pack effect: slug from the id-less name)', async () => {
    const item = realItem('Create Opening', 0);
    globalThis.fromUuid = vi.fn(async () => ({
      slug: 'effect-create-opening', name: 'Effect: Create Opening',
      toObject() { return { _id: 'IPfr5O7bTwJhRB5v', name: 'Effect: Create Opening', type: 'effect', system: { description: { value: '<p>You take a –2 status penalty to AC against the next Strike made against you.</p>' }, rules: [{ key: 'FlatModifier', selector: 'ac', type: 'status', value: -2 }], duration: { unit: 'rounds', value: 1, expiry: 'turn-start' } }, flags: {} }; },
    }));
    const w = world(item, { log: logOf(ev()) });
    await run(w, item);
    const [, [source]] = w.foe('f1').actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ['strike'], attacker: 'any', sourceId: 'c1' });
    expect(source.flags[MODULE_ID].createOpening).toEqual({ sourceActorId: 'c1', extraReactionSpent: false });
    expect(source.flags[MODULE_ID].agentSelfEffect).toBe(true);
  });
  it('is not offered after a missed Strike or when the last action was not a Strike', async () => {
    const item = realItem('Create Opening', 0);
    const miss = world(item, { log: logOf(ev({ outcome: 'failure' })) });
    expect(await eventHistoryCandidate(miss.combat, miss.npc, item)).toBeNull();
    const other = world(item, { log: logOf(arcane) });
    expect(await eventHistoryCandidate(other.combat, other.npc, item)).toBeNull();
  });
  it('is not offered with no standing opponent in the log, or when that opponent already has this creature\'s effect', async () => {
    const item = realItem('Create Opening', 0);
    const gone = world(item, { log: logOf(ev({ targetIds: ['nobody'] })) });
    expect(await eventHistoryCandidate(gone.combat, gone.npc, item)).toBeNull();
    const dead = world(item, { log: logOf(ev()), foes: [{ id: 'f1', defeated: true }] });
    expect(await eventHistoryCandidate(dead.combat, dead.npc, item)).toBeNull();
    const w = world(item, { log: logOf(ev()) });
    w.foe('f1').actor.itemTypes.effect.push({ type: 'effect', slug: 'other', name: 'Effect: Create Opening', flags: {}, system: { context: { origin: { item: item.uuid } } } });
    expect(await eventHistoryCandidate(w.combat, w.npc, item)).toBeNull();
  });
  it('a changed text is not offered', async () => {
    const item = realItem('Create Opening', 0);
    item.system.description.value += '<p>Extra.</p>';
    const w = world(item, { log: logOf(ev()) });
    expect(await eventHistoryCandidate(w.combat, w.npc, item)).toBeNull();
  });
  it('a creature with a missing log target spends nothing', async () => {
    const item = realItem('Create Opening', 0);
    const w = world(item, { log: logOf(ev()) });
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    w.combat.combatants = w.combat.combatants.filter((c) => c.id !== 'f1');
    const out = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
    expect(out).toEqual({ performed: false });
    expect(item.toMessage).not.toHaveBeenCalled();
  });
});

describe("Distracting Halfling (#3610)", () => {
  const INCOMING = validateIncomingEndsTable(load('data/effect-incoming-attack-ends.json')).entries;
  const two = () => logOf(ev(), ev({ index: 1, kind: 'move', name: 'stride', targetIds: [], damagedIds: [] }));
  let outcome;
  beforeEach(() => {
    setIncomingEndsTable(INCOMING);
    outcome = 'success';
    globalThis.game.pf2e = { actions: { tumbleThrough: vi.fn((o) => { if (outcome === 'throw') throw new Error('no action'); o.callback({ outcome }); }) } };
  });
  afterEach(() => setIncomingEndsTable(null));
  function krell(opts = {}) {
    const item = realItem('Distracting Halfling');
    const w = world(item, { log: two(), ...opts });
    w.actor.system.attributes.speed = { value: 25 };
    w.npc.token.update = vi.fn(async function (c) { Object.assign(this, c); });
    const foe = w.foe('f1');
    for (const c of w.combat.combatants) if (c.id !== 'c1') c.actor.getStatistic = (s) => (s === 'reflex' ? { dc: { value: 19 } } : null);
    return { item, w, foe };
  }
  it('is offered at two actions this turn and not at one, nor on previous-turn actions alone', async () => {
    const { item, w } = krell();
    expect(await eventHistoryCandidate(w.combat, w.npc, item)).toMatchObject({ targetId: 'f1' });
    const one = world(item, { log: logOf(ev()) });
    one.actor.system.attributes.speed = { value: 25 };
    expect(await eventHistoryCandidate(one.combat, one.npc, item)).toBeNull();
    const prev = world(item, { log: { current: [], previous: [ev(), ev({ index: 1 })], heldHpAtTurnEnd: {} } });
    prev.actor.system.attributes.speed = { value: 25 };
    expect(await eventHistoryCandidate(prev.combat, prev.npc, item)).toBeNull();
  });
  it('#3610 (live): a log written by the real event builder from a Stride ("moved") and a Demoralize maneuver result counts as two actions, and the ability is listed with one action left', async () => {
    const stride = buildEvent({ type: 'stride', posture: 'approach', targetId: 'f1' }, 'moved', { round: 2, index: 0, worldTime: 990, move: { mode: 'land', feet: 10 } });
    const demoralize = buildEvent({ type: 'maneuver', slug: 'demoralize', targetId: 'f1' }, { outcome: 'success', text: 'frightened 1', targetWasProne: undefined }, { round: 2, index: 1, worldTime: 990 });
    expect(stride).not.toBeNull();
    expect(demoralize).not.toBeNull();
    const { item, w } = krell({ log: logOf(stride, demoralize), foes: [{ id: 'f1', square: 1 }, { id: 'f2', square: 6 }] });
    const entries = await computeNpcSelfEntries(w.combat, w.npc, 1);
    expect(entries.map((e) => e.name)).toContain('Distracting Halfling');
    expect(await computeNpcSelfEntries(w.combat, w.npc, 0)).toEqual([]);
    expect(item.name).toBe('Distracting Halfling');
  });
  it('#3610 (live): the live NPC has no system.attributes.speed (the derived land speed is system.movement.speeds.land.value), and the ability is still offered', async () => {
    const { item, w } = krell();
    delete w.actor.system.attributes.speed;
    w.actor.system.movement = { speeds: { land: { value: 25, type: 'land' } } };
    expect(await eventHistoryCandidate(w.combat, w.npc, item)).toMatchObject({ targetId: 'f1' });
    w.actor.system.movement.speeds.land.value = 5; // a foe past the Speed is still refused
    const far = krell({ foes: [{ id: 'far', square: 9 }] });
    delete far.w.actor.system.attributes.speed;
    far.w.actor.system.movement = { speeds: { land: { value: 25 } } };
    expect(await eventHistoryCandidate(far.w.combat, far.w.npc, far.item)).toBeNull();
  });
  it('chooses the nearest standing opponent within Speed, never one past it, one already affected or a defeated one', async () => {
    const { item, w } = krell({ foes: [{ id: 'near', square: 2 }, { id: 'adj', square: 1 }, { id: 'far', square: 9 }, { id: 'dead', square: 1, defeated: true }] });
    expect((await eventHistoryCandidate(w.combat, w.npc, item)).targetId).toBe('adj');
    w.foe('adj').actor.itemTypes.effect.push({ flags: { [MODULE_ID]: { distractingHalfling: { sourceActorId: 'c1' } } } });
    expect((await eventHistoryCandidate(w.combat, w.npc, item)).targetId).toBe('near');
    const lone = krell({ foes: [{ id: 'far', square: 9 }] });
    expect(await eventHistoryCandidate(lone.w.combat, lone.w.npc, lone.item)).toBeNull();
  });
  it('a success rolls the system Tumble Through at the target\'s Reflex DC, applies the stamped Off-Guard effect and places Krell past the target', async () => {
    const { item, w, foe } = krell();
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true, tone: 'success', attacks: 0 });
    const call = globalThis.game.pf2e.actions.tumbleThrough.mock.calls[0][0];
    expect(call.difficultyClass).toEqual({ value: 19 });
    expect(call.actors).toEqual([w.actor]);
    const [type, [source]] = foe.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(source.system.slug).toBe('effect-distracting-halfling');
    expect(source.system.rules).toEqual([{ key: 'GrantItem', uuid: conditionItemUuid('off-guard'), inMemoryOnly: true }]);
    expect(source.system.duration).toMatchObject({ unit: 'rounds', value: 1, expiry: 'turn-start' });
    expect(source.system.context.origin.actor).toBe('Actor.c1');
    expect(source.system.context.target.actor).toBe('Actor.f1');
    expect(source.flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ['strike', 'spell'], attacker: 'any', sourceId: 'c1' });
    expect(w.npc.token.update).toHaveBeenCalledWith({ x: 200, y: expect.any(Number) }, { pf2edcScripted: true });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('a failed check applies nothing and moves nobody, but the action is spent (the roll was made)', async () => {
    for (const degree of ['failure', 'criticalFailure']) {
      outcome = degree;
      const { item, w, foe } = krell();
      const { result } = await run(w, item);
      expect(result).toMatchObject({ performed: true, tone: 'failure' });
      expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(w.npc.token.update).not.toHaveBeenCalled();
    }
  });
  it('no outcome (the action throws or times out) does nothing and spends nothing', async () => {
    outcome = 'throw';
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { item, w, foe } = krell();
    const live = await eventHistoryCandidate(w.combat, w.npc, item);
    const res = await executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: live.targetId });
    err.mockRestore();
    expect(res).toMatchObject({ performed: false });
    expect(foe.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it('with no free square past the target the effect still applies and the GM is told to place Krell', async () => {
    const { item, w, foe } = krell({ foes: [{ id: 'f1', square: 1 }, { id: 'b1', square: 2 }, { id: 'b2', square: 2 }, { id: 'b3', square: 2 }] });
    for (const [i, id] of ['b1', 'b2', 'b3'].entries()) w.foe(id).token.y = (i - 1) * 100;
    const { result } = await run(w, item);
    expect(result).toMatchObject({ performed: true });
    expect(result.gmNote).toMatch(/the GM places c1/);
    expect(foe.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(w.npc.token.update).not.toHaveBeenCalled();
  });
  it('an effect that cannot be created leaves a GM note to apply it by hand, and a refused move is reported too', async () => {
    const { item, w, foe } = krell();
    foe.actor.createEmbeddedDocuments = vi.fn(async () => []);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = await run(w, item);
    err.mockRestore();
    expect(result).toMatchObject({ performed: true, tone: 'failure' });
    expect(result.gmNote).toMatch(/could not apply its effect to f1/);
  });
  it('a changed pack text is not offered, and the module text is the one the incoming-attack row pins', async () => {
    const { item, w } = krell();
    item.system.description.value += '<p>Extra.</p>';
    expect(await eventHistoryCandidate(w.combat, w.npc, item)).toBeNull();
    expect(INCOMING.find((e) => e.effectSlug === 'effect-distracting-halfling').descriptionHash).toBe(descriptionHash(DISTRACTING_HALFLING_TEXT));
  });
  it('a troop target gets the effect on every segment', async () => {
    const { item, w, foe } = krell();
    const segs = [troopSeg('s2'), troopSeg('s3')];
    foe.actor.type = 'npc';
    foe.actor.system.traits.value = ['troop'];
    foe.actor.otherSegments = segs;
    foe.tokens = [foe.token];
    await run(w, item);
    expect(foe.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    for (const sg of segs) expect(sg.createEmbeddedDocuments, sg.id).toHaveBeenCalledTimes(1);
  });
});
