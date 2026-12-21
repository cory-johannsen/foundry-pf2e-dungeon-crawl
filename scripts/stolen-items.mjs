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
import { handsHeldOf } from "./firearm-state.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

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
/** #2354: the actor's stored record as an Array (a missing or non-array flag reads as empty). */
export const readStolenRecord = readRecord;

/**
 * #2355: true when an item carries the `extradimensional` trait. A live item's `traits` is a Set; a plain or stored
 * item has only the `system.traits.value` Array. Never throws.
 */
export function isExtradimensional(itemLike) {
  try {
    if (typeof itemLike?.traits?.has === "function" && itemLike.traits.has("extradimensional")) return true;
  } catch {
    // fall through to the Array
  }
  const list = itemLike?.system?.traits?.value;
  return Array.isArray(list) && list.includes("extradimensional");
}

/**
 * #2355: one per-actor lock for every writer of the `stolenItems` flag (a claim, a regurgitate, a vomit-all). A Foundry
 * `setFlag` applies its local data only after the server roundtrip, so a write that is issued but not yet resolved is
 * invisible to a re-read: without this, a claim and a regurgitate could each rewrite the record from a stale copy and lose
 * the other's change. A promise chain per actor: each section starts when the previous one settled. A section never rejects
 * (the chain survives a throw) and never takes the lock again, so it cannot deadlock.
 */
const recordLocks = new Map();
function withRecordLock(actor, section) {
  const key = actor?.uuid ?? actor?.id;
  if (!key) return section();
  const prev = recordLocks.get(key) ?? Promise.resolve();
  const run = prev.then(section);
  const tail = run.then(() => {}, () => {});
  recordLocks.set(key, tail);
  tail.then(() => {
    if (recordLocks.get(key) === tail) recordLocks.delete(key);
  });
  return run;
}

/**
 * Moves each entry into `actor`'s `stolenItems` record (item data, contents, where it came from, when) and
 * deletes it, with its contents, from the loot actor. All-or-nothing per item: a failed record write deletes
 * nothing; a failed deletion takes the record back. One item failing never stops the next; never throws.
 * Returns the claimed and failed item names, and (#2355) `extradimensional`: the names of the claimed items, or of items
 * inside a claimed container, that carry the `extradimensional` trait (in claim order, each once).
 */
export async function claimItems(actor, entries, { now } = {}) {
  const out = { claimed: [], failed: [], extradimensional: [] };
  if (!actor) return out;
  for (const entry of asArray(entries)) {
    if (!entry?.item || !entry.lootActor) continue;
    const name = entry.item.name ?? "an item";
    await withRecordLock(actor, async () => {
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
          return;
        }
        out.claimed.push(name);
        for (const it of [entry.item, ...asArray(entry.contents)]) if (isExtradimensional(it)) out.extradimensional.push(it.name ?? "an item");
      } catch (err) {
        console.error(`${MODULE_ID} | #1979: claiming ${name} failed:`, err?.message ?? err);
        out.failed.push(name);
      }
    });
  }
  return out;
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Creatures whose items are being released right now (a death and a teleport can land together): one drop only. */
const releasing = new Set();
/**
 * #2354: creatures with a regurgitate (`releaseSelected`) in flight, key -> promise that settles when it is done. Its own
 * guard, apart from `releasing`: a death or teleport landing mid-regurgitate must still vomit everything (RAW), so it
 * waits on this promise instead of being refused by it.
 */
const regurgitating = new Map();
const REASON_TEXT = { death: "dies", teleport: "is teleported", extradimensional: "consumes an extradimensional space" };

/**
 * #1979 / #2354: the loot actor "<name>'s vomit" holding `items` (stored item data, unchanged; owner default Owner as
 * the corpse loot actors of #172) and a token for it on `token`'s square (or `at`, `{ x, y }`). Throws on a failure,
 * after taking the actor made so far back; the caller decides what the record does. Returns `{ lootActor, placed }`.
 */
async function buildVomitToken(actor, token, items, at = null) {
  const scene = token?.parent;
  if (!scene) throw new Error("the creature's token is not on a scene");
  const name = actor.name ?? token.name ?? "The creature";
  let lootActor = null;
  try {
    [lootActor] = await Actor.createDocuments([
      await withActorFolder({ name: `${name}'s vomit`, type: "loot", items, ownership: { default: 3 }, prototypeToken: { actorLink: true } }),
    ]);
    const td = await lootActor.getTokenDocument({ x: at?.x ?? token.x, y: at?.y ?? token.y, elevation: Number(token.elevation) || 0 });
    const [placed] = await scene.createEmbeddedDocuments("Token", [td.toObject()]);
    return { lootActor, placed };
  } catch (err) {
    if (lootActor) await lootActor.delete?.().catch?.(() => {});
    throw err;
  }
}

