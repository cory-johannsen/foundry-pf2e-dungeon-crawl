import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dropRageRestricted, rageExecutionRefusal, rageNote } from '../scripts/npc-rage-execute.mjs';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { realRage, rageScene, installRage, cleanupRage, MODULE } from './helpers/rage-harness.mjs';
import { readCombatSource } from './helpers/combat-source.mjs';

// #1668: the concentrate ban while raging, and Dismiss.
let state;
beforeEach(() => { state = installRage(); });
afterEach(cleanupRage);

const calm = { id: 'it-calm', name: 'Calm Emotions', type: 'action', system: { traits: { value: ['concentrate', 'emotion', 'mental'] } } };
const claw = { id: 'it-claw', name: 'Claw', type: 'action', system: { traits: { value: ['attack'] } } };
const fury = { id: 'it-fury', name: 'Fury Shout', type: 'action', system: { traits: { value: ['concentrate', 'rage'] } } };
const seekItem = { id: 'it-seek', name: 'Seek', slug: 'seek', type: 'action', system: { traits: { value: ['concentrate'] } } };
const bolt = { id: 'it-bolt', name: 'Bolt', type: 'spell', system: { traits: { value: ['fire'] } } };
const noTraits = { id: 'it-plain', name: 'Mystery', type: 'action', system: {} };
const items = new Map([calm, claw, fury, seekItem, bolt, noTraits].map((i) => [i.id, i]));
const itemOf = (id) => items.get(id) ?? null;
const candidates = [
  { id: 'a', type: 'npcSelf', family: 'prose', itemId: 'it-calm', traits: [], name: 'Calm Emotions' },
  { id: 'b', type: 'seek', name: 'Seek' },
  { id: 'c', type: 'strike', slug: 'claw', itemId: 'it-claw' },
  { id: 'd', type: 'cast', spellId: 'it-bolt', name: 'Bolt' },
  { id: 'e', type: 'npcAbility', itemId: 'it-fury', name: 'Fury Shout' },
  { id: 'f', type: 'npcAbility', itemId: 'it-plain', name: 'Mystery' },
  { id: 'g', type: 'stride' },
  { id: 'h', type: 'endTurn' },
];
const ids = (list) => list.map((c) => c.id);

async function raging(actorName, abilityName) {
  const item = realRage(actorName, abilityName);
  const s = rageScene([item]);
  expect((await executeNpcSelfCandidate(s.combat, s.combatant, { type: 'npcSelf', itemId: item.id, family: 'rage', targetId: null })).performed).toBe(true);
  return { ...s, item };
}

describe('dropRageRestricted', () => {
  it('while raging a concentrate action is dropped; Seek, a rage-trait action, a Strike, a missing trait list and moves are kept', async () => {
    const { actor } = await raging('Recon Scout', 'Rage');
    expect(ids(dropRageRestricted(candidates, actor, itemOf))).toEqual(['b', 'c', 'e', 'f', 'g', 'h']);
  });
  it('drops a spell cast too (Casting a Spell is a concentrate action) unless the entry keeps it (Divine Frenzy)', async () => {
    const plain = await raging('Recon Scout', 'Rage');
    expect(ids(dropRageRestricted(candidates, plain.actor, itemOf))).not.toContain('d');
    const frenzy = await raging('Sibyl', 'Divine Frenzy');
    expect(ids(dropRageRestricted(candidates, frenzy.actor, itemOf))).toEqual(['b', 'c', 'd', 'f', 'g', 'h']);
  });
  it('an entry with no ban drops nothing; "all" drops Seek too', async () => {
    const none = await raging('Bolar Of Stonemoor', 'Rage');
    expect(dropRageRestricted(candidates, none.actor, itemOf)).toBe(candidates);
    const all = await raging('Akiros Ismort', 'Rage');
    expect(ids(dropRageRestricted(candidates, all.actor, itemOf))).toEqual(['c', 'f', 'g', 'h']);
  });
  it('keeps everything (the same array) with no live rage, and keeps a rage Dismiss', async () => {
    const { actor } = rageScene([realRage('Recon Scout', 'Rage')]);
    expect(dropRageRestricted(candidates, actor, itemOf)).toBe(candidates);
    const live = await raging('Recon Scout', 'Rage');
    const dismiss = { id: 'z', type: 'npcSelf', family: 'rage', mode: 'dismiss', itemId: 'it-calm', traits: ['concentrate'] };
    expect(ids(dropRageRestricted([dismiss], live.actor, itemOf))).toEqual(['z']);
  });
});

