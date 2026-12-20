// tests/dungeon-combat-swallow-exit.test.mjs
// #1421 Task 4: the swallowed creature's exits -- Escape, Rupture and cutting
// a dead swallower open.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  swallowEscapeCandidates, executeSwallowEscape, handleSwallowRuptureActorUpdate, handleSwallowCorpseHud, runSwallowCut,
  readSwallows,
} from '../scripts/dungeon-combat.mjs';
import { G, installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';

const MODULE = 'pf2e-dungeon-crawl';
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

function mk({ id, gx, gy, disposition, type = 'npc', conditions = [] }) {
  const c = makeCombatant({ id, gx, gy, disposition, type });
  c.actor.conditions = conditions.map((slug) => ({ slug }));
  c.token.elevation = 0;
  c.actor.itemTypes.effect = [];
  c.actor.increaseCondition = vi.fn(async function (slug) { this.conditions = [...this.conditions, { slug }]; });
  c.actor.decreaseCondition = vi.fn(async function (slug) { this.conditions = this.conditions.filter((x) => x.slug !== slug); });
  return c;
}

const rec = (over = {}) => ({ swallowerId: 'npc', damage: '(2d10+6)[bludgeoning]', rupture: 20, size: 'huge', targetSize: 'med', escapeDc: 27, restoreElevation: 0, effectIds: [], appliedConditions: ['grabbed', 'slowed'], ...over });

async function board({ victimType = 'npc', records } = {}) {
  const npc = mk({ id: 'npc', gx: 3, gy: 1, disposition: -1 });
  const pc = mk({ id: 'pc', gx: 3, gy: 1, disposition: 1, type: victimType, conditions: ['grabbed', 'slowed'] });
  const gob = mk({ id: 'gob', gx: 4, gy: 1, disposition: 1, conditions: ['grabbed'] });
  const others = [pc, gob];
  const combat = makeCombat(npc, others, { picks: [], width: 20 });
  combat.turns = [npc, ...others];
  combat.combatants = Object.assign([npc, ...others], { get: (id) => [npc, ...others].find((c) => c.id === id) });
  for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
  combat.unsetFlag = vi.fn(async () => {});
  await combat.setFlag(MODULE, 'swallows', records ?? { pc: rec() });
  return { npc, pc, gob, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.combats = { contents: [] };
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Escape from the swallower (#1421)', () => {
  it('an AI swallowed creature gets one 1-action escapeSwallow candidate at the record DC', async () => {
    const { pc, combat } = await board();
    const c = swallowEscapeCandidates(pc, { combat });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ type: 'escapeSwallow', cost: 1, dc: 27 });
  });
  it('a player swallowed creature and a free creature get none (the GM adjudicates)', async () => {
    const { pc, gob, combat } = await board({ victimType: 'character' });
    expect(swallowEscapeCandidates(pc, { combat })).toEqual([]);
    expect(swallowEscapeCandidates(gob, { combat })).toEqual([]);
  });
  it('success frees the creature to an adjacent square and releases any other grab in the jaws', async () => {
    const { npc, pc, gob, combat } = await board();
    await combat.setFlag(MODULE, 'grabs', { npc: { targetId: 'gob' } });
    pc.actor.skills = { athletics: { mod: 5 }, acrobatics: { mod: 9 } };
    const rollSkill = vi.fn(async () => 'success');
    const r = await executeSwallowEscape(combat, pc, { rollSkill });
    expect(rollSkill).toHaveBeenCalledWith(pc, 'acrobatics', 27);
    expect(r).toMatchObject({ performed: true, freed: true });
    expect(readSwallows(combat)).toEqual({});
    expect(pc.actor.conditions).toEqual([]);
    const a = cellOf(pc); const b = cellOf(npc);
    expect(Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy))).toBe(1);
    expect(combat.getFlag(MODULE, 'grabs')?.npc).toBeUndefined();
    expect(gob.actor.conditions).toEqual([]);
  });
  it('failure keeps the creature swallowed and the other grab', async () => {
    const { pc, gob, combat } = await board();
    await combat.setFlag(MODULE, 'grabs', { npc: { targetId: 'gob' } });
    pc.actor.skills = { athletics: { mod: 5 } };
    const r = await executeSwallowEscape(combat, pc, { rollSkill: async () => 'failure' });
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
    expect(combat.getFlag(MODULE, 'grabs').npc).toBeTruthy();
    expect(gob.actor.conditions.map((c) => c.slug)).toEqual(['grabbed']);
  });
  it('is not performed for a creature that is not swallowed', async () => {
    const { gob, combat } = await board();
    expect(await executeSwallowEscape(combat, gob, { rollSkill: async () => 'success' })).toEqual({ performed: false });
  });
});

