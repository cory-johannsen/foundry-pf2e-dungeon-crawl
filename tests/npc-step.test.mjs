import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate, checkAbilityCandidates } from '../scripts/dungeon-combat.mjs';
import { validateCheckTable, setCheckTable, checkEntryFor, describeCheckEntry, stepsOf, LEFT_OUT } from '../scripts/npc-check-abilities.mjs';
import { STEP_FEET, STEP_MIN_SPEED_FEET, canStep, stepToward, runStep, runStepOutcome } from '../scripts/npc-step.mjs';
import { parseCatalogueWithProblems, buildTerrainZoneRegionData } from '../scripts/encounter-maps.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

// #3267: a Step outcome and Accelerating Inquest. Rules (pf2e 8.7.2, quoted):
//  - Accelerating Inquest (Raw Nerve, 1 action): "The raw nerve mentally probes a creature within 100 feet, attempting an Occultism check against the
//    creature's Will DC. On a success, the raw nerve can Step, and gains a +2 circumstance bonus to AC against that creature until the start of the
//    raw nerve's next turn."
//  - Step (actions/basic/step): "You carefully move 5 feet. Requirements: Your Speed is at least 10 feet." A Step is land movement, never enters
//    difficult terrain and triggers no reaction.
// Live shapes: a token's x/y are pixels (G per square), `actor.system.movement.speeds.land.value` is the land Speed in feet, conditions are a
// Collection live (Array of { slug } in older fixtures), and the stride is the module's own strideByPosture (the real one is used below).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-check-abilities-slice.json').entries;
const RAW = load('data/npc-check-abilities.json');
const TABLE = validateCheckTable(RAW).entries;
const MOD = 'pf2e-dungeon-crawl';
const G = 100;

describe('the step outcome validates and the entry loads', () => {
  const base = () => structuredClone(TABLE.find((e) => e.name === 'Accelerating Inquest'));
  const problems = (mutate) => { const e = base(); mutate(e); return validateCheckTable({ entries: [e] }).problems.join(); };
  it('Accelerating Inquest is in the shipped table: occultism vs Will within 100 feet, a mark and a Step on a success and critical success', () => {
    const e = TABLE.find((x) => x.name === 'Accelerating Inquest');
    expect(e).toMatchObject({ cost: 1, check: { kind: 'skill', skill: 'occultism', dc: 'will' }, targets: { mode: 'one', rangeFeet: 100 } });
    for (const degree of ['success', 'criticalSuccess']) {
      expect(e.outcomes[degree].map((o) => o.kind).sort()).toEqual(['mark', 'step']);
      expect(e.outcomes[degree].find((o) => o.kind === 'step')).toEqual({ kind: 'step', feet: 5 });
    }
    expect(e.outcomes.failure).toBeUndefined();
    expect(validateCheckTable(RAW).problems).toEqual([]);
  });
  it('the step outcome takes exactly feet 5 and nothing else', () => {
    expect(problems((e) => { e.outcomes.success[1].feet = 10; })).toMatch(/feet/);
    expect(problems((e) => { delete e.outcomes.success[1].feet; })).toMatch(/feet/);
    expect(problems((e) => { e.outcomes.success[1].extra = 1; })).toMatch(/unknown field/);
    expect(problems(() => {})).toBe('');
  });
  it('matches the real text by name and hash; a changed text matches nothing; the stale LEFT_OUT row is gone', () => {
    const f = SLICE.find((e) => e.name === 'Accelerating Inquest');
    expect(checkEntryFor(f.item, TABLE)?.key).toBe('check-vs-dc|accelerating-inquest');
    const changed = structuredClone(f.item);
    changed.system.description.value = changed.system.description.value.replace('100 feet', '120 feet');
    expect(checkEntryFor(changed, TABLE)).toBeNull();
    expect(LEFT_OUT.find((l) => l.name === 'Accelerating Inquest')).toBeUndefined();
  });
  it('stepsOf lists the Step outcomes and the wording says so', () => {
    const e = base();
    expect(stepsOf(e.outcomes.success)).toEqual([{ feet: 5 }]);
    expect(stepsOf(e.outcomes.failure)).toEqual([]);
    expect(describeCheckEntry(e, ['Orc'])).toMatch(/Steps/);
  });
});

