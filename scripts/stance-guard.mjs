/**
 * #2587: what the system leaves undone when a player enters a stance. pf2e 8.7.2's "apply effect" chat button (ChatLogPF2e applyEffect)
 * just creates the stance's effect on the actor: it ends no other stance, makes no check of the feat's Requirements and does not stop a
 * second copy. Added here, once, on the client of the user who created the effect (it owns the actor, so it may delete its items):
 *  - the Stance trait's one-at-a-time rule: entering a stance ends every other stance effect on the actor (the same rule the module's own
 *    AI paths apply with `findActiveStanceEffectId`);
 *  - entering the stance you are already in leaves the first effect and removes the new one (the system has no semantics for it);
 *  - the stance's own Requirements (#3124, the reviewed table data/stance-requirements.json through scripts/stance-requirements.mjs; Mountain
 *    Stance's "You are unarmored and touching the ground" is one of its rows): a failing requirement removes the new effect (and the
 *    companions made for it), ends nothing, and whispers why. A value that cannot be read allows the stance with a check-by-hand note
 *    (Mountain Stance's note is the card's, mountain-stance.mjs). A stance with no row, or whose feat text has drifted from the row's hash,
 *    is allowed unchecked. Only entering is checked here (ending a stance whose requirement later fails is scripts/stance-requirement-watch.mjs, #3129).
 * Not modelled: an effect dragged onto a sheet, which carries neither the stance trait nor an origin item. Effects the module itself created (they carry a module flag) end the previous stance in
 * their own path and are skipped. Never imports dungeon-combat.mjs.
 */
import { MOUNTAIN_STANCE_EFFECT_SLUG, MOUNTAIN_STANCE_FEAT_SLUG, companionsKeyedTo, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs";
import { evaluateStanceRequirement, getStanceRequirementTable, stanceRequirementEntryFor, stanceRequirementMessage } from "./stance-requirements.mjs"; // #3124

const MODULE_ID = "pf2e-dungeon-crawl";
const slugOf = (item) => item?.slug ?? item?.system?.slug ?? null;
const originUuidOf = (effect) => effect?.system?.context?.origin?.item ?? null;

function defaultOriginOf(uuid) {
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
}

/** True for an effect that is a stance: it carries the stance trait, or the feat or action it came from does. */
export function isStanceEffect(effect, originOf = defaultOriginOf) {
  if (effect?.type !== "effect") return false;
  if ((effect.system?.traits?.value ?? []).includes("stance")) return true;
  const uuid = originUuidOf(effect);
  return Boolean(uuid) && (originOf(uuid)?.system?.traits?.value ?? []).includes("stance");
}

const sluggify = (text) => String(text ?? "").toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * The actor's feat (or action) a stance effect came from: the effect's origin item (the embedded feat itself, or its slug looked up on the
 * actor when the origin is a compendium document), else the feat named by the effect's own slug (`stance-<feat slug>`). Null when none.
 */
export function stanceFeatOf(actor, effect, originOf) {
  const owned = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])];
  const uuid = originUuidOf(effect);
  const origin = uuid ? originOf(uuid) : null;
  const originSlug = slugOf(origin) ?? (origin?.name ? sluggify(origin.name) : null);
  const found = (origin?.id ? owned.find((f) => f.id === origin.id) : null) ?? (originSlug ? owned.find((f) => slugOf(f) === originSlug) : null);
  if (found) return found;
  if (originSlug && origin?.system?.description?.value) return origin;
  const own = String(slugOf(effect) ?? "").startsWith("stance-") ? slugOf(effect).slice("stance-".length) : null;
  return own ? owned.find((f) => slugOf(f) === own) ?? null : null;
}

/**
 * A stance effect's feat and its table row (null when none: no feat, no row, or the feat text drifted from the row's hash). No feat found for
 * Mountain Stance's own effect: its row applies as it always did (the effect slug identifies it). Shared by the entering check and #3129's watch.
 */
