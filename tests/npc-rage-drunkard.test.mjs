import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkRageEnds, endRagesAtCombatEnd } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import {
  validateRageTable, rageEntryFor, rageMarkerRules, rageDismissible, grantedTempHp, tempHpLockedOut, concentrateBanDrops, LEFT_OUT_RAGE,
  RAGE_TEMP_LOCKOUT_SLUG, RAGE_TEMP_LOCKOUT_FLAG,
} from '../scripts/npc-rage.mjs';
import { rageNote } from '../scripts/npc-rage-execute.mjs';
import { npcSelfRequirementHolds } from '../scripts/combat-leaves-3.mjs';
import { applyTempHpLockout } from '../scripts/rage-temp-lockout.mjs';
import { realRage, rageScene, installRage, cleanupRage, rechargeAt, MODULE, collectionOf } from './helpers/rage-harness.mjs';
import { installExpirySim, remainingDuration } from './helpers/pf2e-expiry-sim.mjs';
import { realDrunkardRage, hashOfItem, packsMissing, DRUNKARD_HASH } from './helpers/drunkard-pack-items.mjs';

// #2834: the Drunkard's Drunken Rage, on the REAL pf2e 8.7.2 pack item (Pathfinder NPC Core, Drunkard, level 2). Text:
// "Requirements The drunkard is drunk, and isn't Fatigued or raging. Effect The drunkard flies into a drunken rage. They gain 6 temporary
// Hit Points that last until the drunken rage ends. While raging, they deal 4 additional damage with melee attacks and take a -1 penalty
// to AC. The drunkard can't use concentrate actions except Seek. The rage lasts for 1 minute, until the drunkard falls Unconscious, or
// until the drunkard sobers up. The drunkard can't voluntarily stop raging. Once the rage ends, the drunkard can't gain temporary HP from
// this action for 1 minute."
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const raw = read('../data/npc-rage-abilities.json');
const { entries, problems } = validateRageTable(raw);
const ROW = entries.find((e) => e.key === 'drunken-rage|drunkard');
const BRAWLER = entries.find((e) => e.key === 'drunken-rage|drunken-brawler');

let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);

const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null });
const rageEntries = async (s) => (await computeNpcSelfEntries(s.combat, s.combatant, 3)).filter((e) => e.family === 'rage');
const lockouts = (actor) => actor.effects.filter((e) => e.flags?.[MODULE]?.[RAGE_TEMP_LOCKOUT_FLAG]);

/** A Drunkard scene with the pf2e expiry sim wired (start stamped on creation) and a live `isExpired` getter on each created effect. */
function drunkard({ shape = 'plain', temp = 0 } = {}) {
  const item = realDrunkardRage();
  const s = rageScene([item], { temp });
  const sim = installExpirySim(s.actor, state, { shape });
  const create = s.actor.createEmbeddedDocuments;
  s.actor.createEmbeddedDocuments = async (type, sources) => {
    const docs = await create(type, sources);
    for (const doc of docs) if (!Object.getOwnPropertyDescriptor(doc, 'isExpired')) Object.defineProperty(doc, 'isExpired', { configurable: true, get: () => remainingDuration(doc, state.worldTime).expired });
    return docs;
  };
  return { ...s, item, sim };
}
const startRage = async (s) => {
  const out = await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item));
  expect(out.performed).toBe(true);
  state.chat.length = 0;
  return out;
};

