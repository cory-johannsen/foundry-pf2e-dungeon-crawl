// #1668: scene and item harness for the rage tests (real items from the pf2e slice, the shipped table).
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { scene as baseScene, installGlobals as baseInstall, cleanup as baseCleanup, rechargeAt, MODULE } from './timed-self-state-harness.mjs';
import { setRageTable, validateRageTable } from '../../scripts/npc-rage.mjs';

export { rechargeAt, MODULE };
export const rageSlice = JSON.parse(readFileSync(new URL('../fixtures/npc-rage-slice.json', import.meta.url), 'utf8'));
export const rageTable = validateRageTable(JSON.parse(readFileSync(new URL('../../data/npc-rage-abilities.json', import.meta.url), 'utf8'))).entries;
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The creature's real action item (an actor item). */
export function realRage(actorName, abilityName, id = 'rage1') {
  const row = rageSlice.entries.find((x) => x.actor === actorName && x.name === abilityName);
  if (!row) throw new Error(`slice has no ${actorName}: ${abilityName}`);
  return { ...clone(row.item), id, slug: null, uuid: `Actor.npc.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}) };
}

export function installRage() {
  const state = baseInstall();
  setRageTable(rageTable);
  state.chat = [];
  globalThis.ChatMessage = { create: vi.fn(async (m) => { state.chat.push(m); }) };
  return state;
}

export function cleanupRage() {
  setRageTable(null);
  baseCleanup();
}

/**
 * An NPC combatant carrying `items` plus a hostile one (so enemies are perceivable). The actor gets a temp HP
 * value, conditions and a writable `update`. `foe(false)` makes the hostile one defeated (nothing to perceive).
 */
export function rageScene(items, { temp = 0, level = 5, con = 2, ...rest } = {}) {
  const s = baseScene(items, rest);
  const { actor, combat, combatant } = s;
  actor.level = level;
  actor.system.attributes.hp.temp = temp;
  actor.system.abilities.con.mod = con;
  actor.conditions = [];
  actor.getCondition = (slug) => actor.conditions.find((c) => c.slug === slug) ?? null;
  actor.increaseCondition = vi.fn(async (slug) => { if (!actor.getCondition(slug)) actor.conditions.push({ slug }); });
  actor.update = vi.fn(async (d) => {
    if ('system.attributes.hp.temp' in d) actor.system.attributes.hp.temp = d['system.attributes.hp.temp'];
    if ('system.attributes.hp.value' in d) actor.system.attributes.hp.value = d['system.attributes.hp.value'];
  });
  const foeActor = { id: 'foeActor', type: 'character', name: 'Hero', conditions: [], system: { attributes: { hp: { value: 30, max: 30 } } } };
  const foeToken = { id: 'tk2', uuid: 'Scene.s.Token.tk2', x: 300, y: 0, width: 1, height: 1, disposition: 1, elevation: 0 };
  const foe = { id: 'c2', name: 'Hero', actor: foeActor, token: foeToken, isDefeated: false, actorId: 'foeActor' };
  combat.combatants.push(foe);
  combat.turns.push(foe);
  combat.scene.tokens.push(foeToken);
  return { ...s, foe };
}
