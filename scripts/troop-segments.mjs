/**
 * #2231: troop segments, from the pf2e system's own thresholds.
 *
 * Rules as written (the Troop Defenses glossary entry, pf2e 8.7.2, lang
 * `PF2E.NPC.Abilities.Glossary.TroopDefenses`): a troop has two Hit Point
 * thresholds in its HP entry (typically 2/3 and 1/3 of its maximum) and loses
 * a segment as it crosses each; the threshold it crossed becomes its new
 * maximum Hit Points; at 0 Hit Points it disperses; troops are typically
 * immune to non-damaging effects that target a single creature (Charm,
 * Demoralize).
 *
 * The installed pf2e already derives `system.attributes.hp.thresholds` for an
 * NPC with the `troop` trait (pf2e.mjs ~37900) and counts segments with
 * `thresholds.findLast((t) => t.hp >= hp)` (~33924); this module deliberately counts "drops below" (strictly, #2735, owner decision RAW), so
 * it differs from the system's display by 1 HP at an exact threshold. It reads the system's
 * data; it parses the stat block text only as a pinned fallback.
 *
 * This file is the Foundry-free half (pure rules + hook handlers that take
 * their Foundry dependencies as arguments); module.mjs registers the hooks.
 */

import { descriptionHash } from "./npc-prose-table.mjs";
import { createLinkedEffect, hasLinkedEffect, linkedIdentityOf } from "./linked-effect-create.mjs"; // #3272

export const MODULE_ID = "pf2e-dungeon-crawl";

/** Actor flag: a Number, the threshold HP the troop last dropped to (its new maximum). */
export const TROOP_HP_CAP_FLAG = "troopHpCap";

/**
 * `descriptionHash` of the Troop Defenses item texts the fallback parse was
 * reviewed against (#1888 pinning). Only the Giant Ant Army's text
 * ("HP 120 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)").
 */
export const TROOP_DEFENSES_HASHES = new Set(["0b86c51adabafa"]);

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const traitsOf = (actor) => Array.from(actor?.system?.traits?.value ?? []);

/** An NPC with the `troop` trait (or with derived thresholds). `system.traits.value` is an Array live. */
export function isTroop(actor) {
  if (!actor || actor.type !== "npc") return false;
  if (traitsOf(actor).includes("troop")) return true;
  return Array.isArray(actor.system?.attributes?.hp?.thresholds);
}

/**
 * #2530: damage lands on the combatant's own actor (the troop's single HP pool), not the caught segment's actor.
 * UNVERIFIED LIVE: the system keeps HP in step across segment actors (pf2e.mjs ~38099 `_preUpdate` copies an HP
 * update to `otherSegments`), but the live damage probe (damage segment B's actor, read segment A's HP) is left
 * to the ops-verifier. Flip to true only once that probe says "synced".
 */
export const DAMAGE_VIA_SEGMENT_ACTOR = false;

const tokenOf = (t) => (t && typeof t === "object" && t.id != null ? t : null);

/**
 * #2530: the tokens of a combatant's troop. For a troop with more than one segment: `combatant.tokens` de-duplicated
 * by id (live, CombatantPF2e#tokens repeats the combatant's own token, pf2e.mjs ~27356). Anything else, a pseudo
 * attacker `{ token }` without `tokens` or a throwing getter: `[combatant.token]` (`[]` when it has none). Never throws.
 */
export function troopTokens(combatant) {
  const own = () => {
    try {
      return combatant?.token ? [combatant.token] : [];
    } catch {
      return [];
    }
  };
  try {
    if (!combatant || !isTroop(combatant.actor)) return own();
    const seen = new Set();
    const out = [];
    for (const raw of Array.from(combatant.tokens ?? [])) {
      const t = tokenOf(raw);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
    }
    return out.length > 1 ? out : own();
  } catch {
    return own();
  }
}

/** Own-key overrides of a segment view (everything else reads through to the real combatant). */
const VIEW_KEYS = new Set(["token", "actor", "segmentTokenId", "realCombatant"]);

