/**
 * #3665: a landed Strike whose attack effect names a reviewed affliction exposes the target to it. The stat block's "plus filth fever" (eight
 * creatures, 11 Strikes) is `attackEffects.value: ["filth-fever"]` on the Strike and a passive `Filth Fever` item on the creature; the item's own
 * text carries the DC and the stage track. For each slug the attacker's item is found by slug or by name, and only an item whose description hashes
 * to a reviewed row of data/npc-afflictions.json (#3562: the row, or one of its pinned alternates) exposes: a changed text, or no item, stays the
 * GM's reminder. The exposure is `applyExposure` (afflictions.mjs), so immunity, the already-affected check, the marker and the initial save are its.
 *
 * When it fires (pf2e: the exposure comes from a Strike that deals damage): the two Strike sites in dungeon-combat.mjs call
 * `resolveStrikeExposureRider` BEFORE the damage is rolled, so a hit only queues the exposure; `finishOwnDamage` (npc-own-event.mjs), which runs
 * after the damage and the defeat step with the Hit Points the target lost (`t.damaged`, measured by applyTrackedDamage), calls
 * `settleStrikeExposure`. A hit whose damage was fully negated (resistance, immunity, a negating reaction, Shield Block) removed nothing and
 * exposes nobody; a miss never queues. A queue entry is keyed by attacker, target and the Strike's slug; the next rider call by the same attacker
 * clears any entry left by a hit that never reached its damage step.
 *
 * A leaf (#2388): imports afflictions.mjs and npc-prose-table.mjs only; it never imports dungeon-combat.mjs, dungeon-strike-riders.mjs or
 * npc-own-event.mjs (both of which import it). Nothing here throws: a failing step is a GM whisper and the Strike resolution continues.
 */
import { applyExposure, resolveAfflictionForItem, matchesSourceItem, loadAfflictionTableCached } from "./afflictions.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const HITS = new Set(["success", "criticalSuccess"]);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The Strike hits whose damage has not landed yet: `attackerId|targetId` -> { strikeSlug, found, ... }. */
export const pendingStrikeExposures = new Map();