describe.skipIf(packsMissing)('the table row matches the real item', () => {
  it('loads with no problems, carries the owner-pinned hash, and matches the hash of the real item', () => {
    expect(problems).toEqual([]);
    expect(ROW).toBeDefined();
    expect(ROW.descriptionHash).toBe(DRUNKARD_HASH);
    const item = realDrunkardRage();
    expect(item.system.actions.value).toBe(1);
    expect(item.system.frequency ?? null).toBeNull();
    expect(hashOfItem(item)).toBe(DRUNKARD_HASH);
    expect(rageEntryFor(item, entries)?.key).toBe('drunken-rage|drunkard');
  });
  it('a changed text drops the row', () => {
    const item = realDrunkardRage();
    item.system.description.value = item.system.description.value.replace('6 temporary', '7 temporary');
    expect(rageEntryFor(item, entries)).toBeNull();
  });
  it('parses as the rage family at one action; a different action count does not', () => {
    expect(parseSelfAbility(realDrunkardRage())).toMatchObject({ family: 'rage', cost: 1, params: { entryKey: 'drunken-rage|drunkard' } });
    const two = realDrunkardRage();
    two.system.actions = { value: 2 };
    expect(parseSelfAbility(two)).toBeNull();
  });
  it("the Drunken Brawler's different text still resolves to its own row, unchanged", () => {
    const brawler = realRage('Drunken Brawler', 'Drunken Rage');
    expect(rageEntryFor(brawler, entries)?.key).toBe('drunken-rage|drunken-brawler');
    expect(BRAWLER).toMatchObject({ tempHp: 4, fatiguedAfter: true, cooldown: '10', concentrateBan: 'exceptSeekAndRage', noVoluntaryStop: false });
    expect(BRAWLER.tempHpLockoutSeconds).toBeUndefined();
  });
  it("the row's numbers agree with the item's own rules (AC -1; +4 damage to strikes that are not ranged)", () => {
    const rules = realDrunkardRage().system.rules;
    expect(rules.find((r) => r.selector === 'ac').value).toBe(ROW.ac.delta);
    expect(rules.find((r) => r.selector === 'strike-damage').value).toBe(ROW.damage[0].bonus);
  });
  it("the row's damage rule is the item's own: selector strike-damage, value 4, predicate not ranged (self:effect:rage dropped, see below)", () => {
    const own = realDrunkardRage().system.rules.find((r) => r.selector === 'strike-damage');
    expect(own.predicate).toContainEqual({ not: 'ranged' });
    const built = rageMarkerRules(ROW).find((r) => r.selector === own.selector);
    expect(built).toMatchObject({ key: own.key, selector: own.selector, value: own.value });
    expect(built.predicate).toContainEqual({ not: 'ranged' });
    // The module's effect has slug module-rage, so pf2e yields self:effect:module-rage, never the item's self:effect:rage:
    // keeping that predicate part would silently never match. The effect only lives while raging, so it is redundant.
    expect(JSON.stringify(built.predicate)).not.toContain('self:effect:rage');
  });
});

describe('the rows carry the numbers of the text', () => {
  it('6 temp HP, -1 AC, +4 melee damage, Seek only, no voluntary stop, 60 s, no Fatigued, no cooldown, a 60 s temp HP lockout', () => {
    expect(ROW).toMatchObject({
      cost: 1, startsRage: true, tempHp: 6, ac: { delta: -1 }, damage: [{ applies: 'nonRanged', bonus: 4 }], concentrateBan: 'exceptSeek',
      noVoluntaryStop: true, durationSeconds: 60, fatiguedAfter: false, cooldown: null, tempHpLockoutSeconds: 60,
    });
    expect(ROW.endsWhen).toEqual(['duration', 'unconscious', 'combatEnd']);
    expect(ROW.requirements).toEqual([{ type: 'notHasCondition', slug: 'fatigued' }, { type: 'drunk' }]);
    expect(ROW.fatiguedSeconds).toBeUndefined();
    expect(ROW.reviewer).toMatch(/real pf2e item/);
  });
  it('the marker rules: untyped +4 to Strike damage that is not ranged (the item own selector and predicate), untyped -1 AC, and nothing else', () => {
    expect(rageMarkerRules(ROW)).toEqual([
      { key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -1, slug: 'module-rage' },
      { key: 'FlatModifier', selector: 'strike-damage', type: 'untyped', value: 4, predicate: [{ not: 'ranged' }], slug: 'module-rage' },
    ]);
  });
  it('other rows that apply to melee still emit melee-strike-damage (no predicate)', () => {
    const brawler = entries.find((e) => e.key === 'tainted-rage|horba');
    const melee = entries.filter((e) => e.damage?.some((d) => d.applies === 'melee') && e.key !== ROW.key);
    expect(melee.length).toBeGreaterThan(0);
    for (const e of melee) {
      const r = rageMarkerRules(e).find((x) => x.selector === 'melee-strike-damage');
      expect(r, e.key).toBeDefined();
      expect(r.predicate).toBeUndefined();
    }
    expect(brawler).toBeDefined();
  });
  it('the Drunkard is no longer left out', () => {
    expect(LEFT_OUT_RAGE).toEqual([]);
  });
  it('the schema and the validator know the drunk requirement (alone) and tempHpLockoutSeconds (a positive integer)', () => {
    const schema = read('../data/schema/npc-rage-abilities.schema.json');
    expect(JSON.stringify(schema.definitions.requirement)).toMatch(/drunk/);
    expect(schema.definitions.entry.properties.tempHpLockoutSeconds).toMatchObject({ type: 'integer', minimum: 1 });
    const base = structuredClone(ROW);
    for (const bad of [{ type: 'drunk', slug: 'x' }, { type: 'drunk', sense: 'scent' }]) {
      const out = validateRageTable({ version: 1, entries: [{ ...base, requirements: [bad] }] });
      expect(out.entries, JSON.stringify(bad)).toEqual([]);
      expect(out.problems.join(' '), JSON.stringify(bad)).toMatch(/drunk alone/);
    }
    expect(validateRageTable({ version: 1, entries: [{ ...base, requirements: [{ type: 'drunk' }] }] }).entries).toHaveLength(1);
    for (const bad of [0, -1, 1.5, '60', null]) {
      const out = validateRageTable({ version: 1, entries: [{ ...base, tempHpLockoutSeconds: bad }] });
      expect(out.entries, String(bad)).toEqual([]);
      expect(out.problems.join(' '), String(bad)).toMatch(/tempHpLockoutSeconds/);
    }
  });
});