/**
 * Vomits every stored item up: one `loot`-type actor "<name>'s vomit" holding the stored item data unchanged
 * (containers with their contents, owner default Owner as the corpse loot actors of #172) and a token for it on
 * `token`'s square (or `at`, `{ x, y }`, the destination of a teleport), then clears the record. With no record it
 * does nothing. A failed actor or token creation leaves the record intact (the actor made so far is removed) and
 * returns the error. One chat line and a GM whisper name the items (#2355: `triggeredBy` is the item whose claim set an
 * extradimensional release off, named in the whisper). Never throws.
 */
export async function releaseStolenItems(actor, token, { reason = "death", at = null, triggeredBy = null } = {}) {
  const none = { dropped: 0, tokenId: null };
  const key = token?.id ?? actor?.id;
  // A regurgitate in flight finishes first (it never rejects): what it released is out of the record by then, what it
  // failed to release is still in it, so reading the record afterwards vomits exactly what is left, nothing twice, nothing lost.
  if (key && regurgitating.has(key)) await regurgitating.get(key);
  if (!actor || !key || releasing.has(key)) return none;
  // The record section runs under the record lock, so a claim whose write is still in flight has landed before it is read.
  // Taken only after the regurgitate wait above (that regurgitate holds the lock itself), and a claim has released it by the
  // time runClaimWealth calls this, so it never waits on its own caller.
  releasing.add(key); // at once, not when the lock is won: a regurgitate or a second vomit-all arriving meanwhile is refused
  return withRecordLock(actor, async () => {
    try {
      const record = readRecord(actor);
      if (!record.length) return none;
      const items = record.flatMap((r) => [r.item, ...asArray(r.contents)]).filter(Boolean);
      const { placed } = await buildVomitToken(actor, token, items, at);
      const name = actor.name ?? token.name ?? "The creature";
      try {
        await clearFlag(actor, MODULE_ID, STOLEN_ITEMS_FLAG, []);
      } catch (err) {
        console.error(`${MODULE_ID} | #1979: clearing ${name}'s stolen-items record failed (the items are on the ground):`, err?.message ?? err);
      }
      await announceRelease(name, record, reason, triggeredBy);
      return { dropped: items.length, tokenId: placed?.id ?? null };
    } catch (err) {
      console.error(`${MODULE_ID} | #1979: vomiting up the stolen items failed:`, err?.message ?? err);
      return { ...none, error: String(err?.message ?? err) };
    } finally {
      releasing.delete(key);
    }
  });
}

// ---- #2354: regurgitate chosen items (the demon's Interact) ----

const HELD_TYPES = new Set(["weapon", "shield", "equipment"]);

/**
 * True when stored item data can be held in a hand: a shield (always held, one hand), a weapon or a piece of equipment
 * whose `system.usage.value` is a `held-...` value (a weapon with no usage is held). Armor, worn gear and treasure cannot.
 * The compendium shield has no `usage` and the live one derives `held-in-one-hand`, so a shield needs none.
 */
export function canHold(itemData) {
  const type = itemData?.type;
  if (type === "shield") return true;
  if (!HELD_TYPES.has(type)) return false;
  const usage = itemData?.system?.usage?.value;
  if (usage === undefined || usage === null) return type === "weapon";
  return String(usage).startsWith("held");
}

/** Hands a holdable item needs: 2 for `held-in-two-hands`, else 1 (as firearm-state's `handsOf`, but on stored data). */
export function handsNeeded(itemData) {
  return itemData?.system?.usage?.value === "held-in-two-hands" ? 2 : 1;
}

const HANDS = 2;
/** Hands the actor's held items already occupy (`system.equipped` carryType "held": firearm-state's `handsHeldOf`). */
const heldHands = (actor) => asArray(actor?.items).reduce((n, i) => n + handsHeldOf(i), 0);

/** Fresh copies of the entry (item first, then its contents): `held` hands held (1 or 2), or 0 for carried; the item's own containerId cleared. */
function handData(entry, held) {
  const item = structuredClone(entry.item);
  item.system = item.system ?? {};
  // The top-level item may have been taken out of a container that stayed behind: that id means nothing on the demon.
  item.system.containerId = null;
  if (held) {
    item.system.equipped = { ...(item.system.equipped ?? {}), carryType: "held", handsHeld: held };
  } else {
    item.system.equipped = { ...(item.system.equipped ?? {}), carryType: "carried", handsHeld: 0 };
  }
  return [item, ...asArray(entry.contents).map((c) => structuredClone(c))];
}

/**
 * The demon's Interact: releases the chosen entries of the `stolenItems` record, each `{ itemId, to: "hand" | "ground" }`
 * (`itemId` the stored item's `_id`). The rest stay in the record (the flag is rewritten, or unset when none remain).
 * Ground entries become one loot actor "<name>'s vomit" with a token on the demon's square, made before the record is
 * touched (a failed creation leaves it intact). Hand entries are created on the demon's actor with their ids kept (a
 * container keeps its contents' `containerId`s): a holdable item with enough free hands is held (`handsHeld` 1 or 2),
 * one without goes to the ground and is named in `fellToGround`; an item that cannot be held is added carried. A failed
 * hand creation leaves that entry in the record. A death or teleport (`releaseStolenItems`) during the call waits for it,
 * then vomits what the record holds then. Never throws; every list holds item names, `skipped` the unknown ids.
 * Returns `{ ground, hand, fellToGround, skipped, failed, tokenId, error? }`.
 */
