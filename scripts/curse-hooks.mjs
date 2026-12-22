/**
 * #2763: the curse endings and the wasting curse on rest, as hooks (registered from module.mjs through safeRegister).
 *
 *  - `pf2e.restForTheNight` (pf2e 8.7.2, pf2e.mjs ~26527-26640): the system lowers Doomed and Drained through `decreaseCondition` BEFORE it calls
 *    `Hooks.callAll("pf2e.restForTheNight", actor)`, once per actor of type `character` (an NPC is never rested by it), on the client that ran the
 *    action. So at the hook a Drained is already one lower (or gone), and the wasting curse's save works from that: a failure puts back the point
 *    the system took and adds one (current + 2; a second curse in the same rest adds 1), at 5 the creature dies; a success leaves the rest's own
 *    recovery, and the curse ends when no Drained is left. A Drained that the rest removed outright is noticed through `deleteItem`
 *    (`noteDrainedRecovery`): the curse is NOT ended by that deletion, so the save is still rolled. An actor with no player owner rolls (a
 *    character the AI plays); a player character's save is a GM whisper with the numbers (as #2381), nothing is changed.
 *  - Doomed removed (the system's `decreaseCondition` deletes the condition at 0): the Death Grip curse effects end ("ends automatically if the
 *    creature's doomed value is reduced to 0"); a creature still Doomed keeps them.
 *  - The Devour Life temporary-HP effect deleted (expired after 1 hour of world time, or removed): the granted temporary HP go.
 *  - A Death Grip victim made Dead: a GM note (raising it returns an unrisen; not modelled).
 * Active GM only. Every handler swallows its own errors: they run inside the system's calls.
 */
import { MODULE_ID, nameOf, cap } from "./curse-common.mjs";
import { DEATH_GRIP_FLAG, deathGripCursesOn } from "./death-curse.mjs";
import { WASTING_FLAG, WASTING_TEMP_FLAG, wastingCursesOn } from "./wasting-curse.mjs";
import { troopConditionValue, troopHasCondition } from "./troop-segments.mjs"; // #3480

const TAG = `${MODULE_ID} | #2763:`;
/** How long after a Drained deletion a rest hook still counts as the rest that deleted it (real milliseconds: the rest runs in a few). */
export const RECENT_MS = 120_000;
const KILL_AT = 5;

const recovered = new Map();
const nowOf = (deps) => (typeof deps?.now === "function" ? deps.now() : Date.now());
const isGm = (deps) => (deps?.isActiveGm ?? (() => !!globalThis.game?.users?.activeGM?.isSelf))() === true;
const actorOfItem = (item) => item?.actor ?? item?.parent ?? null;
const slugOf = (item) => item?.slug ?? item?.system?.slug ?? null;
const drainedValue = (actor) => troopConditionValue(actor, "drained");

/** Remembers that `actor`'s Drained was just removed (a rest does it just before its hook fires). */
export function noteDrainedRecovery(actor, deps = {}) {
  if (actor?.id) recovered.set(actor.id, nowOf(deps));
}
const wasRecovered = (actor, deps) => {
  const at = recovered.get(actor?.id);
  return typeof at === "number" && nowOf(deps) - at <= RECENT_MS;
};

/** #3229: rests whose wasting-curse handler already ran (the GM's own hook, or the player relay), so one rest is never handled twice. Separate from `recovered`. */
const restHandled = new Map();
/** True when `actor`'s rest was handled within `RECENT_MS`. */
export function handledRecently(actor, deps = {}) {
  const at = restHandled.get(actor?.id);
  return typeof at === "number" && nowOf(deps) - at <= RECENT_MS;
}
/** Records that `actor`'s rest was just handled. */
export function markHandled(actor, deps = {}) {
  if (actor?.id) restHandled.set(actor.id, nowOf(deps));
}

/** The default kill for a rested character: HP 0 and the Dead status (the system never marks a character dead on its own). */
export async function killActor(actor) {
  await actor.update({ "system.attributes.hp.value": 0 });
  await actor.toggleStatusEffect?.("dead", { active: true, overlay: true });
}

/** The default Drained setter: raises the condition to `value` through the system's own `increaseCondition`. */
export async function raiseCondition(actor, slug, value) {
  const current = Number(actor.getCondition?.(slug)?.value ?? 0) || 0;
  if (value > current) await actor.increaseCondition(slug, { value: value - current });
}

async function deleteEffects(actor, effects) {
  const ids = effects.map((e) => e.id).filter(Boolean);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  return ids.length;
}

/**
 * `pf2e.restForTheNight`: `deps`: isActiveGm, rollSave(actor, dc) -> { outcome } | null, setCondition(actor, slug, value), kill(actor), whisper(html), now.
 * Returns `{ rolled, whispered, ended, killed }`; never throws.
 */
