import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkRageEnds, endRagesAtCombatEnd } from '../scripts/dungeon-combat.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';
import { validateRageTable, rageEntryFor, rageMarkerRules, rageEnds, rageDismissible, LEFT_OUT_RAGE } from '../scripts/npc-rage.mjs';
import { npcSelfRequirementHolds } from '../scripts/combat-leaves-3.mjs';
import { TOOK_DAMAGE_FLAG } from '../scripts/damage-taken-record.mjs';
import { rageScene, installRage, cleanupRage, rechargeAt, MODULE, collectionOf } from './helpers/rage-harness.mjs';
import { realPackItem, hashOfItem, SOURCES, HASHES, packsMissing } from './helpers/frenzy-pack-items.mjs';

// #2833: Fanatical Frenzy (three texts), on the REAL pf2e 8.7.2 pack items, through the real offer and execution paths.
// Text (all three): "Requirements The fanatic has taken damage and is neither Fatigued nor already in a frenzy. Effect The cultist
// flies into a frenzy that lasts 1 minute. While frenzied, the cultist gains a +1 status bonus to attack rolls and a +2 status bonus
// to damage rolls, and they take a -2 [status] penalty to AC. The cultist can't voluntarily stop their frenzy. After their frenzy,
// the cultist is fatigued." The Cultist text says "a -2 penalty to AC" (no "status").
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const raw = read('../data/npc-rage-abilities.json');
const { entries, problems } = validateRageTable(raw);
const byName = (n) => entries.find((e) => e.name === 'Fanatical Frenzy' && e.descriptionHash === n);
const NAME = 'Fanatical Frenzy';

const KEYS = { [HASHES.vaggas]: 'fanatical-frenzy|vaggas', [HASHES.cultist]: 'fanatical-frenzy|cultist', [HASHES.groetus]: 'fanatical-frenzy|groetus-chosen' };
const FRENZY_CREATURES = Object.keys(SOURCES).filter((c) => c !== 'Bugbear Bully');

let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);

describe.skipIf(packsMissing)('the table rows match the real items', () => {
  it('the three texts load with no problems and carry the owner-pinned hashes', () => {
    expect(problems).toEqual([]);
    expect(entries.filter((e) => e.name === NAME).map((e) => e.descriptionHash).sort()).toEqual([HASHES.vaggas, HASHES.cultist, HASHES.groetus].sort());
  });
  it('every creature that carries the ability resolves to exactly the right row, by hash of the real item', () => {
    for (const creature of FRENZY_CREATURES) {
      const item = realPackItem(creature, NAME);
      expect(item.system.actions.value, creature).toBe(1);
      expect(item.system.frequency ?? null, creature).toBeNull();
      const entry = rageEntryFor(item, entries);
      expect(entry?.key, creature).toBe(KEYS[hashOfItem(item)]);
    }
    expect(FRENZY_CREATURES).toHaveLength(11);
  });
  it('a changed text drops each row', () => {
    for (const creature of ['Cultist', 'Vaggas the Fanatic', "Groetus's Chosen (3-4)"]) {
      const item = realPackItem(creature, NAME);
      item.system.description.value = item.system.description.value.replace('1 minute', '2 minutes');
      expect(rageEntryFor(item, entries), creature).toBeNull();
    }
  });
  it('parses as the rage family at one action; a different action count does not', () => {
    const item = realPackItem('Cultist', NAME);
    expect(parseSelfAbility(item)).toMatchObject({ family: 'rage', cost: 1, params: { entryKey: 'fanatical-frenzy|cultist' } });
    const two = realPackItem('Cultist', NAME);
    two.system.actions = { value: 2 };
    expect(parseSelfAbility(two)).toBeNull();
  });
});

