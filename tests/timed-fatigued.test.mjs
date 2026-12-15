import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { executeNpcSelfCandidate, checkRageEnds, endRagesAtCombatEnd, endRageOnDefeat } from '../scripts/dungeon-combat.mjs';
import { rageDeps } from '../scripts/combat-leaves-4.mjs';
import { validateRageTable, rageEntryFor } from '../scripts/npc-rage.mjs';
import { startRage } from '../scripts/npc-rage-execute.mjs';
import { applyFatiguedAfter } from '../scripts/timed-fatigued.mjs';
import { realRage, rageScene, installRage, cleanupRage, eidolonScene, persistentCondition, MODULE } from './helpers/rage-harness.mjs';
import { installExpirySim, remainingDuration, FATIGUED_UUID } from './helpers/pf2e-expiry-sim.mjs';

// #2703: the Fatigued a rage leaves behind lasts as long as the feat text says and expires on world time.
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const raw = read('../data/npc-rage-abilities.json');
const { entries } = validateRageTable(raw);
const slice = read('./fixtures/npc-rage-slice.json').entries;

let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);
const cand = (item) => ({ type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null });
const SHAPES = ['plain', 'live'];

/** A scene of `build()` with the pf2e sim wired BEFORE the rage starts, then the rage started. */
async function begin(build, shape) {
  const s = build();
  const sim = installExpirySim(s.actor, state, { shape });
  const item = s.item ?? s.actor.items[0];
  expect(await executeNpcSelfCandidate(s.combat, s.combatant, cand(item))).toMatchObject({ performed: true });
  state.chat.length = 0;
  return { ...s, sim, item, startedAt: state.worldTime };
}
const scent = () => eidolonScene({ foeFeet: 25, foeConditions: [persistentCondition('bleed')] });
const drunken = () => { const item = realRage('Drunken Brawler', 'Drunken Rage'); const s = rageScene([item]); s.item = item; return s; };
const timedEffects = (actor) => actor.effects.filter((e) => e.flags?.[MODULE]?.timedFatigued);

describe('the data: every rage that leaves Fatigued says how long, from its real text', () => {
  const fatiguedEntries = entries.filter((e) => e.fatiguedAfter);
  it('there are the ten fatiguedAfter entries, each with an explicit fatiguedSeconds (null = no stated duration)', () => {
    expect(fatiguedEntries.map((e) => e.key).sort()).toEqual([
      'armags-rage|armag-twice-born', 'blood-frenzy|sea-devil-baron', 'blood-frenzy|sea-devil-invader', 'blood-frenzy|sea-devil-scout',
      'drunken-rage|drunken-brawler', 'fanatical-frenzy|cultist', 'fanatical-frenzy|groetus-chosen', 'fanatical-frenzy|vaggas', // #2833: no stated duration (null)
      'poison-frenzy|poison-eater', 'scent-of-blood|beast-eidolon',
    ]);
    for (const e of fatiguedEntries) expect(e, e.key).toHaveProperty('fatiguedSeconds');
  });
  it("each entry's fatiguedSeconds equals what the real item text says (only Scent of Blood states a duration: 1 minute)", () => {
    for (const row of slice) {
      const entry = rageEntryFor(row.item, entries);
      if (!entry?.fatiguedAfter) continue;
      const text = row.item.system.description.value.replace(/<[^>]+>/g, ' ').replace(/@UUID\[[^\]]*\]\{?([^}]*)\}?/g, ' $1 ').replace(/\s+/g, ' ');
      const m = /\bfatigued\s+for (\d+) minutes?/i.exec(text);
      expect(entry.fatiguedSeconds, `${row.actor}: ${row.name}`).toBe(m ? Number(m[1]) * 60 : null);
    }
  });
  it('no rage without fatiguedAfter carries a fatiguedSeconds', () => {
    for (const e of entries.filter((x) => !x.fatiguedAfter)) expect(e, e.key).not.toHaveProperty('fatiguedSeconds');
  });
  it('the schema lists the property: an integer of at least 1, or null', () => {
    const p = read('../data/schema/npc-rage-abilities.schema.json').definitions.entry.properties.fatiguedSeconds;
    expect(p).toBeTruthy();
    expect(JSON.stringify(p)).toMatch(/"minimum":1/);
    expect(JSON.stringify(p)).toMatch(/null/);
  });
});

