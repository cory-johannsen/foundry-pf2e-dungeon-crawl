// tests/basic-save-damage-reactions.test.mjs
// #4318: applyBasicSaveDamage offers the damaged creature's enemy damage reactions BY DEFAULT (an enemy creature's ability damaging a creature on the other side),
// with a `reactions: false` opt-out and the plain call for every other pairing. Fixtures carry the LIVE shapes: combatants with tokens and dispositions, a Combat with
// getFlag, a Combatant that knows its Combat, an unlinked token's synthetic actor on the target.
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '../scripts/dungeon-combat.mjs'; // registers the combat seams applyBasicSaveDamage reaches
import { applyBasicSaveDamage, applyAuraBasicDamage, applyRedirectedSpell, detonateBlast } from '../scripts/combat-spell-executors.mjs';
import { offersBasicSaveReactions } from '../scripts/basic-save-reactions.mjs';
import { setDamageReactionsCore } from '../scripts/damage-reactions.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

let reactions;
let damaged; // applyDamage args per actor id
beforeEach(() => {
  installGlobals();
  damaged = [];
  reactions = { resolveAllyProtection: vi.fn(async () => ({})), applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)) };
  setDamageReactionsCore(reactions);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { setDamageReactionsCore(null); vi.restoreAllMocks(); });