describe('the rows carry the numbers of the text', () => {
  const rows = () => [byName(HASHES.vaggas), byName(HASHES.cultist), byName(HASHES.groetus)];
  it('+1 status attack, +2 status damage, 60 s, Fatigued after with no stated duration, no temp HP, no ban, cannot stop, no cooldown', () => {
    for (const e of rows()) {
      expect(e, e?.key).toMatchObject({ cost: 1, startsRage: true, tempHp: null, concentrateBan: 'none', noVoluntaryStop: true, durationSeconds: 60, fatiguedAfter: true, fatiguedSeconds: null, cooldown: null });
      expect(e.modifiers).toEqual([{ selector: 'attack', type: 'status', value: 1 }, { selector: 'damage', type: 'status', value: 2 }]);
      expect(e.endsWhen).toEqual(['duration', 'unconscious', 'combatEnd']);
      expect(e.requirements).toEqual([{ type: 'notHasCondition', slug: 'fatigued' }, { type: 'damageTaken' }]);
      expect(e.damage).toBeUndefined();
    }
  });
  it("the Cultist row's AC penalty is untyped (the text says \"a -2 penalty to AC\") and the other two are status", () => {
    expect(byName(HASHES.cultist).ac).toEqual({ delta: -2 });
    expect(byName(HASHES.vaggas).ac).toEqual({ delta: -2, type: 'status' });
    expect(byName(HASHES.groetus).ac).toEqual({ delta: -2, type: 'status' });
    expect(rageMarkerRules(byName(HASHES.cultist))).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -2, slug: 'module-rage' });
    expect(rageMarkerRules(byName(HASHES.vaggas))).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'status', value: -2, slug: 'module-rage' });
  });
  it('every reviewer note names the real item and the damage record reading', () => {
    for (const e of rows()) {
      expect(e.reviewer, e.key).toMatch(/real pf2e item/);
      expect(e.reviewer, e.key).toMatch(/damage record/);
    }
  });
  it('the three Fanatical Frenzy rows are no longer left out (the Drunkard row stays, owned by #2834)', () => {
    expect(LEFT_OUT_RAGE.some((x) => x.name === NAME)).toBe(false);
    expect(LEFT_OUT_RAGE.map((x) => x.name)).toEqual(['Drunken Rage']);
  });
  it('the schema lists the damageTaken requirement and the validator accepts it only with no other field', () => {
    const schema = read('../data/schema/npc-rage-abilities.schema.json');
    expect(JSON.stringify(schema.definitions.requirement)).toMatch(/damageTaken/);
    const base = structuredClone(byName(HASHES.cultist));
    for (const bad of [{ type: 'damageTaken', slug: 'x' }, { type: 'damageTaken', sense: 'scent' }]) {
      const out = validateRageTable({ version: 1, entries: [{ ...base, requirements: [bad] }] });
      expect(out.entries, JSON.stringify(bad)).toEqual([]);
      expect(out.problems.join(' '), JSON.stringify(bad)).toMatch(/damageTaken alone/); // the problem names the new type
    }
    expect(validateRageTable({ version: 1, entries: [{ ...base, requirements: [{ type: 'damageTaken' }] }] }).entries).toHaveLength(1);
  });
});

// The requirement evaluator, on both actor flag shapes.
describe('the damageTaken requirement', () => {
  const ctxOf = (combatId) => ({ combat: { id: combatId, round: 2 }, combatantId: 'c1' });
  const actor = (flag) => ({ flags: flag ? { [MODULE]: { [TOOK_DAMAGE_FLAG]: flag } } : {}, getFlag: (s, k) => (flag && s === MODULE && k === TOOK_DAMAGE_FLAG ? flag : undefined) });
  it('holds for a record of this combat and for nothing else', () => {
    const p = { type: 'damageTaken' };
    expect(npcSelfRequirementHolds(p, actor({ combatId: 'combat1', round: 1 }), [], ctxOf('combat1'))).toBe(true);
    expect(npcSelfRequirementHolds(p, actor(null), [], ctxOf('combat1'))).toBe(false);
    expect(npcSelfRequirementHolds(p, actor({ combatId: 'combat0', round: 1 }), [], ctxOf('combat1'))).toBe(false);
    expect(npcSelfRequirementHolds(p, actor({ combatId: 'combat1', round: 1 }), [], {})).toBe(false);
  });
});

const damaged = (flags, combatId = 'combat1', round = 2) => { flags[MODULE] = { ...(flags[MODULE] ?? {}), [TOOK_DAMAGE_FLAG]: { combatId, round } }; };
const frenzyEntries = async (s) => (await computeNpcSelfEntries(s.combat, s.combatant, 3)).filter((e) => e.family === 'rage');
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null });

