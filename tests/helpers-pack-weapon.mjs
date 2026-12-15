import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

/**
 * #2829: a REAL pf2e 8.7.2 pack weapon (equipment/<file>.json) turned into
 * the shape a live OWNED item has after data preparation:
 *  - `system.equipped` {carryType, handsHeld} (the pack has `equipped: null`),
 *  - `system.hp.brokenThreshold = floor(max / 2)` (pf2e prepareBaseData),
 *  - `isBroken` / `isDestroyed` getters as pf2e.mjs defines them
 *    (`max > 0 && value <= brokenThreshold`, `max > 0 && value === 0`),
 *  - `system.traits.otherTags` (an Array; `isShoddy` is `otherTags.includes("shoddy")`),
 *  - `update()` applying the dotted `system.*` keys to the item's own data.
 * `system.hp` is the pack's own 0/0 and `system.hardness` its own 0.
 */
export function packWeapon(file, { carryType = "held", handsHeld = 1, shoddy = false, material, name } = {}) {
  const { packsDir } = requirePf2eDataDir();
  const json = JSON.parse(readFileSync(join(packsDir, "equipment", `${file}.json`), "utf8"));
  const system = structuredClone(json.system);
  system.equipped = { carryType, handsHeld, invested: null };
  system.traits.otherTags = shoddy ? ["shoddy"] : [];
  if (material) system.material = { ...system.material, ...material };
  system.hp.brokenThreshold = Math.floor(system.hp.max / 2);
  const item = {
    name: name ?? json.name,
    type: json.type,
    system,
    get isShoddy() {
      return system.traits.otherTags.includes("shoddy");
    },
    get isBroken() {
      return system.hp.max > 0 && system.hp.value > 0 && system.hp.value <= system.hp.brokenThreshold;
    },
    get isDestroyed() {
      return system.hp.max > 0 && system.hp.value === 0;
    },
  };
  item.update = vi.fn(async (data) => {
    for (const [key, value] of Object.entries(data)) {
      const path = key.split(".").slice(1);
      let node = system;
      for (const part of path.slice(0, -1)) node = node[part];
      node[path.at(-1)] = value;
    }
    system.hp.brokenThreshold = Math.floor(system.hp.max / 2);
  });
  return item;
}

/** The real pack weapons the ticket names: pack file -> role. */
export const PACK_WEAPONS = Object.freeze({
  longsword: "longsword",
  dagger: "dagger",
  club: "club",
  whip: "whip",
  // The pack's own silver dagger (silver, grade high).
  silverDagger: "spiral-athame",
});