function segmentView(combatant, token) {
  const answer = (prop) => {
    if (prop === "token") return token;
    if (prop === "actor") return token.actor ?? combatant.actor;
    if (prop === "segmentTokenId") return token.id;
    return combatant; // realCombatant
  };
  return new Proxy({}, {
    get(_t, prop) {
      if (typeof prop === "string" && VIEW_KEYS.has(prop)) return answer(prop);
      const value = Reflect.get(combatant, prop, combatant);
      return typeof value === "function" ? value.bind(combatant) : value;
    },
    has: (_t, prop) => (typeof prop === "string" && VIEW_KEYS.has(prop)) || Reflect.has(combatant, prop),
    ownKeys: () => Reflect.ownKeys(combatant),
    getOwnPropertyDescriptor(_t, prop) {
      if (typeof prop === "string" && VIEW_KEYS.has(prop)) return { value: answer(prop), enumerable: true, configurable: true, writable: false };
      const d = Reflect.getOwnPropertyDescriptor(combatant, prop);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}

/** #4384: one segment view for a known segment token (the same Proxy `segmentViews` builds). */
export const segmentViewOf = (combatant, token) => segmentView(combatant, token);

/**
 * #2530: one view per segment token of a troop (`token`, `actor`, `segmentTokenId` of that segment; `id`, `name`,
 * `isDefeated`, methods and everything else read from the real combatant, `realCombatant` is the combatant itself),
 * so area executors that take a combatant work unchanged. A non-troop, a single-segment troop or a pseudo attacker
 * gives `[combatant]` itself (identity); null gives `[]`.
 */
export function segmentViews(combatant) {
  if (!combatant) return [];
  const tokens = troopTokens(combatant);
  if (tokens.length <= 1) return [combatant];
  return tokens.map((t) => segmentView(combatant, t));
}

/**
 * #3047: every actor a troop's self-effect must reach, the combatant's own first. pf2e puts a troop on the grid as several unlinked tokens,
 * each with its own synthetic actor and its own items (pf2e.mjs ~28960 TokenDocumentPF2e `_preCreate`; NPCPF2e `_onEmbeddedDocumentChange`
 * only resets the other segments, it copies no item). LIVE (ops-verifier, Oprak Firestorm Battalion): `combatant.tokens` held ONE entry, so
 * the other segments are reachable only through `actor.otherSegments` (pf2e.mjs ~37847, set in `prepareBaseData` from `TokenDocumentPF2e#segments`
 * ~28707, which EXCLUDES the token itself: an Array of the other segments' npc actors, `[]` for a non-troop token, null with no active token).
 * Also folds in the actors of any extra `troopTokens(combatant)` tokens. De-duplicated by identity and uuid/id; never throws.
 * Entries are `{ actor, token }` (`token` is the actor's own token document, null when unknown).
 */
export function troopSegmentActors(combatant) {
  const own = combatant?.actor;
  if (!own) return [];
  const seen = new Set();
  const out = [];
  const add = (actor, token) => {
    if (!actor || typeof actor !== "object") return;
    const key = actor.uuid ?? (actor.id != null ? `id:${actor.id}` : null);
    if (seen.has(actor) || (key != null && seen.has(key))) return;
    seen.add(actor);
    if (key != null) seen.add(key);
    out.push({ actor, token: token ?? actorToken(actor) });
  };
  let ownToken = null;
  try { ownToken = combatant.token ?? null; } catch { /* a pseudo combatant */ }
  add(own, ownToken);
  try {
    if (!isTroop(own)) return out;
    for (const a of Array.from(own.otherSegments ?? [])) add(a, null);
    for (const t of troopTokens(combatant)) add(t?.actor, t);
  } catch { /* keep what was collected */ }
  return out;
}

function actorToken(actor) {
  try { return actor.token ?? null; } catch { return null; }
}

/**
 * #3047: creates one effect on a combatant's own actor AND on every other segment actor of its troop (see troopSegmentActors): an attack
 * on a segment reads THAT segment's AC, so an effect on the combatant's actor alone never reaches it. `makeSource(actor, token)` builds the
 * creation data for one actor. A non-troop or a troop with no other segments gets exactly one create, on its own actor.
 * Resolves `{ ok, created }`: `ok` is true only when the combatant's own actor really got the effect (pf2e resolves `[]` when it drops an
 * effect the actor is immune to), `created` is what the own actor's create resolved (an Array holding the effect it now has, a refreshed copy included; `[]` for a drop).
 * Another segment's failure (a throw or a drop) is logged and never changes the result. An own-actor throw propagates, as a plain create did.
 */
export async function createOnEachSegmentDetailed(combatant, makeSource, { refresh = false, skipPresent = false } = {}) {
  // #3272: each actor gets its copy through the one funnel: an item pf2e drops is not a success, and with `refresh` a copy it already has is
  // refreshed instead of duplicated (the own-state family; the other families stack or replace on their own, so they pass refresh: false).
  // A parry-flagged source is swapped by its caller afterwards, so it is always created.
  let ownError = null;
  let ownMade = null;
  const give = async (actor, token, own = false) => {
    const source = makeSource(actor, token);
    // #3479: a copy of the same effect from the same origin is already there (another combatant of the same troop got here first): never a second one.
    if (skipPresent) {
      const there = sameOriginEffect(actor, source);
      if (there) { if (own) ownMade = [there]; return { created: false, refreshed: true, effectId: there.id, skipped: true }; }
    }
    const create = async (t, src) => {
      try {
        const got = await t.createEmbeddedDocuments("Item", [src]);
        if (own) ownMade = got;
        return got;
      } catch (err) { if (own) ownError = err; throw err; }
    };
    return createLinkedEffect(actor, source, { ...linkedIdentityOf(source), refresh: refresh && !source?.flags?.[MODULE_ID]?.parry }, { create });
  };
  const [first, ...rest] = troopSegmentActors(combatant);
  const made = await give(first.actor, first.token, true);
  if (ownError) throw ownError; // an own-actor throw propagates, as a plain create did
  // the documents the own actor now holds for this create (callers read `created[0]`); [] when pf2e dropped it
  const doc = made?.refreshed && made.effectId != null ? Array.from(first.actor.itemTypes?.effect ?? []).find((e) => e.id === made.effectId) : null;
  const created = doc ? [doc] : (made?.created && Array.isArray(ownMade) ? ownMade : []);
  if (!hasLinkedEffect(made)) return { ok: false, created };
  for (const { actor, token } of rest) {
    try {
      const got = await give(actor, token);
      if (!hasLinkedEffect(got)) console.warn(`${MODULE_ID} | #3047: a troop segment dropped the effect (immune?):`, actor.name ?? actor.id);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3047: giving a troop segment its effect failed:`, err?.message ?? err);
    }
  }
  return { ok: true, created };
}

/** #3047: `createOnEachSegmentDetailed` reduced to whether the combatant's own actor got the effect. */
export async function createOnEachSegment(combatant, makeSource, { refresh = true } = {}) {
  return (await createOnEachSegmentDetailed(combatant, makeSource, { refresh })).ok;
}

/**
 * #3047: one ready-made effect `source` (plain creation data) onto the combatant's own actor and every other segment, each from its own
 * copy (the own actor gets `source` itself). Same result as createOnEachSegmentDetailed.
 */
export function createCopiesOnEachSegment(combatant, source, { skipPresent = false } = {}) {
  let first = true;
  return createOnEachSegmentDetailed(combatant, () => {
    if (first) { first = false; return source; }
    try { return structuredClone(source); } catch { return { ...source }; }
  }, { skipPresent });
}

/**
 * #3479: the effect an actor already holds that `source` would duplicate: same name, same origin actor and item (`system.context.origin`).
 * Null when it has none or the source carries no origin actor (nothing to tell two casters apart). Never throws.
 */
export function sameOriginEffect(actor, source) {
  try {
    const origin = source?.system?.context?.origin;
    if (!origin?.actor || !source?.name) return null;
    return Array.from(actor?.itemTypes?.effect ?? []).find((e) => {
      const o = e?.system?.context?.origin;
      return e?.name === source.name && o?.actor === origin.actor && (o?.item ?? null) === (origin.item ?? null);
    }) ?? null;
  } catch {
    return null;
  }
}

/**
 * #3479: `combatants` with at most one entry per troop. The module puts a troop on the grid as one token per segment and each token
 * carrying the encounter's flag becomes a combatant of its own (`combatantTokens`), so one troop can be four combatants; every one of
 * them reaches all four segment actors, so an effect aimed at "each ally" would be created four times on each segment. Combatants
 * of one troop share the same set of segment actors (own actor + `actor.otherSegments`); the first of each set is kept, order and
 * every non-troop entry untouched. Never throws.
 */
export function dedupeTroopCombatants(combatants) {
  const seen = new Set();
  const out = [];
  for (const c of combatants ?? []) {
    let key = null;
    try {
      if (c?.actor && isTroop(c.actor)) {
        const ids = troopSegmentActors(c).map(({ actor }) => actor.uuid ?? actor.id ?? null);
        if (ids.length > 1 && ids.every((i) => i != null)) key = ids.sort().join("|");
      }
    } catch { key = null; }
    if (key != null) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(c);
  }
  return out;
}

/** #3445: a timed self-state's effect copied to another troop segment: the same effect without the `timedSelfState` record, so only the combatant's own effect settles (flags, recharge, suspended effects) and the mirror just goes with it. */
export function mirrorOfTimedSelfState(source) {
  let copy;
  try { copy = structuredClone(source); } catch { copy = { ...source }; }
  if (copy?.flags?.[MODULE_ID]?.timedSelfState) {
    copy.flags = { ...copy.flags, [MODULE_ID]: { ...copy.flags[MODULE_ID] } };
    delete copy.flags[MODULE_ID].timedSelfState;
  }
  return copy;
}

const effectSignature = (e) =>
  JSON.stringify([e?.name ?? null, e?.system?.context?.origin?.item ?? null, e?.sourceId ?? e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? null]);

/**
 * #3047: the copies, on every OTHER segment actor, of the effects `ids` (ids on the combatant's own actor): `[{ actor, ids }]`. A copy
 * matches on name, origin item and source (ids differ per actor, the copies carry no link). Take it BEFORE creating a replacement with the
 * same name and origin, which would otherwise match too. Never throws.
 */
export function snapshotSegmentCopies(combatant, ids) {
  try {
    const [first, ...rest] = troopSegmentActors(combatant);
    if (!first || !ids?.length) return [];
    const effectsOf = (actor) => Array.from(actor.itemTypes?.effect ?? []);
    const signatures = new Set(effectsOf(first.actor).filter((e) => ids.includes(e.id)).map(effectSignature));
    if (!signatures.size) return [];
    return rest
      .map(({ actor }) => ({ actor, ids: effectsOf(actor).filter((e) => signatures.has(effectSignature(e))).map((e) => e.id) }))
      .filter((c) => c.ids.length);
  } catch {
    return [];
  }
}

/**
 * #3047: deletes the effects `ids` (ids on the combatant's own actor) there AND their copies on every other segment actor
 * (`snapshotSegmentCopies`, or the `copies` snapshot the caller took earlier). The own delete comes first and propagates its failure as a
 * plain delete did; a failure on another segment is logged and never fatal.
 */
export async function deleteOnEachSegment(combatant, ids, copies = null) {
  if (!ids?.length) return;
  const found = copies ?? snapshotSegmentCopies(combatant, ids);
  await combatant.actor.deleteEmbeddedDocuments("Item", ids);
  await deleteSegmentCopies(found);
}

/**
 * #3479: `deleteOnEachSegment` for a caller that holds an actor, not a combatant (an item hook's `item.parent`, a curse's actor): the ids on
 * `actor` and their copies on every other segment of its troop. A non-troop actor is a plain delete.
 */
export function deleteOnEachSegmentOf(actor, ids) {
  return deleteOnEachSegment({ actor, token: null }, ids);
}

/** #3445: deletes a `snapshotSegmentCopies` result; a failure on one segment is logged, never fatal. */
export async function deleteSegmentCopies(copies) {
  for (const { actor, ids: copyIds } of copies ?? []) {
    try {
      await actor.deleteEmbeddedDocuments("Item", copyIds);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3047: removing a troop segment's effect failed:`, err?.message ?? err);
    }
  }
}

/** One actor's own condition items: the live ConditionCollection and `itemTypes.condition` (de-duplicated by identity; either may be absent in a lighter fixture). */
function ownConditions(actor) {
  const list = (c) => Array.from(c && typeof c.values === "function" ? c.values() : c ?? []);
  return [...new Set([...list(actor?.conditions), ...list(actor?.itemTypes?.condition)])];
}

/** One actor's own condition item for `slug`: its condition items first, then `getCondition`, then `hasCondition` (a boolean-only actor yields a stand-in). */
function ownCondition(actor, slug) {
  const found = ownConditions(actor).find((c) => (c?.slug ?? c?.system?.slug) === slug);
  if (found) return found;
  const got = actor?.getCondition?.(slug);
  if (got) return got;
  const bySlug = actor?.conditions?.bySlug?.(slug); // a bySlug-only ConditionCollection stand-in (an Array of items, or one item)
  if (Array.isArray(bySlug) ? bySlug.length > 0 : !!bySlug && typeof bySlug === "object") return (Array.isArray(bySlug) ? bySlug[0] : bySlug) ?? { slug };
  return actor?.hasCondition?.(slug) === true ? { slug } : null;
}

/** The numeric value of a condition item: `value`, else `system.value.value`, 1 for a valueless condition that is present. */
function conditionItemValue(c) {
  const v = Number(c?.value ?? c?.system?.value?.value);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/** The actors a condition read covers: the actor itself plus a troop's `otherSegments` (an Array of the other segments' actors live; [] or null otherwise). */
function readableActors(actor) {
  if (!actor) return [];
  if (!isTroop(actor)) return [actor];
  return [actor, ...Array.from(actor.otherSegments ?? [])];
}

/**
 * #3480: every condition item of the creature (a troop: of every segment actor), for a read that looks inside the items (persistent-damage type,
 * a slug list, a set of ids). One list, the actor's own first. Never throws; an unreadable actor gives [].
 */
export function troopConditions(actor, { rethrow = false } = {}) {
  try {
    return readableActors(actor).flatMap(ownConditions);
  } catch (err) {
    if (rethrow) throw err; // #3602: a caller inside a try/catch that leaves state alone decides what an unreadable creature means
    return [];
  }
}

/**
 * #3602: the creature's condition item for `slug` (a troop: from the first segment that carries it, the actor's own first), or null. The ITEM, so a
 * caller can read its flags (`sourceFamilyOf`). Never throws unless `{ rethrow: true }`.
 */
export function troopCondition(actor, slug, { rethrow = false } = {}) {
  try {
    for (const a of readableActors(actor)) {
      const c = ownCondition(a, slug);
      if (c != null) return c;
    }
    return null;
  } catch (err) {
    if (rethrow) throw err;
    return null;
  }
}

/**
 * #3480: whether the creature has condition `slug`, read across a troop's segments. A condition is an item on ONE segment actor (pf2e copies
 * no item between segments), but a troop is one creature: prone, deafened or frightened on any segment actor counts for all of it. A non-troop
 * reads its own conditions only. Never throws (false), unless the caller passes `{ rethrow: true }`.
 */
export function troopHasCondition(actor, slug, { rethrow = false } = {}) {
  try {
    return readableActors(actor).some((a) => ownCondition(a, slug) != null);
  } catch (err) {
    if (rethrow) throw err; // a fail-closed caller (npc-reactions-ally isEncumbered) decides what an unreadable creature means
    return false;
  }
}

/** #3480: the condition's value across a troop's segments: the maximum (a valueless condition that is present is 1, an absent one 0). Never throws. */
export function troopConditionValue(actor, slug, { rethrow = false } = {}) {
  try {
    return readableActors(actor).reduce((max, a) => {
      const c = ownCondition(a, slug);
      return c == null ? max : Math.max(max, conditionItemValue(c));
    }, 0);
  } catch (err) {
    if (rethrow) throw err;
    return 0;
  }
}

/**
 * #3402/#3445: whether the creature is Deafened, read across a troop's segments (see `troopHasCondition`; one implementation). Never throws.
 */
export function actorIsDeafened(actor) {
  return troopHasCondition(actor, "deafened");
}

/** #2530: "segment i of n: " for a caught segment view (prefixed to its result line), "" for anything else. */
export function segmentLabel(view) {
  try {
    if (view?.segmentTokenId == null) return "";
    const tokens = troopTokens(view.realCombatant ?? view);
    const i = tokens.findIndex((t) => t.id === view.segmentTokenId);
    return i < 0 ? "" : `segment ${i + 1} of ${tokens.length}: `;
  } catch {
    return "";
  }
}

/** #2530: the actor a segment view's damage is applied to (see DAMAGE_VIA_SEGMENT_ACTOR). */
export function damageActorOf(view, { viaSegmentActor = DAMAGE_VIA_SEGMENT_ACTOR } = {}) {
  if (!view) return null;
  if (viaSegmentActor || !view.segmentTokenId) return view.actor ?? null;
  return view.realCombatant?.actor ?? view.actor ?? null;
}

const stripTags = (html) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

/**
 * "HP 120 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)" as
 * `[{ hp, segments }]` (highest first), or null when the text does not state
 * all three or they are not strictly descending.
 */
export function parseTroopDefensesText(html) {
  const text = stripTags(html);
  const full = /\bHP\s+(\d+)\s*\(4 segments\)/i.exec(text);
  const rest = /\bThresholds\s+(\d+)\s*\(3 segments\)\s*,\s*(\d+)\s*\(2 segments\)/i.exec(text);
  if (!full || !rest) return null;
  const [a, b, c] = [Number(full[1]), Number(rest[1]), Number(rest[2])];
  if (!(a > b && b > c && c > 0)) return null;
  return [
    { hp: a, segments: 4 },
    { hp: b, segments: 3 },
    { hp: c, segments: 2 },
  ];
}

const validThresholds = (t) =>
  Array.isArray(t) && t.length > 0 && t.every((e) => e && isNum(e.hp) && isNum(e.segments));

/**
 * The troop's thresholds: the system's derived `hp.thresholds` (an Array of
 * `{ hp, segments }` live), else the pinned Troop Defenses text when it agrees
 * with the actor's maximum HP, else null (the troop is left alone).
 */
export function troopThresholds(actor) {
  if (!isTroop(actor)) return null;
  const derived = actor.system?.attributes?.hp?.thresholds;
  if (validThresholds(derived)) return derived;
  if (derived !== undefined && derived !== null) return null;
  if (!traitsOf(actor).includes("troop")) return null;
  const item = Array.from(actor.items ?? []).find((i) => i?.name === "Troop Defenses");
  const html = item?.system?.description?.value;
  if (!TROOP_DEFENSES_HASHES.has(descriptionHash(html))) return null;
  const parsed = parseTroopDefensesText(html);
  if (!parsed) return null;
  const max = actor.system?.attributes?.hp?.max;
  return isNum(max) && parsed[0].hp === max ? parsed : null;
}

/** The segment count (4, 3 or 2): a segment is lost only when the HP drops BELOW a threshold (rules as written, #2735), so the tier is the last threshold strictly above the current HP (the pf2e system counts at-or-below, 1 HP earlier); null when not a readable troop. */
export function troopSegments(actor) {
  const thresholds = troopThresholds(actor);
  const hp = actor?.system?.attributes?.hp?.value;
  if (!thresholds || !isNum(hp)) return null;
  const tier = thresholds.findLast((t) => t.hp > hp);
  return tier ? tier.segments : thresholds[0].segments;
}

// --- the HP cap, healing clamp and 0 HP note ------------------------------------

/**
 * The troop's new cap after an HP change: "once the troop drops below the
 * higher threshold ... setting the first threshold as the troop's new maximum
 * Hit Points". The tier the new HP falls in (strictly below a threshold, #2735:
 * `findLast(hp > value)`; at exactly a threshold the troop has not dropped below it and no cap is set) names the threshold HP; the cap is the lower of
 * that and any existing cap. No cap while the troop is still in its top tier
 * or when HP did not fall. Returns the (possibly unchanged) cap, or null.
 */
export function troopCapAfterDamage({ thresholds, before, after, currentCap = null }) {
  const keep = isNum(currentCap) ? currentCap : null;
  if (!validThresholds(thresholds) || !isNum(before) || !isNum(after) || after >= before) return keep;
  const tier = thresholds.findLast((t) => t.hp > after);
  const top = Math.max(...thresholds.map((t) => t.hp));
  if (!tier || tier.hp >= top) return keep;
  return keep === null ? tier.hp : Math.min(keep, tier.hp);
}

/**
 * The HP an update may leave a troop at: a rise above its cap is held at the
 * cap, unless the same update writes the cap flag (the GM restoring it).
 * HP that already sits above the cap is never lowered by this, and a drop is
 * never touched.
 */
export function clampTroopHealing({ cap, requestedHp, currentHp = null, flagWritten = false }) {
  if (flagWritten || !isNum(cap) || !isNum(requestedHp)) return requestedHp;
  if (isNum(currentHp) && requestedHp <= currentHp) return requestedHp;
  if (requestedHp <= cap) return requestedHp;
  return isNum(currentHp) ? Math.max(cap, currentHp) : cap;
}

const escapeHtml = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The GM whisper for a troop at 0 HP (the rule leaves the outcome to the GM). */
export function troopDispersalNote(name) {
  return `<p><strong>Troop:</strong> ${escapeHtml(name ?? "The troop")} disperses: the survivors surrender, flee or are easily dispatched (your call).</p>`;
}

/** #2530: the GM whisper for a troop that crossed a threshold (the rule leaves which segment goes to the GM). */
export function troopSegmentLostNote(name) {
  return `<p><strong>Troop:</strong> ${escapeHtml(name ?? "The troop")} loses a segment (it dropped below a Hit Point threshold): remove one, your call; the creature that caused it normally decides which.</p>`;
}

const hpValueIn = (changes) => changes?.system?.attributes?.hp?.value;

/** Whether this update itself writes (or clears) the cap flag, nested or dotted. */
function writesCapFlag(changes) {
  const nested = changes?.flags?.[MODULE_ID];
  if (nested && typeof nested === "object" && (TROOP_HP_CAP_FLAG in nested || `-=${TROOP_HP_CAP_FLAG}` in nested)) return true;
  if (!changes || typeof changes !== "object") return false;
  return [`flags.${MODULE_ID}.${TROOP_HP_CAP_FLAG}`, `flags.${MODULE_ID}.-=${TROOP_HP_CAP_FLAG}`].some((k) => k in changes);
}

function capOf(actor) {
  const flag = actor?.getFlag?.(MODULE_ID, TROOP_HP_CAP_FLAG) ?? actor?.flags?.[MODULE_ID]?.[TROOP_HP_CAP_FLAG];
  return isNum(flag) ? flag : null;
}

function defaultDeps() {
  const g = globalThis.game;
  return {
    isActiveGM: () => Boolean(g?.users?.activeGM?.isSelf),
    whisper: async (content) => {
      const gmIds = globalThis.ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
      await globalThis.ChatMessage.create({ content, whisper: gmIds });
    },
  };
}

/**
 * preUpdateActor: for a troop NPC, holds a rise in HP at the troop's cap and
 * records a new cap in the same update when HP falls into a lower tier. Also
 * remembers the HP before the update for the 0 HP note. Mutates `changes`
 * (Foundry applies it after the hook). Runs on whichever client issues the
 * update, including a segment's `fromTroop` copy. Never throws.
 */
export function onPreUpdateTroop(actor, changes, options, deps = null) {
  void deps;
  const result = { clamped: false, capSet: null };
  try {
    const requested = hpValueIn(changes);
    if (!isNum(requested)) return result;
    const thresholds = troopThresholds(actor);
    if (!thresholds) return result;
    const current = actor.system?.attributes?.hp?.value;
    if (!isNum(current)) return result;
    if (options && typeof options === "object") options.pf2edcTroopHpBefore = current;
    const cap = capOf(actor);
    const flagWritten = writesCapFlag(changes);
    if (requested > current) {
      const held = clampTroopHealing({ cap, requestedHp: requested, currentHp: current, flagWritten });
      if (held !== requested) {
        changes.system.attributes.hp.value = held;
        result.clamped = true;
      }
    } else if (requested < current && !flagWritten) {
      const next = troopCapAfterDamage({ thresholds, before: current, after: requested, currentCap: cap });
      if (next !== null && next !== cap) {
        changes.flags ??= {};
        changes.flags[MODULE_ID] ??= {};
        changes.flags[MODULE_ID][TROOP_HP_CAP_FLAG] = next;
        result.capSet = next;
      }
      // #2530: a lower threshold crossed by this very update (drops BELOW it, #2735) loses a segment; onUpdateTroop whispers it
      if (options && typeof options === "object" && thresholds.slice(1).some((t) => current >= t.hp && requested < t.hp)) options.pf2edcTroopSegmentLost = true;
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #2231: troop HP cap (preUpdateActor) failed:`, err?.message ?? err);
  }
  return result;
}

/**
 * updateActor: a troop NPC that fell to 0 HP gets one GM whisper (the active
 * GM's client only; a segment's `fromTroop` copy is skipped so a multi-token
 * troop notes once). No condition is applied; the system's own defeat is
 * untouched. Never throws.
 */
export async function onUpdateTroop(actor, changes, options, deps = null) {
  const none = { noted: false };
  try {
    const d = deps ?? defaultDeps();
    if (!d.isActiveGM?.()) return none;
    if (!isNum(hpValueIn(changes)) || options?.fromTroop) return none;
    if (!isTroop(actor) || !troopThresholds(actor)) return none;
    const before = options?.pf2edcTroopHpBefore;
    const after = actor.system?.attributes?.hp?.value;
    if (isNum(before) && isNum(after) && before > 0 && after > 0 && options?.pf2edcTroopSegmentLost) {
      await d.whisper(troopSegmentLostNote(actor.name)); // #2530: Troop Defenses leaves which segment goes to the GM
      return { noted: true };
    }
    if (!isNum(before) || !isNum(after) || before <= 0 || after > 0) return none;
    await d.whisper(troopDispersalNote(actor.name));
    return { noted: true };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2231: troop dispersal note failed:`, err?.message ?? err);
    return none;
  }
}

/** Hook target for `preUpdateActor` (module.mjs registers it). */
export function handleTroopPreUpdate(actor, changes, options) {
  return onPreUpdateTroop(actor, changes, options);
}

/** Hook target for `updateActor` (module.mjs registers it). */
export function handleTroopUpdate(actor, changes, options) {
  return onUpdateTroop(actor, changes, options);
}

// --- the AI immunity filter ------------------------------------------------------
//
// "Troops are typically immune to non-damaging effects that target a single
// creature, such as a Charm spell or the Demoralize action" (the Troop
// Defenses glossary). The candidate kinds the AI builds that are exactly that:
//   - #4276: every `maneuver` (Demoralize, Disarm, Trip, Grapple, Shove: each targets one creature and deals no damage);
//   - `castDebuff` (agent-candidates buildDebuffSpellCandidates: a spell whose
//     target is "1 creature", with a save, NO damage, whose effect is a
//     condition; dungeon-combat isDebuffSpellInScope);
//   - #3488: Brand of the Impenitent, Suspend Soul, Smothering Grasp's Blinded, marked
//     targets, Battle Medicine (see TROOP_IMMUNE_NPC_FAMILIES below) and every single-target `npcAbility` (the generic save-based, no-damage ability offer).
// Everything else is kept: Strikes and every damaging spell (damage is still
// applied), area and multi-target candidates (an ability that can target 5 or
// more creatures can target a segment), moves, Seek, and the kinds this rule
// does not name (unreviewed NPC abilities), which stay the GM's call. #4276: the other
// maneuvers are no longer the GM's call (#2231): the glossary's own examples are one-creature,
// no-damage effects, and Disarm/Trip/Grapple/Shove are exactly that; a troop as the maneuver's USER is unchanged.

// #3488: the same rule for the NPC abilities and feats the AI is offered. Each is a reviewed, one-creature, non-damaging effect
// (a saved condition or a mark, never damage, so there is no damage-then-rest part to keep):
//   - `npcSelf` families `brand` (Brand of the Impenitent), `suspendSoul` and `markedTarget`;
//   - `npcSelf` family `grabSave` named Smothering Grasp (Blinded; the table's other grab-save abilities are not named here);
//   - the `battleMedicine` feat (the patient is `patientId`, not `targetId`: it is a non-damaging effect on one creature);
//   - #3491: `checkVsDc` rows whose reviewed `effectOnTarget` is true (a Recall Knowledge mark is not an effect on the creature and stays). Everything that deals damage stays offered (the damage lands, then the rest does not apply).
const TROOP_IMMUNE_NPC_FAMILIES = new Set(["brand", "suspendSoul", "markedTarget"]);
const TROOP_IMMUNE_GRAB_SAVE_SLUGS = new Set(["smothering-grasp"]);
/** An ability that can target 5 or more creatures can target a whole segment (10+ two, 20+ the whole troop): it is not "a single creature". */
const SEGMENT_TARGET_COUNT = 5;

/** The combatant id a candidate's non-damaging effect lands on: the Battle Medicine patient, else the target. */
export function troopEffectTargetId(candidate) {
  return candidate?.patientId ?? candidate?.targetId ?? null;
}

function singleCreatureNonDamaging(c) {
  if (c.type === "castDebuff") return true;
  if (c.type === "maneuver") return true; // #4276: Disarm, Trip, Grapple and Shove each target one creature for no damage, as Demoralize does
  if (c.type === "feat") return c.kind === "battleMedicine";
  // #3488 (live: Suspend Soul offered against a troop): an `npcAbility` is a save-based, NO-damage special ability (npc-ability-parse.mjs; damage
  // abilities are breath weapons and Strikes). One aimed at one creature (`targetId`, fewer than 5 affected) is a non-damaging single-creature effect;
  // an area one (no `targetId`) is not "a single creature" and stays.
  if (c.type === "npcAbility") return c.targetId != null && (Array.isArray(c.affectedIds) ? c.affectedIds.length : 1) < SEGMENT_TARGET_COUNT;
  if (c.type !== "npcSelf") return false;
  const reach = Array.isArray(c.affectedIds) ? c.affectedIds.length : 1;
  if (reach >= SEGMENT_TARGET_COUNT) return false;
  // #3491: a check-and-debuff row whose effect lands ON the target (the table's reviewed `effectOnTarget`; a Recall Knowledge mark or a Step puts
  // nothing on the creature and stays); never an area row (Call to Halt: not "a single creature", whatever it happens to reach).
  if (c.family === "checkVsDc") return c.effectOnTarget === true && c.targetMode !== "area";
  return TROOP_IMMUNE_NPC_FAMILIES.has(c.family) || (c.family === "grabSave" && TROOP_IMMUNE_GRAB_SAVE_SLUGS.has(c.slug));
}

/** Whether `candidate` is a single-target non-damaging effect a troop `targetActor` is immune to. */
export function troopImmune(candidate, targetActor) {
  if (!candidate || !targetActor || !isTroop(targetActor)) return false;
  return singleCreatureNonDamaging(candidate);
}

/** `candidates` without the pairs a troop is immune to; `resolveTargetActor(candidate)` gives the target's actor (null keeps the candidate). Same array when nothing is removed; never mutates. */
export function filterTroopImmune(candidates, resolveTargetActor) {
  if (!Array.isArray(candidates)) return candidates;
  const kept = candidates.filter((c) => !troopImmune(c, resolveTargetActor?.(c) ?? null));
  return kept.length === candidates.length ? candidates : kept;
}

/**
 * The combat-pipeline form: the targets are combatants of `combat` (a
 * candidate's `targetId` is a combatant id; `combat.combatants` is an
 * EmbeddedCollection or an Array). Fails open (the list unchanged) on any error.
 */
export function dropTroopImmune(candidates, combat) {
  try {
    if (!Array.isArray(candidates) || !candidates.some((c) => c && singleCreatureNonDamaging(c))) return candidates;
    const byId = new Map(Array.from(combat?.combatants ?? []).map((c) => [c?.id, c]));
    return filterTroopImmune(candidates, (c) => { const id = troopEffectTargetId(c); return id == null ? null : byId.get(id)?.actor ?? null; });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2231: troop immunity filter failed:`, err?.message ?? err);
    return candidates;
  }
}

// --- the player-side note --------------------------------------------------------

/** The GM whisper when a player aims Demoralize at a troop. */
export function troopImmuneNote(name) {
  return `<p><strong>Troop:</strong> ${escapeHtml(name ?? "The troop")} is immune to non-damaging effects that target a single creature (Demoralize, Charm): treat the effect as having no effect.</p>`;
}

/**
 * createChatMessage: a skill check rolled with the `action:demoralize` option
 * against a targeted token whose actor is a troop earns the active GM a note.
 * The AI's own Demoralize carries no target (see dungeon-combat
 * handleDemoralizeForAntagonize) and is filtered from its candidates instead.
 * `context.target.token` is a token UUID. Note only: the roll and its effects
 * are the GM's call. Never throws.
 */
export async function noteTroopDemoralize(message, deps = null) {
  const none = { noted: false };
  try {
    const d = { ...defaultDeps(), resolveTokenActor: (uuid) => globalThis.fromUuidSync?.(uuid)?.actor ?? null, ...(deps ?? {}) };
    if (!d.isActiveGM?.()) return none;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check" || !context.options?.includes?.("action:demoralize")) return none;
    const uuid = context.target?.token;
    if (typeof uuid !== "string" || !uuid) return none;
    const actor = d.resolveTokenActor(uuid);
    if (!actor || !isTroop(actor)) return none;
    await d.whisper(troopImmuneNote(actor.name));
    return { noted: true };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2231: troop Demoralize note failed:`, err?.message ?? err);
    return none;
  }
}

/** Hook target for `createChatMessage` (module.mjs registers it; Foundry's second argument is the options object, not dependencies). */
export function handleTroopDemoralizeMessage(message) {
  return noteTroopDemoralize(message);
}
