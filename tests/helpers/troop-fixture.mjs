// #2530: troop fixtures for the segment-geometry tests. The troop actor starts from the REAL
// Giant Ant Army pack data (pf2e 8.7.2) and gets the live prepared shape: traits.value an Array,
// hp.thresholds derived (pf2e.mjs ~37900), `otherSegments` an Array of the other segments' actors.
// A troop combatant is the live shape too (CombatantPF2e#tokens, pf2e.mjs ~27356): `[own token,
// ...every scene token whose flags.pf2e.troop.id matches]`, so the OWN token appears twice.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { resolvePf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

export const G = 100;
const { packsDir } = resolvePf2eDataDir();
export const antPack = JSON.parse(readFileSync(`${packsDir}/battlecry-bestiary/giant-ant-army.json`, "utf8"));

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** One NPC actor (a troop segment's own actor, or any plain NPC) with a recording save and applyDamage. */
export function makeActor(name, { troop = false, outcome = "failure", hp = 120, size = "med" } = {}) {
  const base = troop ? structuredClone(antPack) : { name, type: "npc", system: { traits: { value: ["humanoid"] }, attributes: { hp: { value: 30, max: 30 } } } };
  const sys = base.system;
  const rolls = [];
  const actor = {
    id: `a-${name}`, uuid: `Actor.${name}`, name, type: "npc", isOfType: (t) => t === "npc" || t === "creature",
    size,
    system: {
      ...sys,
      traits: { value: [...sys.traits.value], size: { value: size } }, // Array live
      attributes: { ...sys.attributes, hp: troop
        ? { value: hp, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] }
        : { value: 30, max: 30 } },
    },
    items: new Set(),
    otherSegments: null,
    rolls,
    applyDamage: vi.fn(async () => {}),
    saves: {
      reflex: { dc: { value: 20 }, roll: vi.fn(async () => (rolls.push("reflex"), { degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      fortitude: { dc: { value: 20 }, roll: vi.fn(async () => (rolls.push("fortitude"), { degreeOfSuccess: DEGREES.indexOf(outcome) })) },
      will: { dc: { value: 20 }, roll: vi.fn(async () => (rolls.push("will"), { degreeOfSuccess: DEGREES.indexOf(outcome) })) },
    },
    createEmbeddedDocuments: vi.fn(async () => []),
  };
  return actor;
}

export function makeToken(id, gx, gy, actor, { w = 1, h = 1, disposition = -1, troopId = null, flags = {} } = {}) {
  return {
    id, x: gx * G, y: gy * G, width: w, height: h, disposition, actor,
    flags: { pf2e: troopId ? { troop: { id: troopId, linked: false } } : {} },
    getFlag: (_m, k) => flags[k],
  };
}

/** A plain (non-troop) combatant: compendium-shaped token, `tokens` absent on the combatant object. */
export function plainCombatant(id, gx, gy, { disposition = 1, outcome = "failure", defeated = false, name = id } = {}) {
  const actor = makeActor(name, { outcome });
  const token = makeToken(`t-${id}`, gx, gy, actor, { disposition });
  return { id, name, isDefeated: defeated, actor, token, getFlag: () => undefined, flags: {} };
}

/**
 * A troop combatant with one 2x2 segment token per `cells` entry ([gx, gy] top-left; a segment is 2x2 squares:
 * 10 ft). `defeated`: the troop is dead. `own` picks which segment is the combatant's own token (default 0).
 * Returns { combatant, tokens, actors }; the scene must contain `tokens` (the module reads scene tokens too).
 */
export function troopCombatant(id, cells, { outcome = "failure", defeated = false, own = 0, disposition = -1, size = 2, hp = 120 } = {}) {
  const troopId = `troop-${id}`;
  const actors = cells.map((_c, i) => makeActor(`${id}-seg${i}`, { troop: true, outcome, hp, size: "med" }));
  actors.forEach((a, i) => { a.otherSegments = actors.filter((_x, j) => j !== i); });
  const tokens = cells.map(([gx, gy], i) => makeToken(`t-${id}-${i}`, gx, gy, actors[i], { w: size, h: size, disposition, troopId }));
  const flags = { pf2e: { troop: troopId } };
  const combatant = {
    id, name: "Giant Ant Army", isDefeated: defeated, flags,
    actor: actors[own], token: tokens[own],
    // CombatantPF2e#tokens: super.token first, then every troop token (the own token repeats)
    get tokens() { return [tokens[own], ...tokens]; },
    getFlag: vi.fn((_m, k) => (k === "marker" ? "marked" : undefined)),
  };
  return { combatant, tokens, actors, troopId };
}

export function makeCombat(combatants, sceneTokens = [], { walls = [] } = {}) {
  return {
    id: "c", round: 1, turn: 0, combatants, getFlag: () => undefined,
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: walls }, tokens: sceneTokens },
  };
}

export function stubGlobals() {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.game = { messages: { contents: [] }, time: { worldTime: 1000 }, i18n: { format: (k) => k }, user: { isGM: true }, modules: { get: () => ({ version: "0" }) } };
}