const slugifyName = (name) =>
  String(name ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** `actor.items` as an Array: a live Collection iterates its values; a plain Array stays; anything else is empty. */
const itemsOf = (items) => (items && typeof items[Symbol.iterator] === "function" ? Array.from(items) : []);

/** The attacker's ability item for an attack-effect `slug`: the slug (`system.slug`, null on most Filth Fever items) or the item's own name. Never a melee Strike. */
function abilityItemFor(slug, items) {
  return items.find((i) => i?.type !== "melee" && (i?.system?.slug === slug || slugifyName(i?.name) === slug)) ?? null;
}

/**
 * The attack effects of `strike` whose attacker item is a reviewed affliction (a hash match of the item's own description against a row or one of
 * its pinned alternates; the name-only fallback is not a review). Pure. `[{ slug, item, def }]`, in the Strike's order.
 */
/** The attack effects of `strike` whose attacker item reads like an affliction (a Stage 1 line): no table needed, so a Strike with none never loads it. */
function afflictionCandidates(strike, actorItems) {
  const slugs = strike?.item?.system?.attackEffects?.value;
  if (!Array.isArray(slugs) || !slugs.length) return [];
  const items = itemsOf(actorItems);
  const out = [];
  for (const slug of slugs) {
    const item = abilityItemFor(slug, items);
    if (item && looksLikeAffliction(item.system?.description?.value)) out.push({ slug, item });
  }
  return out;
}

export function exposureSlugsFor(strike, actorItems, table, hashOf) {
  if (!table) return [];
  const found = [];
  for (const { slug, item } of afflictionCandidates(strike, actorItems)) {
    const html = item.system.description.value;
    const def = resolveAfflictionForItem(item.name, html, table, hashOf);
    if (def && matchesSourceItem(def, html, { hashOf }) && !found.some((f) => f.item === item)) found.push({ slug, item, def });
  }
  return found;
}

/** Whether `item` (a `{ name, system.description.value }`) is a reviewed affliction that `strike` delivers: the GM reminder is not posted for it. */
export function strikeExposureHandled(item, strike, table, hashOf) {
  return exposureSlugsFor(strike, [item], table, hashOf).length > 0;
}

/** Whether a rider item's description reads like an affliction (a Stage 1 line): the only text worth loading the table for. */
export const looksLikeAffliction = (html) => /\bStage\s*1\b/i.test(String(html ?? ""));

/** The shipped affliction table for the reminder filter; never rejects (an unreadable table handles nothing). */
export async function strikeExposureTable() {
  try {
    return await loadAfflictionTableCached(descriptionHash);
  } catch {
    return null;
  }
}

const keyOf = (attacker, target) => `${attacker?.id}|${target?.id}`;

function clearPendingOf(attacker) {
  for (const key of [...pendingStrikeExposures.keys()]) if (key.startsWith(`${attacker?.id}|`)) pendingStrikeExposures.delete(key);
}

/**
 * Called beside the other riders at both landed-Strike sites, before the damage. A miss clears any stale queue and returns `null`; a hit queues
 * the reviewed exposures for `settleStrikeExposure` and returns `{ exposed: [], queued: [slug] }` (`queued` empty when nothing is reviewed).
 * `deps = { afflictions, applyExposure? }`: `afflictions` is the afflictions deps (afflictionDeps) or a function of the combat returning them.
 */
export async function resolveStrikeExposureRider(combat, combatant, target, strike, outcome, deps = {}) {
  try {
    clearPendingOf(combatant);
    if (!HITS.has(outcome) || !combatant?.id || !target?.id) return null;
    if (!afflictionCandidates(strike, combatant.actor?.items).length) return { exposed: [], queued: [] }; // no affliction-like item: never loads the table
    const afflictions = typeof deps.afflictions === "function" ? await deps.afflictions(combat) : deps.afflictions;
    const found = exposureSlugsFor(strike, combatant.actor?.items, afflictions?.table, afflictions?.hashOf);
    if (!found.length) return { exposed: [], queued: [] };
    pendingStrikeExposures.set(keyOf(combatant, target), { combatant, target, strikeSlug: strike?.slug ?? null, found, afflictions, applyExposure: deps.applyExposure });
    return { exposed: [], queued: found.map((f) => f.slug) };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3665: queuing the Strike exposure failed:`, err?.message ?? err);
    return { exposed: [], queued: [] };
  }
}

/**
 * Called from `finishOwnDamage` after a tracked damage application with `t` ({ kind, attacker, target, limb, damaged }). Spends the queue entry for
 * that attacker, target and Strike (a different Strike, target or kind leaves it); exposes the target only when the damage removed Hit Points.
 * `{ exposed: [affliction names] }`, or `null` when nothing was queued or nothing was dealt. Never throws.
 */
export async function settleStrikeExposure(t) {
  try {
    if (t?.kind !== "strike" || !t.attacker?.id || !t.target?.id) return null;
    const key = keyOf(t.attacker, t.target);
    const pending = pendingStrikeExposures.get(key);
    if (!pending || (pending.strikeSlug ?? null) !== (t.limb ?? null)) return null;
    pendingStrikeExposures.delete(key);
    if (!(t.damaged > 0)) return null;
    const exposed = [];
    for (const { item } of pending.found) {
      try {
        await (pending.applyExposure ?? applyExposure)({ combatant: pending.combatant, item, target: pending.target, afflictions: pending.afflictions }, { affliction: item.name });
        exposed.push(item.name);
      } catch (err) {
        console.warn(`${MODULE_ID} | #3665: exposing ${pending.target?.name} to ${item.name} failed:`, err?.message ?? err);
        try {
          await pending.afflictions?.whisper?.(`<p>Could not expose ${esc(pending.target?.name)} to ${esc(item.name)} from ${esc(pending.combatant?.name)}'s Strike: apply the exposure by hand.</p>`);
        } catch { /* a whisper failure never blocks the Strike */ }
      }
    }
    return { exposed };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3665: settling the Strike exposure failed:`, err?.message ?? err);
    return null;
  }
}
