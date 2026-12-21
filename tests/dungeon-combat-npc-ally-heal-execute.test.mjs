// tests/dungeon-combat-npc-ally-heal-execute.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { executeNpcSelfCandidate, cleanupAgentSelfEffects } from '../scripts/dungeon-combat.mjs';
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from './helpers/feat-execution-fixture.mjs';

// #1056: executeNpcSelfCandidate's allyHeal branch (Dero Medicine, real
// compiled text from the #934 coverage slice).
const { entries: SLICE } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-self-ability-slice.json', import.meta.url), 'utf8'),
);
const EFFECT_UUID = 'Compendium.pf2e.bestiary-effects.Item.vqKBIflXiAmCx5QQ';
const HOUR = { expiry: 'turn-start', sustained: false, unit: 'hours', value: 1 };

function medicine() {
  const entry = SLICE.find((e) => e.actor === 'Dero Stalker' && e.name === 'Dero Medicine');
  return {
    ...structuredClone(entry.item), id: 'dm1', slug: 'dero-medicine', uuid: 'Actor.npc.Item.dm1',
    getOriginData: () => ({ rollOptions: [] }),
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

let rollTotal;
beforeEach(() => {
  installGlobals();
  rollTotal = 9;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = rollTotal; }
    async evaluate() { return this; }
    async toMessage() { Roll.posted.push(this.formula); }
  };
  globalThis.Roll.posted = [];
  const doc = {
    slug: 'effect-dero-medicine', name: 'Effect: Dero Medicine',
    system: { rules: [{ key: 'Weakness', type: 'slashing', value: 2 }], duration: HOUR },
    toObject() { return { _id: 'orig', name: this.name, type: 'effect', system: { rules: [], duration: { ...HOUR } } }; },
  };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? doc : null));
});

function hurt(c, value, max = 40) {
  c.actor.system.attributes.hp = { value, max };
  // applyDamage heals (negative damage) and clamps at max, like the system.
  c.actor.applyDamage = vi.fn(async ({ damage }) => {
    const hp = c.actor.system.attributes.hp;
    hp.value = Math.min(hp.max, hp.value - damage);
  });
  c.actor.setFlag = vi.fn(async () => {});
  c.actor.getRollData = () => ({});
  return c;
}

function setup({ allyHp = 10, selfHp = 40 } = {}) {
  const item = medicine();
  const npc = hurt(makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1 }), selfHp);
  npc.actor.uuid = 'Actor.npc';
  npc.actor.items = [item, { name: 'Cytillesh Toolkit', system: { equipped: { carryType: 'worn', handsHeld: 0 } } }];
  npc.actor.itemTypes.action = [item];
  npc.actor.itemTypes.melee = [];
  const ally = hurt(makeCombatant({ id: 'ally', gx: 2, gy: 1, disposition: -1 }), allyHp);
  ally.actor.uuid = 'Actor.ally';
  ally.actor.itemTypes.melee = [];
  const combat = makeCombat(npc, [ally], { picks: [] });
  combat.turns = [npc, ally];
  return { npc, ally, item, combat };
}
const pick = (targetId) => ({ type: 'npcSelf', family: 'allyHeal', itemId: 'dm1', targetId });

