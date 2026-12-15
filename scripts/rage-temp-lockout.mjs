/**
 * #2834: the Drunkard's Drunken Rage text ends "Once the rage ends, the drunkard can't gain temporary HP from this action for 1 minute."
 * `endRage` (npc-rage-execute.mjs) calls `applyTempHpLockout` for an entry with `tempHpLockoutSeconds`; the lockout is a rule-less
 * pf2e effect item, flagged and slugged for the module, that expires on world time like the timed Fatigued (timed-fatigued.mjs: the
 * effect tracker deletes it on a world-time update; `tempHpLockedOut` in npc-rage.mjs also ignores an expired one). While one is on the
 * creature `grantedTempHp` is 0, so a second rage starts but gives no temporary HP. It never carries the rage flag, so it is not a rage.
 */
import { RAGE_TEMP_LOCKOUT_SLUG, RAGE_TEMP_LOCKOUT_FLAG } from "./npc-rage.mjs";
import { timedEffectDuration } from "./save-outcome-effects.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const lockoutOf = (actor) => Array.from(actor?.itemTypes?.effect ?? []).find((e) => e?.flags?.[MODULE_ID]?.[RAGE_TEMP_LOCKOUT_FLAG]) ?? null;

/** The effect item source: `seconds` of world time, no rules. Pure. */
export function tempHpLockoutSource(actor, seconds) {
  return {
    name: "Drunken Rage: no temporary HP",
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: RAGE_TEMP_LOCKOUT_SLUG,
      description: { value: `<p>The rage has ended: this creature can't gain temporary HP from that action for ${seconds / 60 === Math.round(seconds / 60) ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}` : `${seconds} seconds`}.</p>` },
      duration: timedEffectDuration(seconds),
      level: { value: actor?.level ?? 0 },
      rules: [],
      tokenIcon: { show: false },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { [RAGE_TEMP_LOCKOUT_FLAG]: { seconds } } },
  };
}

/** Starts the lockout, or restarts the running one from now (a rage that ended inside the minute begins a new one). */
export async function applyTempHpLockout(actor, seconds) {
  const running = lockoutOf(actor);
  if (running && !running.isExpired) {
    await running.update({ "system.start.value": globalThis.game?.time?.worldTime, [`flags.${MODULE_ID}.${RAGE_TEMP_LOCKOUT_FLAG}.seconds`]: seconds, "system.duration": timedEffectDuration(seconds) });
    return "restarted";
  }
  await actor.createEmbeddedDocuments("Item", [tempHpLockoutSource(actor, seconds)]);
  return "created";
}
