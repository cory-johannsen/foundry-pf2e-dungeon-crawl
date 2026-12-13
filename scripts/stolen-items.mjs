/**
 * #1979: Claim Wealth (the Nalfeshnee). "Steals all unattended items glowing with its Light of Avarice into an
 * extradimensional space ... If the demon dies, is affected by a teleportation effect, or consumes an
 * extradimensional space, they vomit up all the items."
 *
 * The glow is a GM-set item flag until Light of Avarice itself is modelled (#2353):
 * `item.flags["pf2e-dungeon-crawl"].lightOfAvarice = { sourceTokenId, expiresAtWorldTime }`.
 * The "extradimensional space" is the `stolenItems` flag record on the demon's actor: the item data (a container
 * with its contents), where each came from and when. A leaf module: imports no combat code.
 */
import { gapSquares } from "./iwr-adjustments.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const STOLEN_ITEMS_FLAG = "stolenItems";
export const LIGHT_OF_AVARICE_FLAG = "lightOfAvarice";

/** A Foundry Collection (iterates values), an Array or a Set, as an array. */
const asArray = (c) => (c == null ? [] : Array.from(c));

/** A flag of this module off a document: the live `getFlag`, else the plain `flags` object (never throws). */
function readFlag(doc, key) {
  if (!doc) return undefined;
  try {
    if (typeof doc.getFlag === "function") {
      const v = doc.getFlag(MODULE_ID, key);
      if (v !== undefined) return v;
    }
  } catch {
    return undefined;
  }
  return doc.flags?.[MODULE_ID]?.[key];
}

/** True for an object flag set by `sourceTokenId` whose expiry is a number still ahead of `now` (world time). */
export function readLightOfAvarice(item, { sourceTokenId, now } = {}) {
  const flag = readFlag(item, LIGHT_OF_AVARICE_FLAG);
  if (flag === null || typeof flag !== "object" || Array.isArray(flag)) return false;
  if (!sourceTokenId || flag.sourceTokenId !== sourceTokenId) return false;
  const expires = flag.expiresAtWorldTime;
  if (typeof expires !== "number" || !Number.isFinite(expires) || typeof now !== "number" || !Number.isFinite(now)) return false;
  return expires > now;
}

const REACH_RE = /^reach-(\d+)$/;

/** The greatest `reach-N` trait (feet) on the actor's melee items, default 5. */
export function readReachFeet(actor) {
  const melee = actor?.itemTypes?.melee ?? asArray(actor?.items).filter((i) => i?.type === "melee");
  let best = 5;
  for (const item of asArray(melee)) {
    const traits = item?.system?.traits?.value ?? item?.traits;
    for (const t of asArray(traits)) {
      const m = REACH_RE.exec(String(t));
      if (m) best = Math.max(best, Number(m[1]));
    }
  }
  return best;
}

/** True for a prop token, not a pile of loot: a room feature or a web (flags on the actor or the token). */
function isPropToken(token) {
  for (const doc of [token, token?.actor]) {
    if (readFlag(doc, "roomFeatureKind") || readFlag(doc, "webFeature")) return true;
  }
  return false;
}

/** Every item inside `containerId`, nested containers too, as live items. */
function descendantsOf(items, containerId) {
  const out = [];
  const seen = new Set([containerId]);
  const queue = [containerId];
  while (queue.length) {
    const parent = queue.shift();
    for (const it of items) {
      if (it?.system?.containerId !== parent || seen.has(it.id)) continue;
      seen.add(it.id);
      out.push(it);
      queue.push(it.id);
    }
  }
  return out;
}

/**
 * The flagged, unattended items within `reachSquares` of `combatant`'s token: physical items on `loot`-type actors
 * on `combat.scene` (an item a creature holds or wears is on a creature's actor and is never scanned), skipping
 * room-feature and web props. A flagged container comes back once with its `contents` (nested too); a flagged item
 * inside a container that is not flagged comes back on its own. Entries: `{ lootActor, tokenId, item, contents }`.
 */
