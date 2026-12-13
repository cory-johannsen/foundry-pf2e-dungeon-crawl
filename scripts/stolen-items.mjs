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
import { withActorFolder } from "./module-actor-folder.mjs";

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

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Creatures whose items are being released right now (a death and a teleport can land together): one drop only. */
const releasing = new Set();
const REASON_TEXT = { death: "dies", teleport: "is teleported" };

/**
 * Vomits every stored item up: one `loot`-type actor "<name>'s vomit" holding the stored item data unchanged
 * (containers with their contents, owner default Owner as the corpse loot actors of #172) and a token for it on
 * `token`'s square (or `at`, `{ x, y }`, the destination of a teleport), then clears the record. With no record it
 * does nothing. A failed actor or token creation leaves the record intact (the actor made so far is removed) and
 * returns the error. One chat line and a GM whisper name the items. Never throws.
 */
export async function releaseStolenItems(actor, token, { reason = "death", at = null } = {}) {
  const none = { dropped: 0, tokenId: null };
  const key = token?.id ?? actor?.id;
  if (!actor || !key || releasing.has(key)) return none;
  let lootActor = null;
  try {
    const record = readRecord(actor);
    if (!record.length) return none;
    releasing.add(key);
    const scene = token?.parent;
    if (!scene) throw new Error("the creature's token is not on a scene");
    const name = actor.name ?? token.name ?? "The creature";
    const items = record.flatMap((r) => [r.item, ...asArray(r.contents)]).filter(Boolean);
    [lootActor] = await Actor.createDocuments([
      await withActorFolder({ name: `${name}'s vomit`, type: "loot", items, ownership: { default: 3 }, prototypeToken: { actorLink: true } }),
    ]);
    const td = await lootActor.getTokenDocument({ x: at?.x ?? token.x, y: at?.y ?? token.y, elevation: Number(token.elevation) || 0 });
    const [placed] = await scene.createEmbeddedDocuments("Token", [td.toObject()]);
    try {
      await actor.unsetFlag(MODULE_ID, STOLEN_ITEMS_FLAG);
    } catch (err) {
      console.error(`${MODULE_ID} | #1979: clearing ${name}'s stolen-items record failed (the items are on the ground):`, err?.message ?? err);
    }
    await announceRelease(name, record, reason);
    return { dropped: items.length, tokenId: placed?.id ?? null };
  } catch (err) {
    console.error(`${MODULE_ID} | #1979: vomiting up the stolen items failed:`, err?.message ?? err);
    if (lootActor) await lootActor.delete?.().catch?.(() => {});
    return { ...none, error: String(err?.message ?? err) };
  } finally {
    releasing.delete(key);
  }
}

async function announceRelease(name, record, reason) {
  try {
    const names = record.map((r) => r.item?.name ?? "an item");
    await ChatMessage.create({ content: `<p><strong>${esc(name)}</strong> ${REASON_TEXT[reason] ?? "loses its hold"} and vomits up everything it stole: ${esc(names.join(", "))}.</p>` });
    const ids = globalThis.ChatMessage?.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [];
    const lines = record.map((r) => `${esc(r.item?.name ?? "an item")} (from ${esc(r.from?.name ?? "unknown")})`);
    await ChatMessage.create({ content: `<p>${esc(name)}'s Claim Wealth (${esc(reason)}): ${lines.join(", ")}.</p>`, whisper: ids });
  } catch (err) {
    console.error(`${MODULE_ID} | #1979: announcing the vomited items failed:`, err?.message ?? err);
  }
}
