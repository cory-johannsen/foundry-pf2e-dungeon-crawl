// tests/npc-check-heal-exec.test.mjs
// #1176: the checkHeal vocabulary and executor (Instinctual / Uncanny Tinker),
// against the real compiled texts from the #934 coverage slice.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, resolveCheckHealTargets, rollSkillAgainstDc } from '../scripts/dungeon-combat.mjs';
import { buildNpcSelfVocabulary } from '../scripts/agent-candidates.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

const { entries: SLICE } = JSON.parse(readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'));
const real = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
const INST = 'Compendium.pf2e.bestiary-effects.Item.TEzLEXBZzNCp6flg';
const UNCANNY = 'Compendium.pf2e.bestiary-effects.Item.BTSstQAn4Xlm1PWV';

let rollTotal;
let degreeValue;
beforeEach(() => {
  installGlobals();
  rollTotal = 7;
  degreeValue = 3;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = rollTotal; }
    async evaluate() { return this; }
    async toMessage() { globalThis.Roll.posted.push(this.formula); }
  };
  globalThis.Roll.posted = [];
  globalThis.CONFIG.Dice.rolls = [globalThis.Roll];
  Object.defineProperty(globalThis.Roll, 'name', { value: 'DamageRoll' });
  globalThis.fromUuid = vi.fn(async (uuid) =>
    [INST, UNCANNY].includes(uuid)
      ? { slug: 'effect-tinker', name: 'Effect: Tinker', toObject() { return { _id: 'o', name: 'Effect: Tinker', type: 'effect', system: { rules: [], duration: { value: 1, unit: 'minutes' } } }; } }
      : null);
});

function tinkerItem(actor, name, id = 't1') {
  return {
    ...real(actor, name), id, slug: name.toLowerCase().replace(/ /g, '-'), uuid: `Actor.npc.Item.${id}`,
    getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

/** A construct (or hazard) neighbour. */
function neighbour(id, gx, gy, { disposition = -1, hp = [10, 40], level = 1, dc = 18, type = 'npc', repaired = false, weaknesses = [] } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  const a = c.actor;
  a.traits = new Set(['construct']);
  a.itemTypes.melee = [];
  a.system.attributes.hp = { value: hp[0], max: hp[1] };
  a.system.attributes.weaknesses = weaknesses;
  a.system.details = { level: { value: level } };
  a.saves = { fortitude: { dc: { value: dc } } };
  a.flags = repaired ? { [MODULE_ID]: { tinkerRepaired: { round: 1 } } } : {};
  a.applyDamage = vi.fn(async ({ damage }) => {
    const h = a.system.attributes.hp;
    h.value = typeof damage === 'number' ? Math.min(h.max, h.value - damage) : Math.max(0, h.value - damage.total);
  });
  a.setFlag = vi.fn(async () => {});
  a.getRollData = () => ({});
  return c;
}

function setup({ who = 'Morlock', name = 'Instinctual Tinker', actorLevel = 2, extra = [] } = {}) {
  const item = tinkerItem(who, name);
  const npc = makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1 });
  npc.actor.uuid = 'Actor.npc';
  npc.actor.system.details = { level: { value: actorLevel } };
  npc.actor.system.attributes.hp = { value: 30, max: 30 };
  npc.actor.items = [item];
  npc.actor.itemTypes.action = [item];
  npc.actor.itemTypes.melee = [];
  npc.actor.getRollData = () => ({});
  npc.actor.skills.crafting = {
    roll: vi.fn(async () => ({ degreeOfSuccess: degreeValue, total: 20 })),
  };
  const combat = makeCombat(npc, extra, { picks: [] });
  combat.turns = [npc, ...extra];
  return { npc, item, combat };
}
const pick = (targetId) => ({ type: 'npcSelf', family: 'checkHeal', itemId: 't1', targetId });

