/**
 * #2587: what the system leaves undone when a player enters a stance. pf2e 8.7.2's "apply effect" chat button (ChatLogPF2e applyEffect)
 * just creates the stance's effect on the actor: it ends no other stance, makes no check of the feat's Requirements and does not stop a
 * second copy. Added here, once, on the client of the user who created the effect (it owns the actor, so it may delete its items):
 *  - the Stance trait's one-at-a-time rule: entering a stance ends every other stance effect on the actor (the same rule the module's own
 *    AI paths apply with `findActiveStanceEffectId`);
 *  - entering the stance you are already in leaves the first effect and removes the new one (the system has no semantics for it);
 *  - Mountain Stance's "You are unarmored and touching the ground" (`mountainStanceRequirement`): a failing requirement removes the new
 *    effect, ends nothing, and whispers why. A value that cannot be read allows the stance (the card note asks for a hand check).
 * Not modelled: other stances' own Requirements (Crane Stance's unarmored and the like), and an effect dragged onto a sheet, which carries
 * neither the stance trait nor an origin item. Effects the module itself created (they carry a module flag) end the previous stance in
 * their own path and are skipped. Never imports dungeon-combat.mjs.
 */
import { MOUNTAIN_STANCE_EFFECT_SLUG, MOUNTAIN_STANCE_FEAT_SLUG, companionsKeyedTo, isMountainStance, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs";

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

const sameStance = (a, b) => (slugOf(a) && slugOf(a) === slugOf(b)) || (originUuidOf(a) && originUuidOf(a) === originUuidOf(b));
const isModuleCreated = (effect) => Object.keys(effect?.flags?.[MODULE_ID] ?? {}).length > 0;

/** Deletes the companion effects (keyed by their flag to `stanceId`) that the GM's client already created for a stance just removed; best-effort. */
async function removeCompanionsOf(actor, stanceId) {
  try {
    const ids = companionsKeyedTo(actor, [stanceId]).map((c) => c.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.error(`${MODULE_ID} | #2587: removing the companion of a refused stance failed:`, err?.message ?? err);
  }
}

/**
 * The createItem hook body. `userId` is the creating user: only that user's client acts, so it runs once. Returns "skipped" | "none" |
 * "replaced" | "duplicate" | "refused" | "failed"; never throws. `deps`: currentUserId, originOf(uuid), post(html).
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

    if (slugOf(item) === MOUNTAIN_STANCE_EFFECT_SLUG) {
      const feat = (actor.itemTypes?.feat ?? []).find((i) => slugOf(i) === MOUNTAIN_STANCE_FEAT_SLUG);
      if (!feat || isMountainStance(feat)) {
        const req = mountainStanceRequirement(actor, tokenDocOf(actor));
        if (req.ok === false) {
          await actor.deleteEmbeddedDocuments("Item", [item.id]);
          await removeCompanionsOf(actor, item.id);
          await post(`<p>Mountain Stance requires you to be unarmored and touching the ground (${mountainStanceNote(req)}), so the stance was not entered.</p>`);
          return "refused";
        }
      }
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