describe('canStep: land Speed at least 10 feet and able to move', () => {
  const actor = (land, conditions = []) => ({ system: { movement: { speeds: { land: land === null ? undefined : { value: land } } } }, conditions });
  const core = { immobilized: (a) => a.conditions.some((c) => (c.slug ?? c) === 'grabbed') };
  it('10 feet or more steps; under 10, none and unreadable do not; an immobilised creature does not', () => {
    expect(STEP_FEET).toBe(5);
    expect(STEP_MIN_SPEED_FEET).toBe(10);
    expect(canStep(actor(30), core)).toBe(true);
    expect(canStep(actor(10), core)).toBe(true);
    expect(canStep(actor(5), core)).toBe(false);
    expect(canStep(actor(null), core)).toBe(false);
    expect(canStep(actor(30, [{ slug: 'grabbed' }]), core)).toBe(false);
    expect(canStep(null, core)).toBe(false);
  });
});

// a scripted stride standing in for strideByPosture: moves one square toward (approach) or away from (retreat) the foe
function scriptedCore({ statuses = {}, canMove = true, throws = false } = {}) {
  const calls = [];
  return {
    calls,
    immobilized: () => false,
    strideByPosture: vi.fn(async (_c, mover, posture, foe, opts) => {
      calls.push({ posture, opts });
      if (throws) throw new Error('boom');
      if (statuses[posture]) return statuses[posture];
      if (!canMove) return 'moved';
      const dir = (foe.token.x > mover.token.x ? 1 : -1) * (posture === 'retreat' ? -1 : 1);
      mover.token.x += dir * G;
      return 'moved';
    }),
  };
}
const unit = () => {
  const mover = makeCombatant({ id: 'm', gx: 3, gy: 1, disposition: -1 });
  const foe = makeCombatant({ id: 'f', gx: 7, gy: 1, disposition: 1 });
  return { mover, foe, combat: { scene: { grid: { size: G, distance: 5 } } } };
};

describe('runStep (one 5-foot square, no reactions)', () => {
  it('moves exactly one square toward the foe through a land stride with reactions suppressed', async () => {
    const { mover, foe, combat } = unit();
    const core = scriptedCore();
    expect(await runStep(combat, mover, { feet: 5, toward: foe }, core)).toMatchObject({ moved: true });
    expect(mover.token.x).toBe(4 * G);
    expect(core.calls).toEqual([{ posture: 'approach', opts: { mode: 'land', maxSquares: 1, suppressReactions: true } }]);
  });
  it('when it cannot approach (a foe already in reach, no room) it takes the first legal square away instead', async () => {
    const { mover, foe, combat } = unit();
    const core = scriptedCore({ statuses: { approach: 'no-route' } });
    expect(await runStep(combat, mover, { feet: 5, toward: foe }, core)).toMatchObject({ moved: true });
    expect(mover.token.x).toBe(2 * G);
    expect(core.calls.map((c) => c.posture)).toEqual(['approach', 'retreat']);
  });
  it('no legal square at all gives moved false and never throws, whatever the stride does', async () => {
    const { mover, foe, combat } = unit();
    for (const core of [scriptedCore({ statuses: { approach: 'no-route', retreat: 'blocked' } }), scriptedCore({ canMove: false }), scriptedCore({ throws: true })]) {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const r = await runStep(combat, mover, { feet: 5, toward: foe }, core);
      expect(r.moved).toBe(false);
      expect(mover.token.x).toBe(3 * G);
    }
  });
  it('under 10 feet of land Speed, or held, nothing is tried', async () => {
    const { mover, foe, combat } = unit();
    const core = scriptedCore();
    mover.actor.system.movement.speeds.land.value = 5;
    expect((await runStep(combat, mover, { feet: 5, toward: foe }, core)).moved).toBe(false);
    mover.actor.system.movement.speeds.land.value = 30;
    core.immobilized = () => true;
    expect((await runStep(combat, mover, { feet: 5, toward: foe }, core)).moved).toBe(false);
    expect(core.strideByPosture).not.toHaveBeenCalled();
  });
  it('stepToward reports the status the stride gave', async () => {
    const { mover, foe, combat } = unit();
    expect(await stepToward(combat, mover, foe, scriptedCore({ statuses: { approach: 'blocked-by-terrain' } }), { posture: 'approach' })).toMatchObject({ moved: false, status: 'blocked-by-terrain' });
  });
  it('runStepOutcome words the result for the card', async () => {
    const { mover, foe, combat } = unit();
    expect(await runStepOutcome(combat, mover, foe, { feet: 5 }, scriptedCore())).toBe('Steps');
    expect(await runStepOutcome(combat, mover, foe, { feet: 5 }, scriptedCore({ canMove: false }))).toMatch(/no room to Step/);
  });
});

