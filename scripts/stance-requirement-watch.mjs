/**
 * #3129: an active stance ends, with a whisper, when a later change violates its Requirements (#3124's table through
 * scripts/stance-requirements.mjs; the guard, scripts/stance-guard.mjs, only checks entering). Triggers: an equipped-state change, a
 * deletion or a creation of a weapon, armor, shield or equipment item; Fatigued or Encumbered gained or lost; an actor's traits changing.
 * After a one-frame settle (a stow-and-draw swap is two updates) the actor is re-read and every active stance effect is evaluated; ONLY
 * `ok === false` ends it (its companions too). An unreadable value, a stance with no row (or drifted text) and the stances the module cannot
 * read (NOT_ENFORCEABLE_STANCES) never end. No automatic re-entry. Only the changing user's client acts. Never imports dungeon-combat.mjs.
 */
import { isStanceEffect, removeCompanionsOf, stanceEntryOf } from "./stance-guard.mjs";
import { tokenDocOf } from "./mountain-stance.mjs";
import { NOT_ENFORCEABLE_STANCES, evaluateStanceRequirement, getStanceRequirementTable } from "./stance-requirements.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const GEAR_TYPES = new Set(["weapon", "armor", "shield", "equipment"]);
const WATCHED_CONDITIONS = new Set(["fatigued", "encumbered"]);

const touches = (changes, root, key) => changes?.[root]?.[key] !== undefined || Object.keys(changes ?? {}).some((k) => k === `${root}.${key}` || k.startsWith(`${root}.${key}.`));

/** Whether a document change can violate a stance requirement. `kind`: "create" | "update" | "delete"; `changes` is the update diff (live shape: nested partial, or flat dot-keys). */
export function relevantChange(kind, item, changes) {
  const type = item?.type;
  if (type === "condition") return (kind === "create" || kind === "delete") && WATCHED_CONDITIONS.has(item.slug ?? item.system?.slug);
  if (!GEAR_TYPES.has(type)) return false;
  if (kind === "delete") return true;
  if (kind === "create") return item.system?.equipped !== undefined;
  if (kind === "update") return touches(changes, "system", "equipped");
  return false;
}

/** Whether an actor update changes `system.traits` (a `notTrait` requirement may now fail). */
export function relevantActorChange(changes) {
  return touches(changes, "system", "traits");
}

/** "<Feat> ended: it needs you <requirement>, but <failed facts>." (beside `stanceRequirementMessage`; `entry` carries the requirement text). */
export function stanceEndedMessage(featName, entry, result) {
  return `${featName} ended: it needs you ${entry?.requirement ?? "to meet its requirement"}, but ${(result?.failed ?? []).map((f) => f.fact).join(" and ")}.`;
}

const PENDING = new Set();
const nextFrame = () => (typeof globalThis.requestAnimationFrame === "function" ? new Promise((r) => globalThis.requestAnimationFrame(() => r())) : Promise.resolve());

function defaultPost(actor, currentUserId) {
  return (html) => {
    const gms = (globalThis.ChatMessage?.getWhisperRecipients?.("GM") ?? []).map((u) => u.id);
    const owners = (globalThis.game?.users ?? []).filter((u) => actor.testUserPermission?.(u, "OWNER")).map((u) => u.id);
    return globalThis.ChatMessage?.create?.({ content: html, whisper: [...new Set([...gms, ...owners, currentUserId])] });
  };
}

/**
 * Re-checks the actor's active stances after a relevant change. `userId` is the changing user: only that user's client acts, once.
 * Returns "skipped" | "none" | "ended" | "failed"; never throws. `deps`: currentUserId, originOf(uuid), table, post(html), settle().
 */
export async function handleStanceRelevantChange(actor, userId, deps = {}) {
  let key = null;
  try {
    const currentUserId = deps.currentUserId ?? globalThis.game?.user?.id;
    if (!currentUserId || userId !== currentUserId) return "skipped";
    if (!actor?.itemTypes) return "skipped";
    key = actor.id ?? actor;
    if (PENDING.has(key)) return "skipped"; // a second change inside the settle window shares the one check
    PENDING.add(key);
    try { await (deps.settle ?? nextFrame)(); } finally { PENDING.delete(key); }
    if (actor._deleting === true || actor._deleted === true) return "skipped";
    const stances = (actor.itemTypes.effect ?? []).filter((e) => isStanceEffect(e, deps.originOf));
    if (!stances.length) return "none";
    const table = deps.table ?? getStanceRequirementTable();
    const post = deps.post ?? defaultPost(actor, currentUserId);
    const notReadable = new Set(NOT_ENFORCEABLE_STANCES.map((s) => s.slug));
    let ended = 0;
    for (const effect of stances) {
      const { feat, entry } = stanceEntryOf(actor, effect, deps.originOf, table);
      if (!entry || notReadable.has(entry.featSlug) || notReadable.has(feat?.slug ?? feat?.system?.slug)) continue;
      const result = evaluateStanceRequirement(entry, actor, tokenDocOf(actor));
      if (result.ok !== false) continue;
      await actor.deleteEmbeddedDocuments("Item", [effect.id]);
      await removeCompanionsOf(actor, effect.id);
      await post(`<p>${stanceEndedMessage(entry.name, entry, result)}</p>`);
      ended += 1;
    }
    return ended ? "ended" : "none";
  } catch (err) {
    console.error(`${MODULE_ID} | #3129: the stance requirement watch failed:`, err?.message ?? err);
    return "failed";
  }
}

/** The create/update/delete item hook body (one line each in module.mjs): the cheap filter, then the watcher on the item's actor. */
export function handleStanceItemHook(kind, item, changes, userId) {
  if (!relevantChange(kind, item, changes)) return undefined;
  return handleStanceRelevantChange(item.parent, userId);
}

/** The updateActor hook body. */
export function handleStanceActorHook(actor, changes, userId) {
  if (!relevantActorChange(changes)) return undefined;
  return handleStanceRelevantChange(actor, userId);
}