describe('checkHeal vocabulary (#1176)', () => {
  it('offers a wounded adjacent allied construct, with summary and DC', async () => {
    const ally = neighbour('golem', 2, 1);
    const ctx = setup({ extra: [ally] });
    const entries = await computeNpcSelfEntries(ctx.combat, ctx.npc, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: 'checkHeal', targetId: 'golem', cost: 2 });
    expect(entries[0].summary).toBe('Tinker: repair golem (Crafting vs Fortitude DC 18) -- heal 4d6/2d6, +1 attack on crit');
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(vocab[0]).toMatchObject({ type: 'npcSelf', family: 'checkHeal', targetId: 'golem' });
  });

  it('excludes full-HP, defeated, non-construct, DC-less, far, and repair-flagged targets', async () => {
    const full = neighbour('full', 2, 1, { hp: [40, 40] });
    const dead = neighbour('dead', 0, 1);
    dead.isDefeated = true;
    const living = neighbour('living', 1, 2);
    living.actor.traits = new Set(['humanoid']);
    const noDc = neighbour('nodc', 2, 2);
    noDc.actor.saves = {};
    const far = neighbour('far', 5, 1);
    const ctx = setup({ extra: [full, dead, living, noDc, far] });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.npc, 3)).toEqual([]);
    // the repair flag only matters to a repair-limited ability
    const flagged = neighbour('flagged', 2, 1, { repaired: true });
    const eng = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [flagged] });
    expect(await computeNpcSelfEntries(eng.combat, eng.npc, 3)).toEqual([]);
    const plain = setup({ extra: [neighbour('flagged', 2, 1, { repaired: true })] });
    expect(await computeNpcSelfEntries(plain.combat, plain.npc, 3)).toHaveLength(1);
  });

  it('level gate: noSuccess drops a target above double level; noBetterThanFailure keeps it with a note', async () => {
    const big = neighbour('big', 2, 1, { level: 5 });
    const ctx = setup({ actorLevel: 2, extra: [big] });
    expect(await computeNpcSelfEntries(ctx.combat, ctx.npc, 3)).toEqual([]);
    const exactly = neighbour('exact', 2, 1, { level: 4 });
    const ok = setup({ actorLevel: 2, extra: [exactly] });
    expect(await computeNpcSelfEntries(ok.combat, ok.npc, 3)).toHaveLength(1);
    const eng = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [neighbour('titan', 2, 1, { level: 9 })] });
    const entries = await computeNpcSelfEntries(eng.combat, eng.npc, 3);
    expect(entries[0].summary).toContain("can't do better than failure: target level 9 > 2x4");
  });

  it('ranks heal targets lowest HP fraction first and caps at 3; offers damage on enemies for the engineer', async () => {
    const allies = [
      neighbour('a', 2, 1, { hp: [30, 40] }), neighbour('b', 0, 1, { hp: [5, 40] }),
      neighbour('c', 1, 2, { hp: [20, 40] }), neighbour('d', 1, 0, { hp: [10, 40] }),
    ];
    const foe = neighbour('foe', 2, 2, { disposition: 1, hp: [40, 40] });
    const eng = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [...allies, foe] });
    const targets = resolveCheckHealTargets(eng.combat, eng.npc, parseSelfAbility(eng.item).params, eng.item);
    expect(targets.map((t) => `${t.mode}:${t.combatant.id}`)).toEqual(['heal:b', 'heal:d', 'heal:c', 'damage:foe']);
    // plain Instinctual Tinker has no damage mode
    const plain = setup({ extra: [neighbour('foe', 2, 2, { disposition: 1, hp: [40, 40] })] });
    expect(await computeNpcSelfEntries(plain.combat, plain.npc, 3)).toEqual([]);
  });

  it('a hazard token with a readable Fortitude DC is offered; one without is not', async () => {
    const mkHazard = (id, dc) => {
      const actor = {
        type: 'hazard', traits: new Set(), saves: dc == null ? {} : { fortitude: { dc: { value: dc } } },
        system: { attributes: { hp: { value: 5, max: 20 } }, details: { level: { value: 1 } } }, flags: {},
        applyDamage: vi.fn(async () => {}), setFlag: vi.fn(async () => {}),
      };
      return { id, name: id, actor, x: 200, y: 100, width: 1, height: 1, disposition: -1 };
    };
    const ctx = setup();
    ctx.combat.scene.tokens = [mkHazard('trap', 15), mkHazard('nodc', null)];
    const entries = await computeNpcSelfEntries(ctx.combat, ctx.npc, 3);
    expect(entries.map((e) => e.targetId)).toEqual(['trap']);
  });
});