describe('Rupture (#1421)', () => {
  let messages;
  let seq = 0;
  const hit = (types, total, { id = `m${++seq}`, ts = Date.now(), instances = null } = {}) => ({
    id, timestamp: ts, speaker: { token: 'attacker' },
    flags: { pf2e: { context: { type: 'damage-roll', target: { actor: 'Actor.npc' } } } },
    rolls: [{ total, instances: instances ?? types.map((t) => ({ type: t, total: total / types.length })) }],
  });
  async function strike(types, total, opts = {}) {
    const b = await board(opts.records ? { records: opts.records } : {});
    globalThis.game.combats = { contents: [b.combat] };
    b.combat.flags = { [MODULE]: { dungeonSlot: 'slot-1' } };
    const hpBefore = 100;
    b.npc.actor.system.attributes.hp.value = hpBefore - total;
    messages = [hit(types, total, opts)];
    globalThis.game.messages = { contents: messages };
    const options = { pf2edcHpBefore: hpBefore };
    const res = await handleSwallowRuptureActorUpdate(b.npc.actor, { system: { attributes: { hp: { value: hpBefore - total } } } }, options);
    return { ...b, res };
  }
  it('20 slashing at Rupture 20 frees the creature', async () => {
    const { combat, res } = await strike(['slashing'], 20);
    expect(readSwallows(combat)).toEqual({});
    expect(res.freed).toEqual(['pc']);
  });
  it('#2020: 20 slashing absorbed entirely by temp HP (hp.value unchanged, damageTaken 20) frees the creature; a temp edit without damageTaken does not', async () => {
    const b = await board({});
    globalThis.game.combats = { contents: [b.combat] };
    b.combat.flags = { [MODULE]: { dungeonSlot: 'slot-1' } };
    b.npc.actor.system.attributes.hp.value = 100;
    globalThis.game.messages = { contents: [hit(['slashing'], 20, {})] };
    const diff = { system: { attributes: { hp: { temp: 2 } } } };
    expect((await handleSwallowRuptureActorUpdate(b.npc.actor, diff, {})).freed).toEqual([]);
    const res = await handleSwallowRuptureActorUpdate(b.npc.actor, diff, { damageTaken: 20 });
    expect(res.freed).toEqual(['pc']);
    expect(readSwallows(b.combat)).toEqual({});
  });
  it('19 slashing does not', async () => {
    const { combat } = await strike(['slashing'], 19);
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('bludgeoning of any size does not', async () => {
    const { combat } = await strike(['bludgeoning'], 60);
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('a hit mixing 15 bludgeoning and 5 piercing does not count the bludgeoning', async () => {
    const { combat } = await strike(['bludgeoning', 'piercing'], 20, { instances: [{ type: 'bludgeoning', total: 15 }, { type: 'piercing', total: 5 }] });
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('two separate 10-point hits never sum', async () => {
    const { npc, combat } = await strike(['slashing'], 10);
    globalThis.game.messages = { contents: [hit(['slashing'], 10)] };
    npc.actor.system.attributes.hp.value = 80;
    await handleSwallowRuptureActorUpdate(npc.actor, { system: { attributes: { hp: { value: 80 } } } }, { pf2edcHpBefore: 90 });
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('frees every swallowed creature whose Rupture is met, leaves the rest', async () => {
    const { combat } = await strike(['piercing'], 20, { records: { pc: rec({ rupture: 20 }), gob: rec({ rupture: 30 }) } });
    expect(Object.keys(readSwallows(combat))).toEqual(['gob']);
  });
  it('acts once per update: a repeat of the same message frees nothing more', async () => {
    const { npc, combat } = await strike(['slashing'], 5, { records: { pc: rec({ rupture: 5 }), gob: rec({ rupture: 5 }) } });
    expect(readSwallows(combat)).toEqual({});
    const second = await handleSwallowRuptureActorUpdate(npc.actor, { system: { attributes: { hp: { value: 95 } } } }, { pf2edcHpBefore: 100 });
    expect(second.freed ?? []).toEqual([]);
  });
  it('a stale message (outside the hint window) is not read', async () => {
    const { combat } = await strike(['slashing'], 20, { ts: Date.now() - 10 * 60 * 1000 });
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('only the active GM acts', async () => {
    globalThis.game.users = { activeGM: { isSelf: false } };
    const { combat } = await strike(['slashing'], 20);
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
  it('ignores an update that did not lower HP, and a creature holding nobody', async () => {
    const { npc, gob, combat } = await board();
    globalThis.game.combats = { contents: [combat] };
    globalThis.game.messages = { contents: [hit(['slashing'], 20)] };
    npc.actor.system.attributes.hp.value = 100;
    const heal = await handleSwallowRuptureActorUpdate(npc.actor, { system: { attributes: { hp: { value: 100 } } } }, { pf2edcHpBefore: 50 });
    expect(heal.freed ?? []).toEqual([]);
    gob.actor.system.attributes.hp.value = 1;
    const none = await handleSwallowRuptureActorUpdate(gob.actor, { system: { attributes: { hp: { value: 1 } } } }, { pf2edcHpBefore: 50 });
    expect(none.freed ?? []).toEqual([]);
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
  });
});

describe('Cut free HUD action (#1421)', () => {
  function fakeHud() {
    const children = [];
    const col = { append(el) { children.push(el); } };
    const root = {
      querySelector(sel) {
        if (sel === '.col.right') return col;
        if (sel === 'button[data-action="pf2edc-swallow-cut"]') return children[0] ?? null;
        return null;
      },
    };
    return { root, children };
  }
  beforeEach(() => {
    globalThis.document = {
      createElement: () => {
        const el = { dataset: {}, listeners: {}, remove() { el.removed = true; }, addEventListener(t, f) { el.listeners[t] = f; }, setAttribute() {} };
        return el;
      },
    };
    globalThis.game.i18n = { localize: (k) => k, format: (k) => k };
  });
  async function hudBoard({ dead = true, held = true, gm = true } = {}) {
    const b = await board(held ? {} : { records: {} });
    b.combat.flags = { [MODULE]: { dungeonSlot: 'slot-1' } };
    b.npc.isDefeated = dead;
    b.npc.tokenId = 'tok-npc';
    globalThis.game.combats = { contents: [b.combat] };
    globalThis.game.user.isGM = gm;
    return { ...b, app: { object: { document: { id: 'tok-npc', actor: b.npc.actor } } } };
  }
  it('adds one button on a dead swallower holding a creature', async () => {
    const { app } = await hudBoard();
    const { root, children } = fakeHud();
    handleSwallowCorpseHud(app, root, { run: vi.fn() });
    expect(children).toHaveLength(1);
    handleSwallowCorpseHud(app, root, { run: vi.fn() });
    expect(children[0].removed).toBe(true);
  });
  it('adds none for a live swallower, an empty corpse or a player', async () => {
    for (const opts of [{ dead: false }, { held: false }, { gm: false }]) {
      const { app } = await hudBoard(opts);
      const { root, children } = fakeHud();
      handleSwallowCorpseHud(app, root, { run: vi.fn() });
      expect(children, JSON.stringify(opts)).toHaveLength(0);
    }
  });
  it('the click runs the cut', async () => {
    const { app } = await hudBoard();
    const { root, children } = fakeHud();
    const run = vi.fn();
    handleSwallowCorpseHud(app, root, { run });
    children[0].listeners.click({ preventDefault() {} });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('confirmed: frees every creature and names who cut; declined: nothing changes', async () => {
    const { npc, pc, combat } = await hudBoard();
    const declined = await runSwallowCut({ combat, swallower: npc, confirm: async () => ({ ok: false }) });
    expect(declined).toEqual({ freed: [] });
    expect(Object.keys(readSwallows(combat))).toEqual(['pc']);
    const confirm = vi.fn(async () => ({ ok: true, cutter: 'Valeros' }));
    const done = await runSwallowCut({ combat, swallower: npc, confirm });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ names: ['pc'] }));
    expect(done).toEqual({ freed: ['pc'], cutter: 'Valeros' });
    expect(readSwallows(combat)).toEqual({});
    expect(pc.actor.conditions).toEqual([]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('Valeros') }));
  });
});