describe('the drunk requirement', () => {
  const p = { type: 'drunk' };
  const viaFlags = (sober) => ({ flags: sober === undefined ? {} : { [MODULE]: { sober } } });
  const viaGetFlag = (sober) => ({ getFlag: (s, k) => (s === MODULE && k === 'sober' ? sober : undefined) });
  it('holds unless the creature is marked sober (the actor flag, on either live shape)', () => {
    for (const mk of [viaFlags, viaGetFlag]) {
      expect(npcSelfRequirementHolds(p, mk(undefined), [], {})).toBe(true);
      expect(npcSelfRequirementHolds(p, mk(false), [], {})).toBe(true);
      expect(npcSelfRequirementHolds(p, mk(true), [], {})).toBe(false);
    }
    expect(npcSelfRequirementHolds(p, {}, [], {})).toBe(true);
  });
});

describe.skipIf(packsMissing)('offering', () => {
  it('is offered to a drunk, un-Fatigued, un-raging Drunkard with its numbers in the summary and no cost beyond one action', async () => {
    const s = drunkard();
    const out = await rageEntries(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: 'Drunken Rage', cost: 1, targetId: null, entryKey: 'drunken-rage|drunkard' });
    expect(out[0].summary).toMatch(/6 temporary HP/);
    expect(out[0].summary).toMatch(/-1 AC/);
    expect(out[0].summary).toMatch(/\+4 damage with non-ranged attacks/);
    expect(out[0].summary).toMatch(/can't use concentrate actions except Seek/);
    expect(out[0].summary).toMatch(/can't stop raging by choice/);
    expect(out[0].summary).toMatch(/GM ends the rage by hand/);
    expect(await computeNpcSelfEntries(s.combat, s.combatant, 0)).toEqual([]);
  });
  it('is not offered to a creature the GM marked sober', async () => {
    const s = drunkard();
    s.flags[MODULE] = { sober: true };
    expect(await rageEntries(s)).toEqual([]);
  });
  it('is not offered when Fatigued (an Array or a live Collection of conditions)', async () => {
    const tired = rageScene([realDrunkardRage()]);
    tired.actor.conditions.push({ slug: 'fatigued' });
    expect(await rageEntries(tired)).toEqual([]);
    const live = rageScene([realDrunkardRage()]);
    live.actor.conditions = collectionOf([{ slug: 'fatigued' }]);
    expect(await rageEntries(live)).toEqual([]);
  });
  it('is not offered while raging (the record, or the module marker effect)', async () => {
    const recorded = rageScene([realDrunkardRage()]);
    recorded.flags[MODULE] = { rage: { entryKey: 'rage|other', markerId: 'x' } };
    expect(await rageEntries(recorded)).toEqual([]);
    const marked = rageScene([realDrunkardRage()]);
    marked.actor.effects.push({ id: 'm1', slug: 'module-rage', flags: { [MODULE]: { rage: { entryKey: 'x' } } } });
    expect(await rageEntries(marked)).toEqual([]);
  });
  it('is not offered when the item text no longer matches its hash', async () => {
    const item = realDrunkardRage();
    item.system.description.value = item.system.description.value.replace('4 additional', '5 additional');
    expect(await rageEntries(rageScene([item]))).toEqual([]);
  });
});

describe.skipIf(packsMissing)('starting: marker, temp HP, ban, no Dismiss', () => {
  it('gains 6 temp HP, the marker with +4 melee damage and -1 AC and a one-minute expiry; no cooldown starts', async () => {
    const s = drunkard();
    await startRage(s);
    const marker = s.actor.effects.find((e) => e.flags?.[MODULE]?.rage);
    expect(marker.system.slug).toBe('module-rage');
    expect(marker.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'strike-damage', type: 'untyped', value: 4, predicate: [{ not: 'ranged' }], slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -1, slug: 'module-rage' });
    expect(s.actor.system.attributes.hp.temp).toBe(6);
    expect(s.flags[MODULE].rage).toMatchObject({ entryKey: 'drunken-rage|drunkard', grantedTo: 6 });
    expect(rechargeAt(s.combat, s.combatant, 'drunken-rage')).toBeNull();
  });
  it('the result line says the GM ends the rage by hand when the drunkard sobers up; the Brawler line does not', async () => {
    const s = drunkard();
    const out = await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item));
    expect(out.text).toMatch(/6 temporary HP/);
    expect(out.text).toMatch(/sobers up/);
    const brawlerItem = realRage('Drunken Brawler', 'Drunken Rage');
    const b = rageScene([brawlerItem]);
    const bo = await executeNpcSelfCandidate(b.combat, b.combatant, cand(brawlerItem));
    expect(bo.text).not.toMatch(/sober/);
  });
  it('bans every concentrate action except Seek (rage-trait actions too), and names it to the reasoning model', async () => {
    const s = drunkard();
    await startRage(s);
    const concentrate = { name: 'Calm Emotions', system: { traits: { value: ['concentrate'] } } };
    const seek = { name: 'Seek', slug: 'seek', system: { traits: { value: ['concentrate'] } } };
    const rageTrait = { name: 'Fury', system: { traits: { value: ['concentrate', 'rage'] } } };
    const strike = { name: 'Fist', system: { traits: { value: ['attack'] } } };
    expect(concentrateBanDrops(ROW, concentrate)).toBe(true);
    expect(concentrateBanDrops(ROW, rageTrait)).toBe(true);
    expect(concentrateBanDrops(ROW, seek)).toBe(false);
    expect(concentrateBanDrops(ROW, strike)).toBe(false);
    expect(rageNote(s.actor)).toBe("raging: can't use concentrate actions except Seek");
  });
  it('offers no Dismiss entry, refuses a forced Dismiss and a second rage', async () => {
    const s = drunkard();
    await startRage(s);
    expect(rageDismissible(ROW)).toBe(false);
    expect(await rageEntries(s)).toEqual([]);
    expect(await executeNpcSelfCandidate(s.combat, s.combatant, { type: 'npcSelf', family: 'rage', mode: 'dismiss', itemId: s.item.id })).toEqual({ performed: false });
    expect(await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item))).toEqual({ performed: false });
    expect(s.actor.effects.filter((e) => e.flags?.[MODULE]?.rage)).toHaveLength(1);
  });
});

