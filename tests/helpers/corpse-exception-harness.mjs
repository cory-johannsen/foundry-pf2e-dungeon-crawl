// #1685: shared scene and item harness for the corpse-exception tests (real compiled items from the 8.7.2 slice).
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { setCorpseTable } from '../../scripts/npc-corpse-table.mjs';

export const MODULE = 'pf2e-dungeon-crawl';
export const slice = JSON.parse(readFileSync(new URL('../fixtures/npc-corpse-exceptions-slice.json', import.meta.url), 'utf8'));
export const table = JSON.parse(readFileSync(new URL('../../data/npc-corpse-abilities.json', import.meta.url), 'utf8')).entries;
export const ORGAN_UUID = 'Compendium.pf2e.bestiary-effects.Item.Qa0HP5uCuqh4vxBh';

export function realItem(actorName, id = 'ab1') {
  const entry = slice.entries.find((e) => e.actors.includes(actorName));
  if (!entry) throw new Error(`slice has no ${actorName}`);
  const item = structuredClone(entry.item);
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
export const rec = (diedAtWorldTime, extra = {}) => ({ diedAtWorldTime, x: 0, y: 0, name: 'Goblin Warrior', size: 'med', traits: ['goblin', 'humanoid'], consumedBy: [], ...extra });

export function installGlobals(docs = {}) {
  const state = { worldTime: 10_000 };
  setCorpseTable(table);
  globalThis.game = { get time() { return { worldTime: state.worldTime }; }, users: { activeGM: { isSelf: true } } };
  globalThis.CONFIG = { PF2E: { effectTraits: {} } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s, mergeObject: (a, b) => ({ ...a, ...b, flags: { ...a.flags, ...b.flags }, system: { ...a.system, ...b.system } }) } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.Roll = class {
    constructor(formula, data) { this.formula = formula; this.data = data; globalThis.Roll.last = this; }
    async evaluate() { this.total = 7; return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  return state;
}

export const organEffectDoc = {
  slug: 'effect-consume-organ', name: 'Effect: Consume Organ',
  system: { rules: [{ key: 'TempHP', value: 15 }, { key: 'FlatModifier', selector: ['attack-roll', 'damage'], type: 'status', value: 1 }], duration: { unit: 'minutes', value: 10, expiry: 'turn-start' } },
  toObject() { return { _id: 'x', name: this.name, type: 'effect', slug: this.slug, system: { rules: this.system.rules, duration: this.system.duration } }; },
};

export function scene(items, { hp = 10, maxHp = 30, temp = 0, tokens = [], effects = [], position = { x: 0, y: 0 }, name = 'Eater' } = {}) {
  const actor = {
    type: 'npc', name, uuid: 'Actor.npc', level: 5,
    items, itemTypes: { action: items, effect: effects, melee: [] }, conditions: [],
    system: { attributes: { hp: { value: hp, max: maxHp, temp } } },
    getRollData: () => ({ actor: { level: 5 } }),
    applyDamage: vi.fn(async ({ damage }) => { actor.system.attributes.hp.value = Math.min(maxHp, actor.system.attributes.hp.value - damage); }),
    update: vi.fn(async (patch) => { if ('system.attributes.hp.temp' in patch) actor.system.attributes.hp.temp = patch['system.attributes.hp.temp']; }),
    createEmbeddedDocuments: vi.fn(async function (_type, sources = []) { const docs = sources.map((s, i) => ({ ...s, id: `fx${i}` })); this?.itemTypes?.effect?.push?.(...docs); return docs; }), // live shape: the created documents (#3445)
    deleteEmbeddedDocuments: vi.fn(async () => []),
  };
  const token = { id: 'tk', uuid: 'Scene.s.Token.tk', ...position, width: 1, height: 1, disposition: -1 };
  const combatant = { id: 'c1', name, actor, token, isDefeated: false };
  const combat = {
    round: 3, turn: 0, turns: [combatant], scene: { grid: { size: 100, distance: 5 }, tokens }, combatants: [combatant],
    getFlag: () => undefined, setFlag: vi.fn(),
  };
  return { combat, combatant, actor };
}