describe.skipIf(packsMissing)('offering', () => {
  it('is offered to a creature that has taken damage this encounter, neither Fatigued nor frenzied, with the numbers in its summary', async () => {
    for (const creature of ['Cultist', 'Vaggas the Fanatic', "Groetus's Chosen (3-4)", 'Weak Div Worshipper']) {
      const item = realPackItem(creature, NAME);
      const s = rageScene([item]);
      damaged(s.flags);
      const out = await frenzyEntries(s);
      expect(out, creature).toHaveLength(1);
      expect(out[0], creature).toMatchObject({ name: NAME, cost: 1, targetId: null, entryKey: KEYS[hashOfItem(item)] });
      expect(out[0].summary, creature).toMatch(/-2 AC/);
      expect(out[0].summary, creature).toMatch(/\+1 attack/);
      expect(out[0].summary, creature).toMatch(/\+2 damage/);
      expect(await computeNpcSelfEntries(s.combat, s.combatant, 0), creature).toEqual([]);
    }
  });
  it('is not offered to a creature that has taken no damage this encounter', async () => {
    const s = rageScene([realPackItem('Cultist', NAME)]);
    expect(await frenzyEntries(s)).toEqual([]);
  });
  it('is offered when the only damage was absorbed by temp HP (HP is at maximum) and when it was healed back to full', async () => {
    const tempOnly = rageScene([realPackItem('Cultist', NAME)], { temp: 3 });
    tempOnly.actor.system.attributes.hp.value = tempOnly.actor.system.attributes.hp.max;
    damaged(tempOnly.flags);
    expect(await frenzyEntries(tempOnly)).toHaveLength(1);
    const healed = rageScene([realPackItem('Cultist', NAME)]);
    damaged(healed.flags);
    healed.actor.system.attributes.hp.value = healed.actor.system.attributes.hp.max;
    expect(await frenzyEntries(healed)).toHaveLength(1);
  });
  it('is not offered when the damage was taken in a previous encounter, or at 1 below max with no record (HP is not read)', async () => {
    const prev = rageScene([realPackItem('Cultist', NAME)]);
    damaged(prev.flags, 'combatPrevious', 5);
    expect(await frenzyEntries(prev)).toEqual([]);
    const hpOnly = rageScene([realPackItem('Cultist', NAME)]);
    hpOnly.actor.system.attributes.hp.value = hpOnly.actor.system.attributes.hp.max - 1;
    expect(await frenzyEntries(hpOnly)).toEqual([]);
  });
  it('is not offered when Fatigued (an Array or a live Collection of conditions) or while the module rage marker is on', async () => {
    const tired = rageScene([realPackItem('Cultist', NAME)]);
    damaged(tired.flags);
    tired.actor.conditions.push({ slug: 'fatigued' });
    expect(await frenzyEntries(tired)).toEqual([]);
    const live = rageScene([realPackItem('Cultist', NAME)]);
    damaged(live.flags);
    live.actor.conditions = collectionOf([{ slug: 'fatigued' }]);
    expect(await frenzyEntries(live)).toEqual([]);
    const marked = rageScene([realPackItem('Cultist', NAME)]);
    damaged(marked.flags);
    marked.actor.effects.push({ id: 'm1', slug: 'module-rage', flags: { [MODULE]: { rage: { entryKey: 'x' } } } });
    expect(await frenzyEntries(marked)).toEqual([]);
    const recorded = rageScene([realPackItem('Cultist', NAME)]);
    damaged(recorded.flags);
    recorded.flags[MODULE].rage = { entryKey: 'rage|other', markerId: 'x' };
    expect(await frenzyEntries(recorded)).toEqual([]);
  });
  it('is not offered when the item text no longer matches its hash', async () => {
    const item = realPackItem('Cultist', NAME);
    item.system.description.value = item.system.description.value.replace('+2 status', '+3 status');
    const s = rageScene([item]);
    damaged(s.flags);
    expect(await frenzyEntries(s)).toEqual([]);
  });
});

