import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateRageTable, rageEntryFor, describeFrenzy, setRageTable } from '../scripts/npc-rage.mjs';
import { startRage } from '../scripts/npc-rage-execute.mjs';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { crossCheckRage } from './helpers/rage-crosscheck.mjs';
import { realRage, rageScene, installRage, cleanupRage } from './helpers/rage-harness.mjs';

// #1669: the five triggered frenzy entries, pinned to the real item texts.
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const raw = read('../data/npc-rage-abilities.json');
const { entries, problems } = validateRageTable(raw);
const slice = read('./fixtures/npc-rage-slice.json').entries.filter((r) => /^(Blood|Poison) Frenzy$/.test(r.name));
const allSelf = read('./fixtures/npc-self-ability-slice.json').entries;
const frenzies = entries.filter((e) => e.triggered);
const entryOf = (actor) => rageEntryFor(slice.find((r) => r.actor === actor).item, entries);

const EXPECT = {
  'Sea Devil Scout': { temp: 7, limbs: ['claw', 'jaws'] },
  'Sea Devil Invader': { temp: 11, limbs: ['claw', 'jaws'] },
  'Sea Devil Baron': { temp: 15, limbs: ['claw', 'jaws'] },
};

describe('the triggered entries', () => {
  it('validate with no problems, five of them, each with a trigger', () => {
    expect(problems).toEqual([]);
    expect(frenzies.map((e) => e.key)).toEqual([
      'blood-frenzy|sea-devil-invader', 'blood-frenzy|sea-devil-scout', 'blood-frenzy|sea-devil-baron', 'blood-frenzy|bunyip', 'poison-frenzy|poison-eater',
    ]);
    for (const e of frenzies) {
      expect(e.cost, e.key).toBe(0);
      expect(e.durationSeconds, e.key).toBe(60);
      expect(e.startsRage, e.key).toBe(true);
      expect(e.trigger.kind, e.key).toBe('ownDamageDealt');
      expect(e.endsWhen, e.key).toEqual(['duration', 'unconscious', 'combatEnd']);
    }
  });
  it('a triggered entry without a trigger, or a trigger on an ordinary entry, is rejected', () => {
    const ok = frenzies[0];
    const { trigger, ...noTrigger } = ok;
    expect(validateRageTable({ entries: [noTrigger] }).entries).toEqual([]);
    expect(validateRageTable({ entries: [{ ...ok, triggered: undefined }] }).entries).toEqual([]);
    expect(validateRageTable({ entries: [{ ...ok, trigger: { kind: 'nope' } }] }).entries).toEqual([]);
    expect(validateRageTable({ entries: [ok] }).entries).toHaveLength(1);
  });
  it('every slice item matches exactly its own entry, and a one-word change matches none', () => {
    expect(slice).toHaveLength(5);
    for (const row of slice) {
      const hits = entries.filter((e) => e.name === row.name && e.descriptionHash === descriptionHash(row.item.system.description.value));
      expect(hits, row.actor).toHaveLength(1);
      expect(hits[0].triggered, row.actor).toBe(true);
      const changed = { ...row.item, system: { ...row.item.system, description: { value: row.item.system.description.value.replace(/\b(minute|frenzy|gains)\b/, 'moment') } } };
      expect(rageEntryFor(changed, entries), row.actor).toBeNull();
    }
  });
  it('every Blood or Poison Frenzy text in the self-ability slice has an entry', () => {
    const rows = allSelf.filter((r) => /^(Blood|Poison) Frenzy$/.test(r.name));
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const r of rows) expect(rageEntryFor(r.item, entries), `${r.actor}: ${r.name}`).not.toBeNull();
  });
  it('the numbers equal each item text (temp HP, bonuses, AC, limbs, stop and fatigue riders)', () => {
    for (const [actor, x] of Object.entries(EXPECT)) {
      const e = entryOf(actor);
      const text = slice.find((r) => r.actor === actor).item.system.description.value;
      expect(text).toContain(`gains ${x.temp} temporary HP`);
      expect(e.tempHp, actor).toBe(x.temp);
      expect(e.ac, actor).toEqual({ delta: -2, type: 'status' });
      expect(e.modifiers.map((m) => `${m.selector} ${m.value}`).sort(), actor).toEqual(['claw-attack 1', 'claw-damage 4', 'jaws-attack 1', 'jaws-damage 4']);
      expect(e.modifiers.every((m) => m.type === 'status'), actor).toBe(true);
      expect(e.noVoluntaryStop && e.fatiguedAfter, actor).toBe(true);
      expect(e.fatiguedSeconds, actor).toBeNull(); // #2703: "After its frenzy, the sea devil is Fatigued" states no duration
      expect(e.trigger, actor).toEqual({ kind: 'ownDamageDealt', damageType: 'bleed', targetLiving: true });
    }
    const bunyip = entryOf('Bunyip');
    expect(slice.find((r) => r.actor === 'Bunyip').item.system.description.value).not.toMatch(/can't voluntarily|After its frenzy/i);
    expect(bunyip).toMatchObject({ tempHp: 8, ac: { delta: -2 }, noVoluntaryStop: false, fatiguedAfter: false });
    expect(bunyip).not.toHaveProperty('fatiguedSeconds');
    expect(bunyip.modifiers).toEqual([{ selector: 'jaws-damage', type: 'status', value: 4 }]);
    const eater = entryOf('Poison Eater');
    expect(eater).toMatchObject({ tempHp: 20, ac: { delta: -2, type: 'status' }, noVoluntaryStop: true, fatiguedAfter: true, fatiguedSeconds: null });
    expect(eater.modifiers).toEqual([{ selector: 'melee-strike-attack-roll', type: 'status', value: 1 }, { selector: 'melee-strike-damage', type: 'status', value: 4 }]);
    expect(eater.trigger).toEqual({ kind: 'ownDamageDealt', requiresRollOption: 'consume-poison' });
  });
  it('agree with the item own rules and the compendium frenzy effect where both carry a value', () => {
    for (const row of slice) {
      const e = rageEntryFor(row.item, entries);
      expect(crossCheckRage(e, row), row.actor).toEqual([]);
      // the compendium effect: the Poison Frenzy one carries every number; the Blood Frenzy one only a temp HP formula
      const rules = row.effectRules;
      const temp = rules.find((r) => r.key === 'TempHP');
      if (/^\d+$/.test(String(temp.value))) expect(temp.value, row.actor).toBe(e.tempHp);
      else expect(String(temp.value), row.actor).toContain('@actor.level');
      for (const r of rules.filter((x) => x.key === 'FlatModifier')) {
        if (r.selector === 'ac') expect(r.value, row.actor).toBe(e.ac.delta);
        else expect(e.modifiers, row.actor).toContainEqual({ selector: r.selector, type: r.type, value: r.value });
      }
    }
  });
});

