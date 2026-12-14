import { vi } from "vitest";

// #2346: a scene double with Foundry's flag semantics: setFlag deep-merges (a merge cannot delete a key), and update
// understands the `flags.<scope>.<key>.-=<id>` deletion path the module uses. `regions` / `tokens` are Collections
// (iterate values, `contents`, `get`) like the live ones.
export const MID = "pf2e-dungeon-crawl";
export class FoundryCollection extends Map {
  constructor(docs = []) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  // the live EmbeddedCollection also has the array-style helpers
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  some(fn) { return this.contents.some(fn); }
  map(fn) { return this.contents.map(fn); }
}
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
export function deepMerge(a, b) {
  const out = { ...(isObj(a) ? a : {}) };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  return out;
}
export function makeScene({ flags = {}, regions = [], tokens = [], tiles = [], id = "sc1" } = {}) {
  const scene = {
    id, grid: { size: 100, distance: 5 }, flags: { [MID]: structuredClone(flags) },
    regions: new FoundryCollection(regions), tokens: new FoundryCollection(tokens), tiles: new FoundryCollection(tiles),
    getFlag: (m, k) => scene.flags[m]?.[k],
    setFlag: vi.fn(async (m, k, v) => { scene.flags[m] = { ...(scene.flags[m] ?? {}), [k]: isObj(v) ? deepMerge(scene.flags[m]?.[k], v) : v }; }),
    update: vi.fn(async (changes) => {
      for (const [path, value] of Object.entries(changes)) {
        const m = path.match(/^flags\.([^.]+)\.([^.]+)\.-=(.+)$/);
        if (m && value === null) {
          const rest = { ...(scene.flags[m[1]]?.[m[2]] ?? {}) };
          delete rest[m[3]];
          scene.flags[m[1]] = { ...scene.flags[m[1]], [m[2]]: rest };
        }
      }
    }),
    deleteEmbeddedDocuments: vi.fn(async (type, ids) => { if (type === "Region") for (const i of ids) scene.regions.delete(i); }),
  };
  return scene;
}
