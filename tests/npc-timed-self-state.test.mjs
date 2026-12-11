import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import {
  validateTimedTable, timedEntryFor, getTimedTable, setTimedTable, durationSpec, durationRounds,
  lockedOut, lockoutStamp, teleportPreconditionHolds,
} from '../scripts/npc-timed-self-state.mjs';

// #1743: the reviewed timed self-state / teleport-with-extras table, pinned per item by descriptionHash.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const sliceFile = load('tests/fixtures/npc-timed-self-state-slice.json');
const slice = sliceFile.entries;
const raw = load('data/npc-timed-self-states.json');
const { entries, problems } = validateTimedTable(raw);
const asItem = (row, desc = row.item.system.description.value) => ({ type: 'action', name: row.item.name, system: { ...row.item.system, description: { value: desc } } });
const byKey = (key) => entries.find((e) => e.key === key);
const matched = slice.filter((r) => entries.some((e) => e.name === r.name && e.descriptionHash === descriptionHash(r.item.system.description.value)));

describe('the shipped table', () => {
  it('validates with no problems and holds all fifteen entries', () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(15);
    expect(entries.filter((e) => e.name === 'Death Gasp')).toHaveLength(9);
    expect(entries.filter((e) => e.name === 'Ectoplasmic Form')).toHaveLength(2);
  });
  it('conforms to its JSON schema', () => {
    const validate = new Ajv({ allErrors: true }).compile(load('data/schema/npc-timed-self-states.schema.json'));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it('rejects a malformed or duplicate entry and keeps the rest', () => {
    const good = entries[0];
    const result = validateTimedTable({ entries: [good, { ...good }, { ...entries[1], descriptionHash: 'zz' }, { ...entries[2], duration: { kind: 'dice', value: 'banana' } }, { ...entries[3], teleport: { feet: 30, extras: {} } }] });
    expect(result.entries).toEqual([good]);
    expect(new Set(result.problems.map((m) => /^entries\[(\d)\]/.exec(m)[1]))).toEqual(new Set(['1', '2', '3', '4']));
    expect(validateTimedTable(null).problems).toHaveLength(1);
  });
  it('an Ectoplasmic Form entry carries the creature own flag values and an early end', () => {
    expect(byKey('ectoplasmic-form-wyrmwraith')).toMatchObject({ setup: { flags: { ectoplasmicFormAC: 43, ectoplasmicFormTempHP: 100 } }, earlyEnd: { cost: 0 }, recharge: { formula: '1d4' }, duration: { kind: 'dice', value: '1d4' } });
    expect(byKey('ectoplasmic-form-elder-wyrmwraith').setup.flags).toEqual({ ectoplasmicFormAC: 52, ectoplasmicFormTempHP: 125 });
  });
  it('the numbers match the real texts', () => {
    for (const e of entries) {
      const row = slice.find((r) => r.name === e.name && descriptionHash(r.item.system.description.value) === e.descriptionHash);
      expect(row, e.key).toBeTruthy();
      expect(e.heldBy, e.key).toContain(row.actor);
      const text = row.item.system.description.value;
      if (e.duration?.kind === 'statedCap') expect(Number(/up to (\d+) rounds/.exec(text)[1]), e.key).toBe(e.duration.value);
      if (e.duration?.kind === 'breath') expect(/up to \d+ rounds/.test(text), e.key).toBe(false);
      if (e.setup) {
        expect(Number(/AC increases to (\d+)/.exec(text)[1])).toBe(e.setup.flags.ectoplasmicFormAC);
        expect(Number(/gain (\d+) temporary Hit Points/.exec(text)[1])).toBe(e.setup.flags.ectoplasmicFormTempHP);
      }
      if (e.heal && !e.teleport) expect(Number(/@Damage\[(\d+)\[healing\]\]/.exec(text)[1])).toBe(e.heal);
      if (e.teleport?.extras.heal) expect(text).toContain(`@Damage[${e.teleport.extras.heal}[healing]]`);
      if (e.recharge) expect(text).toContain(`/gmr ${e.recharge.formula} #Recharge`);
      if (e.effect?.uuid) {
        const effect = sliceFile.effects[e.effect.uuid.split('.').pop()];
        expect(effect, e.key).toBeTruthy();
        const linked = row.item.system.selfEffect?.name === effect.name || text.includes(`Item.${effect.name}]`);
        expect(linked, `${e.key} links ${effect.name}`).toBe(true);
        if (e.duration?.kind === 'statedCap' && effect.duration.unit === 'rounds') expect(effect.duration.value, e.key).toBe(e.duration.value);
      }
      if (e.teleport?.moonlightFeet) expect(text).toContain(`within ${e.teleport.feet} feet, or ${e.teleport.moonlightFeet} feet if they're in moonlight`);
    }
  });
});

describe('matching real items', () => {
  it('every one of the fifteen real creatures (sixteen with Iloise twice) matches exactly one entry', () => {
    expect(matched).toHaveLength(16);
    for (const row of matched) {
      const hits = entries.filter((e) => e.name === row.item.name && e.descriptionHash === descriptionHash(row.item.system.description.value));
      expect(hits, row.actor).toHaveLength(1);
      expect(timedEntryFor(null, asItem(row), entries)).toBe(hits[0]);
    }
  });
  it('a one-word text change, another name or a non-NPC actor matches nothing', () => {
    for (const row of matched) {
      expect(timedEntryFor(null, asItem(row, `${row.item.system.description.value} Extra.`), entries), row.actor).toBeNull();
      expect(timedEntryFor(null, { ...asItem(row), name: 'Other' }, entries)).toBeNull();
      expect(timedEntryFor({ type: 'character' }, asItem(row), entries)).toBeNull();
      expect(timedEntryFor({ type: 'npc' }, asItem(row), entries)).not.toBeNull();
    }
    expect(timedEntryFor(null, null, entries)).toBeNull();
    expect(timedEntryFor(null, asItem(matched[0]), [])).toBeNull();
  });
  it('the cache seam round trips and is empty until set', () => {
    setTimedTable(null);
    expect(getTimedTable()).toEqual([]);
    setTimedTable(entries);
    expect(getTimedTable()).toBe(entries);
    expect(timedEntryFor(null, asItem(matched[0]))).toBe(timedEntryFor(null, asItem(matched[0]), entries));
    setTimedTable(null);
  });
});

describe('duration rules', () => {
  const actorWithCon = (mod) => ({ system: { abilities: { con: { mod } } } });
  it('a dice duration is rolled', () => {
    const rolled = [];
    expect(durationRounds(byKey('ectoplasmic-form-wyrmwraith'), null, (f) => { rolled.push(f); return 3; })).toBe(3);
    expect(rolled).toEqual(['1d4']);
    expect(durationRounds(byKey('ectoplasmic-form-wyrmwraith'), null)).toBeNull();
  });
  it('a stated cap is the cap, whatever the Constitution modifier', () => {
    expect(durationRounds(byKey('death-gasp-relictner-eroder'), actorWithCon(-2))).toBe(12);
    expect(durationRounds(byKey('death-gasp-etioling-blightmage'), actorWithCon(5))).toBe(8);
  });
  it('with no stated cap the breath rule applies: 5 plus the Constitution modifier', () => {
    const e = byKey('death-gasp-gray-gardener-enforcer');
    expect(durationRounds(e, actorWithCon(0))).toBe(5);
    expect(durationRounds(e, actorWithCon(3))).toBe(8);
    expect(durationRounds(e, actorWithCon(-1))).toBe(4);
    expect(durationRounds(e, { abilities: { con: { mod: 2 } } })).toBe(7);
    expect(durationRounds(e, actorWithCon(-9))).toBe(1);
  });
  it('a world-time duration is seconds, not rounds', () => {
    const e = byKey('shed-armor-troll-warleader');
    expect(durationSpec(e, null)).toEqual({ unit: 'seconds', value: 3600 });
    expect(durationRounds(e, null)).toBeNull();
    expect(durationSpec(byKey('forest-step-zomok'), null)).toBeNull();
  });
});

describe('the lockout', () => {
  const actor = (stamps) => ({ getFlag: (m, k) => (m === 'pf2e-dungeon-crawl' && k === 'timedLockouts' ? stamps : undefined) });
  it('lockoutStamp is the world time plus the lockout', () => {
    expect(lockoutStamp('shed-armor-troll-warleader', 1000, 3600)).toEqual({ 'shed-armor-troll-warleader': 4600 });
  });
  it('locked out before the stamp, available at and after it, never locked without one', () => {
    const a = actor({ k: 4600 });
    expect(lockedOut(a, 'k', 4599)).toBe(true);
    expect(lockedOut(a, 'k', 4600)).toBe(false);
    expect(lockedOut(a, 'k', 9000)).toBe(false);
    expect(lockedOut(actor({}), 'k', 0)).toBe(false);
    expect(lockedOut(actor(undefined), 'k', 0)).toBe(false);
    expect(lockedOut({}, 'k', 0)).toBe(false);
  });
  it('an unreadable clock keeps a stamped ability locked', () => {
    expect(lockedOut(actor({ k: 4600 }), 'k', undefined)).toBe(true);
    expect(lockedOut(actor({}), 'k', undefined)).toBe(false);
  });
});

describe('teleport preconditions', () => {
  const forest = byKey('forest-step-zomok');
  const shadow = byKey('shadow-step-avathrael-realmshaper');
  const moon = byKey('ride-the-moonbeams-moon-hag');
  it('Forest Step needs forest terrain at the place', () => {
    expect(teleportPreconditionHolds(forest, { terrainKinds: ['forest'], lightLevel: 'bright' })).toBe(true);
    expect(teleportPreconditionHolds(forest, { terrainKinds: ['forest', 'difficult'], lightLevel: null })).toBe(true);
    expect(teleportPreconditionHolds(forest, { terrainKinds: [], lightLevel: 'dim' })).toBe(false);
    expect(teleportPreconditionHolds(forest, { terrainKinds: ['water'], lightLevel: 'dim' })).toBe(false);
  });
  it('Shadow Step needs dim light or darkness at the place', () => {
    expect(teleportPreconditionHolds(shadow, { terrainKinds: null, lightLevel: 'dim' })).toBe(true);
    expect(teleportPreconditionHolds(shadow, { terrainKinds: null, lightLevel: 'dark' })).toBe(true);
    expect(teleportPreconditionHolds(shadow, { terrainKinds: null, lightLevel: 'bright' })).toBe(false);
  });
  it('an unreadable terrain or light means the entry is not offered', () => {
    expect(teleportPreconditionHolds(forest, { terrainKinds: null, lightLevel: 'dim' })).toBe(false);
    expect(teleportPreconditionHolds(forest, {})).toBe(false);
    expect(teleportPreconditionHolds(shadow, { terrainKinds: [], lightLevel: null })).toBe(false);
    expect(teleportPreconditionHolds(shadow, { terrainKinds: [], lightLevel: 'twilight' })).toBe(false);
  });
  it('an entry with no precondition always holds, even with nothing readable', () => {
    expect(teleportPreconditionHolds(moon, {})).toBe(true);
    expect(teleportPreconditionHolds(byKey('death-gasp-iloise'), {})).toBe(true);
  });
});
