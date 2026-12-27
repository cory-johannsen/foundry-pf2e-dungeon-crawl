// #2311: the REAL pf2e 8.7.2 hazard actors the hazard-reaction entries pin, read from the installed pack, in the
// pack shape (items: an array) and in the live shape (items: a Foundry Collection, which iterates its values).
import { readFileSync } from "node:fs";

export const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;

export const HAZARD_FILES = {
  "steam-jet-5-6": "pfs-season-1-bestiary/1-24/steaming-fields-5-6",
  "steam-jet-7-8": "pfs-season-1-bestiary/1-24/steaming-fields-7-8",
  "topple-apple-turnover": "pfs-season-6-bestiary/6-03/apple-turnover",
  "topple-viper-urn": "troubles-in-otari-bestiary/viper-urn",
  "topple-toppling-shelves": "gatewalkers-bestiary/book-2-they-watched-the-stars/toppling-shelves",
  "spew-toxins": "crown-of-the-kobold-king-bestiary/toxic-furnace",
  "toss-by-the-horns": "myth-speaker-bestiary/book-3-titanbane/by-the-horns",
  "dance-of-death": "hazards/dance-of-death", // #3450
  "malevolent-mannequins": "hazards/malevolent-mannequins", // #3451
  "telekinetic-swarm-trap": "hazards/telekinetic-swarm-trap", // #3581
  "blood-drain": "shades-of-blood-bestiary/book-3-to-blot-out-the-sun/blood-drain", // #2749: a level 6 complex trap outside the hazards pack
  "aethusas-prison": "revenge-of-the-runelords-bestiary/book-2-crypt-of-runes/aethusas-prison", // #3452: outside the hazards pack
};

export const packHazard = (key) => JSON.parse(readFileSync(`${PACKS}/${HAZARD_FILES[key]}.json`, "utf8"));

/** Foundry's Collection: a Map whose iterator yields the values (not [id, value] pairs). */
export class FakeCollection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
  get contents() {
    return Array.from(this.values());
  }
  find(fn) {
    return this.contents.find(fn);
  }
  filter(fn) {
    return this.contents.filter(fn);
  }
}

/** A live-shaped hazard actor: type "hazard", items a Collection of embedded items, flags behind getFlag/setFlag. */
export function liveHazard(key, { flags = {}, extra = {} } = {}) {
  const pack = packHazard(key);
  const items = new FakeCollection();
  for (const i of pack.items) items.set(i._id, { id: i._id, ...i, parent: null });
  const store = { ...flags };
  const actor = {
    id: `act-${key}`,
    name: pack.name,
    type: "hazard",
    system: { ...pack.system, actions: [] },
    items,
    isOfType: (t) => t === "hazard",
    getFlag: (_m, k) => store[k],
    setFlag: async (_m, k, v) => {
      store[k] = v;
    },
    unsetFlag: async (_m, k) => {
      delete store[k];
    },
    flags: store,
    ...extra,
  };
  return actor;
}
