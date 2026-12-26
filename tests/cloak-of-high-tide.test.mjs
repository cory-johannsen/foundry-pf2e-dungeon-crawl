// tests/cloak-of-high-tide.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { setTriggerTable, validateTriggerTable, matchTriggerEntry } from '../scripts/npc-trigger-abilities.mjs';
import { REACTION_DEFS, reactionItemsFor } from '../scripts/npc-reactions.mjs';
import { collectOwnEventOptions } from '../scripts/npc-own-event.mjs';
import { emitTurnStart, executeTurnStartCloak } from '../scripts/turn-start-feat-trigger.mjs';
import { cloakActive, toggleCloak, flipCloak, endCloak, cloakOptions, registerCloakHooks, CLOAK_OPTION } from '../scripts/cloak-of-high-tide.mjs';
import { setOwnEventDeps } from '../scripts/dungeon-combat.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { makeModuleCombat, FakeCollection, MODULE_ID } from './helpers/kineticist-turn-start-fixture.mjs';

// #3729: the Tide Giant's Cloak of High Tide. The giant is the REAL pf2e 8.7.2 pack actor (pathfinder-monster-core-2/tide-giant.json); the state is pf2e's own
// RollOption toggle. Live shapes (pf2e 8.7.2 source): `actor.rollOptions.all` a plain record with `[option]: true` only while on (the key is deleted when off),
// `actor.items` an EmbeddedCollection, `toggleRollOption(domain, option, itemId, value)` resolves to the value, or null when the rule was not found or the
// item update returned nothing; the roll options are rebuilt when the awaited item update lands.
const data = checkPf2eDataDir();
const PACK = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/tide-giant.json`, 'utf8'));
const TABLE = validateTriggerTable(JSON.parse(readFileSync(new URL('../data/npc-trigger-abilities.json', import.meta.url), 'utf8'))).entries;
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

let toggles; // [{ domain, option, itemId, value }]
beforeEach(() => {
  installGlobals();
  setTriggerTable(TABLE);
  toggles = [];
  globalThis.ChatMessage.create.mockClear();
});
afterEach(() => { setTriggerTable(null); setOwnEventDeps(null); vi.restoreAllMocks(); });

const liveItem = (src, actorId) => ({ ...structuredClone(src), id: src._id, uuid: `Actor.${actorId}.Item.${src._id}`, slug: sluggify(src.name), flags: {}, toMessage: vi.fn(async () => {}) });

/** A Tide Giant: a stub whose `toggleRollOption` flips `rollOptions.all` the way the system does (set the key when on, delete it when off). */
function giant({ agent = true, on = false, toggle = null, defeated = false } = {}) {
  const items = PACK.items.map((s) => liveItem(s, 'tg'));
  const actor = {
    id: 'tg', uuid: 'Actor.tg', type: 'npc', name: 'Tide Giant', flags: {},
    items: new FakeCollection(items), itemTypes: { action: items.filter((i) => i.type === 'action'), effect: [], feat: [] },
    rollOptions: { all: on ? { [CLOAK_OPTION]: true } : {} },
    system: { attributes: { hp: { value: 300, max: 300 } }, traits: { value: [] } },
    toggleRollOption: vi.fn(toggle ?? (async (domain, option, itemId, value) => {
      toggles.push({ domain, option, itemId, value });
      if (value) actor.rollOptions[domain][option] = true; else delete actor.rollOptions[domain][option];
      return value;
    })),
  };
  const flags = { agentControlled: agent };
  const combatant = { id: 'cb-tg', name: 'Tide Giant', isDefeated: defeated, actor, actorId: 'tg', initiative: 20, getFlag: (s, k) => (s === MODULE_ID ? flags[k] : undefined),
    token: { id: 'tok-tg', uuid: 'Scene.s1.Token.tg', x: 0, y: 0, width: 4, height: 4, disposition: -1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } };
  const combat = makeModuleCombat(combatant, []);
  combat.scene = { id: 's1', grid: { size: 100, distance: 5 } };
  return { actor, combatant, combat, cloak: items.find((i) => i.name === 'Cloak of High Tide') };
}
const fire = async (g) => { setOwnEventDeps({ loadTriggerTable: async () => {}, resolveReactions: async (_c, ev, run) => { const out = []; for (const o of ev.options) out.push({ ...o, result: await run(o, { choice: { option: o } }) }); return out; }, execute: async () => ({ performed: false }) }); await emitTurnStart(g.combat); };
const nextTurn = (g) => { g.combat.turn += 1; g.combat.round += 1; };

describe('the leaf (#3729)', () => {
  it('cloakActive reads actor.rollOptions.all and is false for a missing actor, option or record', () => {
    expect(cloakActive(giant({ on: true }).actor)).toBe(true);
    expect(cloakActive(giant({ on: false }).actor)).toBe(false);
    expect(cloakActive(null)).toBe(false);
    expect(cloakActive({})).toBe(false);
    expect(cloakActive({ rollOptions: { all: {} } })).toBe(false);
    expect(cloakActive({ rollOptions: { all: { [CLOAK_OPTION]: false } } })).toBe(false);
    expect(cloakActive({ rollOptions: new Set([CLOAK_OPTION]) })).toBe(false); // not the live shape: never read
  });
  it('toggleCloak drives pf2e toggleRollOption(domain "all", the option, the item id, the value) and reports the new state', async () => {
    const g = giant();
    expect(await toggleCloak(g.actor, g.cloak, true)).toBe(true);
    expect(toggles).toEqual([{ domain: 'all', option: 'cloak-of-high-tide', itemId: g.cloak.id, value: true }]);
    expect(cloakActive(g.actor)).toBe(true);
    expect(await toggleCloak(g.actor, g.cloak, false)).toBe(true);
    expect(cloakActive(g.actor)).toBe(false);
  });
  it('a missing toggleRollOption, a throwing one, or one that changes nothing is logged and returns false, never throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const g = giant();
    delete g.actor.toggleRollOption;
    expect(await toggleCloak(g.actor, g.cloak, true)).toBe(false);
    const boom = giant({ toggle: async () => { throw new Error('boom'); } });
    expect(await toggleCloak(boom.actor, boom.cloak, true)).toBe(false);
    const nothing = giant({ toggle: async () => null }); // null: the rule was not found or the update returned nothing
    expect(await toggleCloak(nothing.actor, nothing.cloak, true)).toBe(false);
    expect(await toggleCloak(null, null, true)).toBe(false);
    expect(err).toHaveBeenCalled();
  });
  it('a resolved value of the wanted state counts even if the roll options have not been rebuilt yet', async () => {
    const g = giant({ toggle: async (_d, _o, _i, v) => v });
    expect(await toggleCloak(g.actor, g.cloak, true)).toBe(true);
  });
  it('the state counts when the roll options were rebuilt even if the call resolved to null (a no-diff update)', async () => {
    const g = giant({ toggle: async (_d, _o, _i, v) => { if (v) g.actor.rollOptions.all[CLOAK_OPTION] = true; return null; } });
    expect(await toggleCloak(g.actor, g.cloak, true)).toBe(true);
  });
  it('flipCloak turns an inactive cloak on and an active one off, with the GM line, and a defeated giant is not toggled', async () => {
    const g = giant();
    expect(await flipCloak(g.combatant, g.cloak)).toEqual({ on: true });
    expect(await flipCloak(g.combatant, g.cloak)).toEqual({ on: false });
    expect(await flipCloak(g.combatant, g.cloak)).toEqual({ on: true });
    expect(toggles.map((t) => t.value)).toEqual([true, false, true]);
    const dead = giant({ defeated: true });
    expect(await flipCloak(dead.combatant, dead.cloak)).toBeNull();
    expect(dead.actor.toggleRollOption).not.toHaveBeenCalled();
    const bad = giant({ toggle: async () => null });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await flipCloak(bad.combatant, bad.cloak)).toBeNull();
  });
  it('endCloak switches an active cloak off by the RollOption rule on the actor, and does nothing when it is already off', async () => {
    const g = giant({ on: true });
    expect(await endCloak(g.actor)).toBe(true);
    expect(cloakActive(g.actor)).toBe(false);
    expect(toggles).toEqual([{ domain: 'all', option: 'cloak-of-high-tide', itemId: g.cloak.id, value: false }]);
    toggles.length = 0;
    expect(await endCloak(g.actor)).toBe(false);
    expect(toggles).toEqual([]);
    expect(await endCloak({ items: [], rollOptions: { all: { [CLOAK_OPTION]: true } } })).toBe(false); // no cloak item to switch
    expect(await endCloak(null)).toBe(false);
  });
});

describe('the registry row and the pinned table row (#3729)', () => {
  it('cloak-of-high-tide is a free turnStart action that runs on its own', () => {
    const def = REACTION_DEFS.find((d) => d.id === 'cloak-of-high-tide');
    expect(def).toMatchObject({ label: 'Cloak of High Tide', triggers: ['turnStart'], kind: 'cloakOfHighTide', free: true });
    expect(def.decision).toBeFalsy();
    expect(def.match.test('Cloak of High Tide')).toBe(true);
    expect(reactionItemsFor(giant().actor).map((r) => r.def.id)).toContain('cloak-of-high-tide');
  });
  it('the shipped row is pinned to the real Cloak of High Tide text; a changed text matches nothing', () => {
    const g = giant();
    const entry = matchTriggerEntry(TABLE, g.cloak);
    expect(entry).toMatchObject({ key: 'cloak-of-high-tide|tide-giant', trigger: 'turnStart', cloak: true, descriptionHash: '183293fe8c2972' });
    g.cloak.system.description.value = g.cloak.system.description.value.replace('automatically activates', 'might activate');
    expect(matchTriggerEntry(TABLE, g.cloak)).toBeNull();
  });
  it('the table vocabulary: cloak must be true and only on a turnStart row', () => {
    const row = structuredClone(TABLE.find((e) => e.key === 'cloak-of-high-tide|tide-giant'));
    expect(validateTriggerTable({ entries: [row] }).problems).toEqual([]);
    expect(validateTriggerTable({ entries: [{ ...row, cloak: false }] }).entries).toEqual([]);
    expect(validateTriggerTable({ entries: [{ ...row, trigger: 'died' }] }).entries).toEqual([]);
  });
});

describe('the cloak through emitTurnStart (#3729)', () => {
  it('turn 1 turns it on, turn 2 off, turn 3 on, each with the GM line', async () => {
    const g = giant();
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await fire(g);
      seen.push(cloakActive(g.actor));
      nextTurn(g);
    }
    expect(seen).toEqual([true, false, true]);
    expect(toggles.map((t) => t.value)).toEqual([true, false, true]);
  });
  it('the executor reports the change as chat text and a GM note, and a second emit for the same turn does nothing', async () => {
    const g = giant();
    const entry = matchTriggerEntry(TABLE, g.cloak);
    const on = await executeTurnStartCloak({ combat: g.combat, reactor: g.combatant, ctx: { item: g.cloak, entry } });
    expect(on).toMatchObject({ performed: true, text: 'activates their cloak of high tide', gmNote: "Tide Giant's cloak of high tide: active" });
    const off = await executeTurnStartCloak({ combat: g.combat, reactor: g.combatant, ctx: { item: g.cloak, entry } });
    expect(off).toMatchObject({ performed: true, text: 'ends their cloak of high tide', gmNote: "Tide Giant's cloak of high tide: ended" });
    await fire(g);
    const n = toggles.length;
    await fire(g); // same stamp: not fired again
    expect(toggles).toHaveLength(n);
  });
  it('is offered once, before the AI plans, for the real item', () => {
    const g = giant();
    const options = collectOwnEventOptions(g.combat, g.combatant, 'turnStart', {});
    expect(options.map((o) => o.def.id)).toEqual(['cloak-of-high-tide']);
  });
  it('a defeated giant, a changed text, a player-controlled giant and a missing table toggle nothing', async () => {
    const dead = giant({ defeated: true });
    await fire(dead);
    expect(dead.actor.toggleRollOption).not.toHaveBeenCalled();
    const changed = giant();
    changed.cloak.system.description.value = changed.cloak.system.description.value.replace('ends if', 'stays if');
    await fire(changed);
    expect(changed.actor.toggleRollOption).not.toHaveBeenCalled();
    const player = giant({ agent: false });
    await fire(player);
    expect(player.actor.toggleRollOption).not.toHaveBeenCalled();
    setTriggerTable([]);
    const none = giant();
    await fire(none);
    expect(none.actor.toggleRollOption).not.toHaveBeenCalled();
  });
  it('a row without `cloak` (or for another trigger) offers and executes nothing', async () => {
    const g = giant();
    const row = matchTriggerEntry(TABLE, g.cloak);
    const { cloak, ...plain } = row;
    setTriggerTable([plain]);
    expect(collectOwnEventOptions(g.combat, g.combatant, 'turnStart', {})).toEqual([]);
    expect(await executeTurnStartCloak({ combat: g.combat, reactor: g.combatant, ctx: { item: g.cloak, entry: plain } })).toEqual({ performed: false });
    expect(g.actor.toggleRollOption).not.toHaveBeenCalled();
    const base = { reactor: g.combatant, def: {}, item: g.cloak, ctx: {} };
    expect(cloakOptions({ ...base, trigger: 'turnStart' }, row)).toHaveLength(1);
    expect(cloakOptions({ ...base, trigger: 'turnStart' }, plain)).toEqual([]);
    expect(cloakOptions({ ...base, trigger: 'died' }, row)).toEqual([]);
    expect(cloakOptions({ ...base, trigger: 'turnStart' }, null)).toEqual([]);
    expect(cloakOptions({ ...base, reactor: { ...g.combatant, isDefeated: true }, trigger: 'turnStart' }, row)).toEqual([]);
  });
  it('a stale ctx entry, a defeated reactor and a failing toggle perform nothing and never throw', async () => {
    const g = giant();
    expect(await executeTurnStartCloak({ combat: g.combat, reactor: g.combatant, ctx: { item: g.cloak, entry: { key: 'other' } } })).toEqual({ performed: false });
    const dead = giant({ defeated: true });
    expect(await executeTurnStartCloak({ combat: dead.combat, reactor: dead.combatant, ctx: { item: dead.cloak, entry: matchTriggerEntry(TABLE, dead.cloak) } })).toEqual({ performed: false });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = giant({ toggle: async () => { throw new Error('x'); } });
    expect(await executeTurnStartCloak({ combat: bad.combat, reactor: bad.combatant, ctx: { item: bad.cloak, entry: matchTriggerEntry(TABLE, bad.cloak) } })).toEqual({ performed: false });
  });
});

describe('combat end switches it off (#3729)', () => {
  const hooks = () => { const h = {}; return { on: (name, fn) => { (h[name] ??= []).push(fn); }, run: async (name, ...a) => { for (const fn of h[name] ?? []) await fn(...a); } }; };
  it('deleteCombat switches every active cloak off; deleteCombatant switches the leaver off; a non-GM client does nothing', async () => {
    const gm = giant({ on: true });
    const h = hooks();
    registerCloakHooks(h, { isActiveGm: () => true });
    await h.run('deleteCombat', { combatants: [gm.combatant, { actor: null }] });
    expect(cloakActive(gm.actor)).toBe(false);
    const leaver = giant({ on: true });
    await h.run('deleteCombatant', leaver.combatant);
    expect(cloakActive(leaver.actor)).toBe(false);
    const other = giant({ on: true });
    const h2 = hooks();
    registerCloakHooks(h2, { isActiveGm: () => false });
    await h2.run('deleteCombat', { combatants: [other.combatant] });
    await h2.run('deleteCombatant', other.combatant);
    expect(cloakActive(other.actor)).toBe(true);
  });
  it('a giant outside combat reads inactive and the first turn in combat turns it on', async () => {
    const g = giant({ on: true });
    const h = hooks();
    registerCloakHooks(h, { isActiveGm: () => true });
    await h.run('deleteCombat', { combatants: [g.combatant] });
    expect(cloakActive(g.actor)).toBe(false);
    await fire(g);
    expect(cloakActive(g.actor)).toBe(true);
  });
  it('a failing toggle in one combatant never stops the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = giant({ on: true, toggle: async () => { throw new Error('x'); } });
    const ok = giant({ on: true });
    const h = hooks();
    registerCloakHooks(h, { isActiveGm: () => true });
    await h.run('deleteCombat', { combatants: [bad.combatant, ok.combatant] });
    expect(cloakActive(ok.actor)).toBe(false);
  });
  it('module.mjs registers the hooks through safeRegister', () => {
    const src = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
    expect(src).toMatch(/safeRegister\("registerCloakHooks"/);
  });
});
