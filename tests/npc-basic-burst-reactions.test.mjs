// tests/npc-basic-burst-reactions.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, applyBasicSaveDamage } from '../scripts/dungeon-combat.mjs';
import { validateBasicBurstTable, setBasicBurstTable } from '../scripts/npc-basic-burst.mjs';
import { setDamageReactionsCore } from '../scripts/damage-reactions.mjs';
import { buildNpcSelfVocabulary } from '../scripts/agent-candidates.mjs';
import { placementNoteLines } from '../scripts/combat-leaves-2.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #4305: Skeleton Infantry's Hurl Javelins! (an npcSelf basic-save burst) through the REAL vocabulary builder, executor and applyBasicSaveDamage, from the real pf2e pack
// item and the shipped table. Live: a 36-damage burst offered NO enemy damage reaction (#4236) and printed NO placement note (#4242).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const PACK = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-monster-core-2/skeleton-infantry.json`, 'utf8'));
const TABLE = validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).entries;
const THRESHOLDS = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }]; // pf2e's derived system.attributes.hp.thresholds

let degrees; // target id -> PF2e degreeOfSuccess (0 critical failure .. 3 critical success)
let hits; // [{ id, formula, mult, rollOptions, outcome }] one per applyDamage call
beforeEach(() => {
  installGlobals();
  setBasicBurstTable(TABLE);
  degrees = {};
  hits = [];
  class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; this.options = {}; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 12, formula: m[1] })); this.total = 12 * (this.instances.length || 1); return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, this.mult * mult); }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
});
afterEach(() => setBasicBurstTable(null));

const NAMES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const CELL = 100;
function sceneWith(templates = new Map()) {
  const scene = {
    id: 's1', grid: { size: CELL, distance: 5 },
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => { const id = `t${templates.size + i}`; templates.set(id, d); return { id }; })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  globalThis.game.scenes = { viewed: { id: 's1' } };
  globalThis.canvas = { templates: { get: (id) => {
    const d = templates.get(id);
    if (!d) return undefined;
    const reach = (d.distance / 5) * CELL; // a circle of `distance` feet
    return { shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= reach } };
  } } };
  return scene;
}
function actorOf(id, { type = 'npc', traits = [], hp = 100, max = 100 } = {}) {
  const store = new Map();
  return {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [] },
    system: { attributes: { hp: { value: hp, max, temp: 0 } }, traits: { value: traits } },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    applyDamage: vi.fn(async ({ damage, rollOptions, outcome }) => { hits.push({ id, formula: damage.formula, mult: damage.mult, rollOptions, outcome }); }),
    update: vi.fn(async () => {}), getRollData: () => ({}), createEmbeddedDocuments: vi.fn(async () => []),
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async () => {
      const outcome = NAMES[degrees[id] ?? 1];
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: degrees[id] ?? 1 };
    }) } },
  };
}
const salvo = () => ({ ...structuredClone(PACK.items.find((i) => i.name === 'Hurl Javelins!')), uuid: 'Actor.troop.Item.salvo', slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) });

/** The Orc Skullcrushers troop at (0, 0) (ONE combatant with three segment tokens); `foes`/`allies`: id -> [cell x, cell y]; `undead`: foe ids. */
function world({ foes = {}, allies = {}, undead = [], hp = 120, item = salvo() } = {}) {
  const scene = sceneWith();
  const actor = actorOf('troop', { traits: PACK.system.traits.value, hp, max: 120 });
  actor.system.attributes.hp.thresholds = THRESHOLDS;
  item.id = item.id ?? 'salvo';
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (id, [x, y], disposition) => ({ id: `tok-${id}`, x: x * CELL, y: y * CELL, width: 1, height: 1, disposition, uuid: `Scene.s1.Token.${id}`, setFlag: vi.fn(async () => {}), getFlag: () => undefined });
  const mk = (id, sq, disposition, type, traits) => ({ id, name: id, isDefeated: false, actor: actorOf(id, { type, traits }), token: tok(id, sq, disposition) });
  const troop = { id: 'troop', name: 'Orc Skullcrushers', isDefeated: false, actor, token: tok('troop', [0, 0], -1) };
  troop.tokens = [troop.token, tok('seg2', [0, 1], -1), tok('seg3', [1, 0], -1)];
  const foeCs = Object.entries(foes).map(([id, sq]) => mk(id, sq, 1, 'character', undead.includes(id) ? ['undead'] : ['humanoid']));
  const friends = Object.entries(allies).map(([id, sq]) => mk(id, sq, -1, 'npc', ['humanoid']));
  const flags = { agentTurnState: { combatantId: 'troop', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = { id: 'cb', round: 2, turn: 0, scene, combatants: [troop, ...foeCs, ...friends], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  troop.combat = combat; // live: a Combatant knows its Combat
  return { combat, troop, actor, item, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const offered = (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.troop, remaining);
const run = async (w, entry) => executeNpcSelfCandidate(w.combat, w.troop, { type: 'npcSelf', family: entry.family, itemId: entry.itemId, targetId: entry.targetId });
let reactions; // the injected damage-reaction seam
beforeEach(() => {
  reactions = { resolveAllyProtection: vi.fn(async () => ({})), applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)) };
  setDamageReactionsCore(reactions);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { setDamageReactionsCore(null); vi.restoreAllMocks(); });

describe('Hurl Javelins! offers the damaged creature its damage reactions (#4305)', () => {
  it('is the real pack item, hash-pinned to the shipped row', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ family: 'basicBurst', name: 'Hurl Javelins!' })]);
  });
  it('each damaged foe goes through resolveAllyProtection (the troop is the attacker) and applyDamageWithProtection, not a bare applyDamage', async () => {
    const w = world({ foes: { e1: [5, 0], e2: [6, 0] } });
    const [entry] = await offered(w);
    await run(w, entry);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(2);
    for (const call of reactions.resolveAllyProtection.mock.calls) {
      expect(call[1]).toBe(w.troop);
      expect(['e1', 'e2']).toContain(call[2].id);
      expect(call[3]).toMatchObject({ allowNpc: true, allowPlayers: true });
    }
    expect(reactions.applyDamageWithProtection).toHaveBeenCalledTimes(2);
    expect(hits.map((h) => h.id).sort()).toEqual(['e1', 'e2']);
  });
  it('a negated hit (Iron Command) applies no damage', async () => {
    reactions.applyDamageWithProtection = vi.fn(async () => {});
    const w = world({ foes: { e1: [5, 0] } });
    const [entry] = await offered(w);
    await run(w, entry);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(hits).toEqual([]);
  });
  it('a critical success takes no damage and offers no reaction', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    degrees = { e1: 3 };
    const [entry] = await offered(w);
    await run(w, entry);
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });
  it('the area-damage option and the scaled outcome still reach applyDamage', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    degrees = { e1: 2 };
    const [entry] = await offered(w);
    await run(w, entry);
    expect(hits).toHaveLength(1);
    expect([...hits[0].rollOptions]).toEqual(['area-damage']);
    expect(hits[0].mult).toBe(0.5);
  });
  it('a reaction failure falls back to plain damage (never loses it)', async () => {
    reactions.resolveAllyProtection = vi.fn(async () => { throw new Error('boom'); });
    const w = world({ foes: { e1: [5, 0] } });
    const [entry] = await offered(w);
    await run(w, entry);
    expect(hits).toHaveLength(1);
  });
});

