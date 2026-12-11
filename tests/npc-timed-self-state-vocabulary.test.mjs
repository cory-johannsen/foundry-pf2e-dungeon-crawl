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
    for (const e of plain) expect(describeTimedSelfState(e, actorWithCon(0)), e.key).toMatch(/\d+ (?:rounds?|hour)|\d+d\d+ rounds/);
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

describe('the self-ability audit rows', () => {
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
