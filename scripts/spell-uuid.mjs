/**
 * #2268: a spell's compendium uuid BY ID. Foundry resolves `Compendium.pf2e.spells-srd.Item.<id>` by document id only (#2088), so a name-style uuid
 * (`...Item.Charm`) resolves only through the module's slow slug-index fallback. This leaf holds a name-to-id map built once at `ready` from the
 * `pf2e.spells-srd` index, and `spellUuidFor(nameOrSlug)` reads it: case-, hyphen- and space-insensitive, null for an unknown name, before the map is
 * built, or for a name that two different ids share (never guessed at). A leaf: imports nothing, and no `game` read happens at module load; the one
 * `game` read is `loadSpellUuidMap`'s caller handing over the pack's `getIndex`.
 */
export const SPELL_UUID_PREFIX = "Compendium.pf2e.spells-srd.Item.";
/** A whole-string id-based spells-srd uuid (the id is 16 characters). */
export const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const ID_RE = /^[A-Za-z0-9]{16}$/;
const AMBIGUOUS = Symbol("ambiguous");

/** normalised name or slug -> id (or AMBIGUOUS) */
let MAP = new Map();

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function add(key, id) {
  if (!key) return;
  const had = MAP.get(key);
  MAP.set(key, had === undefined || had === id ? id : AMBIGUOUS);
}

/** Builds the map from index rows (`{ _id, name, system?: { slug } }`; an Array or a Foundry index Collection: anything iterable of rows). A row with no 16-character id is skipped. */
export function buildSpellUuidMap(indexEntries) {
  const next = new Map();
  const previous = MAP;
  MAP = next;
  try {
    for (const row of Array.from(indexEntries ?? [])) {
      const id = row?._id;
      if (typeof id !== "string" || !ID_RE.test(id)) continue;
      add(norm(row.name), id);
      add(norm(row.system?.slug), id);
    }
  } catch (err) {
    MAP = previous;
    console.warn("pf2e-dungeon-crawl | #2268: building the spell uuid map failed:", err?.message ?? err);
  }
}

/** Forgets the map (tests). */
export function resetSpellUuidMap() {
  MAP = new Map();
}

/** The id-based uuid of the spell named (or slugged) `nameOrSlug`, or null. */
export function spellUuidFor(nameOrSlug) {
  const id = MAP.get(norm(nameOrSlug));
  return typeof id === "string" ? `${SPELL_UUID_PREFIX}${id}` : null;
}

/** Reads the pack's index once (`getIndex({ fields: ["system.slug"] })`) and builds the map. Never throws. */
export async function loadSpellUuidMap({ getIndex } = {}) {
  try {
    if (typeof getIndex !== "function") return;
    buildSpellUuidMap(await getIndex({ fields: ["system.slug"] }));
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #2268: reading the spell index failed:", err?.message ?? err);
  }
}
