import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { describeTimedSelfState, setTimedTable, validateTimedTable, timedEntryFor } from '../scripts/npc-timed-self-state.mjs';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { auditRow } from '../tools/npc-self-audit.mjs';
import { realItem, scene, installGlobals, cleanup } from './helpers/timed-self-state-harness.mjs';

// #1743: the model-facing wording of each timed self-state, and the self-ability audit rows.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const entries = validateTimedTable(load('data/npc-timed-self-states.json')).entries;
const slice = load('tests/fixtures/npc-timed-self-state-slice.json').entries;
const golden = load('tests/fixtures/npc-self-ability-audit.json');
const byKey = (key) => entries.find((e) => e.key === key);
const actorWithCon = (mod) => ({ system: { abilities: { con: { mod } } } });
const plain = entries.filter((e) => !e.teleport);

beforeEach(() => { installGlobals(); });
afterEach(cleanup);

describe('describeTimedSelfState', () => {
  it('Ectoplasmic Form names its duration, its numbers, the free-action early end and the recharge', () => {
    const text = describeTimedSelfState(byKey('ectoplasmic-form-wyrmwraith'), null);
    expect(text).toMatch(/1d4 rounds/);
    expect(text).toMatch(/AC 43/);
    expect(text).toMatch(/100 temporary HP/);
    expect(text).toMatch(/end it early as a free action/);
    expect(text).toMatch(/can't use it again for 1d4 rounds after it ends/);
    expect(describeTimedSelfState(byKey('ectoplasmic-form-elder-wyrmwraith'), null)).toMatch(/AC 52.*125 temporary HP/);
  });
  it('Death Gasp names the stated cap, or the breath rule with the creature own number, and says there is no early end', () => {
    expect(describeTimedSelfState(byKey('death-gasp-relictner-eroder'), actorWithCon(3))).toMatch(/up to 12 rounds/);
    const breath = describeTimedSelfState(byKey('death-gasp-gray-gardener-enforcer'), actorWithCon(3));
    expect(breath).toMatch(/up to 8 rounds/);
    expect(breath).toMatch(/5 \+ Constitution modifier/);
    expect(describeTimedSelfState(byKey('death-gasp-gray-gardener-enforcer'), actorWithCon(-1))).toMatch(/up to 4 rounds/);
    for (const e of entries.filter((x) => x.name === 'Death Gasp')) {
      const text = describeTimedSelfState(e, actorWithCon(0));
      expect(text, e.key).toMatch(/no early end/);
      expect(text, e.key).toMatch(/drops to 0 HP/);
      expect(text, e.key).toMatch(/undead/);
    }
  });
  it('the Etioling variant says what is different', () => {
    const text = describeTimedSelfState(byKey('death-gasp-etioling-blightmage'), actorWithCon(0));
    expect(text).toMatch(/incorporeal/);
    expect(text).toMatch(/fly Speed of 25/);
    expect(text).toMatch(/can't cast spells/);
    expect(describeTimedSelfState(byKey('death-gasp-gurgist-mauler'), actorWithCon(0))).not.toMatch(/incorporeal/);
  });
  it('Shed Armor names the heal, the AC, the vision and the one-hour lockout', () => {
    const text = describeTimedSelfState(byKey('shed-armor-troll-warleader'), null, { hpFraction: 0.5 });
    expect(text).toMatch(/heals 60 HP/);
    expect(text).toMatch(/AC drops to 26/);
    expect(text).toMatch(/All-Around Vision/);
    expect(text).toMatch(/1 hour/);
    expect(text).toMatch(/50% HP/);
  });
  it('every non-teleport entry says how long it lasts', () => {
    for (const e of plain) expect(describeTimedSelfState(e, actorWithCon(0)), e.key).toMatch(/\d+ (?:rounds?|hours?|minutes?)|\d+d\d+ rounds|until|free action|one Strike|permanently/); // #1747: and the abilities that end another way
  });
  it('describeNpcSelfAbility routes the family through it', () => {
    const e = byKey('ectoplasmic-form-wyrmwraith');
    const descriptor = parseSelfAbility(realItem('Wyrmwraith', 'Ectoplasmic Form'));
    expect(descriptor.family).toBe('timedSelfState');
    expect(describeNpcSelfAbility(descriptor, { timedEntry: e, timedActor: null })).toBe(describeTimedSelfState(e, null));
    expect(describeNpcSelfAbility(descriptor)).toMatch(/Ectoplasmic Form|timed/i);
  });
  it('the offered entry carries the wording', async () => {
    const item = realItem('Wyrmwraith', 'Ectoplasmic Form');
    const { combat, combatant } = scene([item]);
    const [entry] = await computeNpcSelfEntries(combat, combatant, 3);
    expect(entry.summary).toMatch(/free action/);
    expect(entry.summary).toMatch(/1d4 rounds/);
  });
});

// #1747: each of the ten abilities tells the model its end condition and extras.
describe('the #1747 vocabulary wording', () => {
  const say = (key, hpFraction = null) => describeTimedSelfState(byKey(key), actorWithCon(0), { hpFraction });
  it('Harden Chitin: the resistance, its exceptions and the move action that ends it', () => {
    expect(say('harden-chitin-zecui-horde')).toMatch(/resistance 10 to all damage except mental and spirit until it next takes a move action/);
  });
  it('Crimson Shroud: the creature own fast healing, the Interact and the vanish', () => {
    expect(say('crimson-shroud-saviya')).toMatch(/fast healing 9.*Interact \(1 action\).*\+1 circumstance bonus to AC until the start of its next turn.*body vanishes/);
    expect(say('crimson-shroud-talaro')).toMatch(/fast healing 7/);
  });
  it('Beseech the Spirits: lifesense and all-around vision for 10 minutes', () => {
    expect(say('beseech-the-spirits-god-caller')).toMatch(/lifesense 60 feet and all-around vision.*10 minutes/);
  });
  it('Pray to the Rotting God: the heal, the bonus, the reduction with its exception and the drawback', () => {
    const text = say('pray-to-the-rotting-god-rotting-cultist', 0.4);
    expect(text).toMatch(/heals 4d6\+8 HP \(now at 40% HP\)/);
    expect(text).toMatch(/\+1 status bonus to attack rolls for 1 minute/);
    expect(text).toMatch(/lowers each valued condition except slowed by 1/);
    expect(text).toMatch(/becomes slowed 1 for 10 minutes/);
  });
  it('Recalibrate: the heal and the permanent loss of its lowest-damage melee attack', () => {
    expect(say('recalibrate-clockwork-amalgam')).toMatch(/restores 125 HP.*permanently deactivates its lowest-damage melee attack \(never its last one\)/);
  });
  it('Defensive Slam, Hobgoblin Phalanx and Imbue Righteousness name the next-turn end', () => {
    expect(say('defensive-slam-angazhani')).toMatch(/one Strike, then.*\+2 circumstance bonus to AC until the start of its next turn \(even if the Strike misses\)/);
    expect(say('hobgoblin-phalanx-hobgoblin-veteran-regiment')).toMatch(/\+2 circumstance bonus to AC until the start of its next turn/);
    expect(say('imbue-righteousness-demonbane-warrior')).toMatch(/until the start of its next turn.*holy trait.*1d6 spirit damage to unholy/);
  });
  it("Hunter's Precision: the stance numbers and how it ends", () => {
    expect(say('hunters-precision-hero-hunter')).toMatch(/stance until the encounter ends or it takes another stance.*2d8.*20 feet longer.*2d6 persistent bleed/);
  });
  it('Monologue: free, once per round, the growth and both ways it ends', () => {
    for (const key of ['monologue-grachius-alazario', 'monologue-world-ender']) {
      expect(say(key), key).toMatch(/free action, once per round.*\+1 status bonus to Will saves and \+2.*spell damage.*each repeat adds another \+1 and \+2.*can't act or speak.*turn ends without repeating it/);
    }
  });
  it('every one of the twelve entries has wording of its own, not the generic fallback', () => {
    const NEW = entries.filter((e) => ['Harden Chitin', 'Crimson Shroud', 'Beseech the Spirits', 'Pray to the Rotting God', 'Recalibrate', 'Defensive Slam', "Hunter's Precision", 'Imbue Righteousness', 'Monologue', 'Hobgoblin Phalanx'].includes(e.name));
    expect(NEW).toHaveLength(12);
    for (const e of NEW) expect(describeTimedSelfState(e, null), e.key).not.toMatch(new RegExp(`^${e.name.replace(/'/g, '.')} for`));
  });
  it('the offered entries carry the wording, with the day uses labelled', async () => {
    for (const [actorName, name, label] of [['God Caller', 'Beseech the Spirits', '1/day'], ['Hero Hunter', "Hunter's Precision", null], ['Grachius Alazario', 'Monologue', null]]) {
      const item = realItem(actorName, name);
      const { combat, combatant } = scene([item]);
      const [entry] = await computeNpcSelfEntries(combat, combatant, 3);
      expect(entry.summary, name).toBe(describeTimedSelfState(entries.find((e) => e.name === name && e.heldBy.includes(actorName)), combatant.actor));
      expect(entry.frequencyLabel ?? null, name).toBe(label);
    }
  });
});

describe('the self-ability audit rows', () => {
  it('the ten #1747 abilities moved from the gap shapes to modeled timedSelfState rows', () => {
    const names = ['Harden Chitin', 'Crimson Shroud', 'Beseech the Spirits', 'Pray to the Rotting God', 'Recalibrate', 'Defensive Slam', "Hunter's Precision", 'Imbue Righteousness', 'Monologue', 'Hobgoblin Phalanx'];
    const rows = golden.rows.filter((r) => names.includes(r.ability));
    expect(rows).toHaveLength(12);
    for (const r of rows) {
      expect(r.family, `${r.creature}: ${r.ability}`).toBe('timedSelfState');
      expect(r.summary).toBeTruthy();
      expect(r.shape).toBeUndefined();
      expect(golden.abilityTickets[r.ability]).toBeUndefined();
    }
  });
  const rowsFor = (names) => golden.rows.filter((r) => names.includes(r.ability));
  it('Ectoplasmic Form, Death Gasp and Shed Armor are modeled rows with their summary', () => {
    const rows = rowsFor(['Ectoplasmic Form', 'Death Gasp', 'Shed Armor']);
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const r of rows) {
      expect(r.family, `${r.creature}: ${r.ability}`).toBe('timedSelfState');
      expect(r.summary).toBeTruthy();
      expect(r.shape).toBeUndefined();
    }
  });
  it('the three teleports are claimed by the movement side, not offered as self abilities', () => {
    const rows = rowsFor(['Ride the Moonbeams', 'Forest Step', 'Shadow Step']);
    expect(rows.map((r) => r.creature).sort()).toEqual(['Avathrael Realmshaper', 'Moon Hag', 'Zomok']);
    for (const r of rows) expect(r).toMatchObject({ family: null, shape: 'handledElsewhere', handlers: ['timedTeleport'] });
  });
  it('a live row equals the golden row for every slice item of the table', () => {
    setTimedTable(entries);
    for (const row of slice.filter((r) => timedEntryFor(null, r.item, entries))) {
      const live = auditRow({ actor: row.actor, name: row.name, item: row.item }, [], [], []);
      const gold = golden.rows.find((g) => g.creature === row.actor && g.ability === row.name);
      if (gold) expect(live, `${row.actor}: ${row.name}`).toEqual(gold);
    }
  });
  it('a new unreviewed variant is not offered, and the timed audit names it', () => {
    setTimedTable(entries);
    const item = realItem('Wyrmwraith', 'Ectoplasmic Form');
    item.system.description.value += ' It also heals.';
    expect(parseSelfAbility(item)).toBeNull();
    expect(timedEntryFor(null, item, entries)).toBeNull();
  });
});
