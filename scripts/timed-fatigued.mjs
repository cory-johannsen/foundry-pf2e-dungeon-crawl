/**
 * #2703: the Fatigued a rage leaves behind lasts as long as the feat text says.
 *
 * A text that states no duration ("After the rage ends, Armag is fatigued") keeps the old indefinite condition
 * (`increaseCondition`). A stated one (Scent of Blood: "Fatigued for 1 minute") is a pf2e effect item whose
 * `duration` is that long and whose one rule is an in-memory `GrantItem` of the Fatigued condition: pf2e grants the
 * condition only while the effect is not expired (an expired effect's rules are ignored) and its effect tracker deletes
 * the effect on a world-time update, so Fatigued ends on world time with no module sweep. The same `GrantItem`
 * shape is Arcane Shroud's, Called Shot's and Hear and Understand's.
 *
 * Fatigued does not stack: a second timed Fatigued while one runs restarts the running effect (the later end wins,
 * never an earlier one); an indefinite Fatigued already on the creature makes a timed one moot.
 */

import { conditionItemUuid } from "./condition-uuid.mjs";
import { timedEffectDuration } from "./save-outcome-effects.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const TIMED_FATIGUED_FLAG = "timedFatigued";

/** The condition item a `GrantItem` created, or a persisted one: granted ones carry `grantedBy` (item) or flags.pf2e.grantedBy. */
const isGranted = (c) => !!(c?.grantedBy ?? c?.flags?.pf2e?.grantedBy);
const timedEffectOf = (actor) => Array.from(actor?.itemTypes?.effect ?? []).find((e) => e?.flags?.[MODULE_ID]?.[TIMED_FATIGUED_FLAG]) ?? null;

/** The effect item source: `durationSeconds` of world time, granting Fatigued while it lives. Pure. */
export function timedFatiguedSource(actor, durationSeconds) {
  return {
    name: "Fatigued (after a rage)",
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      description: { value: `<p>Fatigued for ${durationSeconds / 60 === Math.round(durationSeconds / 60) ? `${durationSeconds / 60} minute${durationSeconds === 60 ? "" : "s"}` : `${durationSeconds} seconds`} after the rage ended.</p>` },
      duration: timedEffectDuration(durationSeconds),
      level: { value: actor?.level ?? 0 },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("fatigued"), inMemoryOnly: true }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { [TIMED_FATIGUED_FLAG]: { durationSeconds } } },
  };
}

/**
 * Applies the Fatigued a rage leaves. `durationSeconds` null/absent is the indefinite condition. Resolves to
 * "indefinite", "created", "restarted" or "kept" (an indefinite Fatigued, or a longer running one, already holds).
 */
export async function applyFatiguedAfter(actor, { durationSeconds = null } = {}) {
  if (durationSeconds == null) {
    await actor.increaseCondition("fatigued");
    return "indefinite";
  }
  if (Array.from(actor.conditions ?? []).some((c) => c?.slug === "fatigued" && !isGranted(c))) return "kept";
  const running = timedEffectOf(actor);
  if (running && !running.isExpired) {
    const now = globalThis.game?.time?.worldTime;
    const end = (running.system?.start?.value ?? now) + (running.flags?.[MODULE_ID]?.[TIMED_FATIGUED_FLAG]?.durationSeconds ?? 0);
    if (now + durationSeconds <= end) return "kept";
    await running.update({ "system.start.value": now, [`flags.${MODULE_ID}.${TIMED_FATIGUED_FLAG}.durationSeconds`]: durationSeconds, "system.duration": timedEffectDuration(durationSeconds) });
    return "restarted";
  }
  await actor.createEmbeddedDocuments("Item", [timedFatiguedSource(actor, durationSeconds)]);
  return "created";
}