describe.skipIf(packsMissing)('starting, no Dismiss, and the end', () => {
  const start = async (creature = 'Cultist') => {
    const item = realPackItem(creature, NAME);
    const s = rageScene([item]);
    damaged(s.flags);
    const result = await executeNpcSelfCandidate(s.combat, s.combatant, cand(item));
    expect(result.performed).toBe(true);
    state.chat.length = 0;
    return { ...s, item };
  };
  it('the started marker carries attack +1 status, damage +2 status, AC -2 (untyped for the Cultist), a 60-second expiry, no temp HP, and no cooldown starts', async () => {
    const { actor, combat, combatant, flags } = await start('Cultist');
    const marker = actor.effects.find((e) => e.flags?.[MODULE]?.rage);
    expect(marker.system.slug).toBe('module-rage');
    expect(marker.system.duration).toMatchObject({ unit: 'minutes', value: 1 });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'attack', type: 'status', value: 1, slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'damage', type: 'status', value: 2, slug: 'module-rage' });
    expect(marker.system.rules).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'untyped', value: -2, slug: 'module-rage' });
    expect(actor.system.attributes.hp.temp).toBe(0);
    expect(flags[MODULE].rage).toMatchObject({ entryKey: 'fanatical-frenzy|cultist', grantedTo: 0 });
    expect(rechargeAt(combat, combatant, 'fanatical-frenzy')).toBeNull();
    const vaggas = await start('Vaggas the Fanatic');
    expect(vaggas.actor.effects[0].system.rules).toContainEqual({ key: 'FlatModifier', selector: 'ac', type: 'status', value: -2, slug: 'module-rage' });
  });
  it('offers no Dismiss entry while frenzied (it cannot be stopped voluntarily), refuses a forced Dismiss, and refuses a second frenzy', async () => {
    const { combat, combatant, item, actor } = await start();
    expect(rageDismissible(byName(HASHES.cultist))).toBe(false);
    expect((await computeNpcSelfEntries(combat, combatant, 3)).filter((e) => e.family === 'rage')).toEqual([]);
    expect(await executeNpcSelfCandidate(combat, combatant, { type: 'npcSelf', family: 'rage', mode: 'dismiss', itemId: item.id })).toEqual({ performed: false });
    expect(await executeNpcSelfCandidate(combat, combatant, cand(item))).toEqual({ performed: false });
    expect(actor.effects).toHaveLength(1);
  });
  it('ends at 60 seconds (not 59), leaves the creature Fatigued with no timed effect, and starts no cooldown', async () => {
    const { combat, combatant, actor, flags } = await start();
    state.worldTime += 59;
    expect(await checkRageEnds(combat, combatant)).toBeNull();
    state.worldTime += 1;
    expect(await checkRageEnds(combat, combatant)).toMatchObject({ entryKey: 'fanatical-frenzy|cultist' });
    expect(actor.effects).toHaveLength(0);
    expect(flags[MODULE].rage).toBeUndefined();
    expect(actor.increaseCondition).toHaveBeenCalledWith('fatigued');
    expect(actor.conditions.map((c) => c.slug)).toContain('fatigued');
    expect(rechargeAt(combat, combatant, 'fanatical-frenzy')).toBeNull();
  });
  it('ends on falling Unconscious (Fatigued after) and at combat end (no Fatigued)', async () => {
    const a = await start();
    a.actor.conditions.push({ slug: 'unconscious' });
    await checkRageEnds(a.combat, a.combatant);
    expect(a.actor.effects).toHaveLength(0);
    expect(a.actor.increaseCondition).toHaveBeenCalledWith('fatigued');
    const b = await start();
    await endRagesAtCombatEnd(b.combat);
    expect(b.actor.effects).toHaveLength(0);
    expect(b.actor.increaseCondition).not.toHaveBeenCalled();
  });
  it('the pure end rule agrees: duration 60 s, unconscious, combat end, never on perception', () => {
    const e = byName(HASHES.cultist);
    const record = { startedAt: 100 };
    expect(rageEnds({ entry: e, record, now: 159 })).toBeNull();
    expect(rageEnds({ entry: e, record, now: 160 })).toBe('duration');
    expect(rageEnds({ entry: e, record, now: 100, unconscious: true })).toBe('unconscious');
    expect(rageEnds({ entry: e, record, now: 100, combatEnded: true })).toBe('combatEnd');
    expect(rageEnds({ entry: e, record, now: 100, enemiesPerceived: false })).toBeNull();
  });
});
