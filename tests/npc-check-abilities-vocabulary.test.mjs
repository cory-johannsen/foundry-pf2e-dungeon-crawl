import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable, describeCheckEntry } from '../scripts/npc-check-abilities.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1761: each reviewed check-ability entry is described to the model with the foes it would affect: the one foe,
// the best pair, or every foe in the area, plus the check and each degree's outcome.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const TABLE = validateCheckTable(load('data/npc-check-abilities.json')).entries;

beforeEach(() => { installGlobals(); setCheckTable(TABLE); });
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); });

describe('the wording of each entry names its targets (#1761)', () => {
  it('the pure wording names every foe it is given, for a single foe, the pair and the area', () => {
    for (const e of TABLE.filter((x) => x.targets.mode !== "self")) { // #3215: a self entry names no foe (tests/npc-check-self.test.mjs, tests/dungeon-combat-check-vs-dc.test.mjs)
      const names = { one: ['Orc'], two: ['Orc', 'Ogre'], area: ['Orc', 'Ogre', 'Goblin'] }[e.targets.mode];
      const text = describeCheckEntry(e, names);
      for (const n of names) expect(text, e.key).toContain(n);
      expect(text.startsWith(`${e.name}: `), e.key).toBe(true);
    }
  });
  it('the vocabulary entry of every table item carries those names, the affected ids and the cost, by target mode', async () => {
    let nextId = 0;
    for (const e of TABLE.filter((x) => x.targets.mode !== "self")) { // #3215: a self entry names no foe (tests/npc-check-self.test.mjs, tests/dungeon-combat-check-vs-dc.test.mjs)
      const f = SLICE.find((x) => x.name === e.name && x.descriptionHash === e.descriptionHash);
      const id = `item${nextId++}`;
      const item = { ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(), update: vi.fn(), getOriginData: () => ({ rollOptions: [] }) };
      const near = e.targets.rangeFeet <= 5; // #3627: Threatening Dance reaches one creature in the dancer's own reach: only the foe beside her is in range
      const mkFoe = (fid, square) => ({
        id: fid, name: `Foe ${fid}`, isDefeated: false,
        actor: {
          id: fid, uuid: `Actor.${fid}`, type: 'npc', conditions: [], itemTypes: { action: [], effect: [] },
          system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
          attributes: { immunities: [] }, saves: { will: { dc: { value: 20 } }, fortitude: { dc: { value: 20 } } }, // #3268: Conduct the Experiment and Medical Malpractice check Fortitude
          identificationDCs: { skills: ['arcana'], standard: { dc: 20 } }, // #3266: the Recall Knowledge DC of a recall entry
        },
        token: { id: `t-${fid}`, uuid: `Scene.s.Token.${fid}`, x: square * 100, y: 0, width: 1, height: 1, disposition: 1 },
      });
      const actor = {
        id: 'c1', uuid: 'Actor.c1', type: 'npc', flags: {}, conditions: [], items: [item], itemTypes: { action: [item], effect: [] },
        system: { attributes: { hp: { value: 10, max: 20 } }, traits: { value: [] }, details: { languages: { value: ['common'] } } },
        skills: { arcana: { mod: 5 } }, // #3266
        getActiveTokens: () => [{}],
      };
      const npc = { id: 'c1', name: 'Caster', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
      const combat = {
        round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } },
        combatants: [npc, mkFoe('a', near ? 1 : 2), mkFoe('b', 3), mkFoe('c', 4)],
        getFlag: (_m, k) => ({ agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } })[k], setFlag: vi.fn(),
      };
      combat.turns = combat.combatants;
      const found = (await computeNpcSelfEntries(combat, npc, 3)).filter((x) => x.family === 'checkVsDc');
      const mode = e.targets.mode;
      expect(found, e.key).toHaveLength(near ? 1 : mode === 'one' ? 3 : 1);
      expect(found[0], e.key).toMatchObject({ name: e.name, cost: e.cost, targetId: 'a' });
      const want = { one: ['a'], two: ['a', 'b'], area: ['a', 'b', 'c'] }[mode];
      expect(found[0].affectedIds, e.key).toEqual(want);
      for (const fid of want) expect(found[0].summary, e.key).toContain(`Foe ${fid}`);
      if (mode !== 'area') expect(found[0].summary, e.key).not.toContain('Foe c');
    }
  });
});