export async function onRest(actor, deps = {}) {
  const out = { rolled: 0, whispered: 0, ended: 0, killed: false };
  try {
    if (!actor || !isGm(deps)) return out;
    const curses = wastingCursesOn(actor);
    if (!curses.length) return out;
    const wasRecent = wasRecovered(actor, deps);
    recovered.delete(actor.id);
    if (drainedValue(actor) === 0 && !wasRecent) {
      out.ended = await deleteEffects(actor, curses); // no Drained and none just taken by this rest: a stale curse
      return out;
    }
    const setCondition = deps.setCondition ?? raiseCondition;
    const kill = deps.kill ?? killActor;
    const player = actor.hasPlayerOwner === true;
    let restored = false;
    for (const fx of curses) {
      const flag = fx.flags?.[MODULE_ID]?.[WASTING_FLAG] ?? {};
      const dc = Number(flag.dc) || 26;
      const current = drainedValue(actor);
      const onFail = current + (restored ? 1 : 2);
      if (player) {
        await deps.whisper?.(`<p>${nameOf(actor)}'s full night's rest: the wasting curse (${fx.name}) needs a Fortitude DC ${dc} save. On a failure its Drained rises instead of falling: set it to Drained ${onFail}${onFail >= KILL_AT ? ` (that reaches ${KILL_AT}: ${nameOf(actor)} dies)` : ""}. On a success leave the normal recovery; when no Drained is left the curse ends (delete the effect).</p>`);
        out.whispered += 1;
        if (!restored) restored = true;
        continue;
      }
      let saved = null;
      try {
        saved = await deps.rollSave?.(actor, dc);
      } catch (err) {
        console.error(`${TAG} the wasting curse save failed:`, err?.message ?? err);
      }
      if (!saved) {
        await deps.whisper?.(`<p>${nameOf(actor)}'s wasting curse save (Fortitude DC ${dc}) could not be rolled: roll it by hand; on a failure set Drained to ${onFail}.</p>`);
        continue;
      }
      out.rolled += 1;
      if (saved.outcome !== "failure" && saved.outcome !== "criticalFailure") continue;
      restored = true;
      if (onFail >= KILL_AT) {
        await kill(actor);
        out.killed = true;
        await deps.whisper?.(`<p>${nameOf(actor)} failed the wasting curse save and would reach Drained ${KILL_AT}: it dies.</p>`);
        return out;
      }
      await setCondition(actor, "drained", onFail);
    }
    if (!player && drainedValue(actor) === 0) out.ended = await deleteEffects(actor, wastingCursesOn(actor)); // recovered: the curse ends
    return out;
  } catch (err) {
    console.error(`${TAG} the rest handler failed:`, err?.message ?? err);
    return out;
  }
}

/** `deleteItem`: a removed condition. Doomed gone ends the Death Grip curses; Drained gone is remembered for the rest hook. `{ ended }`; never throws. */
export async function onConditionDeleted(item, deps = {}) {
  const none = { ended: 0 };
  try {
    if (item?.type !== "condition" || !isGm(deps)) return none;
    const actor = actorOfItem(item);
    const slug = slugOf(item);
    if (!actor) return none;
    if (slug === "drained") {
      if (wastingCursesOn(actor).length) noteDrainedRecovery(actor, deps);
      return none;
    }
    if (slug === "doomed") {
      if (troopHasCondition(actor, "doomed")) return none;
      const curses = deathGripCursesOn(actor);
      return curses.length ? { ended: await deleteEffects(actor, curses) } : none;
    }
    return none;
  } catch (err) {
    console.error(`${TAG} ending the Death Grip curse failed:`, err?.message ?? err);
    return none;
  }
}

/** `deleteItem`: the Devour Life temporary-HP effect ended; the temporary HP it granted (at most its amount) go. `{ cleared }`; never throws. */
export async function onTempHpEffectDeleted(effect, deps = {}) {
  const none = { cleared: false };
  try {
    const flag = effect?.flags?.[MODULE_ID]?.[WASTING_TEMP_FLAG];
    if (!flag || !isGm(deps)) return none;
    const actor = actorOfItem(effect);
    const temp = Number(actor?.system?.attributes?.hp?.temp) || 0;
    if (!actor || temp <= 0 || temp > Number(flag.amount)) return none;
    await actor.update({ "system.attributes.hp.temp": 0 });
    return { cleared: true };
  } catch (err) {
    console.error(`${TAG} ending the Devour Life temporary HP failed:`, err?.message ?? err);
    return none;
  }
}

/** `createItem`: a creature carrying a Death Grip curse is made Dead: a GM note. `{ noted }`; never throws. */
export async function onDeathNote(item, deps = {}) {
  const none = { noted: false };
  try {
    if (item?.type !== "condition" || slugOf(item) !== "dead" || !isGm(deps)) return none;
    const actor = actorOfItem(item);
    const curses = actor ? deathGripCursesOn(actor) : [];
    if (!curses.length) return none;
    await deps.whisper?.(`<p>${nameOf(actor)} died under ${cap(curses[0].name ?? "a Death Grip curse")}: any attempt to raise it from the dead causes it to return as an unrisen (not modelled).</p>`);
    return { noted: true };
  } catch (err) {
    console.error(`${TAG} the unrisen note failed:`, err?.message ?? err);
    return none;
  }
}

/** Registers the three hooks. module.mjs calls this through safeRegister; `deps` default to the live world. */
export function registerCurseHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("deleteItem", async (item) => {
    await onConditionDeleted(item, deps);
    await onTempHpEffectDeleted(item, deps);
  });
  hooks.on("createItem", (item) => onDeathNote(item, deps));
  hooks.on("pf2e.restForTheNight", async (actor) => {
    await onRest(actor, deps);
    try {
      if (isGm(deps)) markHandled(actor, deps); // #3229: a relayed copy of this rest is then skipped
    } catch (err) {
      console.error(`${TAG} marking the rest handled failed:`, err?.message ?? err);
    }
  });
}