describe('applyNpcCheckHeal (#1176)', () => {
  it('critical success heals, creates the +1 effect, announces', async () => {
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ extra: [ally] });
    const result = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(result).toMatchObject({ performed: true, degree: 'criticalSuccess', healed: 7, target: { id: 'golem' } });
    expect(Roll.posted).toEqual(['4d6']);
    expect(ally.actor.system.attributes.hp.value).toBe(17);
    const created = ally.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(created.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(created.system.context.target.actor).toBe('Actor.golem');
    expect(npc.actor.skills.crafting.roll).toHaveBeenCalledWith({ dc: { value: 18 }, createMessage: true });
  });

  // #3489: the +1 attack effect persists on the repaired construct, so a troop construct's other segments get it too (live shape: the
  // other segments only through the Array actor.otherSegments, itemTypes.effect an Array a create pushes into).
  it('critical success: the +1 effect reaches every segment of a troop construct (#3489)', async () => {
    const ally = neighbour('golem', 2, 1);
    const segment = (id) => {
      const effects = [];
      return { id, uuid: `Actor.${id}`, type: 'npc', itemTypes: { effect: effects }, otherSegments: [],
        createEmbeddedDocuments: vi.fn(async (_t, src) => { const made = src.map((x, i) => ({ ...x, id: `${id}-${effects.length + i}` })); effects.push(...made); return made; }) };
    };
    const others = [segment('g1'), segment('g2')];
    ally.actor.itemTypes.effect = [];
    ally.actor.createEmbeddedDocuments = vi.fn(async (_t, src) => { const made = src.map((x, i) => ({ ...x, id: `g0-${i}` })); ally.actor.itemTypes.effect.push(...made); return made; });
    ally.actor.system.traits = { value: ['construct', 'troop'] };
    ally.actor.otherSegments = others;
    const { npc, combat } = setup({ extra: [ally] });
    await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect([ally.actor, ...others].map((a) => a.createEmbeddedDocuments.mock.calls.length)).toEqual([1, 1, 1]);
    for (const a of others) expect(a.createEmbeddedDocuments.mock.calls[0][1][0].flags[MODULE_ID].agentSelfEffect).toBe(true);
  });

  it('success heals without the Instinctual effect; failure does nothing; the action is still spent', async () => {
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ extra: [ally] });
    degreeValue = 2;
    const ok = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(ok).toMatchObject({ performed: true, degree: 'success', healed: 7 });
    expect(Roll.posted).toEqual(['2d6']);
    expect(ally.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    degreeValue = 1;
    const miss = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(miss).toMatchObject({ performed: true, degree: 'failure' });
    expect(miss.healed).toBeUndefined();
  });

  it('caps healing at max HP and reports HP actually regained', async () => {
    const ally = neighbour('golem', 2, 1, { hp: [39, 40] });
    ally.actor.applyDamage = vi.fn(async ({ damage }) => { ally.actor.system.attributes.hp.value = Math.min(40, 39 - damage); });
    const { npc, combat } = setup({ extra: [ally] });
    degreeValue = 2;
    const result = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(result.healed).toBe(1);
  });

  it('critical failure injures the actor, even if the target was destroyed', async () => {
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ extra: [ally] });
    degreeValue = 0;
    const result = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(result).toMatchObject({ performed: true, degree: 'criticalFailure', selfDamage: 7, tone: 'failure' });
    expect(Roll.posted).toEqual(['2d6[bludgeoning]']);
    expect(npc.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
  });

  it('a stale target (moved away / now full HP / flagged) spends nothing and never rolls', async () => {
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ extra: [ally] });
    ally.token.x = 900;
    expect(await executeNpcSelfCandidate(combat, npc, pick('golem'))).toEqual({ performed: false });
    ally.token.x = 200;
    ally.actor.system.attributes.hp.value = 40;
    expect(await executeNpcSelfCandidate(combat, npc, pick('golem'))).toEqual({ performed: false });
    expect(npc.actor.skills.crafting.roll).not.toHaveBeenCalled();
  });

  it('a roll that throws or returns nothing leaves the action unspent', async () => {
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ extra: [ally] });
    npc.actor.skills.crafting.roll = vi.fn(async () => { throw new Error('boom'); });
    expect(await executeNpcSelfCandidate(combat, npc, pick('golem'))).toEqual({ performed: false });
    npc.actor.skills.crafting.roll = vi.fn(async () => null);
    expect(await executeNpcSelfCandidate(combat, npc, pick('golem'))).toEqual({ performed: false });
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
  });

  it('effect creation failure still heals and adds a GM note', async () => {
    const ally = neighbour('golem', 2, 1);
    ally.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    const { npc, combat } = setup({ extra: [ally] });
    const result = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(result).toMatchObject({ performed: true, healed: 7 });
    expect(result.gmNote).toMatch(/could not apply/);
  });

  it('builds the fallback +1 attack effect when the linked effect does not resolve', async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ extra: [ally] });
    await executeNpcSelfCandidate(combat, npc, pick('golem'));
    const created = ally.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(created.system.rules[0]).toMatchObject({ key: 'FlatModifier', selector: 'attack-roll', type: 'circumstance', value: 1 });
    expect(created.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(created.flags[MODULE_ID].agentSelfEffect).toBe(true);
  });

  it('engineer: heals set the repair limit only when HP was restored', async () => {
    const ally = neighbour('golem', 2, 1);
    const { npc, combat } = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [ally] });
    const result = await executeNpcSelfCandidate(combat, npc, pick('golem'));
    expect(result).toMatchObject({ degree: 'criticalSuccess', healed: 7 });
    expect(Roll.posted).toEqual(['8d6']);
    expect(ally.actor.setFlag).toHaveBeenCalledWith(MODULE_ID, 'tinkerRepaired', { round: 1, sourceId: 'npc' });
    // a heal restoring nothing never sets it
    const noop = neighbour('wall', 2, 2, { hp: [10, 40] });
    noop.actor.applyDamage = vi.fn(async () => {});
    const other = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [noop] });
    rollTotal = 0;
    await executeNpcSelfCandidate(other.combat, other.npc, pick('wall'));
    expect(noop.actor.setFlag).not.toHaveBeenCalled();
  });

  it('engineer: damages an enemy construct through the normal path with the chosen type, then the defeat check', async () => {
    const foe = neighbour('foe', 2, 1, { disposition: 1, hp: [20, 20], weaknesses: [{ type: 'slashing', value: 5 }] });
    const { npc, combat } = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [foe] });
    degreeValue = 2;
    const result = await executeNpcSelfCandidate(combat, npc, pick('foe'));
    expect(result).toMatchObject({ performed: true, degree: 'success', damaged: 7, tone: 'success' });
    expect(Roll.posted).toEqual(['4d6[slashing]']);
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(foe.actor.setFlag).not.toHaveBeenCalled();
  });

  it('engineer level gate downgrades a would-be success against a high-level target', async () => {
    const titan = neighbour('titan', 2, 1, { level: 9 });
    const { npc, combat } = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [titan] });
    const result = await executeNpcSelfCandidate(combat, npc, pick('titan'));
    expect(result).toMatchObject({ performed: true, degree: 'failure' });
    expect(titan.actor.applyDamage).not.toHaveBeenCalled();
  });

  it('a critical failure against a high-level target still injures the engineer', async () => {
    const titan = neighbour('titan', 2, 1, { level: 9 });
    const { npc, combat } = setup({ who: 'Morlock Engineer', name: 'Uncanny Tinker', actorLevel: 4, extra: [titan] });
    degreeValue = 0;
    const result = await executeNpcSelfCandidate(combat, npc, pick('titan'));
    expect(result).toMatchObject({ degree: 'criticalFailure', selfDamage: 7 });
  });
});

describe('rollSkillAgainstDc (#1176)', () => {
  it('maps pf2e degreeOfSuccess 0-3 to names and passes a numeric DC', async () => {
    const roll = vi.fn(async () => ({ degreeOfSuccess: 2, total: 19 }));
    const actor = { skills: { crafting: { roll } } };
    expect(await rollSkillAgainstDc(actor, 'crafting', 17)).toEqual({ degree: 'success', total: 19 });
    expect(roll).toHaveBeenCalledWith({ dc: { value: 17 }, createMessage: true });
  });
  it('is null for a missing skill, a non-numeric DC or a roll with no degree', async () => {
    expect(await rollSkillAgainstDc({ skills: {} }, 'crafting', 17)).toBeNull();
    expect(await rollSkillAgainstDc({ skills: { crafting: { roll: vi.fn() } } }, 'crafting', undefined)).toBeNull();
    expect(await rollSkillAgainstDc({ skills: { crafting: { roll: vi.fn(async () => ({})) } } }, 'crafting', 10)).toBeNull();
  });
});