describe('validateRageTable and fatiguedSeconds', () => {
  const base = () => JSON.parse(JSON.stringify(raw.entries.find((e) => e.key === 'drunken-rage|drunken-brawler')));
  const check = (over) => validateRageTable({ ...raw, entries: [{ ...base(), ...over }] }).problems.join('\n');
  it('accepts null and a positive integer when fatiguedAfter is true', () => {
    expect(check({ fatiguedSeconds: null })).toBe('');
    expect(check({ fatiguedSeconds: 60 })).toBe('');
  });
  it('requires the key when fatiguedAfter is true', () => {
    const e = base(); delete e.fatiguedSeconds;
    expect(validateRageTable({ ...raw, entries: [e] }).problems.join()).toMatch(/fatiguedSeconds/);
  });
  it.each([0, -60, 1.5, '60', true])('rejects %j', (v) => { expect(check({ fatiguedSeconds: v })).toMatch(/fatiguedSeconds/); });
  it('rejects a fatiguedSeconds on an entry that is not fatiguedAfter', () => {
    expect(check({ fatiguedAfter: false, fatiguedSeconds: 60 })).toMatch(/fatiguedSeconds/);
  });
});

describe.each(SHAPES)('applyFatiguedAfter (%s fixture)', (shape) => {
  const actorWith = () => { const s = rageScene([realRage('Drunken Brawler', 'Drunken Rage')]); const sim = installExpirySim(s.actor, state, { shape }); return { ...s, sim }; };
  it('no stated duration: the unchanged indefinite Fatigued (increaseCondition), no effect', async () => {
    const { actor, sim } = actorWith();
    await applyFatiguedAfter(actor, { durationSeconds: null });
    expect(actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(actor.increaseCondition).toHaveBeenCalledWith('fatigued');
    expect(actor.effects).toHaveLength(0);
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('a stated duration: one effect that grants Fatigued in memory for exactly that long, no persisted condition', async () => {
    const { actor, sim } = actorWith();
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(actor.effects).toHaveLength(1);
    const [fx] = actor.effects;
    expect(fx.type).toBe('effect');
    expect(fx.system.duration).toMatchObject({ value: 1, unit: 'minutes', expiry: 'turn-start' });
    expect(fx.system.rules).toEqual([{ key: 'GrantItem', uuid: FATIGUED_UUID, inMemoryOnly: true }]);
    expect(fx.flags[MODULE].timedFatigued).toMatchObject({ durationSeconds: 60 });
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('present one second before the end, gone at the end (the effect is expired, then removed by the world-time tick)', async () => {
    const { actor, sim } = actorWith();
    const t0 = state.worldTime;
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    state.worldTime = t0 + 59;
    await sim.tick();
    expect(sim.fatigued()).toHaveLength(1);
    expect(actor.effects).toHaveLength(1);
    state.worldTime = t0 + 60;
    expect(sim.fatigued()).toHaveLength(0); // expired effects stop granting even before the tracker deletes them
    await sim.tick();
    expect(actor.effects).toHaveLength(0);
    expect(sim.fatigued()).toHaveLength(0);
  });
  it('a second timed Fatigued does not stack: still one effect and one Fatigued, and its end is the later one', async () => {
    const { actor, sim } = actorWith();
    const t0 = state.worldTime;
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    state.worldTime = t0 + 30;
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    expect(timedEffects(actor)).toHaveLength(1);
    expect(sim.fatigued()).toHaveLength(1);
    expect(actor.effects[0].system.start.value).toBe(t0 + 30);
    state.worldTime = t0 + 89;
    expect(sim.fatigued()).toHaveLength(1);
    state.worldTime = t0 + 90;
    expect(sim.fatigued()).toHaveLength(0);
  });
  it('a timed Fatigued never shortens a running longer one', async () => {
    const { actor, sim } = actorWith();
    const t0 = state.worldTime;
    await applyFatiguedAfter(actor, { durationSeconds: 600 });
    state.worldTime = t0 + 10;
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    expect(actor.effects).toHaveLength(1);
    expect(actor.effects[0].system.start.value).toBe(t0); // t0+10+60 is earlier than t0+600: untouched
    state.worldTime = t0 + 599;
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('an indefinite Fatigued already on the actor wins: no timed effect is added', async () => {
    const { actor, sim } = actorWith();
    await applyFatiguedAfter(actor, { durationSeconds: null });
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    expect(actor.effects).toHaveLength(0);
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('an indefinite Fatigued after a timed one outlasts it', async () => {
    const { actor, sim } = actorWith();
    const t0 = state.worldTime;
    await applyFatiguedAfter(actor, { durationSeconds: 60 });
    await applyFatiguedAfter(actor, { durationSeconds: null });
    state.worldTime = t0 + 3600;
    await sim.tick();
    expect(actor.effects).toHaveLength(0);
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('a missing duration argument is the indefinite Fatigued too', async () => {
    const { actor } = actorWith();
    await applyFatiguedAfter(actor);
    expect(actor.increaseCondition).toHaveBeenCalledWith('fatigued');
  });
});

describe('the pf2e expiry stand-in matches the system formula', () => {
  const fx = (over = {}) => ({ parent: 'a', system: { start: { value: 100, initiative: 10 }, duration: { value: 1, unit: 'minutes', expiry: 'turn-start' }, ...over } });
  it('out of combat: remaining 1 at +59, expired at +60', () => {
    expect(remainingDuration(fx(), 159)).toEqual({ remaining: 1, expired: false });
    expect(remainingDuration(fx(), 160)).toEqual({ remaining: 0, expired: true });
  });
  it('in combat exactly at the end a turn-start effect expires only on its origin\'s turn start', () => {
    const origin = { actor: 'a', initiative: 10 };
    expect(remainingDuration(fx(), 160, { actor: 'other', initiative: 20 }).expired).toBe(false);
    expect(remainingDuration(fx(), 160, origin).expired).toBe(true);
    expect(remainingDuration(fx(), 161, { actor: 'other', initiative: 20 }).expired).toBe(true);
  });
});

describe.each(SHAPES)('the real rage-end path (%s fixture)', (shape) => {
  it('Scent of Blood: the rage ends at 60 s, then Fatigued lasts exactly 60 s more (present at +59, gone at +60), none persisted', async () => {
    const { combat, combatant, actor, sim, startedAt } = await begin(scent, shape);
    state.worldTime = startedAt + 59;
    expect(await checkRageEnds(combat, combatant)).toBeNull();
    expect(sim.fatigued()).toHaveLength(0);
    state.worldTime = startedAt + 60;
    expect(await checkRageEnds(combat, combatant)).toMatchObject({ entryKey: 'scent-of-blood|beast-eidolon' });
    const endedAt = state.worldTime;
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(timedEffects(actor)).toHaveLength(1);
    expect(timedEffects(actor)[0].system.duration).toMatchObject({ value: 1, unit: 'minutes' });
    expect(sim.fatigued()).toHaveLength(1);
    state.worldTime = endedAt + 59;
    await sim.tick();
    expect(sim.fatigued()).toHaveLength(1);
    state.worldTime = endedAt + 60;
    await sim.tick();
    expect(sim.fatigued()).toHaveLength(0);
    expect(actor.effects).toHaveLength(0);
  });
  it('Scent of Blood: unconscious and defeat apply the same timed Fatigued (the shared exit); the end of combat applies none', async () => {
    const a = await begin(scent, shape);
    a.actor.createEmbeddedDocuments.mockClear();
    a.sim.persisted.push({ slug: 'unconscious' });
    await checkRageEnds(a.combat, a.combatant);
    expect(timedEffects(a.actor)).toHaveLength(1);
    expect(a.sim.fatigued()).toHaveLength(1);
    const b = await begin(scent, shape);
    await endRageOnDefeat(b.actor);
    expect(timedEffects(b.actor)).toHaveLength(1);
    const c = await begin(scent, shape);
    await endRagesAtCombatEnd(c.combat);
    expect(timedEffects(c.actor)).toHaveLength(0);
    expect(c.actor.increaseCondition).not.toHaveBeenCalled();
    expect(c.sim.fatigued()).toHaveLength(0);
  });
  it('Scent of Blood used again while still Fatigued (no restriction in the text) does not stack and keeps the later end', async () => {
    const first = await begin(scent, shape);
    state.worldTime = first.startedAt + 60;
    await checkRageEnds(first.combat, first.combatant);
    const fatiguedAt = state.worldTime;
    // a second frenzy on the same actor, 10 seconds into its Fatigued
    state.worldTime = fatiguedAt + 10;
    const item = first.item;
    expect(await executeNpcSelfCandidate(first.combat, first.combatant, cand(item))).toMatchObject({ performed: true });
    state.worldTime += 60;
    await checkRageEnds(first.combat, first.combatant);
    expect(timedEffects(first.actor)).toHaveLength(1);
    expect(first.sim.fatigued()).toHaveLength(1);
    expect(timedEffects(first.actor)[0].system.start.value).toBe(fatiguedAt + 70);
  });
  it('Drunken Rage (the text states no duration): the indefinite Fatigued, still there hours later, no effect', async () => {
    const { combat, combatant, actor, sim, startedAt } = await begin(drunken, shape);
    state.worldTime = startedAt + 60;
    await checkRageEnds(combat, combatant);
    expect(actor.increaseCondition).toHaveBeenCalledWith('fatigued');
    expect(timedEffects(actor)).toHaveLength(0);
    state.worldTime += 8 * 3600;
    await sim.tick();
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('Drunken Rage: the end of combat applies no Fatigued', async () => {
    const { combat, actor, sim } = await begin(drunken, shape);
    await endRagesAtCombatEnd(combat);
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(sim.fatigued()).toHaveLength(0);
  });
});

describe.each([['Armag Twice-Born', "Armag's Rage"], ['Sea Devil Invader', 'Blood Frenzy'], ['Sea Devil Scout', 'Blood Frenzy'], ['Sea Devil Baron', 'Blood Frenzy'], ['Poison Eater', 'Poison Frenzy']])(
  'the other rages whose text states no Fatigued duration: %s, %s', (actorName, abilityName) => {
    it.each(SHAPES)('end with the indefinite Fatigued through the real path (%s fixture), and none at combat end', async (shape) => {
      const run = async (reason) => {
        const item = realRage(actorName, abilityName);
        const s = rageScene([item]);
        const sim = installExpirySim(s.actor, state, { shape });
        const entry = rageEntryFor(item, entries);
        expect(entry.fatiguedAfter).toBe(true);
        expect(entry.fatiguedSeconds).toBeNull();
        expect(await startRage(s.combat, s.combatant, item, entry, rageDeps(s.combat))).toMatchObject({ performed: true });
        const startedAt = state.worldTime;
        if (reason === 'combatEnd') await endRagesAtCombatEnd(s.combat);
        else { state.worldTime = startedAt + entry.durationSeconds; await checkRageEnds(s.combat, s.combatant); }
        return { ...s, sim };
      };
      const ended = await run('duration');
      expect(ended.actor.increaseCondition).toHaveBeenCalledWith('fatigued');
      expect(timedEffects(ended.actor)).toHaveLength(0);
      state.worldTime += 24 * 3600;
      await ended.sim.tick();
      expect(ended.sim.fatigued()).toHaveLength(1);
      const over = await run('combatEnd');
      expect(over.actor.increaseCondition).not.toHaveBeenCalled();
      expect(over.sim.fatigued()).toHaveLength(0);
    });
  });

describe('wiring: the actual rageDeps object', () => {
  it('applyFatigued builds the timed effect for a stated duration and falls back to the indefinite condition for none', async () => {
    const s = rageScene([realRage('Drunken Brawler', 'Drunken Rage')]);
    const sim = installExpirySim(s.actor, state, { shape: 'live' });
    const deps = rageDeps();
    await deps.applyFatigued(s.actor, { durationSeconds: 60 });
    expect(timedEffects(s.actor)).toHaveLength(1);
    expect(s.actor.increaseCondition).not.toHaveBeenCalled();
    const t = rageScene([realRage('Drunken Brawler', 'Drunken Rage')]);
    installExpirySim(t.actor, state);
    await deps.applyFatigued(t.actor, { durationSeconds: null });
    expect(t.actor.increaseCondition).toHaveBeenCalledWith('fatigued');
    expect(t.actor.effects).toHaveLength(0);
    expect(sim.fatigued()).toHaveLength(1);
  });
  it('endRage hands the entry\'s fatiguedSeconds to the dep (a recording dep: 60 for Scent of Blood, null for Drunken Rage)', async () => {
    const { endRage } = await import('../scripts/npc-rage-execute.mjs');
    for (const [build, expected] of [[scent, 60], [drunken, null]]) {
      const s = await begin(build, 'plain');
      const applyFatigued = vi.fn(async () => {});
      await endRage(s.actor, { ...rageDeps(s.combat), applyFatigued }, { reason: 'duration' });
      expect(applyFatigued).toHaveBeenCalledTimes(1);
      expect(applyFatigued.mock.calls[0][1]).toEqual({ durationSeconds: expected });
    }
  });
});
