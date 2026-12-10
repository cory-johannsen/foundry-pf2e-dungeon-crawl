// tests/dungeon-combat-fast-swallow.test.mjs
// #1421 Task 6: Fast Swallow ("<self> Grabs a creature" -> "<self> uses Swallow Whole") as a reactorGrabs
// reaction, over the real pf2e 8.7.2 reaction text (tests/fixtures/npc-other-reaction-audit.json) and the
// real reviewed Swallow Whole table.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../scripts/save-outcome-effects.mjs', async (orig) => ({
  ...(await orig()),
  createRemainingAir: vi.fn(async () => ({ created: true, rounds: 5 })),
}));

import { registerNpcGrabReactions, collectFastSwallowOptions, readSwallows, swallowRecordOf } from '../scripts/dungeon-combat.mjs';
import { setSwallowTable } from '../scripts/npc-swallow.mjs';
import { recordGrab, grabRecordOf } from '../scripts/dungeon-strike-riders.mjs';
import { buildDerivedReactionDefs } from '../scripts/npc-reaction-triggers.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const slice = load('tests/fixtures/npc-swallow-whole-slice.json').entries;
const table = load('data/npc-swallow-whole.json').entries;
const ENTRY = table.find((e) => e.size === 'huge' && e.damage === '(2d10+6)[bludgeoning]' && e.rupture === 20);
const REAL = slice.find((s) => s.descriptionHash === ENTRY.descriptionHash).item;
const audit = load('tests/fixtures/npc-other-reaction-audit.json');
const fastRows = audit.fastSwallowReactions.rows;
const htmlOf = (creature) => fastRows.find((r) => r.creature === creature).html;
const PLAIN = htmlOf('Ammut'); // "<self> Grabs a creature" (UUID-linked Grabs)
const JAWS = htmlOf('Tarrasque, The Armageddon Engine'); // "... Grabs a creature with its jaws"

let degreeValue;
beforeEach(() => {
  installGlobals();
  degreeValue = 2;
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; this.total = 17; }
    async evaluate() { return this; }
    async toMessage() {}
  };
  globalThis.CONFIG.Dice.rolls = [globalThis.Roll];
  Object.defineProperty(globalThis.Roll, 'name', { value: 'DamageRoll' });
  setSwallowTable([ENTRY]);
});

let off;
beforeEach(() => { off = registerNpcGrabReactions(); });
afterEach(() => off());

function withConditions(actor) {
  actor.conditions = [];
  actor.increaseCondition = vi.fn(async (slug, opts) => { actor.conditions.push({ slug, value: opts?.value ?? 1 }); });
  actor.decreaseCondition = vi.fn(async (slug) => { actor.conditions = actor.conditions.filter((c) => c.slug !== slug); });
}

