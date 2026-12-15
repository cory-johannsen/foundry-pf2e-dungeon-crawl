import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { hasTakenDamage, recordDamageTaken, recordDamageTakenFor, handleDamageTakenUpdate, TOOK_DAMAGE_FLAG } from '../scripts/damage-taken-record.mjs';
import { foundrySetFlag } from './helpers/foundry-flag-store.mjs';

// #2833: the per-combat "has taken damage" record. The system's own updateActor option `damageTaken` is a signed number
// (pf2e 8.7.2 applyDamage: `calculateHealthDelta().totalApplied`, which counts damage applied to HP and to temp HP;
// healing and an undo are negative); the record is the actor flag flags["pf2e-dungeon-crawl"].tookDamage = { combatId, round }.
const MODULE = 'pf2e-dungeon-crawl';

/** An actor with a Foundry-like flag store: `flags[MODULE]` is the stored object, setFlag writes the way Foundry does. */
function actor({ flagged = null, live = true } = {}) {
  const a = { id: 'a1', name: 'Cultist', flags: {} };
  if (flagged) a.flags[MODULE] = { [TOOK_DAMAGE_FLAG]: flagged };
  if (live) {
    a.getFlag = (scope, key) => a.flags[scope]?.[key];
    a.setFlag = vi.fn(async (scope, key, value) => { a.flags[scope] ??= {}; foundrySetFlag(a.flags[scope], key, value); });
  }
  return a;
}
const combatOf = (id = 'combatA', round = 2) => ({ id, round, started: true });

describe('hasTakenDamage', () => {
  it('is true only when the flag names this combat', () => {
    expect(hasTakenDamage(actor({ flagged: { combatId: 'combatA', round: 1 } }), combatOf('combatA'))).toBe(true);
  });
  it('is false with no flag, a flag from another combat (a previous encounter), no combat or a malformed flag', () => {
    expect(hasTakenDamage(actor(), combatOf())).toBe(false);
    expect(hasTakenDamage(actor({ flagged: { combatId: 'combatOld', round: 4 } }), combatOf('combatA'))).toBe(false);
    expect(hasTakenDamage(actor({ flagged: { combatId: 'combatA', round: 1 } }), null)).toBe(false);
    expect(hasTakenDamage(actor({ flagged: { combatId: 'combatA', round: 1 } }), {})).toBe(false);
    expect(hasTakenDamage(actor({ flagged: 'combatA' }), combatOf('combatA'))).toBe(false);
    expect(hasTakenDamage(actor({ flagged: { round: 1 } }), { round: 1 })).toBe(false);
    expect(hasTakenDamage(null, combatOf())).toBe(false);
  });
  it('reads the live shape (getFlag) and the stored shape (flags[module]) alike', () => {
    expect(hasTakenDamage(actor({ flagged: { combatId: 'combatA', round: 1 }, live: false }), combatOf('combatA'))).toBe(true);
    const viaGetFlagOnly = { getFlag: (s, k) => (s === MODULE && k === TOOK_DAMAGE_FLAG ? { combatId: 'combatA', round: 1 } : undefined) };
    expect(hasTakenDamage(viaGetFlagOnly, combatOf('combatA'))).toBe(true);
  });
});