describe.skipIf(packsMissing)('the end: no Fatigued, no cooldown, a one-minute temp HP lockout', () => {
  const assertEnded = (s) => {
    expect(s.actor.effects.filter((e) => e.flags?.[MODULE]?.rage)).toHaveLength(0);
    expect(s.flags[MODULE].rage).toBeUndefined();
    expect(s.actor.increaseCondition).not.toHaveBeenCalled();
    expect(s.actor.conditions.map((c) => c.slug)).not.toContain('fatigued');
    expect(rechargeAt(s.combat, s.combatant, 'drunken-rage')).toBeNull();
    expect(s.actor.system.attributes.hp.temp).toBe(0); // the rage's temp HP last until it ends
    expect(lockouts(s.actor)).toHaveLength(1);
  };
  it('ends at 60 seconds (not 59) and leaves the lockout effect: 1 minute, no rules, never the rage marker', async () => {
    const s = drunkard();
    await startRage(s);
    state.worldTime += 59;
    expect(await checkRageEnds(s.combat, s.combatant)).toBeNull();
    state.worldTime += 1;
    expect(await checkRageEnds(s.combat, s.combatant)).toMatchObject({ entryKey: 'drunken-rage|drunkard' });
    assertEnded(s);
    const [fx] = lockouts(s.actor);
    expect(fx.type).toBe('effect');
    expect(fx.system.slug ?? fx.slug).toBe(RAGE_TEMP_LOCKOUT_SLUG);
    expect(fx.system.duration).toMatchObject({ value: 1, unit: 'minutes', expiry: 'turn-start' });
    expect(fx.system.rules).toEqual([]);
    expect(fx.flags[MODULE].rage).toBeUndefined();
    expect(fx.system.start.value).toBe(state.worldTime);
  });
  it('ends on falling Unconscious with the same result', async () => {
    const s = drunkard();
    await startRage(s);
    s.sim.persisted.push({ slug: 'unconscious' });
    await checkRageEnds(s.combat, s.combatant);
    assertEnded(s);
  });
  it('ends at combat end with the same result (the rage ended; its lockout minute still runs)', async () => {
    const s = drunkard();
    await startRage(s);
    await endRagesAtCombatEnd(s.combat);
    assertEnded(s);
  });
  it('a Drunkard whose rage ends is not offered the rage again as Fatigued, and a lockout effect does not count as raging', async () => {
    const s = drunkard();
    await startRage(s);
    state.worldTime += 60;
    await checkRageEnds(s.combat, s.combatant);
    expect(await rageEntries(s)).toHaveLength(1);
  });
});

