import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import {
  validateTimedTable, timedEntryFor, getTimedTable, setTimedTable, durationSpec, durationRounds,
  lockedOut, lockoutStamp, teleportPreconditionHolds,
  lowestDamageMeleeStrike, escalatedModifier, reduceConditionValue, isDeactivatedItem, averageDamage, DEACTIVATED_FLAG,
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
  it('validates with no problems and holds all twenty-seven entries', () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(27); // 15 from #1743, 12 from #1747
    expect(entries.filter((e) => e.name === 'Death Gasp')).toHaveLength(9);
    expect(entries.filter((e) => e.name === 'Ectoplasmic Form')).toHaveLength(2);
  });
  it('conforms to its JSON schema', () => {
    const validate = new Ajv({ allErrors: true }).compile(load('data/schema/npc-timed-self-states.schema.json'));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it('#1932: suspends is a non-empty list of the six categories, only on an effect entry', () => {
    const gasp = byKey('death-gasp-gurgist-mauler');
    const ok = (suspends) => validateTimedTable({ entries: [{ ...gasp, suspends }] });
    expect(ok(['bleed', 'sleep']).problems).toEqual([]);
    expect(ok([]).problems).toHaveLength(1);
    expect(ok(['fire']).problems).toHaveLength(1);
    expect(ok(['bleed', 'bleed']).problems).toHaveLength(1);
    expect(ok('bleed').problems).toHaveLength(1);
    const noEffect = { ...byKey('ectoplasmic-form-wyrmwraith'), suspends: ['bleed'] };
    delete noEffect.effect;
    expect(validateTimedTable({ entries: [noEffect] }).problems.some((m) => /suspends/.test(m))).toBe(true);
  });
  it('#1932: every Death Gasp entry lists the six categories, and only Iloise lacks sleep', () => {
    const gasps = entries.filter((e) => e.name === 'Death Gasp');
    expect(gasps).toHaveLength(9);
    for (const g of gasps) {
      const want = g.key === 'death-gasp-iloise' ? ['bleed', 'death', 'disease', 'paralyzed', 'poison'] : ['bleed', 'death', 'disease', 'paralyzed', 'poison', 'sleep'];
      expect(g.suspends, g.key).toEqual(want);
    }
    expect(entries.filter((e) => e.name !== 'Death Gasp' && e.suspends)).toEqual([]);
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
      if (e.heal && !e.teleport) expect(text, e.key).toMatch(typeof e.heal === 'number' ? new RegExp(`@Damage\\[${e.heal}\\[healing\\]\\]`) : new RegExp(`@Damage\\[\\(${e.heal.replace('+', '\\+')}\\)\\[healing\\]\\]`));
      if (e.teleport?.extras.heal) expect(text).toContain(`@Damage[${e.teleport.extras.heal}[healing]]`);
      if (e.recharge) expect(text).toContain(`/gmr ${e.recharge.formula} #Recharge`);
      if (e.effect?.uuid) {
        const effect = sliceFile.effects[e.effect.uuid.split('.').pop()];
        expect(effect, e.key).toBeTruthy();
        const linked = row.item.system.selfEffect?.name === effect.name || text.includes(`Item.${effect.name}]`) || text.includes(`Item.${e.effect.uuid.split('.').pop()}]`);
        expect(linked, `${e.key} links ${effect.name}`).toBe(true);
        if (e.duration?.kind === 'statedCap' && effect.duration.unit === 'rounds') expect(effect.duration.value, e.key).toBe(e.duration.value);
      }
      if (e.teleport?.moonlightFeet) expect(text).toContain(`within ${e.teleport.feet} feet, or ${e.teleport.moonlightFeet} feet if they're in moonlight`);
    }
  });
});

