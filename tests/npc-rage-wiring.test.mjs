import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { handleDamageTakenUpdate } from '../scripts/damage-taken-record.mjs';
import { setEventTable, validateEventTable } from '../scripts/npc-event-history.mjs';
import { rageScene, installRage, cleanupRage, MODULE } from './helpers/rage-harness.mjs';
import { realPackItem, realBullysRageEffect, BULLYS_RAGE_EFFECT_ID, packsMissing } from './helpers/frenzy-pack-items.mjs';

// #2833 wiring (written first, red until the rows and predicates exist): the REAL vocabulary builder (computeNpcSelfEntries) and
// the REAL dispatcher (executeNpcSelfCandidate), on the REAL pack items, with the damage record written by the REAL updateActor handler.
let state;
beforeEach(() => { state = installRage(); });
afterEach(() => { cleanupRage(); setEventTable(null); });

describe.skipIf(packsMissing)('a damaged Cultist frenzies', () => {
  const frenzy = async (s) => (await computeNpcSelfEntries(s.combat, s.combatant, 3)).filter((e) => e.family === 'rage');

  it('is offered Fanatical Frenzy once the updateActor handler has recorded damage, and not before', async () => {
    const item = realPackItem('Cultist', 'Fanatical Frenzy');
    const s = rageScene([item]);
    expect(await frenzy(s)).toEqual([]);
    expect(await handleDamageTakenUpdate(s.actor, {}, { damageTaken: 4 })).toBe(true); // what pf2e's applyDamage passes to updateActor
    expect(s.flags[MODULE].tookDamage).toEqual({ combatId: s.combat.id, round: s.combat.round });
    const out = await frenzy(s);
    expect(out).toEqual([expect.objectContaining({ name: 'Fanatical Frenzy', entryKey: 'fanatical-frenzy|cultist', cost: 1 })]);
  });

  it('when chosen through the dispatcher, gains the module-rage marker with attack +1, damage +2 and AC -2', async () => {
    const item = realPackItem('Cultist', 'Fanatical Frenzy');
    const s = rageScene([item]);
    await handleDamageTakenUpdate(s.actor, {}, { damageTaken: 4 });
    const [entry] = await frenzy(s);
    const result = await executeNpcSelfCandidate(s.combat, s.combatant, { type: 'npcSelf', itemId: entry.itemId, family: 'rage', targetId: null });
    expect(result).toMatchObject({ performed: true });
    const marker = s.actor.effects.find((e) => e.flags?.[MODULE]?.rage);
    expect(marker.system.slug).toBe('module-rage');
    expect(marker.system.rules.map((r) => `${r.selector}:${r.type}:${r.value}`).sort()).toEqual(['ac:untyped:-2', 'attack:status:1', 'damage:status:2']);
  });
});

describe.skipIf(packsMissing)("a Bugbear Bully that dealt damage is offered Bully's Rage", () => {
  const hit = { round: 2, index: 0, worldTime: 990, kind: 'strike', name: 'morningstar', outcome: 'success', targetIds: ['c2'], damagedIds: ['c2'] };
  beforeEach(() => {
    setEventTable(validateEventTable(JSON.parse(readFileSync(new URL('../data/npc-event-history-abilities.json', import.meta.url), 'utf8'))).entries);
    globalThis.fromUuid = vi.fn(async (uuid) => {
      if (!uuid.endsWith(BULLYS_RAGE_EFFECT_ID)) return null;
      const pack = realBullysRageEffect();
      return { slug: 'effect-bullys-rage', name: pack.name, uuid, toObject: () => structuredClone(pack) };
    });
  });
  const eventRows = async (s) => (await computeNpcSelfEntries(s.combat, s.combatant, 3)).filter((e) => e.family === 'eventHistory');
  const withLog = (s, log) => { s.combat.combatFlags[`${MODULE}.creatureEvents`] = { [s.combatant.id]: log }; };

  it('offered after a damaging event, not before any, not after only misses; chosen, it creates the effect', async () => {
    const item = realPackItem('Bugbear Bully', "Bully's Rage");
    const s = rageScene([item]);
    expect(await eventRows(s)).toEqual([]);
    withLog(s, { current: [{ ...hit, outcome: 'failure', damagedIds: [] }], previous: [], heldHpAtTurnEnd: {} });
    expect(await eventRows(s)).toEqual([]);
    withLog(s, { current: [], previous: [hit], heldHpAtTurnEnd: {} });
    const out = await eventRows(s);
    expect(out).toEqual([expect.objectContaining({ name: "Bully's Rage", family: 'eventHistory' })]);
    const result = await executeNpcSelfCandidate(s.combat, s.combatant, { type: 'npcSelf', family: 'eventHistory', itemId: item.id, targetId: null });
    expect(result).toMatchObject({ performed: true });
    expect(s.actor.effects.map((e) => e.name)).toEqual(["Effect: Bully's Rage"]);
  });
});
