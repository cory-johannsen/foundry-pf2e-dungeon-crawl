// #1743: shared scene and item harness for the timed self-state tests (real items from the pf2e 8.7.2 slice).
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { setTimedTable, validateTimedTable } from '../../scripts/npc-timed-self-state.mjs';
import { setCorpseTable } from '../../scripts/npc-corpse-table.mjs';
import { setInhabitTable } from '../../scripts/inhabit-body.mjs';
import { setEventTable } from '../../scripts/npc-event-history.mjs';

export const MODULE = 'pf2e-dungeon-crawl';
export const sliceFile = JSON.parse(readFileSync(new URL('../fixtures/npc-timed-self-state-slice.json', import.meta.url), 'utf8'));
export const table = validateTimedTable(JSON.parse(readFileSync(new URL('../../data/npc-timed-self-states.json', import.meta.url), 'utf8'))).entries;

const clone = (v) => JSON.parse(JSON.stringify(v));
const merge = (a, b) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a?.[k] && typeof a[k] === 'object' ? merge(a[k], v) : v;
  return out;
};

/** The creature's real action item as an actor item. */
export function realItem(actorName, abilityName, id = 'it1') {
  const row = sliceFile.entries.find((x) => x.actor === actorName && x.name === abilityName);
  if (!row) throw new Error(`slice has no ${actorName}: ${abilityName}`);
  const item = clone(row.item);
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

/** `Roll` totals are taken in order from `state.rolls` (default 2). */
export function installGlobals() {
  const state = { worldTime: 10_000, rolls: [], rolled: [], effectLookups: [] };
  setTimedTable(table);
  setCorpseTable([]);
  setInhabitTable([]);
  setEventTable([]);
  globalThis.game = {
    get time() { return { worldTime: state.worldTime }; },
    system: { id: 'pf2e' },
    users: { activeGM: { isSelf: true } },
    combats: { contents: [], find: (fn) => state.combats?.find(fn) },
  };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s, mergeObject: (a, b) => merge(a, b), randomID: () => 'rid' } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; state.rolled.push(formula); }
    async evaluate() { this.total = /^\d+$/.test(String(this.formula)) ? Number(this.formula) : state.rolls.length ? state.rolls.shift() : 2; return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async (uuid) => {
    state.effectLookups.push(uuid);
    const id = String(uuid).split('.').pop();
    const e = sliceFile.effects[id];
    if (!e) return null;
    const source = { name: e.name, type: 'effect', img: 'icons/x.svg', system: { description: { value: '' }, duration: clone(e.duration), rules: clone(e.rules ?? []), traits: { value: [] }, ...(e.badge ? { badge: clone(e.badge) } : {}) }, flags: {} };
    return { name: e.name, slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''), uuid, system: source.system, toObject: () => clone(source) };
  });
  return state;
}

export function cleanup() {
  setTimedTable(null);
  setCorpseTable(null);
  setInhabitTable(null);
  setEventTable(null);
  delete globalThis.game;
  delete globalThis.fromUuid;
}

/** An NPC combatant carrying `items`; effects created on it are tracked in `actor.effects`. */
export function scene(items, { hp = 100, maxHp = 100, con = 0, position = { x: 0, y: 0 }, combatRound = 3, name = 'Creature', actions = [], conditions = [] } = {}) {
  const flags = {};
  const combatFlags = {};
  const effects = [];
  const actor = {
    id: 'actor1', type: 'npc', name, uuid: 'Actor.npc', level: 5,
    items, effects,
    get itemTypes() { return { action: items, effect: effects, melee: [] }; },
    conditions,
    system: { attributes: { hp: { value: hp, max: maxHp, temp: 0 } }, abilities: { con: { mod: con } }, actions },
    flags,
    getFlag: vi.fn((m, k) => flags[m]?.[k]),
    setFlag: vi.fn(async (m, k, v) => { (flags[m] ??= {})[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete flags[m]?.[k]; }),
    getRollData: () => ({ actor: { level: 5 } }),
    update: vi.fn(async (d) => { if ('system.attributes.hp.value' in d) actor.system.attributes.hp.value = d['system.attributes.hp.value']; }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(actor.system.attributes.hp.max, actor.system.attributes.hp.value - damage); }),
    order: [],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      actor.order.push('create');
      return sources.map((s, i) => {
        const id = `eff${effects.length + 1}`;
        const doc = {
          ...s, id, parent: actor, slug: s.slug ?? String(s.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'), uuid: `Actor.npc.Item.${id}`, type: 'effect',
          getFlag: (m, k) => doc.flags?.[m]?.[k],
          setFlag: vi.fn(async (m, k, v) => { ((doc.flags ??= {})[m] ??= {})[k] = v; }),
          update: vi.fn(async (d) => { for (const [path, v] of Object.entries(d)) { const parts = path.split('.'); let o = doc; for (const part of parts.slice(0, -1)) o = (o[part] ??= {}); o[parts.at(-1)] = v; } }),
          delete: vi.fn(async () => { effects.splice(effects.indexOf(doc), 1); }),
        };
        effects.push(doc);
        return doc;
      });
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      for (const id of ids) { const i = effects.findIndex((e) => e.id === id); if (i >= 0) effects.splice(i, 1); }
    }),
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', ...position, width: 1, height: 1, disposition: -1, elevation: 0, update: vi.fn(async () => {}) };
  const combatant = { id: 'c1', name, actor, token, isDefeated: false, actorId: 'actor1' };
  const combat = {
    id: 'combat1', round: combatRound, turn: 0, turns: [combatant], combatants: [combatant], started: true,
    scene: { grid: { size: 100, distance: 5 }, tokens: [token] },
    getFlag: vi.fn((m, k) => combatFlags[`${m}.${k}`]),
    setFlag: vi.fn(async (m, k, v) => { combatFlags[`${m}.${k}`] = v; }),
    combatFlags,
  };
  actor.combatant = combatant;
  combatant.parent = combat;
  combatant.combat = combat;
  return { combat, combatant, actor, flags, effects, token };
}

/** The recharge round recorded for `slug` on `combatant`, or null. */
export const rechargeAt = (combat, combatant, slug) => combat.combatFlags[`${MODULE}.abilityRecharge`]?.[combatant.id]?.[slug]?.availableAtRound ?? null;