describe('applyNpcAllyHeal (#1056)', () => {
  it('heals the ally, creates the effect with the actor as origin, writes the immunity flag', async () => {
    const { npc, ally, combat } = setup();
    const result = await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(result).toMatchObject({ performed: true, healed: 9, text: 'heals ally for 9 HP', attacks: 0 });
    expect(ally.actor.system.attributes.hp.value).toBe(19);
    expect(Roll.posted).toEqual(['2d8']);
    const created = ally.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(created.system.context.origin.actor).toBe('Actor.npc');
    expect(created.system.context.target.actor).toBe('Actor.ally');
    expect(ally.actor.setFlag).toHaveBeenCalledWith(MODULE_ID, 'abilityImmunity', { 'dero-medicine': 1000 + 3600 });
    expect(npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('heals itself when the target is the actor', async () => {
    const { npc, combat } = setup({ selfHp: 20 });
    const result = await executeNpcSelfCandidate(combat, npc, pick('npc'));
    expect(result).toMatchObject({ performed: true, healed: 9 });
    expect(npc.actor.system.attributes.hp.value).toBe(29);
    // rider effect + the #1210 immunity mirror
    expect(npc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(2);
  });

  it('reports the HP actually regained, not the roll total, for a target 1 HP below max', async () => {
    const { npc, ally, combat } = setup({ allyHp: 39 });
    rollTotal = 17;
    const result = await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(result.healed).toBe(1);
    expect(result.text).toBe('heals ally for 1 HP');
    expect(ally.actor.system.attributes.hp.value).toBe(40);
  });

  it('spends nothing when the target moved out of reach', async () => {
    const { npc, ally, combat } = setup();
    ally.token.x = 6 * 100;
    const result = await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(result).toEqual({ performed: false });
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
    expect(ally.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('spends nothing when the target already carries the effect', async () => {
    const { npc, ally, combat } = setup();
    ally.actor.itemTypes.effect.push({ slug: 'effect-dero-medicine' });
    expect(await executeNpcSelfCandidate(combat, npc, pick('ally'))).toEqual({ performed: false });
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
  });

  it('a failed effect creation still heals, tells the GM and writes the immunity flag', async () => {
    const { npc, ally, combat } = setup();
    ally.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    const result = await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(result.performed).toBe(true);
    expect(result.healed).toBe(9);
    expect(result.gmNote).toMatch(/could not apply/);
    expect(ally.actor.setFlag).toHaveBeenCalledWith(MODULE_ID, 'abilityImmunity', { 'dero-medicine': 4600 });
  });

  it('merges into existing immunity entries and drops expired ones', async () => {
    const { npc, ally, combat } = setup();
    ally.actor.flags = { [MODULE_ID]: { abilityImmunity: { other: 9999, stale: 5 } } };
    await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(ally.actor.setFlag).toHaveBeenCalledWith(MODULE_ID, 'abilityImmunity', { other: 9999, 'dero-medicine': 4600 });
  });

  it('the finite 1-hour effect survives combat-end cleanup', async () => {
    const { npc, ally, combat } = setup();
    await executeNpcSelfCandidate(combat, npc, pick('ally'));
    const created = ally.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    ally.actor.itemTypes.effect.push({ id: 'e1', name: created.name, flags: created.flags, system: { duration: created.system.duration } });
    await cleanupAgentSelfEffects(combat);
    expect(ally.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('applyNpcAllyHeal immunity mirror (#1210)', () => {
  it('adds an Immune effect for the healed ally and leaves abilityImmunity as before', async () => {
    const { npc, ally, combat } = setup();
    await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(ally.actor.setFlag).toHaveBeenCalledWith(MODULE_ID, 'abilityImmunity', { 'dero-medicine': 1000 + 3600 });
    const mirror = ally.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]).find((s) => s.name.startsWith('Immune:'));
    expect(mirror.system.duration).toMatchObject({ value: 1, unit: 'hours' });
    expect(mirror.flags[MODULE_ID].endsWithCombat).toBeUndefined(); // #2906: a 1-hour window lasts its stated duration, not the encounter
  });
});

// #3479: a troop ally is several unlinked tokens, each with its own synthetic actor and items. LIVE (ops-verifier, Oprak Firestorm
// Battalion): `combatant.tokens` holds ONE entry; the other segments' actors are only reachable as the Array `actor.otherSegments`.
describe('applyNpcAllyHeal on a troop ally (#3479)', () => {
  function segment(id) {
    const seg = { id, uuid: `Actor.${id}`, type: 'npc', name: id, flags: {}, system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, otherSegments: [] };
    seg.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...structuredClone(s), id: `${id}-fx${seg.itemTypes.effect.length + i}`, parent: seg }; seg.itemTypes.effect.push(d); return d; }));
    return seg;
  }
  function troopSetup({ dropOwn = false } = {}) {
    const w = setup();
    const own = w.ally.actor;
    own.type = 'npc';
    own.system.traits = { value: ['troop'] };
    own.otherSegments = [segment('s1'), segment('s2')];
    for (const o of own.otherSegments) o.otherSegments = [own, ...own.otherSegments.filter((x) => x !== o)];
    if (dropOwn) own.createEmbeddedDocuments = vi.fn(async () => []);
    return w;
  }
  it('the rider effect lands on every segment actor of a troop ally', async () => {
    const { npc, ally, combat } = troopSetup();
    const result = await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toBeUndefined();
    expect(ally.actor.itemTypes.effect.filter((e) => e.name === 'Effect: Dero Medicine')).toHaveLength(1);
    for (const o of ally.actor.otherSegments) expect(o.itemTypes.effect.map((e) => e.name), o.id).toEqual(['Effect: Dero Medicine']);
  });
  it('the own segment dropping it (immune, resolves []) still heals but tells the GM; no other segment gets the effect', async () => {
    const { npc, ally, combat } = troopSetup({ dropOwn: true });
    const result = await executeNpcSelfCandidate(combat, npc, pick('ally'));
    expect(result).toMatchObject({ performed: true, healed: 9 });
    expect(result.gmNote).toMatch(/could not apply/);
    for (const o of ally.actor.otherSegments) expect(o.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
