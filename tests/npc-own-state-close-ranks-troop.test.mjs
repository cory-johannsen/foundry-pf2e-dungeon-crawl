import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { executeNpcSelfCandidate, computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { setOwnStateTable } from '../scripts/npc-own-state.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { TABLE, realItem, world, actorOf, installEffectDocs } from './helpers/own-state-world.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #3047 (ops-verifier live FAIL on v0.134.437): pf2e puts a troop on the grid as SEVERAL unlinked tokens, one per segment
// (pf2e.mjs ~28960 TokenDocumentPF2e#_preCreate: flags.pf2e.troop, actorLink false), each with its OWN synthetic actor and its own
// items (NPCPF2e#_onEmbeddedDocumentChange only resets the other segments, it copies no item). The combatant's `actor` is one
// segment's. An effect created only there changes one segment's AC; every other segment (the one an attacker targets) never gets it.
beforeEach(() => {
  installGlobals();
  installEffectDocs();
  setOwnStateTable(TABLE);
});
afterEach(() => {
  setOwnStateTable(null);
  vi.restoreAllMocks();
});

/**
 * A troop of `segmentCount` segments. `shape`:
 *  - 'live': what the ops-verifier read on the live Oprak Firestorm Battalion: combatant.tokens has ONE entry (the own token) and the other
 *    segments' actors are only reachable as the Array `actor.otherSegments` (pf2e.mjs ~37847; TokenDocumentPF2e#segments excludes the token itself);
 *  - 'live-incl': the same, but `otherSegments` also lists the own actor (defensive: the helper must not double-create);
 *  - 'plain': combatant.tokens lists every segment token (the earlier pack-style shape), no otherSegments.
 */
function troop(segmentCount = 4, shape = 'live') {
  const item = realItem('Close Ranks');
  const w = world({ items: [item] });
  w.actor.system.traits.value = ['hobgoblin', 'humanoid', 'troop'];
  w.actor.system.attributes.immunities = [];
  w.npc.token.id = 'tk0';
  w.npc.token.actor = w.actor;
  const segments = [w.npc.token];
  const others = [];
  for (let i = 1; i < segmentCount; i++) {
    const a = actorOf({ items: [] });
    a.id = `a${i + 1}`; a.uuid = `Scene.s.Token.tk${i}.Actor.a${i + 1}`;
    a.system.traits.value = ['hobgoblin', 'humanoid', 'troop'];
    others.push(a);
    segments.push({ id: `tk${i}`, uuid: `Scene.s.Token.tk${i}`, actor: a, x: i * 100, y: 0, width: 1, height: 1 });
  }
  if (shape === 'plain') {
    w.npc.tokens = [w.npc.token, ...segments]; // CombatantPF2e#tokens repeats the own token
  } else {
    w.npc.tokens = [w.npc.token];
    w.actor.otherSegments = shape === 'live-incl' ? [w.actor, ...others] : others;
  }
  return { w, item, segments };
}

const run = async ({ w, item }) => {
  const [entry] = await computeNpcSelfEntries(w.combat, w.npc, 3);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: entry.family, itemId: item.id, targetId: null });
};

describe.each(['live', 'live-incl', 'plain'])('Close Ranks on a troop (#3047), %s shape', (shape) => {
  it('creates the +2 AC / Reflex effect on EVERY segment actor, not only the combatant\'s own', async () => {
    const t = troop(4, shape);
    expect(await run(t)).toMatchObject({ performed: true });
    for (const s of t.segments) {
      expect(s.actor.created, `segment ${s.id}`).toHaveLength(1);
      expect(s.actor.created[0].system.rules).toEqual([{ key: 'FlatModifier', selector: ['ac', 'reflex'], type: 'circumstance', value: 2 }]);
      expect(s.actor.created[0].flags['pf2e-dungeon-crawl'].agentSelfEffect).toBe(true);
    }
  });
  it('a single-segment troop (or a plain creature) still gets exactly one effect', async () => {
    const t = troop(1, shape);
    await run(t);
    expect(t.w.actor.created).toHaveLength(1);
  });
  it('does not claim the effect when the own actor silently drops it (pf2e drops an effect the actor is immune to: createEmbeddedDocuments resolves [])', async () => {
    const t = troop(4, shape);
    t.w.actor.createEmbeddedDocuments = vi.fn(async () => []);
    expect((await run(t)).performed).toBe(false);
  });
  it('another segment dropping or throwing is not fatal and the others still get the effect', async () => {
    const t = troop(4, shape);
    t.segments[1].actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('boom'); });
    t.segments[2].actor.createEmbeddedDocuments = vi.fn(async () => []);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await run(t)).toMatchObject({ performed: true });
    expect(t.segments[3].actor.created).toHaveLength(1);
    expect(t.w.actor.created).toHaveLength(1);
  });
});

describe('a non-troop (#3047)', () => {
  it('gets one create even when otherSegments is [] or null', async () => {
    for (const other of [[], null, undefined]) {
      const t = troop(1, 'live');
      t.w.actor.system.traits.value = ['humanoid'];
      t.w.actor.otherSegments = other;
      await run(t);
      expect(t.w.actor.created).toHaveLength(1);
    }
  });
});

describe('the real Oprak Firestorm Battalion pack data', () => {
  const dir = (() => { try { return checkPf2eDataDir(); } catch { return null; } })();
  it.skipIf(!dir)('is a troop whose Close Ranks has the table row\'s hash and no IWR of its own (so the drop is not an immunity of the pack actor)', () => {
    const a = JSON.parse(readFileSync(join(dir.packsDir, 'lost-omens-bestiary/hellfire-dispatches/oprak-firestorm-battalion.json'), 'utf8'));
    expect(a.system.traits.value).toContain('troop');
    expect(a.system.attributes.immunities ?? []).toEqual([]);
    expect(a.items.filter((i) => i.system?.rules?.some?.((r) => /IWR|Immunity/.test(r.key)))).toEqual([]);
    expect(a.items.some((i) => i.name === 'Close Ranks')).toBe(true);
  });
});