describe.skipIf(packsMissing)('a second rage inside the lockout minute', () => {
  const endFirst = async (s) => {
    await startRage(s);
    state.worldTime += 60;
    await checkRageEnds(s.combat, s.combatant);
  };
  it('starts (marker, +4 melee damage, -1 AC, record) but grants no temp HP, and does not touch temp HP it already has', async () => {
    const s = drunkard();
    await endFirst(s);
    state.worldTime += 30;
    const out = await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item));
    expect(out.performed).toBe(true);
    expect(out.text).not.toMatch(/temporary HP/);
    expect(s.actor.system.attributes.hp.temp).toBe(0);
    expect(s.flags[MODULE].rage).toMatchObject({ entryKey: 'drunken-rage|drunkard', grantedTo: 0 });
    expect(s.actor.effects.find((e) => e.flags?.[MODULE]?.rage).system.rules).toContainEqual({ key: 'FlatModifier', selector: 'strike-damage', type: 'untyped', value: 4, predicate: [{ not: 'ranged' }], slug: 'module-rage' });
    const t = drunkard({ temp: 2 });
    await endFirst(t);
    t.actor.system.attributes.hp.temp = 2;
    await executeNpcSelfCandidate(t.combat, t.combatant, cand(t.item));
    expect(t.actor.system.attributes.hp.temp).toBe(2);
  });
  it("the offer's summary does not promise temp HP while locked out", async () => {
    const s = drunkard();
    await endFirst(s);
    const [entry] = await rageEntries(s);
    expect(entry.summary).not.toMatch(/\d temporary HP/);
    expect(entry.summary).toMatch(/then no temporary HP from it for 1 minute/);
    expect(entry.summary).toMatch(/\+4 damage/);
  });
  it('a second rage that ends early (Unconscious) inside the minute restarts the running lockout: one effect, starting now', async () => {
    const s = drunkard();
    await endFirst(s);
    state.worldTime += 10;
    await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item));
    state.worldTime += 5;
    s.sim.persisted.push({ slug: 'unconscious' });
    await checkRageEnds(s.combat, s.combatant);
    expect(lockouts(s.actor)).toHaveLength(1);
    expect(lockouts(s.actor)[0].system.start.value).toBe(state.worldTime);
    expect(tempHpLockedOut(s.actor)).toBe(true);
  });
  it('a second rage that runs its full minute ends after the first lockout expired: the tracker clears the old one, a new one starts', async () => {
    const s = drunkard();
    await endFirst(s);
    await executeNpcSelfCandidate(s.combat, s.combatant, cand(s.item));
    state.worldTime += 60;
    await checkRageEnds(s.combat, s.combatant);
    await s.sim.tick();
    expect(lockouts(s.actor)).toHaveLength(1);
    expect(lockouts(s.actor)[0].system.start.value).toBe(state.worldTime);
  });
  it('after the minute (the effect expired, still present or removed by the tick) the rage grants 6 temp HP again', async () => {
    const present = drunkard();
    await endFirst(present);
    state.worldTime += 59;
    expect(tempHpLockedOut(present.actor)).toBe(true);
    state.worldTime += 1;
    expect(lockouts(present.actor)).toHaveLength(1); // expired but not yet deleted by the tracker
    expect(tempHpLockedOut(present.actor)).toBe(false);
    await executeNpcSelfCandidate(present.combat, present.combatant, cand(present.item));
    expect(present.actor.system.attributes.hp.temp).toBe(6);
    const gone = drunkard();
    await endFirst(gone);
    state.worldTime += 60;
    await gone.sim.tick();
    expect(lockouts(gone.actor)).toHaveLength(0);
    await executeNpcSelfCandidate(gone.combat, gone.combatant, cand(gone.item));
    expect(gone.actor.system.attributes.hp.temp).toBe(6);
  });
  it('grantedTempHp is 6 normally and 0 while the lockout effect is on the actor', async () => {
    const s = drunkard();
    expect(grantedTempHp(ROW, s.actor)).toBe(6);
    await endFirst(s);
    expect(grantedTempHp(ROW, s.actor)).toBe(0);
    expect(grantedTempHp(BRAWLER, s.actor)).toBe(4); // another entry is not affected
  });
});

