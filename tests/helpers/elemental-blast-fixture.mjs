// #2494: shared fixtures for the Elemental Blast tests.
//
// Shapes. "verified live" = read from the live world (read-only) on 2026-12-18; "unverified live" = taken from the
// installed pf2e 8.7.2 `class ElementalBlast` source only (the live world had no kineticist with a READY blast config).
//  - verified live (ops-verifier, v0.134.289, level-5 air kineticist, aura up): ready config for air: dieFaces 6, range `{ increment: null, max: 60, label: "Range 60 ft." }`, damageTypes `[{ value, label, icon, selected }]` (electricity, slashing), actionCost 1, `damage({ getFormula: true, actionCost: 2 })` includes the +Con status bonus, a damage type not in the config THROWS; both read by the ops-verifier, not re-read by me.
//  - verified live (me): `game.pf2e.ElementalBlast` is a function; a NOT-ready config has `damageTypes` as objects
//    `{ value, label, icon, selected }`, `range` as `{ increment, max, label }`, `actionCost` 1, `ready: false`.
//  - unverified live: a d8 config and the other elements, `attack()` itself (the roll, null beyond range.max, the `user.targets.first()` read),
//    `Token#setTarget` and the restore, dialog suppression, the attack's return value, the message outcome read.
//  - the compendium/schema shape: `damageTypes` an Array of strings and `range` an integer (the flag's schema).
import { vi } from "vitest";

export const slugItem = (slug, type = "feat", extra = {}) => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } }, ...extra });

/** A live-shaped Collection of items. */
export function collectionOf(list) {
  const m = new Map(list.map((i) => [i.id ?? i.slug, i]));
  return { get: (id) => m.get(id) ?? null, find: (f) => list.find(f), filter: (f) => list.filter(f), some: (f) => list.some(f), map: (f) => list.map(f), contents: list, [Symbol.iterator]: () => list[Symbol.iterator]() };
}

/** The Elemental Blast action item; traits are the real pack item's (attack, impulse, kineticist, primal). */
export const blastItem = (traits = ["attack", "impulse", "kineticist", "primal"]) => ({
  id: "eb1", type: "action", slug: "elemental-blast", name: "Elemental Blast",
  system: { slug: "elemental-blast", traits: { value: traits } },
  flags: { pf2e: { rulesSelections: { actionCost: null } } },
});

export function kineticist({ aura = true, type = "character", elements = ["fire"], live = false, level = 5 } = {}) {
  const feats = [...["kinetic-gate", "kinetic-aura", ...elements.map((e) => `${e}-gate`)].map((s) => slugItem(s))];
  const effects = aura ? [slugItem("effect-kinetic-aura", "effect")] : [];
  const actions = [blastItem()];
  const all = [...feats, ...effects, ...actions];
  return {
    id: "k", uuid: "Actor.k", type, level,
    items: live ? collectionOf(all) : all,
    itemTypes: { feat: feats, action: actions, effect: effects },
    flags: { pf2e: { kineticist: { elements } } },
    rollOptions: { all: { "kinetic-gate:initial:single-gate": elements.length === 1, ...(aura ? { "self:effect:kinetic-aura": true } : {}) } },
    combat: { round: 2 },
    getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}),
    getActiveTokens: () => [{}],
    system: { actions: [] },
  };
}

/** One blast config in the LIVE shape (damageTypes as objects, range as `{ increment, max, label }`). */
export const liveConfig = (over = {}) => ({
  element: "fire", label: "Fire", img: "x.webp", ready: true, dieFaces: 6, actionCost: 1,
  range: { increment: null, max: 60, label: "Max 60 feet" },
  damageTypes: [{ value: "fire", label: "Fire", icon: "", selected: true }],
  ...over,
});
/** The schema/compendium shape: damageTypes strings, range an integer. */
export const schemaConfig = (over = {}) => ({ element: "air", label: "Air", img: "x.webp", ready: true, dieFaces: 6, actionCost: 1, range: 60, damageTypes: ["electricity", "slashing"], ...over });
/** The ready AIR config exactly as the ops-verifier read it live (keys beyond these are not read by the module). */
export const liveAirConfig = (over = {}) => ({
  ready: true, element: "air", label: "Air", img: "x.webp", dieFaces: 6, actionCost: 1, maps: { melee: { map0: "", map1: "", map2: "" }, ranged: { map0: "", map1: "", map2: "" } },
  range: { increment: null, max: 60, label: "Range 60 ft." },
  damageTypes: [{ value: "electricity", label: "Electricity", icon: "bolt", selected: true }, { value: "slashing", label: "Slashing", icon: "axe", selected: false }], ...over,
});
export const dts = (...values) => values.map((value, i) => ({ value, label: value, icon: "", selected: i === 0 }));

/** An opponent entry as dungeon-combat builds it (featTargetOpponents). */
export const foe = (over = {}) => ({
  id: "foe", name: "Foe", hasLineOfSight: true, distanceSquares: 6, distanceFeet: 30,
  actor: { attributes: { weaknesses: [], resistances: [], immunities: [] } }, ...over,
});
export const liveIwr = (type, value) => ({ type, value, exceptions: [], definition: null, source: null, applyOnce: false });
export const turn = (actionsRemaining = 3) => ({ actionsRemaining, mapIncrement: 0, flourishUsed: false, stanceUsed: false, finisherUsed: false });

/** `makeBlast` returning a fake with the given configs (the system class's surface the module touches). */
export const fakeFactory = (configs, extra = {}) => vi.fn((actor) => ({ actor, item: blastItem(), configs, attack: vi.fn(), damage: vi.fn(), ...extra }));
