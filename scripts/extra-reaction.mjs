/**
 * #3609: Create Opening's additional reaction. The Chelaxian Fighter and Weaponmaster text: "While this penalty lasts, the [creature] gains an
 * additional reaction they can only use to make a Reactive Strike against the penalized opponent." The module derives it from the penalty itself,
 * with no flag or timer of its own: `Effect: Create Opening` on the penalized opponent carries
 * `flags[MODULE_ID].createOpening = { sourceActorId, extraReactionSpent }` (written where the effect is created, next to #3599's incoming-attack stamp),
 * so the extra reaction exists exactly while that effect does (it ends on the next incoming Strike, or at the start of the creature's next turn).
 * `extraReactionAgainst` reads it; `spendReactionFor` spends it BEFORE the regular reaction (the regular one stays free for Shield Block).
 * Never imports dungeon-combat.mjs (#2388).
 */
import { stampIncomingEnds, loadIncomingEndsTable } from "./incoming-attack-lifecycle.mjs";
import { markReactionUsed } from "./combat-leaves.mjs";
import { playReactionSound } from "./dungeon-sound.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const CREATE_OPENING_SLUG = "effect-create-opening";

const slugOf = (s) => s?.system?.slug ?? String(s?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const effectsOf = (actor) => (Array.isArray(actor?.itemTypes?.effect) ? actor.itemTypes.effect : Array.from(actor?.items ?? []).filter((i) => i?.type === "effect"));

/** `source` with the Create Opening stamp for `sourceActorId`; `source` itself for any other effect. Never mutates its input. */
export function withCreateOpening(source, sourceActorId) {
  if (!source || slugOf(source) !== CREATE_OPENING_SLUG || !sourceActorId) return source;
  return { ...source, flags: { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), createOpening: { sourceActorId, extraReactionSpent: false } } } };
}

/**
 * The creation seam of the event-history family: loads #3599's table once, then stamps the effect source (the incoming-attack stamp and, for
 * Create Opening, the extra-reaction record). One call-through in `dungeon-combat.mjs`.
 */
export async function stampedEffectSource(source, combatant) {
  await loadIncomingEndsTable();
  const id = combatant?.actor?.id ?? null;
  return withCreateOpening(stampIncomingEnds(source, id), id);
}

/** The Create Opening effect on `mover`'s actor that `reactor`'s actor applied and whose extra reaction is unspent, or null. */
export function extraReactionAgainst(reactor, mover) {
  try {
    const id = reactor?.actor?.id;
    if (!id || !mover?.actor) return null;
    return effectsOf(mover.actor).find((e) => {
      const rec = e?.flags?.[MODULE_ID]?.createOpening;
      return rec && rec.sourceActorId === id && rec.extraReactionSpent !== true;
    }) ?? null;
  } catch {
    return null;
  }
}

/**
 * Spends the reactor's reaction for a Reactive Strike against `mover`: the extra one first (when `reactiveStrike` and one exists), else the regular
 * `markReactionUsed`. Returns "extra" | "regular". A failed write of the extra record falls back to the regular reaction (never a free Strike).
 */
export async function spendReactionFor(combat, reactor, mover, sound, { reactiveStrike = false } = {}) {
  const extra = reactiveStrike ? extraReactionAgainst(reactor, mover) : null;
  if (extra) {
    try {
      const rec = extra.flags[MODULE_ID].createOpening;
      await extra.setFlag(MODULE_ID, "createOpening", { ...rec, extraReactionSpent: true });
      void playReactionSound(sound);
      return "extra";
    } catch (err) {
      console.warn(`${MODULE_ID} | #3609: spending Create Opening's extra reaction failed, using the regular one:`, err?.message ?? err);
    }
  }
  await markReactionUsed(combat, reactor.id, combat.round, sound);
  return "regular";
}