describe('describeFrenzy', () => {
  it('states every cost and benefit the sea devil entry carries', () => {
    expect(describeFrenzy(entryOf('Sea Devil Invader'))).toBe(
      'Blood Frenzy: +1 attack and +4 damage with claws and jaws, 11 temporary HP for 1 minute; costs -2 AC, you cannot stop it, and you are Fatigued after',
    );
  });
  it("the Bunyip's mentions neither being unable to stop nor Fatigued, and has no attack bonus", () => {
    const text = describeFrenzy(entryOf('Bunyip'));
    expect(text).toBe('Blood Frenzy: +4 damage with jaws, 8 temporary HP for 1 minute; costs -2 AC');
    expect(text).not.toMatch(/stop|Fatigued|attack/);
  });
  it("the Poison Eater's covers melee Strikes", () => {
    expect(describeFrenzy(entryOf('Poison Eater'))).toBe(
      'Poison Frenzy: +1 attack and +4 damage with melee Strikes, 20 temporary HP for 1 minute; costs -2 AC, you cannot stop it, and you are Fatigued after',
    );
  });
});

describe('not an ordinary self action', () => {
  beforeEach(() => { installRage(); });
  afterEach(cleanupRage);
  it('a triggered entry is never offered as a self entry', async () => {
    const { combat, combatant } = rageScene([realRage('Sea Devil Invader', 'Blood Frenzy')]);
    expect(await computeNpcSelfEntries(combat, combatant, 3)).toEqual([]);
  });
});

describe('startRage', () => {
  afterEach(() => setRageTable(null));
  const make = (temp = 0) => {
    const record = {};
    const actor = {
      name: 'Sea Devil', system: { attributes: { hp: { temp } } }, level: 4, itemTypes: { effect: [] },
      setFlag: vi.fn(async (_m, _k, v) => { record.v = v; }), getFlag: () => record.v ?? null,
    };
    const deps = {
      now: () => 1000, createMarker: vi.fn(async () => ({ id: 'mk1', delete: vi.fn() })),
      setTempHp: vi.fn(async (a, v) => { a.system.attributes.hp.temp = v; }), postUsage: vi.fn(async () => {}),
    };
    return { actor, deps, combat: { round: 2 }, combatant: { id: 'c1', actor }, item: { id: 'i1', name: 'Blood Frenzy' }, record };
  };
  it('creates the marker with the entry numbers, grants the temp HP and records the frenzy', async () => {
    const entry = entryOf('Sea Devil Invader');
    const s = make();
    const r = await startRage(s.combat, s.combatant, s.item, entry, s.deps);
    expect(r.performed).toBe(true);
    const [, , , rules, seconds] = s.deps.createMarker.mock.calls[0];
    expect(seconds).toBe(60);
    expect(rules).toContainEqual(expect.objectContaining({ key: 'FlatModifier', selector: 'ac', value: -2, type: 'status' }));
    expect(s.actor.system.attributes.hp.temp).toBe(11);
    expect(s.record.v).toMatchObject({ entryKey: 'blood-frenzy|sea-devil-invader', itemId: 'i1', grantedTo: 11, markerId: 'mk1', startedAt: 1000 });
  });
  it('keeps a larger existing temp HP value (max rule) and records nothing granted', async () => {
    const s = make(20);
    await startRage(s.combat, s.combatant, s.item, entryOf('Sea Devil Invader'), s.deps);
    expect(s.actor.system.attributes.hp.temp).toBe(20);
    expect(s.record.v.grantedTo).toBe(0);
  });
  it('a marker failure leaves everything unchanged', async () => {
    const s = make();
    s.deps.createMarker = vi.fn(async () => null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await startRage(s.combat, s.combatant, s.item, entryOf('Sea Devil Invader'), s.deps)).toEqual({ performed: false });
    expect(s.actor.system.attributes.hp.temp).toBe(0);
    expect(s.record.v).toBeUndefined();
  });
});