const roll = () => ({ total: 12, instances: [], formula: '2d6', alter: vi.fn(async () => roll()) });
const actorOf = (id, type = 'npc') => ({ id, uuid: `Actor.${id}`, type, system: { attributes: { hp: { value: 50, max: 50 } } }, applyDamage: vi.fn(async (args) => { damaged.push({ id, args }); }) });
const token = (id, disposition, hazard = false) => ({ id: `tok-${id}`, x: 0, y: 0, width: 1, height: 1, disposition, uuid: `Scene.s.Token.${id}`, getFlag: () => undefined });
function cbt(id, disposition, { type = 'npc', hazard = false } = {}) {
  const c = { id, name: id, isDefeated: false, actor: actorOf(id, type), token: token(id, disposition), getFlag: (m, k) => (hazard && k === 'hazardCombatant' ? true : undefined) };
  return c;
}
function combatOf(...cs) {
  const combat = { id: 'cb', round: 1, turn: 0, combatants: cs, getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
  for (const c of cs) c.combat = combat; // live: a Combatant knows its Combat
  return combat;
}

describe('offersBasicSaveReactions (#4318)', () => {
  const live = (over = {}) => {
    const attacker = cbt('a', -1); const foe = cbt('f', 1); const ally = cbt('al', -1);
    combatOf(attacker, foe, ally);
    return { attacker, foe, ally, ...over };
  };
  const ask = (args) => offersBasicSaveReactions({ combatantOpponents: (combat, a, o) => combat.combatants.filter((c) => c.id !== a.id && c.token.disposition !== a.token.disposition), damageActorOf: (t) => t.actor, isHazardCombatant: (c) => c.getFlag?.('x', 'hazardCombatant') === true, ...args });
  it('an enemy creature against an opposing creature offers', () => { const w = live(); expect(ask({ attacker: w.attacker, target: w.foe })).toBe(true); });
  it('a same-side target, a self target, a null attacker and an attacker with no combat do not', () => {
    const w = live();
    expect(ask({ attacker: w.attacker, target: w.ally })).toBe(false);
    expect(ask({ attacker: w.attacker, target: w.attacker })).toBe(false);
    expect(ask({ attacker: null, target: w.foe })).toBe(false);
    expect(ask({ attacker: { ...w.attacker, combat: undefined }, target: w.foe })).toBe(false);
  });
  it('reactions: false never offers', () => { const w = live(); expect(ask({ attacker: w.attacker, target: w.foe, reactions: false })).toBe(false); });
  it('a hazard attacker does not', () => { const w = live(); const hz = cbt('hz', -1, { type: 'hazard', hazard: true }); hz.combat = w.attacker.combat; expect(ask({ attacker: hz, target: w.foe })).toBe(false); });
  it('a target damaged through another actor (a troop segment) does not', () => { const w = live(); expect(ask({ attacker: w.attacker, target: w.foe, damageActorOf: () => ({ other: true }) })).toBe(false); });
  it('a combat that cannot list opponents keeps the plain call (never throws)', () => { const w = live(); expect(ask({ attacker: w.attacker, target: w.foe, combatantOpponents: () => { throw new Error('boom'); } })).toBe(false); });
});

describe('applyBasicSaveDamage offers reactions by default (#4318)', () => {
  it('an enemy creature\'s damage goes through the helper once with the plain call\'s args, and lands once', async () => {
    const attacker = cbt('a', -1); const foe = cbt('f', 1); combatOf(attacker, foe);
    await applyBasicSaveDamage(roll(), 'failure', foe, attacker, { rollOptions: ['area-damage'] });
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(reactions.resolveAllyProtection.mock.calls[0][1]).toBe(attacker);
    expect(reactions.resolveAllyProtection.mock.calls[0][2]).toBe(foe);
    expect(damaged).toHaveLength(1);
    expect(damaged[0].args).toMatchObject({ outcome: 'failure', token: foe.token });
    expect([...damaged[0].args.rollOptions]).toEqual(['area-damage']);
  });
  it('a player character attacker damaging an NPC also offers (either side)', async () => {
    const pc = cbt('pc', 1, { type: 'character' }); const orc = cbt('orc', -1); combatOf(pc, orc);
    await applyBasicSaveDamage(roll(), 'failure', orc, pc);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });
  it('reactions: false, a same-side target, a null attacker and a hazard attacker apply plainly with no reaction', async () => {
    const attacker = cbt('a', -1); const foe = cbt('f', 1); const ally = cbt('al', -1); const hz = cbt('hz', -1, { type: 'hazard', hazard: true });
    combatOf(attacker, foe, ally, hz);
    await applyBasicSaveDamage(roll(), 'failure', foe, attacker, { reactions: false });
    await applyBasicSaveDamage(roll(), 'failure', ally, attacker);
    await applyBasicSaveDamage(roll(), 'failure', foe, null);
    await applyBasicSaveDamage(roll(), 'failure', foe, hz);
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(damaged).toHaveLength(4);
  });
  it('a troop segment target keeps the plain call to the real combatant\'s actor', async () => {
    const attacker = cbt('a', -1); const foe = cbt('f', 1); combatOf(attacker, foe);
    const real = { actor: actorOf('real') };
    const view = { ...foe, segmentTokenId: 'seg', realCombatant: real };
    await applyBasicSaveDamage(roll(), 'failure', view, attacker);
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(real.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it('a helper failure still applies the damage exactly once', async () => {
    reactions.resolveAllyProtection = vi.fn(async () => { throw new Error('boom'); });
    const attacker = cbt('a', -1); const foe = cbt('f', 1); combatOf(attacker, foe);
    await applyBasicSaveDamage(roll(), 'failure', foe, attacker);
    expect(damaged).toHaveLength(1);
  });
  it('a negated hit (Iron Command) applies no damage; a critical success offers nothing', async () => {
    reactions.applyDamageWithProtection = vi.fn(async () => {});
    const attacker = cbt('a', -1); const foe = cbt('f', 1); combatOf(attacker, foe);
    await applyBasicSaveDamage(roll(), 'failure', foe, attacker);
    expect(damaged).toEqual([]);
    await applyBasicSaveDamage(roll(), 'criticalSuccess', foe, attacker);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });
  it('the one-shot immunity key rides in the args to the final damage', async () => {
    const attacker = cbt('a', -1); const foe = cbt('f', 1); combatOf(attacker, foe);
    await applyBasicSaveDamage(roll(), 'failure', foe, attacker, { iwrBypass: { ignore: [] } });
    expect(damaged[0].args.pf2edcIwr).toEqual({ ignore: [] });
  });
});

describe('real callers (#4318)', () => {
  it('applyAuraBasicDamage: the aura bearer is now the attacker, so the damaged foe is offered its reactions', async () => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; this.total = 9; this.instances = []; } async evaluate() {} async alter() { return this; } }];
    const bearer = cbt('bearer', -1); const foe = cbt('f', 1); combatOf(bearer, foe);
    await applyAuraBasicDamage({ formula: '2d6', damageType: 'fire' }, 'failure', foe, bearer);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(damaged).toHaveLength(1);
  });
  it('applyAuraBasicDamage with no attacker keeps working plainly', async () => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; this.total = 9; this.instances = []; } async evaluate() {} async alter() { return this; } }];
    const foe = cbt('f', 1); combatOf(foe);
    await applyAuraBasicDamage({ formula: '2d6', damageType: 'fire' }, 'failure', foe);
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
    expect(damaged).toHaveLength(1);
  });
  it('detonateBlast (Self-Destruct): the self-destructing creature is now the attacker, so a creature in the blast is offered its reactions; one gone from the combat applies plainly', async () => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; this.total = 9; this.instances = []; } async evaluate() {} async alter() { return this; } }];
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    globalThis.game.i18n = { format: () => 'blast' };
    const reactor = cbt('reactor', -1); const foe = cbt('f', 1);
    foe.token.x = 100; foe.actor.saves = { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: 1 })) } };
    const combat = combatOf(reactor, foe);
    combat.combatants.get = (id) => combat.combatants.find((c) => c.id === id);
    combat.scene = { grid: { size: 100, distance: 5 } };
    const blast = { reactorId: 'reactor', reactorName: 'Reactor', rect: { x: 0, y: 0, w: 1, h: 1 }, feetPerSquare: 5, params: { damageFormula: '2d6', damageType: 'fire', save: 'reflex', dc: 20, distanceFeet: 10 } };
    await detonateBlast(combat, blast);
    expect(damaged).toHaveLength(1);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(reactions.resolveAllyProtection.mock.calls[0][1]).toBe(reactor);
    await detonateBlast(combat, { ...blast, reactorId: 'gone' });
    expect(damaged).toHaveLength(2);
    expect(reactions.resolveAllyProtection).toHaveBeenCalledTimes(1);
  });
  it("detonateBlast over a troop: one save and one damage application per segment inside the emanation, the segment outside is skipped (#4393, live: a 4-segment troop gave one save)", async () => {
    const { troopCombatant } = await import('./helpers/troop-fixture.mjs');
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; this.total = 9; this.instances = []; } async evaluate() {} async alter() { return this; } }];
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    globalThis.game.i18n = { format: () => 'blast' };
    const reactor = cbt('reactor', -1);
    const t = troopCombatant('tr', [[1, 0], [2, 0], [9, 0]], { size: 1 });
    const combat = combatOf(reactor, t.combatant);
    combat.combatants.get = (id) => combat.combatants.find((c) => c.id === id);
    combat.scene = { grid: { size: 100, distance: 5 }, tokens: t.tokens };
    const blast = { reactorId: 'reactor', reactorName: 'Reactor', rect: { x: 0, y: 0, w: 1, h: 1 }, feetPerSquare: 5, params: { damageFormula: '2d6', damageType: 'fire', save: 'reflex', dc: 20, distanceFeet: 10 } };
    const out = await detonateBlast(combat, blast);
    expect(out.map((v) => v.segmentTokenId)).toEqual([t.tokens[0].id, t.tokens[1].id]);
    expect(t.actors[0].saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(t.actors[1].saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(t.actors[2].saves.reflex.roll).not.toHaveBeenCalled();
    expect(t.actors[0].applyDamage.mock.calls.length + t.actors[1].applyDamage.mock.calls.length).toBe(2);
  });
  it('the redirected spell (self) and Alter Dweomer feedback (counter) apply with no reaction', async () => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; this.total = 9; this.instances = []; } async evaluate() {} async alter() { return this; } }];
    const caster = cbt('caster', -1); const reactor = cbt('reactor', 1); combatOf(caster, reactor);
    const spell = { rollDamage: vi.fn(async () => roll()) };
    await applyRedirectedSpell(caster, { redirects: [1] }, spell, 'reflex', 20).catch(() => {});
    expect(reactions.resolveAllyProtection).not.toHaveBeenCalled();
  });
});

describe('the source pins (#4318)', () => {
  const src = readFileSync(new URL('../scripts/combat-spell-executors.mjs', import.meta.url), 'utf8');
  it('the funnel defaults to reactions and the old opt-in flag is gone', () => {
    expect(src).toMatch(/iwrBypass = null, reactions = true \} = \{\}\) \{/);
    expect(src).not.toMatch(/offerReactions/);
  });
  it('the offered call carries the wired marker and the plain branch its helper marker', () => {
    expect(src).toMatch(/offerEnemyDamageReactions\(attacker\.combat, attacker, target, args\) \/\/ dmg-reaction: wired a basic-save funnel's damage/);
    expect(src).toMatch(/\/\/ dmg-reaction: helper the plain branch when no reaction is offered/);
    expect(src).not.toMatch(/wired existing seam/);
  });
  it('the aura-linked ability hands its bearer to applyAuraBasicDamage as the attacker', () => {
    const npc = readFileSync(new URL('../scripts/combat-npc-abilities.mjs', import.meta.url), 'utf8');
    expect(npc).toMatch(/applyAuraBasicDamage\(descriptor\.basicDamage, outcome, target, combatant\)/);
  });
});
