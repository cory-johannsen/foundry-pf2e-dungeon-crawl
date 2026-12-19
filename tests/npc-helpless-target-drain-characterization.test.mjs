// tests/npc-helpless-target-drain-characterization.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { drainCandidates } from '../scripts/dungeon-combat.mjs';
import { validateDrainTable, setDrainTable } from '../scripts/npc-drain.mjs';

// #2944: drainCandidates keeps offering the same victims in the same order after the helpless test moved to
// scripts/npc-helpless-target.mjs. The expected ids were produced by running the UNCHANGED code (HEAD of main) once.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-drain-slice.json').entries;
const TABLE = validateDrainTable(load('data/npc-drain-abilities.json')).entries;
beforeEach(() => { setDrainTable(TABLE); globalThis.game = { time: { worldTime: 1000 } }; });
afterEach(() => { setDrainTable(null); delete globalThis.game; });

const cond = (slug) => ({ slug, system: {} });
const victim = (conditions, hp) => ({
  type: 'character', conditions, itemTypes: { effect: [] }, flags: {}, items: [],
  saves: { fortitude: { dc: { value: 20 } } }, system: { attributes: { hp: { value: hp, max: 30 } }, traits: { value: [] } },
});
const item = (() => {
  const f = SLICE.find((e) => e.name === 'Drink Blood' && e.actor === 'Vampire Guardian');
  const it = structuredClone(f.item);
  return { ...it, id: 'item0', uuid: 'Actor.npc1.Item.item0', slug: null, system: { ...it.system } };
})();

function run(others) {
  const actor = { type: 'npc', items: [item], flags: {}, itemTypes: { action: [item], effect: [], melee: [] }, conditions: [], system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] } } };
  const me = { id: 'c1', actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
  const tok = (c) => ({ id: c.id, actor: c.actor, name: c.id, isDefeated: c.defeated ?? false, token: { x: c.square * 100, y: 0, width: c.width ?? 1, height: c.width ?? 1, disposition: c.enemy === false ? -1 : 1 } });
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [me, ...others.map(tok)], getFlag: () => undefined };
  return drainCandidates(combat, me, item);
}

describe('drainCandidates after the helpless-predicate extraction (#2944)', () => {
  it('offers the same victims in the same order (most wounded first, then id)', async () => {
    const out = await run([
      { id: 'z-unc', square: 1, actor: victim([cond('unconscious')], 30) },
      { id: 'b-grab', square: 1, actor: victim([cond('grabbed')], 10) },
      { id: 'a-para', square: 1, actor: victim([cond('paralyzed')], 10) },
      { id: 'm-rest', square: 1, actor: victim([cond('restrained')], 20) },
      { id: 'prone', square: 1, actor: victim([cond('prone')], 1) },
      { id: 'free', square: 1, actor: victim([], 1) },
      { id: 'far', square: 3, actor: victim([cond('grabbed')], 1) },
      { id: 'ally', square: 1, actor: victim([cond('unconscious')], 1), enemy: false },
      { id: 'dead', square: 1, actor: victim([cond('grabbed')], 1), defeated: true },
      { id: 'nobody', square: 1, actor: null },
      { id: 'big', square: 1, width: 2, actor: victim([cond('grabbed')], 25) },
    ]);
    expect(out.map((c) => c.target.id)).toEqual(EXPECTED);
  });
});
const EXPECTED = ['a-para', 'b-grab', 'm-rest', 'big', 'z-unc']; // from the unchanged code
