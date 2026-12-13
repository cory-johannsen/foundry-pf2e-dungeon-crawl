// #2285: real pf2e 8.7.2 data for Smoke Curtain and Alchemical Shot (tests/fixtures/smoke-curtain-alchemical-shot-real.json,
// copied from the packs) and the bomb / black powder items built from it in BOTH shapes the code meets: the compendium
// (source) shape, and the live prepared-item shape (`traits` a Set, `quantity` / `carryType` / `isHeld` getters, update
// and delete that change the item). pf2e 8.7.2: ItemPF2e `get traits()` is `new Set(system.traits.value)`, PhysicalItemPF2e
// has `get quantity()`, `get carryType()`, `get isHeld()`; `system.traits.value` stays an Array on the prepared item too.
import { readFileSync } from "node:fs";
import { vi } from "vitest";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/smoke-curtain-alchemical-shot-real.json", import.meta.url), "utf8"));

const sluggify = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
let seq = 0;

/** A feat item as an actor lists it (`kind`: "smokeCurtain" | "alchemicalShot"). */
export function featItem(kind) {
  const src = REAL[kind];
  return { id: `feat-${sluggify(src.name)}`, slug: sluggify(src.name), name: src.name, type: src.type, system: structuredClone(src.system) };
}

/** The bomb in the compendium shape: the plain source object (no getters, `system.traits.value` an Array). */
export function sourceBomb(grade = "lesser", { quantity = 1, carryType = "held", handsHeld = 1 } = {}) {
  const src = grade === "acid" ? REAL.acidFlask : REAL.bombs[grade];
  const system = { ...structuredClone(src.system), quantity, equipped: { carryType, handsHeld } };
  return { id: `bomb${++seq}`, name: src.name, slug: sluggify(src.name), type: src.type, system };
}

/** The same bomb in the live prepared shape: `traits` a Set, `quantity` / `carryType` / `isHeld` getters, update / delete. */
export function liveBomb(grade = "lesser", opts = {}) {
  const bomb = sourceBomb(grade, opts);
  Object.defineProperties(bomb, {
    traits: { get() { return new Set(this.system.traits.value); } },
    quantity: { get() { return Number(this.system.quantity ?? 1); } },
    carryType: { get() { return this.system.equipped.carryType; } },
    isHeld: { get() { return this.system.equipped.carryType === "held"; } },
  });
  bomb.update = vi.fn(async (changes) => {
    for (const [key, value] of Object.entries(changes)) if (key === "system.quantity") bomb.system.quantity = value;
  });
  bomb.delete = vi.fn(async () => { bomb.system.quantity = 0; bomb.deleted = true; });
  return bomb;
}

/** A black powder dose stack (real item data; `slug` the sluggified name as pf2e derives it). */
export function powder(quantity = 1, { live = true } = {}) {
  const src = REAL.blackPowderDose;
  const item = { id: `dose${++seq}`, name: src.name, slug: sluggify(src.name), type: "consumable", system: { ...structuredClone(src.system), quantity } };
  if (live) {
    Object.defineProperty(item, "quantity", { get() { return Number(this.system.quantity); } });
    item.update = vi.fn(async (changes) => { if ("system.quantity" in changes) item.system.quantity = changes["system.quantity"]; });
    item.delete = vi.fn(async () => { item.system.quantity = 0; });
  }
  return item;
}
