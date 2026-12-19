import { vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateGrabSaveTable } from "../../scripts/npc-grab-save.mjs";
import { targetHasTrait } from "../../scripts/npc-blood-drain-apply.mjs";

// #2792-#2795: shared fixtures for the follow-up executors. The entries come from the real shipped table; the deps are recording stubs.
export const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
export const entryNamed = (name) => TABLE.find((e) => e.ability === "lastStrikeFollowup" && e.name === name);
export const item = (name) => ({ id: "ab1", name, uuid: "Actor.npc.Item.ab1", system: {} });
export const user = (over = {}) => ({ id: "npc", name: "Attacker", actor: { id: "a", name: "Attacker", system: { attributes: { hp: { value: 20, max: 60, temp: 0 } } }, itemTypes: { effect: [] }, ...over } });

/** A victim in the live shape (`traits` Set) or the compendium shape (`system.traits.value` Array, no `traits`), or with no actor. */
export function victim(shape, traits = [], id = "pc") {
  if (shape === "null") return { id, name: "Hero", actor: null };
  const actor = shape === "live" ? { traits: new Set(traits), system: { traits: { value: [...traits] } } } : { system: { traits: { value: [...traits] } } };
  return { id, name: "Hero", actor };
}

/** Recording deps; every step can be overridden. */
export function deps(over = {}) {
  const log = [];
  const d = {
    log,
    rollDamage: vi.fn(async (formula, type) => { log.push(["roll", formula, type]); return { formula, type, total: 3 }; }),
    applyDamage: vi.fn(async (roll, target, o) => { log.push(["damage", roll.formula, roll.type, target.id, o?.multiplier]); return { dealt: roll.total }; }),
    targetHasTrait,
    createEffect: vi.fn(async (actor, source) => { log.push(["effect", source.name]); (actor.itemTypes.effect ??= []).push({ ...structuredClone(source) }); }),
    now: () => 1000,
    rollSaveFor: vi.fn(async () => ({ outcome: "failure" })),
    applyCondition: vi.fn(async (t, slug, value) => { log.push(["condition", t.id, slug, value]); return true; }),
    grantTempHp: vi.fn(async (amount) => { log.push(["temp", amount]); }),
    setImmunityUntil: vi.fn(async (t, seconds) => { log.push(["immune", t.id, seconds]); }),
    ...over,
  };
  return d;
}