describe('recordDamageTaken', () => {
  it('writes { combatId, round } on damage', async () => {
    const a = actor();
    expect(await recordDamageTaken(a, { damageTaken: 5 }, combatOf('combatA', 3))).toBe(true);
    expect(a.setFlag).toHaveBeenCalledWith(MODULE, TOOK_DAMAGE_FLAG, { combatId: 'combatA', round: 3 });
    expect(hasTakenDamage(a, combatOf('combatA'))).toBe(true);
  });
  it('writes on a hit fully absorbed by temp HP (damageTaken > 0 with HP unchanged)', async () => {
    const a = actor();
    a.system = { attributes: { hp: { value: 20, max: 20, temp: 4 } } };
    expect(await recordDamageTaken(a, { damageTaken: 3 }, combatOf('combatA'))).toBe(true);
    expect(hasTakenDamage(a, combatOf('combatA'))).toBe(true);
  });
  it('does not write on healing, an undo of damage, 0, a missing or unreadable option', async () => {
    for (const options of [{ damageTaken: -4 }, { damageTaken: 0 }, {}, undefined, null, { damageTaken: 'x' }, { damageTaken: NaN }, { damageTaken: undefined }]) {
      const a = actor();
      expect(await recordDamageTaken(a, options, combatOf()), JSON.stringify(options)).toBe(false);
      expect(a.setFlag).not.toHaveBeenCalled();
    }
  });
  it('does not write without a combat (damage off-combat is not counted)', async () => {
    const a = actor();
    expect(await recordDamageTaken(a, { damageTaken: 5 }, null)).toBe(false);
    expect(await recordDamageTaken(a, { damageTaken: 5 }, { round: 1 })).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it('a creature healed back to full keeps the record (the record is never cleared by healing)', async () => {
    const a = actor();
    await recordDamageTaken(a, { damageTaken: 8 }, combatOf('combatA'));
    await recordDamageTaken(a, { damageTaken: -8 }, combatOf('combatA'));
    expect(hasTakenDamage(a, combatOf('combatA'))).toBe(true);
  });
  it('the next encounter starts clean and a new hit there replaces the old record', async () => {
    const a = actor();
    await recordDamageTaken(a, { damageTaken: 8 }, combatOf('combatOld', 6));
    expect(hasTakenDamage(a, combatOf('combatNew'))).toBe(false);
    await recordDamageTaken(a, { damageTaken: 2 }, combatOf('combatNew', 1));
    expect(hasTakenDamage(a, combatOf('combatNew'))).toBe(true);
    expect(a.flags[MODULE][TOOK_DAMAGE_FLAG]).toEqual({ combatId: 'combatNew', round: 1 });
  });
  it('never throws when the write fails', async () => {
    const a = actor();
    a.setFlag = vi.fn(async () => { throw new Error('boom'); });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await recordDamageTaken(a, { damageTaken: 5 }, combatOf())).toBe(false);
    err.mockRestore();
  });
});

describe('handleDamageTakenUpdate (the updateActor handler)', () => {
  const asGm = (isSelf) => { globalThis.game = { users: { activeGM: { isSelf } }, user: { isGM: isSelf }, combats: { find: () => null } }; };
  const cleanup = () => { delete globalThis.game; };

  it('writes on the active GM client only', async () => {
    const a = actor();
    a.combatant = { combat: combatOf('combatA', 2) };
    asGm(false);
    expect(await handleDamageTakenUpdate(a, {}, { damageTaken: 5 })).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
    asGm(true);
    expect(await handleDamageTakenUpdate(a, {}, { damageTaken: 5 })).toBe(true);
    expect(a.setFlag).toHaveBeenCalledTimes(1);
    cleanup();
  });
  it('falls back to the user flag when no active GM is known (the pattern of the module\'s other updateActor handlers)', async () => {
    const a = actor();
    a.combatant = { combat: combatOf('combatA') };
    globalThis.game = { users: { activeGM: null }, user: { isGM: true }, combats: { find: () => null } };
    expect(await handleDamageTakenUpdate(a, {}, { damageTaken: 1 })).toBe(true);
    globalThis.game = { users: { activeGM: null }, user: { isGM: false }, combats: { find: () => null } };
    expect(await handleDamageTakenUpdate(actor(), {}, { damageTaken: 1 })).toBe(false);
    cleanup();
  });
  it('finds the combat through game.combats when the actor reports none, and ignores a creature in no combat', async () => {
    const a = actor();
    const c = { id: 'combatB', round: 4, started: true, combatants: [{ actor: a, actorId: 'a1' }] };
    globalThis.game = { users: { activeGM: { isSelf: true } }, combats: { find: (fn) => [c].find(fn) } };
    expect(await handleDamageTakenUpdate(a, {}, { damageTaken: 2 })).toBe(true);
    expect(a.flags[MODULE][TOOK_DAMAGE_FLAG]).toEqual({ combatId: 'combatB', round: 4 });
    const lone = actor();
    lone.id = 'lone';
    expect(await handleDamageTakenUpdate(lone, {}, { damageTaken: 2 })).toBe(false);
    expect(lone.setFlag).not.toHaveBeenCalled();
    cleanup();
  });
  it('ignores a flag write of its own (no damageTaken option) and never throws on odd input', async () => {
    asGm(true);
    const a = actor();
    a.combatant = { combat: combatOf() };
    expect(await handleDamageTakenUpdate(a, { flags: { [MODULE]: { tookDamage: {} } } }, {})).toBe(false);
    expect(await handleDamageTakenUpdate(null, {}, { damageTaken: 5 })).toBe(false);
    expect(await handleDamageTakenUpdate(a, undefined, undefined)).toBe(false);
    cleanup();
  });
});

describe('registration in module.mjs', () => {
  const src = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
  it('registers the handler exactly once, as an updateActor handler at module load (top level, column 0)', () => {
    expect(src.match(/Hooks\.on\("updateActor", handleDamageTakenUpdate\)/g)).toHaveLength(1);
    expect(src.match(/import \{[^}]*\bhandleDamageTakenUpdate\b[^}]*\} from "\.\/damage-taken-record\.mjs"/g)).toHaveLength(1);
    expect(src).toMatch(/^Hooks\.on\("updateActor", handleDamageTakenUpdate\)/m); // top level, column 0, beside the other updateActor handlers
  });
});

describe('recordDamageTakenFor (the module\'s own direct HP writes that deal damage)', () => {
  const inCombat = (a, combat = combatOf('combatA', 4)) => { globalThis.game = { combats: [{ ...combat, combatants: [{ actor: a, actorId: a.id }] }] }; };
  it('records a positive amount for the combat the actor is in (by its combatant, by id)', async () => {
    const a = actor();
    inCombat(a);
    expect(await recordDamageTakenFor(a, 3)).toBe(true);
    expect(a.setFlag).toHaveBeenCalledWith(MODULE, TOOK_DAMAGE_FLAG, { combatId: 'combatA', round: 4 });
    const byOwn = actor();
    byOwn.combatant = { combat: combatOf('combatB', 1) };
    globalThis.game = { combats: [] };
    expect(await recordDamageTakenFor(byOwn, 1)).toBe(true);
    expect(byOwn.setFlag).toHaveBeenCalledWith(MODULE, TOOK_DAMAGE_FLAG, { combatId: 'combatB', round: 1 });
  });
  it('records nothing for 0, a negative or an unreadable amount, or an actor in no combat', async () => {
    const a = actor();
    inCombat(a);
    for (const amount of [0, -2, NaN, undefined, 'x']) expect(await recordDamageTakenFor(a, amount), String(amount)).toBe(false);
    globalThis.game = { combats: [] };
    expect(await recordDamageTakenFor(a, 5)).toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
});
