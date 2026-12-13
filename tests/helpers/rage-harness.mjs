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

// #2260: Scent of Blood. The Beast Eidolon's real senses (the rage slice row) and the real persistent-damage condition item.
const eidolonRow = rageSlice.entries.find((x) => x.actor === 'Beast Eidolon');
export const eidolonSenses = () => clone(eidolonRow.senses);
const realCondition = JSON.parse(readFileSync(new URL('../fixtures/persistent-damage-condition.json', import.meta.url), 'utf8')).condition;
/** A persistent-damage condition item as the system creates it: the pack source plus `system.persistent { formula, damageType, dc }`. */
export const persistentCondition = (damageType = 'bleed') => ({ ...clone(realCondition), slug: 'persistent-damage', system: { ...clone(realCondition.system), persistent: { formula: '1d6', damageType, dc: 15 } } });
/** A Foundry Collection-like (`values()`, iterable, `size`): the live shape of `actor.conditions` and a Collection of senses. */
export const collectionOf = (list) => ({ values: () => list[Symbol.iterator](), [Symbol.iterator]: () => list[Symbol.iterator](), get size() { return list.length; } });

/**
 * The Beast Eidolon with its real Scent of Blood item and real senses. The hostile foe sits `foeFeet` away, edge to edge
 * (PF2e: adjacent tokens are 5 ft apart, so x = feet / 5 * 100 leaves feet / 5 - 1 empty squares between them).
 */
export function eidolonScene({ foeFeet = 25, foeConditions = [], ...rest } = {}) {
  const item = realRage('Beast Eidolon', 'Scent of Blood');
  const s = rageScene([item], rest);
  s.actor.name = 'Beast Eidolon';
  s.combatant.name = 'Beast Eidolon';
  s.actor.system.perception = { senses: eidolonSenses() };
  s.item = item;
  s.foe.token.x = (foeFeet / 5) * 100;
  s.foe.actor.conditions = foeConditions;
  return s;
}
/** Another creature on the scene (an ally, say), `feet` from the eidolon, edge to edge. */
export function addCreature(s, id, feet, conditions = [], extra = {}) {
  const actor = { id: `${id}Actor`, type: 'npc', name: id, conditions, system: { attributes: { hp: { value: 30, max: 30 } } } };
  const token = { id: `tk-${id}`, uuid: `Scene.s.Token.tk-${id}`, x: (feet / 5) * 100, y: 0, width: 1, height: 1, disposition: -1, elevation: 0 };
  const combatant = { id, name: id, actor, token, isDefeated: false, actorId: actor.id, ...extra };
  s.combat.combatants.push(combatant);
  s.combat.turns.push(combatant);
  s.combat.scene.tokens.push(token);
  return combatant;
}
