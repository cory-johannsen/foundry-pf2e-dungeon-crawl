/**
 * #1664: Steal Breath (Kurobozu). On a success, failure or critical failure the
 * creature "can't speak for 1 minute", and on every result "its breath reeks of
 * carrion for 1 minute". The conditions and the black apoxia exposure are the
 * ability's ordinary outcome; this file owns the rest: the module marker effect
 * "Steal Breath" (flag `stealBreath`), the pure filter that drops an AI creature's
 * auditory actions while it can't speak, and the speech classification the #1094
 * player gate reads (action-restriction*.mjs).
 *
 * Auditory (system text): "An action with the auditory trait can be successfully
 * performed only if the creature using the action can speak or otherwise produce
 * the required sounds." The pf2e packs carry no verbal-component data on spells
 * (56 spells carry the `auditory` trait), so the working rule is the `auditory`
 * trait on the spell or action item; an item with no trait data is never dropped
 * or blocked.
 *
 * Pure rules plus thin handlers; the marker is created through an injected
 * `createEffect` (so save-outcome-effects.mjs can import this file).
 */

const MODULE_ID = "pf2e-dungeon-crawl";

/** The module flag on the marker effect. */
export const STEAL_BREATH_FLAG = "stealBreath";

const markerFlag = (effect) => effect?.flags?.[MODULE_ID]?.[STEAL_BREATH_FLAG] ?? null;

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/** A live (not expired) Steal Breath marker on `actor` that restricts speech, or null. */
export function speechMarkerOf(actor) {
  for (const e of actor?.itemTypes?.effect ?? []) {
    const flag = markerFlag(e);
    if (flag?.restrictsSpeech === true && !e.isExpired) return e;
  }
  return null;
}

/**
 * Creates the "Steal Breath" marker on `ctx.target`, replacing an earlier one from
 * the same source token and keeping one from a different source. `effect` is
 * `{ durationSeconds?, restrictsSpeech }`: a critical success makes a
 * description-only marker (the carrion breath, `restrictsSpeech: false`).
 * `deps.createEffect` is createTimedEffectFromRules. Returns the created marker.
 */
export async function applyStealBreath(ctx, effect, { createEffect }) {
  const targetActor = ctx.target?.actor;
  const sourceTokenId = ctx.combatant?.token?.id ?? null;
  const stale = (targetActor?.itemTypes?.effect ?? []).filter((e) => {
    const flag = markerFlag(e);
    return flag && flag.sourceTokenId === sourceTokenId;
  });
  if (stale.length) await targetActor.deleteEmbeddedDocuments("Item", stale.map((e) => e.id));
  const source = ctx.combatant?.name ?? "the kurobozu";
  const restrictsSpeech = effect?.restrictsSpeech === true;
  const speech = restrictsSpeech ? ` ${esc(ctx.target?.name ?? "The creature")} can't speak for 1 minute: actions with the auditory trait can't be performed.` : "";
  return createEffect(ctx.combatant, ctx.item, ctx.target, [], effect?.durationSeconds ?? 60, {
    name: "Steal Breath",
    description: `<p>${esc(source)} stole the breath: its breath reeks of carrion for 1 minute.${speech}</p>`,
    flags: {
      [MODULE_ID]: {
        agentSelfEffect: true,
        saveOutcome: { kind: "cantSpeak" },
        [STEAL_BREATH_FLAG]: {
          sourceTokenId,
          sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
          sourceCombatantId: ctx.combatant?.id ?? null,
          restrictsSpeech,
        },
      },
    },
  });
}
