/**
 * #1663: Flash Web (Shriezyx). A creature that fails the Reflex save is Immobilized,
 * exposed to numbing toxin and "Sickened 1 and can't reduce its sickened condition
 * until it Escapes (DC 20)". The condition and the exposure are the ability's
 * ordinary outcome; this file owns the rest: the module marker effect "Flash Web"
 * (flag `flashWeb`, `lockedCondition: "sickened"`) that unveil-secret.mjs's
 * generalized condition lock reads to cancel every reduction of Sickened, and the
 * Escape that ends it.
 *
 * Pure rules plus thin handlers; the marker is created through an injected
 * `createEffect` (so save-outcome-effects.mjs can import this file) and the Escape
 * roll itself is injected too.
 */

const MODULE_ID = "pf2e-dungeon-crawl";

/** The module flag on the marker effect. */
export const FLASH_WEB_FLAG = "flashWeb";

const markerFlag = (effect) => effect?.flags?.[MODULE_ID]?.[FLASH_WEB_FLAG] ?? null;

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/** A live (not expired) Flash Web marker on `actor`, or null. */
export function flashWebMarkerOf(actor) {
  for (const e of actor?.itemTypes?.effect ?? []) {
    if (markerFlag(e) && !e.isExpired) return e;
  }
  return null;
}

/**
 * Creates the "Flash Web" marker on `ctx.target`, replacing an earlier one from the
 * same source token (a repeat Flash Web by the same creature) and keeping one from a
 * different source. There is no timer: only an Escape or the GM removes it.
 * `deps.createEffect` is createTimedEffectFromRules. Returns the created marker.
 */
export async function applyFlashWeb(ctx, effect, { createEffect }) {
  const targetActor = ctx.target?.actor;
  const sourceTokenId = ctx.combatant?.token?.id ?? null;
  const stale = (targetActor?.itemTypes?.effect ?? []).filter((e) => {
    const flag = markerFlag(e);
    return flag && flag.sourceTokenId === sourceTokenId;
  });
  if (stale.length) await targetActor.deleteEmbeddedDocuments("Item", stale.map((e) => e.id));
  const source = ctx.combatant?.name ?? "the web's source";
  const dc = effect?.escapeDc ?? 20;
  return createEffect(ctx.combatant, ctx.item, ctx.target, [], null, {
    name: "Flash Web",
    description: `<p>Caught in ${esc(source)}'s fleshy web. Sickened can't be reduced until you Escape (DC ${esc(dc)}). Use the Escape action; on a success the web is cleared and you are no longer Immobilized by it. Until then the GM can also delete this effect.</p>`,
    flags: {
      [MODULE_ID]: {
        agentSelfEffect: true,
        saveOutcome: { kind: "flashWeb" },
        [FLASH_WEB_FLAG]: {
          sourceTokenId,
          sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
          sourceCombatantId: ctx.combatant?.id ?? null,
          lockedCondition: "sickened",
          escapeDc: dc,
        },
      },
    },
  });
}