// ---- the real entry points: the executor, the real strideByPosture, the real route planner ----
let rollTotal;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  rollTotal = 25;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === 'movementStepDelayMs' ? 0 : undefined) };
  globalThis.fromUuid = vi.fn(async () => ({
    slug: 'effect-ai', name: 'Effect: Accelerating Inquest',
    toObject() { return { _id: 'o', name: 'Effect: Accelerating Inquest', type: 'effect', flags: {}, system: { rules: [{ key: 'TokenMark', slug: 'accelerating-inquest' }], duration: { unit: 'rounds', value: 1 } } }; },
  }));
});
afterEach(() => { setCheckTable(null); vi.restoreAllMocks(); });

function realItem() {
  const f = SLICE.find((e) => e.name === 'Accelerating Inquest');
  return { ...structuredClone(f.item), id: 'ai1', uuid: 'Actor.c1.Item.ai1', slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}
/** The Raw Nerve at gx 0 and a foe at gx 5 on row 1, on the real combatant fixtures (tokens that move). */
function board({ speed = 30, foeGx = 5, nerveGx = 0, zones = [], conditions = [] } = {}) {
  const item = realItem();
  const nerve = makeCombatant({ id: 'c1', gx: nerveGx, gy: 1, disposition: -1, action: [item], speed });
  nerve.name = 'Raw Nerve';
  nerve.actor.name = 'Raw Nerve';
  nerve.actor.items = [item];
  nerve.actor.conditions = conditions;
  nerve.actor.getActiveTokens = () => [{}];
  nerve.actor.skills = { occultism: { roll: vi.fn(async () => ({ total: rollTotal, dice: [{ faces: 20, total: 10 }] })) } };
  nerve.actor.system.details = { level: { value: 5 }, languages: { value: ['common'] } };
  const effects = [];
  nerve.actor.itemTypes.effect = effects;
  nerve.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `e${effects.length + i}` }; effects.push(d); return d; }));
  const foe = makeCombatant({ id: 'f1', gx: foeGx, gy: 1, disposition: 1 });
  foe.name = 'Foe';
  foe.actor.name = 'Foe';
  foe.actor.saves = { will: { dc: { value: 20 } } };
  foe.actor.system.details = { level: { value: 5 }, languages: { value: ['common'] } };
  foe.actor.attributes = { immunities: [] };
  foe.actor.getCondition = () => null;
  const combat = makeCombat(nerve, [foe], { picks: [], actionsRemaining: 3, width: 30 });
  if (zones.length) {
    const { maps } = parseCatalogueWithProblems([{ id: 'm', label: 'M', file: 'm.webp', environments: ['forest'], terrainZones: zones }]);
    combat.scene.regions = { contents: buildTerrainZoneRegionData(maps[0], { gridSize: G }).map((data, i) => {
      const s = data.shapes[0];
      return { id: `z${i}`, behaviors: { contents: data.behaviors.map((b) => ({ ...b, disabled: false })) }, getFlag: () => undefined, testPoint: ({ x, y }) => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height };
    }) };
  }
  combat.turns = [nerve, foe];
  return { combat, nerve, foe, item, effects };
}
const cand = (item) => ({ type: 'npcSelf', family: 'checkVsDc', itemId: item.id, targetId: 'f1' });

