/**
 * #1394: a wisp's Go Dark reveal. Go Dark makes the wisp Invisible (pf2e: a
 * toggleable `go-dark` RollOption that grants an in-memory Invisible
 * condition); its text adds "if it uses its shock attack while invisible, the
 * arc of electricity lets any observer determine its location, making it Hidden
 * to all observers until it moves". This file is the Foundry-light half: the
 * reviewed table (data/npc-go-dark-reveal.json, schema in data/schema/) matched
 * to the creature's Go Dark text by descriptionHash, the trigger test, and the
 * reveal / clear transitions; dungeon-combat.mjs and module.mjs wire it to the
 * Strike seams and the clear hooks. Hidden is the native condition. A flag
 * records that the module added it (and where), so only that Hidden is ever
 * removed.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

export const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

export const GO_DARK_REVEAL_FLAG = "goDarkReveal";
/** How the shipped prose entry toggles Go Dark (data/npc-prose-abilities.json). */
export const GO_DARK_TOGGLE = Object.freeze({ kind: "rollOption", domain: "all", option: "go-dark" });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sluggify = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const itemsOf = (actor) => {
  const src = actor?.items;
  if (!src) return [];
  if (Array.isArray(src)) return src;
  if (Array.isArray(src.contents)) return src.contents;
  try {
    return Array.from(src);
  } catch {
    return [];
  }
};

const has = (actor, slug) => troopHasCondition(actor, slug);

// --- the reviewed table -------------------------------------------------------

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (typeof e.creature !== "string" || !e.creature) p.push("creature required");
  if (!/^[0-9a-f]{14}$/.test(String(e.goDarkHash))) p.push("goDarkHash must be 14 hex digits");
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(e.attackSlug))) p.push("attackSlug must be an item slug");
  return p;
}

/** Validates a raw table: `{ version, entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON
 * schema (Ajv is not available in the browser). */