describe('Hurl Javelins! carries its placement note to the candidate (#4305)', () => {
  const measured = (entry) => ({ ...entry, placementNote: { label: 'Hurl Javelins!', why: 'most foes caught', chosen: { centre: 'F1', radiusFeet: 10, foes: 1, allies: 0, rows: [] }, others: [] } });
  it('the vocabulary builder keeps the entry\'s placementNote on its candidate', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    const [entry] = await offered(w);
    const [candidate] = buildNpcSelfVocabulary({ npcSelfEntries: [measured(entry)] });
    expect(candidate.placementNote).toMatchObject({ label: 'Hurl Javelins!', why: 'most foes caught' });
    expect(placementNoteLines(candidate).length).toBeGreaterThan(0);
  });
  it('an entry with no note gets none', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    const [entry] = await offered(w);
    delete entry.placementNote;
    const [candidate] = buildNpcSelfVocabulary({ npcSelfEntries: [entry] });
    expect(candidate.placementNote).toBeUndefined();
  });
});

describe('applyBasicSaveDamage offerReactions (#4305)', () => {
  const roll = () => ({ total: 12, instances: [], alter: vi.fn(async () => roll()) });
  const victim = (over = {}) => ({ id: 'v', name: 'V', token: { id: 'tk' }, actor: { id: 'va', type: 'npc', system: { attributes: { hp: { value: 50, max: 50 } } }, applyDamage: vi.fn(async () => {}) }, ...over });
  const attacker = (over = {}) => ({ id: 'a', name: 'A', combat: { id: 'c' }, actor: { id: 'aa' }, ...over });
  it('with the option and a combat it offers reactions', async () => {
    const v = victim();
    await applyBasicSaveDamage(roll(), 'failure', v, attacker(), { offerReactions: true });
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(v.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(v.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: 'failure', token: v.token }); // the same args as the plain path
  });
  it('without the option (every other caller) no reaction is offered and the damage still applies', async () => {
    const v = victim();
    await applyBasicSaveDamage(roll(), 'failure', v, attacker());
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(v.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(v.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: 'failure', token: v.token });
  });
  it('an attacker with no combat, or none, keeps the plain call', async () => {
    const v = victim();
    await applyBasicSaveDamage(roll(), 'failure', v, attacker({ combat: undefined }), { offerReactions: true });
    await applyBasicSaveDamage(roll(), 'failure', v, null, { offerReactions: true });
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(v.actor.applyDamage).toHaveBeenCalledTimes(2);
  });
  it('a troop segment view (its damage actor is the real combatant\'s, not the view\'s) keeps the plain call to that actor', async () => {
    const real = { actor: { id: 'real', type: 'npc', system: { attributes: { hp: { value: 50, max: 50 } } }, applyDamage: vi.fn(async () => {}) } };
    const v = victim({ segmentTokenId: 'seg', realCombatant: real });
    await applyBasicSaveDamage(roll(), 'failure', v, attacker(), { offerReactions: true });
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(real.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(v.actor.applyDamage).not.toHaveBeenCalled();
  });
});