async function setup({ html = PLAIN, withSwallow = true, targetSize = 'lg', swallowed = [], swallowHtml = null } = {}) {
  const swallowItem = {
    ...structuredClone(REAL), id: 'sw1', name: 'Swallow Whole', slug: 'swallow-whole', uuid: 'Actor.npc.Item.sw1',
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
  if (swallowHtml) swallowItem.system.description.value = swallowHtml;
  const fast = { id: 'fs1', type: 'action', name: 'Fast Swallow', system: { actionType: { value: 'reaction' }, rules: [], description: { value: html } } };
  const npc = makeCombatant({ id: 'npc', gx: 1, gy: 1, disposition: -1 });
  npc.token.elevation = 0;
  npc.actor.items = withSwallow ? [fast, swallowItem] : [fast];
  npc.actor.itemTypes.action = withSwallow ? [swallowItem] : [];
  npc.actor.itemTypes.melee = [];
  npc.actor.getRollData = () => ({});
  npc.actor.skills.athletics = { dc: { value: 27 }, roll: vi.fn(async () => ({ degreeOfSuccess: degreeValue, total: 30 })) };
  withConditions(npc.actor);
  const pc = makeCombatant({ id: 'pc', gx: 2, gy: 1, disposition: 1, type: 'character' });
  pc.token.elevation = 5;
  pc.actor.system.traits.size.value = targetSize;
  pc.actor.saves = { reflex: { dc: { value: 20 } } };
  withConditions(pc.actor);
  pc.actor.itemTypes.effect = [];
  pc.actor.conditions.push({ slug: 'grabbed', value: 1 }); // Grabbed lands before recordGrab (resolveGrabRider)
  const combat = makeCombat(npc, [pc], { picks: [] });
  combat.turns = [npc, pc];
  combat.scene.tokens = [npc.token, pc.token];
  for (const [i, size] of swallowed.entries()) {
    const other = makeCombatant({ id: `eaten${i}`, gx: 1, gy: 1, disposition: 1, type: 'character' });
    other.actor.system.traits.size.value = size;
    combat.combatants.push(other);
    await combat.setFlag('pf2e-dungeon-crawl', 'swallows', {
      ...(combat.getFlag('pf2e-dungeon-crawl', 'swallows') ?? {}),
      [other.id]: { swallowerId: 'npc', damage: ENTRY.damage, rupture: 20, size: 'huge', escapeDc: 20, restoreElevation: 0, effectIds: [], appliedConditions: [] },
    });
  }
  return { npc, pc, combat };
}
const used = (combat) => combat.getFlag('pf2e-dungeon-crawl', 'reactionUsed');

describe('Fast Swallow definitions over real 8.7.2 text (#1421)', () => {
  const reactor = (html) => ({ type: 'npc', items: [{ id: 'fs1', type: 'action', name: 'Fast Swallow', system: { actionType: { value: 'reaction' }, description: { value: html } } }] });

  it('22 of the 23 real items become a useAbility swallowWhole def on reactorGrabs; the Gluttonworm does not', () => {
    for (const row of fastRows) {
      const defs = buildDerivedReactionDefs(reactor(row.html));
      if (row.creature === 'Gluttonworm') { expect(defs, row.creature).toHaveLength(0); continue; }
      expect(defs, row.creature).toHaveLength(1);
      expect(defs[0], row.creature).toMatchObject({ triggers: ['reactorGrabs'], shape: 'useAbility', useAbility: { ability: 'swallowWhole' } });
    }
  });
  it('a "with its jaws" wording keeps the jaws limb; a bare "Grabs a creature" has none', () => {
    expect(buildDerivedReactionDefs(reactor(JAWS))[0].triggerParams.limb).toBe('jaws');
    expect(buildDerivedReactionDefs(reactor(PLAIN))[0].triggerParams.limb).toBeNull();
    expect(buildDerivedReactionDefs(reactor(htmlOf('Ouroboros')))[0].triggerParams.limb).toBe('maw');
  });
  it('changed text disables it', () => {
    expect(buildDerivedReactionDefs(reactor(PLAIN.replace('uses Swallow Whole.', 'uses Swallow Whole and Strides.')))).toHaveLength(0);
    expect(buildDerivedReactionDefs(reactor(PLAIN.replace('Grabs', 'Seizes').replace('{Seizes}', '{Seizes}')))).toHaveLength(0);
    expect(buildDerivedReactionDefs(reactor(PLAIN.replace('Swallow Whole', 'Gulp')))).toHaveLength(0);
  });
});

describe('Fast Swallow as a reaction to the reactor\'s own grab (#1421)', () => {
  it('runs Swallow Whole on the creature just grabbed: reaction spent, action NOT spent', async () => {
    const { npc, pc, combat } = await setup();
    const before = combat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').actionsRemaining;
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(swallowRecordOf(combat, 'pc')).toMatchObject({ swallowerId: 'npc' });
    expect(grabRecordOf(combat, 'npc')).toBeNull();
    expect(npc.actor.skills.athletics.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 20 } }));
    expect(used(combat)).toEqual({ npc: 1 });
    expect(combat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').actionsRemaining).toBe(before);
  });
  it('a failed Swallow Whole check still spends the reaction and keeps the grab', async () => {
    degreeValue = 1;
    const { npc, pc, combat } = await setup();
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(npc.actor.skills.athletics.roll).toHaveBeenCalledTimes(1);
    expect(readSwallows(combat)).toEqual({});
    expect(grabRecordOf(combat, 'npc')).not.toBeNull();
    expect(used(combat)).toEqual({ npc: 1 });
  });
  it('a creature without Swallow Whole is not offered Fast Swallow', async () => {
    const { npc, pc, combat } = await setup({ withSwallow: false });
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(readSwallows(combat)).toEqual({});
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(used(combat)).toEqual({});
  });
  it('a grabbed creature above the listed size is not offered it (nothing spent)', async () => {
    const { npc, pc, combat } = await setup({ targetSize: 'grg' });
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(used(combat)).toEqual({});
  });
  it('a full swallower is not offered it', async () => {
    const { npc, pc, combat } = await setup({ swallowed: ['med'] });
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(Object.keys(readSwallows(combat))).toEqual(['eaten0']);
  });
  it('a Swallow Whole whose text changed (hash mismatch) is not run', async () => {
    const changed = REAL.system.description.value.replace('Rupture 20', 'Rupture 2');
    const { npc, pc, combat } = await setup({ swallowHtml: changed });
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(used(combat)).toEqual({});
  });
  it('changed Fast Swallow text disables it', async () => {
    const { npc, pc, combat } = await setup({ html: PLAIN.replace('uses Swallow Whole.', 'uses Swallow Whole and Strides.') });
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
    expect(used(combat)).toEqual({});
  });
  it('a reaction already spent this round is not offered', async () => {
    const { npc, pc, combat } = await setup();
    await combat.setFlag('pf2e-dungeon-crawl', 'reactionUsed', { npc: 1 });
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    expect(npc.actor.skills.athletics.roll).not.toHaveBeenCalled();
  });
  it('the "with its jaws" wording needs a jaws grab; the bare wording takes any grab', async () => {
    const a = await setup({ html: JAWS });
    await a.combat.setFlag('pf2e-dungeon-crawl', 'grabs', { npc: { targetId: 'pc', limb: 'jaws', round: 1 } }); // stored without notifying observers
    expect(await collectFastSwallowOptions(a.combat, a.npc, a.pc, 'claw')).toHaveLength(0);
    expect(await collectFastSwallowOptions(a.combat, a.npc, a.pc, null)).toHaveLength(0);
    expect(await collectFastSwallowOptions(a.combat, a.npc, a.pc, 'jaws')).toHaveLength(1);
    const b = await setup({ html: PLAIN });
    await b.combat.setFlag('pf2e-dungeon-crawl', 'grabs', { npc: { targetId: 'pc', limb: 'claw', round: 1 } });
    expect(await collectFastSwallowOptions(b.combat, b.npc, b.pc, 'claw')).toHaveLength(1);
  });
  it('the grab record is already readable by the swallow check when the observer runs', async () => {
    const { npc, pc, combat } = await setup();
    await recordGrab(combat, npc, pc, { limb: 'jaws' });
    // reaching a successful swallow proves swallowCandidate read the just-stored grab
    expect(swallowRecordOf(combat, 'pc')).not.toBeNull();
  });
});