describe('matching real items', () => {
  it('every real creature of the twenty-seven entries (twenty-nine rows: Iloise twice, Hunter Precision twice) matches exactly one entry', () => {
    expect(matched).toHaveLength(29);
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

// #1747: the self-effect vocabulary gaps: six optional entry fields and twelve more reviewed entries.
describe('the #1747 entries', () => {
  const NEW = ['harden-chitin-zecui-horde', 'crimson-shroud-saviya', 'crimson-shroud-talaro', 'beseech-the-spirits-god-caller', 'pray-to-the-rotting-god-rotting-cultist', 'recalibrate-clockwork-amalgam', 'defensive-slam-angazhani', 'hunters-precision-hero-hunter', 'imbue-righteousness-demonbane-warrior', 'monologue-grachius-alazario', 'monologue-world-ender', 'hobgoblin-phalanx-hobgoblin-veteran-regiment'];
  it('all twelve exist and each matches exactly its real item (heldBy names the creature)', () => {
    for (const key of NEW) {
      const e = byKey(key);
      expect(e, key).toBeTruthy();
      const rows = slice.filter((r) => r.name === e.name && descriptionHash(r.item.system.description.value) === e.descriptionHash);
      expect(rows.length, key).toBeGreaterThan(0);
      expect(rows.map((r) => r.actor).sort(), key).toEqual([...e.heldBy].sort());
      expect(timedEntryFor(null, asItem(rows[0]), entries), key).toBe(e);
      expect(timedEntryFor(null, asItem(rows[0], `${rows[0].item.system.description.value} Extra.`), entries), key).toBeNull();
    }
  });
  it('the numbers match the real texts', () => {
    const text = (k) => slice.find((r) => r.name === byKey(k).name && descriptionHash(r.item.system.description.value) === byKey(k).descriptionHash).item.system.description.value;
    expect(byKey('harden-chitin-zecui-horde')).toMatchObject({ endsOn: 'moveAction', cost: 1 });
    expect(text('harden-chitin-zecui-horde')).toContain('resistance 10 to all damage (except mental and spirit) until they next take a move action');
    expect(byKey('crimson-shroud-saviya')).toMatchObject({ onDeath: 'vanish', duration: { kind: 'seconds', value: 60 }, effect: { module: 'crimsonShroud', fastHealing: 9 }, interact: { acBonus: 1 } });
    expect(byKey('crimson-shroud-talaro').effect.fastHealing).toBe(7);
    expect(text('crimson-shroud-saviya')).toContain('fast healing 9');
    expect(text('crimson-shroud-talaro')).toContain('fast healing 7');
    expect(byKey('beseech-the-spirits-god-caller')).toMatchObject({ duration: { kind: 'seconds', value: 600 } });
    expect(text('beseech-the-spirits-god-caller')).toContain('lifesense 60 feet and all-around vision for 10 minutes');
    expect(byKey('pray-to-the-rotting-god-rotting-cultist')).toMatchObject({ heal: '4d6+8', cost: 2, reduceConditions: { amount: 1, except: ['slowed'] }, drawback: { condition: 'slowed', value: 1, seconds: 600 }, duration: { kind: 'seconds', value: 60 } });
    expect(text('pray-to-the-rotting-god-rotting-cultist')).toContain('@Damage[(4d6+8)[healing]]');
    expect(text('pray-to-the-rotting-god-rotting-cultist')).toContain('Slowed 1} for 10 minutes');
    expect(byKey('recalibrate-clockwork-amalgam')).toMatchObject({ heal: 125, cost: 2, permanentCost: { kind: 'deactivateMeleeStrike', pick: 'lowestDamage' } });
    expect(text('recalibrate-clockwork-amalgam')).toContain('@Damage[125[healing]]');
    expect(byKey('defensive-slam-angazhani')).toMatchObject({ afterStrike: true, cost: 2, endsOn: 'startOfNextTurn', duration: { kind: 'fixed', value: 1 } });
    expect(byKey('hunters-precision-hero-hunter').heldBy).toEqual(['Hero Hunter', 'Reynard Hawk']);
    expect(byKey('hunters-precision-hero-hunter').endsOn).toBe('encounter');
    expect(byKey('imbue-righteousness-demonbane-warrior')).toMatchObject({ effect: { module: 'imbueRighteousness' }, endsOn: 'startOfNextTurn' });
    expect(byKey('monologue-grachius-alazario')).toMatchObject({ cost: 0, escalates: { step: 1, endsWhenCannotAct: true, endsIfSkipped: true } });
    expect(byKey('hobgoblin-phalanx-hobgoblin-veteran-regiment')).toMatchObject({ cost: 1, endsOn: 'startOfNextTurn', duration: { kind: 'fixed', value: 1 } });
  });
  it('the left-out Zecui Harden Chitin (resistance 5, a toggle) stays out', () => {
    const zecui = slice.find((r) => r.actor === 'Zecui');
    expect(zecui).toBeTruthy();
    expect(timedEntryFor(null, asItem(zecui), entries)).toBeNull();
  });
});

describe('the #1747 entry fields (validator)', () => {
  const base = () => structuredClone(byKey('harden-chitin-zecui-horde'));
  const ok = (e) => validateTimedTable({ entries: [e] });
  it('accepts each field and the entries that carry them', () => {
    for (const key of ['harden-chitin-zecui-horde', 'crimson-shroud-saviya', 'pray-to-the-rotting-god-rotting-cultist', 'recalibrate-clockwork-amalgam', 'defensive-slam-angazhani', 'monologue-world-ender']) expect(ok(byKey(key)).problems, key).toEqual([]);
  });
  it('rejects unknown or malformed values and drops only that entry', () => {
    const bad = (patch, re) => {
      const r = ok({ ...base(), ...patch });
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems.join('\n'), JSON.stringify(patch)).toMatch(re);
    };
    bad({ endsOn: 'nextTuesday' }, /endsOn/);
    bad({ onDeath: 'explode' }, /onDeath/);
    bad({ reduceConditions: { amount: 0, except: [] } }, /reduceConditions/);
    bad({ reduceConditions: { amount: 1, except: [3] } }, /reduceConditions/);
    bad({ permanentCost: { kind: 'deactivateMeleeStrike', pick: 'random' } }, /permanentCost/);
    bad({ afterStrike: 'yes' }, /afterStrike/);
    bad({ escalates: { step: 0, endsWhenCannotAct: true } }, /escalates/);
    bad({ drawback: { condition: 'blinded', value: 1, seconds: 60 } }, /drawback/);
    bad({ interact: { acBonus: 0 } }, /interact/);
    bad({ endsOn: 'startOfNextTurn', duration: undefined }, /startOfNextTurn needs a duration/);
    bad({ cost: 0 }, /cost/);
    bad({ endsOn: undefined, duration: undefined }, /duration|endsOn/);
    bad({ afterStrike: true, duration: undefined, endsOn: 'moveAction' }, /afterStrike/);
    bad({ effect: { module: 'nope' } }, /effect/);
    bad({ heal: 'banana' }, /heal/);
  });
  it('a free-action entry needs escalates, and Recalibrate needs a heal and no effect', () => {
    const mono = structuredClone(byKey('monologue-world-ender'));
    expect(ok({ ...mono, escalates: undefined }).entries).toEqual([]);
    const recal = structuredClone(byKey('recalibrate-clockwork-amalgam'));
    expect(ok({ ...recal, heal: undefined }).entries).toEqual([]);
    expect(ok({ ...recal, effect: { module: 'shedArmor' } }).entries).toEqual([]);
  });
  it('conforms to its JSON schema', () => {
    const validate = new Ajv({ allErrors: true }).compile(load('data/schema/npc-timed-self-states.schema.json'));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
});

describe('pure rules (#1747)', () => {
  const melee = (name, damage, extra = {}) => ({ type: 'strike', item: { name, type: 'melee', isMelee: true, system: { damageRolls: { a: { damage, damageType: 'slashing' } } }, flags: {}, ...extra }, label: name, slug: name.toLowerCase() });
  const actorOf = (...actions) => ({ system: { actions } });
  it('averageDamage reads dice, flat and mixed formulas', () => {
    expect(averageDamage('2d8+7')).toBe(16);
    expect(averageDamage('1d6')).toBe(3.5);
    expect(averageDamage('5')).toBe(5);
    expect(averageDamage('1d10+4 ')).toBe(9.5);
    expect(averageDamage('banana')).toBeNull();
  });
  it('picks the lowest-damage melee Strike, ties by name', () => {
    const a = actorOf(melee('Arm A', '2d8+7'), melee('Arm B', '1d6+4'), melee('Arm C', '2d6+5'), melee('Arm D', '1d6+4'), melee('Arm E', '3d6+1'));
    expect(lowestDamageMeleeStrike(a).name).toBe('Arm B');
  });
  it('ignores ranged, deactivated and broken Strikes; null with fewer than two melee Strikes', () => {
    const ranged = { type: 'strike', item: { name: 'Gun', type: 'melee', isMelee: false, system: { damageRolls: { a: { damage: '1d4' } } }, flags: {} } };
    const off = melee('Off', '1d4', { flags: { 'pf2e-dungeon-crawl': { [DEACTIVATED_FLAG]: true } } });
    const broken = melee('Broken', '1d4', { isBroken: true });
    expect(lowestDamageMeleeStrike(actorOf(ranged, off, broken, melee('Arm A', '2d8'), melee('Arm B', '1d12'))).name).toBe('Arm B');
    expect(lowestDamageMeleeStrike(actorOf(ranged, off, melee('Arm A', '2d8')))).toBeNull();
    expect(lowestDamageMeleeStrike(actorOf())).toBeNull();
    expect(lowestDamageMeleeStrike(null)).toBeNull();
  });
  it('isDeactivatedItem reads the flag from getFlag or the flags object', () => {
    expect(isDeactivatedItem({ getFlag: (m, k) => m === 'pf2e-dungeon-crawl' && k === DEACTIVATED_FLAG })).toBe(true);
    expect(isDeactivatedItem({ flags: { 'pf2e-dungeon-crawl': { [DEACTIVATED_FLAG]: true } } })).toBe(true);
    expect(isDeactivatedItem({ flags: {} })).toBe(false);
    expect(isDeactivatedItem(null)).toBe(false);
  });
  it('escalatedModifier stacks by the entry step: 1, then 2, then 3', () => {
    const e = byKey('monologue-grachius-alazario');
    expect([1, 2, 3].map((n) => escalatedModifier(e, n))).toEqual([1, 2, 3]);
    expect(escalatedModifier(e, 0)).toBe(1);
    expect(escalatedModifier({ escalates: { step: 2 } }, 3)).toBe(5);
    expect(escalatedModifier({}, 4)).toBe(1);
  });
  it('reduceConditionValue lowers, floors at zero and drops the condition', () => {
    expect(reduceConditionValue(3, 1)).toEqual({ value: 2, remove: false });
    expect(reduceConditionValue(1, 1)).toEqual({ value: 0, remove: true });
    expect(reduceConditionValue(1, 5)).toEqual({ value: 0, remove: true });
    expect(reduceConditionValue(null, 1)).toBeNull();
  });
});