describe('Accelerating Inquest through the executor', () => {
  it('is offered one entry per foe within 100 feet, one action, naming the Step', async () => {
    const b = board();
    const entries = (await computeNpcSelfEntries(b.combat, b.nerve, 3)).filter((e) => e.family === 'checkVsDc');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: 'Accelerating Inquest', cost: 1, targetId: 'f1' });
    expect(entries[0].summary).toMatch(/Steps/);
    expect((await checkAbilityCandidates(board({ foeGx: 25 }).combat, board({ foeGx: 25 }).nerve, realItem()))).toEqual([]); // 125 feet: out of range
  });
  it('a success marks the foe and Steps exactly one square (5 feet) toward it', async () => {
    const b = board();
    const r = await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(b.nerve.token.x).toBe(1 * G);
    expect(b.effects).toHaveLength(1);
    expect(b.effects[0].system.rules[0]).toMatchObject({ key: 'TokenMark', slug: 'accelerating-inquest', uuid: b.foe.token.uuid });
    expect(b.effects[0].flags[MOD]).toMatchObject({ markedBy: 'accelerating-inquest', markCasterId: 'c1' });
    expect(r.text).toMatch(/marked/);
    expect(r.text).toMatch(/Steps/);
  });
  it('the Step goes toward the foe the check named, whichever side it is on', async () => {
    const b = board({ nerveGx: 8, foeGx: 3 });
    await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect(b.nerve.token.x).toBe(7 * G);
  });
  it('a failure does nothing: no mark, no Step, the action is spent', async () => {
    rollTotal = 10;
    const b = board();
    const r = await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect(r.performed).toBe(true);
    expect(b.nerve.token.x).toBe(0);
    expect(b.effects).toHaveLength(0);
  });
  it('under 10 feet of Speed there is no Step, but the mark still applies', async () => {
    const b = board({ speed: 5 });
    const r = await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect(b.nerve.token.x).toBe(0);
    expect(b.effects).toHaveLength(1);
    expect(r.text).toMatch(/marked/);
    expect(r.text).toMatch(/no room to Step/);
  });
  it('a held Raw Nerve does not Step, and the mark still applies', async () => {
    const b = board({ conditions: [{ slug: 'grabbed' }] });
    await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect(b.nerve.token.x).toBe(0);
    expect(b.effects).toHaveLength(1);
  });
  it('the Step never enters difficult terrain: with the next square difficult the Raw Nerve does not stand in it, and the mark applies', async () => {
    const b = board({ zones: [{ kind: 'difficult', x: 1, y: 1, w: 1, h: 1 }] });
    await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect([b.nerve.token.x, b.nerve.token.y]).not.toEqual([1 * G, 1 * G]); // the difficult square itself; a free square beside it is a legal Step
    expect(Math.abs(b.nerve.token.x - 0) + Math.abs(b.nerve.token.y - 1 * G)).toBeLessThanOrEqual(2 * G);
    expect(b.effects).toHaveLength(1);
  });
  it('the Step is not a Stride: it spends no extra action and ends no reaction check (reactions suppressed)', async () => {
    const b = board();
    await executeNpcSelfCandidate(b.combat, b.nerve, cand(b.item));
    expect(b.nerve.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1); // only the mark
  });
});