export async function releaseSelected(actor, token, selections, { createOnActor } = {}) {
  const out = { ground: [], hand: [], fellToGround: [], skipped: [], failed: [], tokenId: null };
  const key = token?.id ?? actor?.id;
  if (!actor || !key) return out;
  // Refused while another regurgitate or a death / teleport vomit-all of this creature is running.
  if (releasing.has(key) || regurgitating.has(key)) return { ...out, error: "already releasing this creature's items" };
  const run = withRecordLock(actor, () => regurgitateChosen(actor, token, selections, createOnActor, out));
  regurgitating.set(key, run);
  try {
    return await run;
  } finally {
    regurgitating.delete(key);
  }
}

/** The body of `releaseSelected` (`out` the empty result). Never rejects. */
async function regurgitateChosen(actor, token, selections, createOnActor, out) {
  try {
    const record = readRecord(actor);
    const chosen = new Map();
    for (const sel of asArray(selections)) {
      const id = sel?.itemId;
      if (id === undefined || id === null || chosen.has(id)) continue;
      const entry = record.find((r) => r?.item?._id === id);
      if (!entry) {
        out.skipped.push(String(id));
        continue;
      }
      chosen.set(id, { entry, to: sel.to === "hand" ? "hand" : "ground" });
    }
    if (!chosen.size) return out;
    const create = createOnActor ?? ((a, data) => a.createEmbeddedDocuments("Item", data, { keepId: true }));
    let free = HANDS - heldHands(actor);
    const toGround = [];
    const toHand = [];
    for (const { entry, to } of chosen.values()) {
      const name = entry.item.name ?? "an item";
      if (to === "ground") toGround.push(entry);
      else if (!canHold(entry.item)) toHand.push({ entry, name, held: 0 });
      else if (handsNeeded(entry.item) <= free) {
        free -= handsNeeded(entry.item);
        toHand.push({ entry, name, held: handsNeeded(entry.item) });
      } else {
        out.fellToGround.push(name);
        toGround.push(entry);
      }
    }
    const released = new Set();
    if (toGround.length) {
      try {
        const items = toGround.flatMap((e) => [e.item, ...asArray(e.contents)]).filter(Boolean);
        const { placed } = await buildVomitToken(actor, token, items, null);
        out.tokenId = placed?.id ?? null;
        for (const e of toGround) {
          released.add(e.item._id);
          out.ground.push(e.item.name ?? "an item");
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #2354: regurgitating onto the ground failed:`, err?.message ?? err);
        return { ...out, fellToGround: [], error: String(err?.message ?? err) };
      }
    }
    for (const { entry, name, held } of toHand) {
      try {
        await create(actor, handData(entry, held));
        released.add(entry.item._id);
        out.hand.push(name);
      } catch (err) {
        console.error(`${MODULE_ID} | #2354: regurgitating ${name} into hand failed:`, err?.message ?? err);
        out.failed.push(name);
      }
    }
    if (released.size) {
      // #2355: re-read the record at the write. The record lock already keeps a claim out of this body, so this is a cheap
      // second guard (a writer outside the lock) and costs nothing; the lock, not this read, is what makes the write safe.
      const rest = readRecord(actor).filter((r) => !released.has(r?.item?._id));
      try {
        if (rest.length) await actor.setFlag(MODULE_ID, STOLEN_ITEMS_FLAG, rest);
        else await clearFlag(actor, MODULE_ID, STOLEN_ITEMS_FLAG, []);
      } catch (err) {
        console.error(`${MODULE_ID} | #2354: rewriting the stolen-items record failed (the items are out):`, err?.message ?? err);
        out.error = `the stolen-items record could not be rewritten: ${err?.message ?? err}`;
      }
    }
    return out;
  } catch (err) {
    console.error(`${MODULE_ID} | #2354: regurgitating failed:`, err?.message ?? err);
    return { ...out, error: String(err?.message ?? err) };
  }
}

async function announceRelease(name, record, reason, triggeredBy = null) {
  try {
    const names = record.map((r) => r.item?.name ?? "an item");
    await ChatMessage.create({ content: `<p><strong>${esc(name)}</strong> ${REASON_TEXT[reason] ?? "loses its hold"} and vomits up everything it stole: ${esc(names.join(", "))}.</p>` });
    const ids = globalThis.ChatMessage?.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [];
    const lines = record.map((r) => `${esc(r.item?.name ?? "an item")} (from ${esc(r.from?.name ?? "unknown")})`);
    await ChatMessage.create({ content: `<p>${esc(name)}'s Claim Wealth (${esc(reason)}${triggeredBy ? `, triggered by ${esc(triggeredBy)}` : ""}): ${lines.join(", ")}.</p>`, whisper: ids });
  } catch (err) {
    console.error(`${MODULE_ID} | #1979: announcing the vomited items failed:`, err?.message ?? err);
  }
}
