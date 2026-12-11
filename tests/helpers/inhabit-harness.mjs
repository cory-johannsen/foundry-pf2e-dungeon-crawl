// #1674: shared scene and item harness for the inhabit / abandon tests (real items from the 8.7.2 slice).
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { setCorpseTable } from '../../scripts/npc-corpse-table.mjs';
import { setInhabitTable, validateInhabitTable } from '../../scripts/inhabit-body.mjs';

export const MODULE = 'pf2e-dungeon-crawl';
export const slice = JSON.parse(readFileSync(new URL('../fixtures/npc-inhabit-slice.json', import.meta.url), 'utf8'));
export const table = validateInhabitTable(JSON.parse(readFileSync(new URL('../../data/npc-inhabit-body.json', import.meta.url), 'utf8'))).entries;
export const corpseTable = JSON.parse(readFileSync(new URL('../../data/npc-corpse-abilities.json', import.meta.url), 'utf8')).entries;

/** The creature's real item ("inhabit" or "abandon") as an actor item. */
export function realItem(actorName, which, id = which === 'inhabit' ? 'inh1' : 'aba1') {
  const c = slice.creatures.find((x) => x.actor === actorName);
  if (!c) throw new Error(`slice has no ${actorName}`);
  const item = structuredClone(c[which].item);
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
}

export function corpseToken(id, x, y, record, extra = {}) {
  let flag = record;
  return {
    id, x, y, width: 1, height: 1, ...extra,
    getFlag: vi.fn((m, k) => (m === MODULE && k === 'corpse' ? flag : undefined)),
    setFlag: vi.fn(async (_m, _k, v) => { flag = v; }),
    get flag() { return flag; },
  };
}
export const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Bob the Guard', size: 'med', traits: ['human', 'humanoid'], consumedBy: [], ...extra });

export function installGlobals() {
  const state = { worldTime: 10_000 };
  setCorpseTable(corpseTable);
  setInhabitTable(table);
  globalThis.game = { get time() { return { worldTime: state.worldTime }; }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s, mergeObject: (a, b) => ({ ...a, ...b }) } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.Roll = class {
    constructor(formula, data) { this.formula = formula; this.data = data; globalThis.Roll.last = this; }
    async evaluate() { this.total = Number(this.formula); return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async () => null);
  return state;
}

export function cleanup() {
  setCorpseTable(null);
  setInhabitTable(null);
  delete globalThis.game;
}

/** A vermlek combatant. `flag` seeds the inhabiting record; `options` the roll options that are on. */
export function scene(items, { hp = 10, maxHp = 30, tokens = [], flag, options = [], position = { x: 0, y: 0 } } = {}) {
  const flags = { inhabiting: flag };
  const on = new Set(options);
  const actor = {
    type: 'npc', name: 'Vermlek', uuid: 'Actor.npc', level: 5,
    items, itemTypes: { action: items, effect: [], melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp, temp: 0 } } },
    get rollOptions() { return { all: Object.fromEntries([...on].map((o) => [o, true])) }; },
    getFlag: vi.fn((m, k) => (m === MODULE ? flags[k] : undefined)),
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }),
    toggleRollOption: vi.fn(async (_d, option, _id, value) => { if (value) on.add(option); else on.delete(option); }),
    getRollData: () => ({ actor: { level: 5 } }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(maxHp, actor.system.attributes.hp.value - damage); }),
    update: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async () => []),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    flags, on,
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', ...position, width: 1, height: 1, disposition: -1 };
  const combatant = { id: 'c1', name: 'Vermlek', actor, token, isDefeated: false };
  const combat = {
    round: 3, turn: 0, turns: [combatant], scene: { grid: { size: 100, distance: 5 }, tokens }, combatants: [combatant],
    getFlag: () => undefined, setFlag: vi.fn(),
  };
  return { combat, combatant, actor };
}