export function stanceEntryOf(actor, effect, originOf = defaultOriginOf, table = getStanceRequirementTable()) {
  const feat = stanceFeatOf(actor, effect, originOf);
  const entry = feat ? stanceRequirementEntryFor(feat, table) : slugOf(effect) === MOUNTAIN_STANCE_EFFECT_SLUG ? table.find((e) => e.featSlug === MOUNTAIN_STANCE_FEAT_SLUG) ?? null : null;
  return { feat, entry };
}

const sameStance = (a, b) => (slugOf(a) && slugOf(a) === slugOf(b)) || (originUuidOf(a) && originUuidOf(a) === originUuidOf(b));
const isModuleCreated = (effect) => Object.keys(effect?.flags?.[MODULE_ID] ?? {}).length > 0;

/** Deletes the companion effects (keyed by their flag to `stanceId`) that the GM's client already created for a stance just removed; best-effort. */
export async function removeCompanionsOf(actor, stanceId) {
  try {
    const ids = companionsKeyedTo(actor, [stanceId]).map((c) => c.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.error(`${MODULE_ID} | #2587: removing the companion of a refused stance failed:`, err?.message ?? err);
  }
}

/**
 * The createItem hook body. `userId` is the creating user: only that user's client acts, so it runs once. Returns "skipped" | "none" |
 * "replaced" | "duplicate" | "refused" | "failed"; never throws. `deps`: currentUserId, originOf(uuid), post(html), table (the stance requirement entries).
 */
export async function handleStanceEffectCreated(item, userId, deps = {}) {
  try {
    const currentUserId = deps.currentUserId ?? globalThis.game?.user?.id;
    if (!currentUserId || userId !== currentUserId) return "skipped";
    const originOf = deps.originOf ?? defaultOriginOf;
    const actor = item?.parent;
    if (!actor || actor._deleting === true || actor._deleted === true) return "skipped";
    if (isModuleCreated(item) || !isStanceEffect(item, originOf)) return "skipped";
    const post = deps.post ?? ((html) => globalThis.ChatMessage?.create?.({ content: html, whisper: [...(globalThis.ChatMessage.getWhisperRecipients?.("GM") ?? []).map((u) => u.id), currentUserId] }));
    const others = (actor.itemTypes?.effect ?? []).filter((e) => e.id !== item.id && isStanceEffect(e, originOf));

    const table = deps.table ?? getStanceRequirementTable();
    const { entry } = stanceEntryOf(actor, item, originOf, table);
    if (entry) {
      const tokenDoc = tokenDocOf(actor);
      const result = evaluateStanceRequirement(entry, actor, tokenDoc);
      const isMountain = entry.featSlug === MOUNTAIN_STANCE_FEAT_SLUG;
      if (result.ok === false) {
        await actor.deleteEmbeddedDocuments("Item", [item.id]);
        await removeCompanionsOf(actor, item.id);
        // Mountain Stance keeps the wording it shipped with (#2587); every other stance uses the table's own requirement text.
        await post(isMountain
          ? `<p>Mountain Stance requires you to be unarmored and touching the ground (${mountainStanceNote(mountainStanceRequirement(actor, tokenDoc))}), so the stance was not entered.</p>`
          : `<p>${stanceRequirementMessage(entry.name, entry, result)}</p>`);
        return "refused";
      }
      if (result.ok === null && !isMountain) await post(`<p>${stanceRequirementMessage(entry.name, entry, result)}</p>`);
    }
    if (others.some((e) => sameStance(e, item))) {
      await actor.deleteEmbeddedDocuments("Item", [item.id]);
      await removeCompanionsOf(actor, item.id);
      await post(`<p>You can be in only one stance at a time (the stance trait), and you are already in ${item.name ?? "this stance"}, so it was not entered a second time.</p>`);
      return "duplicate";
    }
    if (others.length) {
      await actor.deleteEmbeddedDocuments("Item", others.map((e) => e.id));
      await post(`<p>You can be in only one stance at a time (the stance trait): entering ${item.name ?? "the new stance"} ended ${others.map((e) => e.name ?? "the previous stance").join(", ")}.</p>`);
      return "replaced";
    }
    return "none";
  } catch (err) {
    console.error(`${MODULE_ID} | #2587: the stance guard failed:`, err?.message ?? err);
    return "failed";
  }
}