describe('tempHpLockedOut reads the live shapes', () => {
  const eff = (extra = {}) => ({ type: 'effect', flags: { [MODULE]: { [RAGE_TEMP_LOCKOUT_FLAG]: { seconds: 60 } } }, ...extra });
  it('is true for a live (unexpired) lockout effect in actor.itemTypes.effect, false for none, an expired one, or a different effect', () => {
    const of = (effects) => ({ itemTypes: { effect: effects } });
    expect(tempHpLockedOut(of([eff()]))).toBe(true);
    expect(tempHpLockedOut(of([eff({ isExpired: false })]))).toBe(true);
    expect(tempHpLockedOut(of([eff({ isExpired: true })]))).toBe(false);
    expect(tempHpLockedOut(of([{ type: 'effect', flags: { [MODULE]: { rage: {} } } }]))).toBe(false);
    expect(tempHpLockedOut(of([]))).toBe(false);
    expect(tempHpLockedOut({})).toBe(false);
    expect(tempHpLockedOut(null)).toBe(false);
  });
});

describe('applyTempHpLockout (the effect item source)', () => {
  it('creates one effect with the slug, the flag, a duration of the stated seconds and no rules', async () => {
    const s = rageScene([realRage('Drunken Brawler', 'Drunken Rage')]);
    installExpirySim(s.actor, state);
    await applyTempHpLockout(s.actor, 60);
    expect(s.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [fx] = s.actor.effects;
    expect(fx.system.slug ?? fx.slug).toBe(RAGE_TEMP_LOCKOUT_SLUG);
    expect(fx.flags[MODULE][RAGE_TEMP_LOCKOUT_FLAG]).toMatchObject({ seconds: 60 });
    expect(fx.system.duration).toMatchObject({ value: 1, unit: 'minutes' });
    expect(fx.system.rules).toEqual([]);
  });
});