export function validateGoDarkRevealTable(raw) {
  const out = { version: 1, entries: [], problems: [] };
  if (!isObj(raw) || !Array.isArray(raw.entries)) {
    out.problems.push("table must be an object with an entries array");
    return out;
  }
  out.version = raw.version ?? 1;
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.creature ? ` (${e.creature})` : ""}`;
    const bad = entryProblems(e);
    if (!bad.length && seen.has(e.goDarkHash)) bad.push("duplicate goDarkHash");
    if (bad.length) return out.problems.push(...bad.map((m) => `${where}: ${m}`));
    seen.add(e.goDarkHash);
    out.entries.push(e);
  });
  return out;
}

let TABLE_CACHE = null;

/** The cached reviewed table, or null before it is loaded. */
export const cachedGoDarkRevealTable = () => TABLE_CACHE;

/** Test hook: set (or clear with null) the cached table. */
export function setGoDarkRevealTable(table) {
  TABLE_CACHE = table;
}

/** Loads data/npc-go-dark-reveal.json (validated, cached on success). Never
 * rejects: a failure logs and yields an empty table, which disables the
 * feature. */
export async function loadGoDarkRevealTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-go-dark-reveal.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const table = validateGoDarkRevealTable(await res.json());
    for (const problem of table.problems) console.error(`${MODULE_ID} | #1394: skipping go-dark-reveal ${problem}`);
    TABLE_CACHE = table;
    return table;
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: go-dark reveal table unavailable:`, err?.message ?? err);
    return { version: 1, entries: [], problems: [] };
  }
}

// --- matching and the trigger -------------------------------------------------

/** The reviewed entry for `actor`: its action named "Go Dark" whose rendered
 * text hashes to an entry's `goDarkHash`. `{ entry, goDarkItem }` or null. */
export function goDarkRevealEntry(actor, table) {
  const entries = table?.entries;
  if (!actor || !Array.isArray(entries) || !entries.length) return null;
  for (const item of itemsOf(actor)) {
    if (item?.type !== "action" || item.name !== "Go Dark") continue;
    const hash = descriptionHash(item.system?.description?.value);
    const entry = entries.find((e) => e.goDarkHash === hash);
    if (entry) return { entry, goDarkItem: item };
  }
  return null;
}

/** Whether using `item` reveals the wisp: it is the entry's named attack, the
 * `go-dark` option is on and the actor carries the Invisible condition. Hit or
 * miss: the text says "if it uses". (pf2e's Go Dark can also be set to grant
 * Hidden instead of Invisible; then there is nothing to reveal.) */
export function revealsGoDark({ actor, item, entry } = {}) {
  if (!actor || !item || !entry?.attackSlug) return false;
  const slug = item.slug ?? sluggify(item.name);
  if (slug !== entry.attackSlug) return false;
  return rollOptionIsOn(actor, GO_DARK_TOGGLE) && has(actor, "invisible");
}

// --- transitions --------------------------------------------------------------

const cellOf = (token, grid) => ({ gx: Math.round(Number(token?.x) / grid), gy: Math.round(Number(token?.y) / grid), elevation: Number(token?.elevation) || 0 });

const readFlag = (actor) => {
  try {
    return actor?.getFlag?.(MODULE_ID, GO_DARK_REVEAL_FLAG) ?? actor?.flags?.[MODULE_ID]?.[GO_DARK_REVEAL_FLAG] ?? null;
  } catch {
    return null;
  }
};

/** Actor ids whose reveal is in flight: the Strike seam and the manual
 * attack-roll handler can both see one roll. */
const inFlight = new Set();

/**
 * The reveal: add the native Hidden condition and flag the cell and elevation.
 * Hidden from another source leaves everything alone (`alreadyHidden`, no
 * flag, so nothing is removed later); a live flag is `alreadyRevealed`. A
 * failed write is logged and nothing stays flagged. Never throws.
 * `deps`: `postChat(html)`. `grid` is the grid size in pixels (default: the
 * token's scene grid).
 */
export async function revealGoDark({ actor, token, grid } = {}, deps = {}) {
  if (!actor || !token) return { applied: false, reason: "missing" };
  const key = actor.id ?? actor.name;
  if (inFlight.has(key)) return { applied: false, reason: "alreadyRevealed" };
  inFlight.add(key);
  try {
    const size = grid ?? token.parent?.grid?.size ?? token.scene?.grid?.size ?? 100;
    if (has(actor, "hidden")) {
      if (readFlag(actor)) return { applied: false, reason: "alreadyRevealed" };
      return { applied: false, reason: "alreadyHidden" };
    }
    if (readFlag(actor)) {
      // The flag outlived its Hidden (removed by something else): drop it and reveal afresh.
      try {
        await clearFlag(actor, MODULE_ID, GO_DARK_REVEAL_FLAG);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1394: clearing a stale reveal flag failed:`, err?.message ?? err);
      }
    }
    try {
      await actor.increaseCondition("hidden");
    } catch (err) {
      console.error(`${MODULE_ID} | #1394: adding Hidden failed:`, err?.message ?? err);
      return { applied: false, reason: "conditionFailed" };
    }
    try {
      await actor.setFlag(MODULE_ID, GO_DARK_REVEAL_FLAG, { ...cellOf(token, size), tokenId: token.id ?? null });
    } catch (err) {
      console.error(`${MODULE_ID} | #1394: recording the Go Dark reveal failed; taking Hidden back out:`, err?.message ?? err);
      try {
        await actor.decreaseCondition("hidden", { forceRemove: true });
      } catch (err2) {
        console.error(`${MODULE_ID} | #1394: removing the unflagged Hidden failed:`, err2?.message ?? err2);
      }
      return { applied: false, reason: "flagFailed" };
    }
    try {
      await deps.postChat?.(`<p>${escapeHtml(actor.name)}'s electricity gives away its position.</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1394: the reveal announcement failed:`, err?.message ?? err);
    }
    return { applied: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: Go Dark reveal failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  } finally {
    inFlight.delete(key);
  }
}

/** Whether the token left the flagged grid cell or elevation. Cells, not
 * pixels: snap drift inside a cell is not a move. */
export function shouldClearReveal({ flag, token, grid } = {}) {
  if (!flag || !token || !(grid > 0)) return false;
  const now = cellOf(token, grid);
  return now.gx !== flag.gx || now.gy !== flag.gy || now.elevation !== (Number(flag.elevation) || 0);
}

/**
 * The clear: remove Hidden and the flag, only when the flag is set (a Hidden
 * the module did not add is never touched). A failed Hidden removal keeps the
 * flag so a later trigger retries. Returns whether the reveal was cleared.
 * Never throws.
 */
export async function clearGoDarkReveal({ actor } = {}) {
  try {
    if (!actor || !readFlag(actor)) return false;
    if (has(actor, "hidden")) {
      try {
        await actor.decreaseCondition("hidden", { forceRemove: true });
      } catch (err) {
        console.error(`${MODULE_ID} | #1394: removing the revealed Hidden failed:`, err?.message ?? err);
        return false;
      }
    }
    try {
      await clearFlag(actor, MODULE_ID, GO_DARK_REVEAL_FLAG);
    } catch (err) {
      console.error(`${MODULE_ID} | #1394: clearing the reveal flag failed:`, err?.message ?? err);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: Go Dark reveal clear failed:`, err?.message ?? err);
    return false;
  }
}