describe('the execution guard and the status note', () => {
  it('a concentrate candidate chosen before the rage began is refused', async () => {
    const before = rageScene([realRage('Recon Scout', 'Rage')]);
    expect(rageExecutionRefusal(before.actor, candidates[0], itemOf)).toBeNull();
    const { actor } = await raging('Recon Scout', 'Rage');
    expect(rageExecutionRefusal(actor, candidates[0], itemOf)).toBe("can't use concentrate actions while raging");
    expect(rageExecutionRefusal(actor, candidates[1], itemOf)).toBeNull();
    expect(rageExecutionRefusal(actor, candidates[2], itemOf)).toBeNull();
  });
  it('the refusal is wired into the decision path and the note into the context', () => {
    const src = readCombatSource();
    expect(src).toMatch(/rageExecutionRefusal\(combatant\.actor, candidate/);
    expect(src).toMatch(/dropRageRestricted\(/);
    expect(src).toMatch(/rageNote\(combatant\.actor\)/);
  });
  it('the note lists the ban while raging and is absent otherwise', async () => {
    expect(rageNote(rageScene([realRage('Recon Scout', 'Rage')]).actor)).toBeNull();
    expect(rageNote((await raging('Recon Scout', 'Rage')).actor)).toBe("raging: can't use concentrate actions except Seek and rage actions");
    expect(rageNote((await raging('Bolar Of Stonemoor', 'Rage')).actor)).toBe('raging');
  });
});

describe('Dismiss', () => {
  const rageEntries = (entries) => entries.filter((e) => e.family === 'rage');
  it('is offered (free) while a plain Rage lives and ends it with reason dismiss', async () => {
    const { combat, combatant, actor, flags } = await raging('Bolar Of Stonemoor', 'Rage');
    const entries = rageEntries(await computeNpcSelfEntries(combat, combatant, 0));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ mode: 'dismiss', cost: 0, name: 'Dismiss Rage', slug: 'rage:dismiss', entryKey: 'rage|bolar-of-stonemoor' });
    const result = await executeNpcSelfCandidate(combat, combatant, { type: 'npcSelf', family: 'rage', mode: 'dismiss', itemId: entries[0].itemId });
    expect(result).toMatchObject({ performed: true });
    expect(actor.effects).toHaveLength(0);
    expect(flags[MODULE].rage).toBeUndefined();
    expect(actor.system.attributes.hp.temp).toBe(0);
    expect(rageEntries(await computeNpcSelfEntries(combat, combatant, 3)).some((e) => e.mode === 'dismiss')).toBe(false);
  });
  it('is absent for a creature that cannot voluntarily stop (Villamor Koth) and refused if forced', async () => {
    const { combat, combatant, item, actor } = await raging('Villamor Koth', 'Rage');
    expect(rageEntries(await computeNpcSelfEntries(combat, combatant, 3))).toEqual([]);
    expect(await executeNpcSelfCandidate(combat, combatant, { type: 'npcSelf', family: 'rage', mode: 'dismiss', itemId: item.id })).toEqual({ performed: false });
    expect(actor.effects).toHaveLength(1);
  });
  it('Dismiss with no rage running performs nothing', async () => {
    const item = realRage('Bolar Of Stonemoor', 'Rage');
    const { combat, combatant } = rageScene([item]);
    expect(await executeNpcSelfCandidate(combat, combatant, { type: 'npcSelf', family: 'rage', mode: 'dismiss', itemId: item.id })).toEqual({ performed: false });
  });
});