export function collectFlaggedItems(combat, combatant, { reachSquares = 1, now, gridSize, distanceSquares } = {}) {
  const origin = combatant?.token;
  const scene = combat?.scene;
  if (!origin || !scene) return [];
  const size = gridSize ?? scene.grid?.size ?? 100;
  // gapSquares already reads 1 for an adjacent 1x1 token (the per-axis difference of the top-left squares).
  const measure = distanceSquares ?? gapSquares;
  const sourceTokenId = origin.id;
  const found = [];
  for (const token of asArray(scene.tokens)) {
    const actor = token?.actor;
    if (actor?.type !== "loot" || token === origin || isPropToken(token)) continue;
    if (!(measure(origin, token, size) <= reachSquares + 1e-6)) continue;
    const items = asArray(actor.items).filter((i) => LOOTABLE_ITEM_TYPES.includes(i?.type));
    const flagged = items.filter((i) => readLightOfAvarice(i, { sourceTokenId, now }));
    const flaggedIds = new Set(flagged.map((i) => i.id));
    for (const item of flagged) {
      if (isUnderFlagged(items, item, flaggedIds)) continue;
      found.push({ lootActor: actor, tokenId: token.id, item, contents: descendantsOf(items, item.id) });
    }
  }
  return found;
}

/** True when some ancestor container of `item` is itself flagged (the ancestor carries it off). */
function isUnderFlagged(items, item, flaggedIds) {
  let parent = item?.system?.containerId;
  const seen = new Set();
  while (parent && !seen.has(parent)) {
    if (flaggedIds.has(parent)) return true;
    seen.add(parent);
    parent = items.find((i) => i?.id === parent)?.system?.containerId;
  }
  return false;
}

const toData = (doc) => (typeof doc?.toObject === "function" ? doc.toObject() : structuredClone(doc));
const readRecord = (actor) => {
  const v = readFlag(actor, STOLEN_ITEMS_FLAG);
  return Array.isArray(v) ? v : [];
};

/**
 * Moves each entry into `actor`'s `stolenItems` record (item data, contents, where it came from, when) and
 * deletes it, with its contents, from the loot actor. All-or-nothing per item: a failed record write deletes
 * nothing; a failed deletion takes the record back. One item failing never stops the next; never throws.
 * Returns the claimed and failed item names.
 */
export async function claimItems(actor, entries, { now } = {}) {
  const out = { claimed: [], failed: [] };
  if (!actor) return out;
  for (const entry of asArray(entries)) {
    if (!entry?.item || !entry.lootActor) continue;
    const name = entry.item.name ?? "an item";
    const before = readRecord(actor);
    try {
      const record = {
        item: toData(entry.item),
        contents: asArray(entry.contents).map(toData),
        from: { actorId: entry.lootActor.id ?? null, tokenId: entry.tokenId ?? null, name: entry.lootActor.name ?? null },
        claimedAt: now ?? null,
      };
      await actor.setFlag(MODULE_ID, STOLEN_ITEMS_FLAG, [...before, record]);
      try {
        await entry.lootActor.deleteEmbeddedDocuments("Item", [entry.item.id, ...asArray(entry.contents).map((c) => c.id)]);
      } catch (err) {
        console.error(`${MODULE_ID} | #1979: removing ${name} from ${record.from.name} failed:`, err?.message ?? err);
        try {
          await actor.setFlag(MODULE_ID, STOLEN_ITEMS_FLAG, before);
        } catch (err2) {
          console.error(`${MODULE_ID} | #1979: taking back the ${name} record failed:`, err2?.message ?? err2);
        }
        out.failed.push(name);
        continue;
      }
      out.claimed.push(name);
    } catch (err) {
      console.error(`${MODULE_ID} | #1979: claiming ${name} failed:`, err?.message ?? err);
      out.failed.push(name);
    }
  }
  return out;
}
