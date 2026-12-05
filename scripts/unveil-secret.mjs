/**
 * #1612: Unveil Secret (Whisper Dragon). A failed Will save makes the target
 * Frightened 1 and gives it a module marker effect "Unveil Secret". While the
 * marker lives the target cannot reduce its Frightened (the lock below); the
 * dragon may spend its reaction on one of the target's checks to make it roll
 * twice and take the lower result (misfortune), which ends the marker. The
 * reveal itself rides the Check.roll wrapper (check-roll-intercept.mjs).
 *
 * The lock covers every path that lowers Frightened: the module's own
 * end-of-turn decay (#943, decayFrightenedAtEndOfTurn -- the PF2e system does
 * NOT decay Frightened itself, verified in pf2e 8.7.2 where
 * ConditionPF2e#onEndTurn only handles persistent damage) asks isFrightenedLocked;
 * `preUpdateItem` cancels a lowered value (`decreaseCondition` and the condition
 * badge both go through ConditionManager.updateConditionValue ->
 * item.update); `preDeleteItem` cancels the deletion that a reduction to 0 (or
 * a plain removal) performs, but only for a non-GM user: a counteract or the GM
 * removing the condition is indistinguishable from a reduction to 0, so a GM is
 * never blocked and deleting the marker effect is the GM's escape hatch.
 *
 * Pure rules plus thin handlers; no imports (the marker is created through an
 * injected `createEffect`, so save-outcome-effects.mjs can import this file).
 */

const MODULE_ID = "pf2e-dungeon-crawl";

/** The module flag on the marker effect. */
export const UNVEIL_SECRET_FLAG = "unveilSecret";

const markerFlag = (effect) => effect?.flags?.[MODULE_ID]?.[UNVEIL_SECRET_FLAG] ?? null;

/** A live Unveil Secret marker on `actor` (any marker not yet expired), or null. */
export function markerOf(actor, { condition = null } = {}) {
  const effects = actor?.itemTypes?.effect ?? [];
  for (const e of effects) {
    const flag = markerFlag(e);
    if (!flag || e.isExpired) continue;
    if (condition && flag.lockedCondition !== condition) continue;
    return e;
  }
  return null;
}

/** Whether a live marker currently locks `actor`'s Frightened. */
export function isFrightenedLocked(actor) {
  return !!markerOf(actor, { condition: "frightened" });
}

const isFrightenedCondition = (item) => item?.type === "condition" && item?.slug === "frightened";

function changedValue(changes) {
  const flat = changes?.["system.value.value"];
  if (flat !== undefined) return flat;
  return changes?.system?.value?.value;
}

/** Pure: does this update lower a Frightened value while a marker lives? */
export function shouldBlockFrightenedChange({ item, changes, markerLive }) {
  if (!markerLive || !isFrightenedCondition(item)) return false;
  const next = Number(changedValue(changes));
  const prev = Number(item?.system?.value?.value);
  if (changedValue(changes) === undefined || !Number.isFinite(next) || !Number.isFinite(prev)) return false;
  return next < prev;
}

/** Pure: is this deletion of Frightened blocked? Only a non-GM user's, while a marker lives. */
export function shouldBlockFrightenedDelete({ item, markerLive, isGm }) {
  return !!markerLive && !isGm && isFrightenedCondition(item);
}

const actorOfItem = (item) => item?.actor ?? item?.parent ?? null;

/** `preUpdateItem`: returns false (cancel) when the update lowers a locked Frightened. */
export function handlePreUpdateItem(item, changes) {
  try {
    if (!isFrightenedCondition(item)) return undefined;
    const markerLive = isFrightenedLocked(actorOfItem(item));
    return shouldBlockFrightenedChange({ item, changes, markerLive }) ? false : undefined;
  } catch (err) {
    console.error(`${MODULE_ID} | #1612: Frightened lock (update) failed:`, err?.message ?? err);
    return undefined;
  }
}

/** `preDeleteItem`: returns false (cancel) for a non-GM deletion of a locked Frightened. */
export function handlePreDeleteItem(item, _options, userId, { users = globalThis.game?.users } = {}) {
  try {
    if (!isFrightenedCondition(item)) return undefined;
    const markerLive = isFrightenedLocked(actorOfItem(item));
    const isGm = users?.get?.(userId)?.isGM === true;
    return shouldBlockFrightenedDelete({ item, markerLive, isGm }) ? false : undefined;
  } catch (err) {
    console.error(`${MODULE_ID} | #1612: Frightened lock (delete) failed:`, err?.message ?? err);
    return undefined;
  }
}

/** AI policy: reveal on the creature's attack roll or saving throw, hold on
 * every other check (a hold on a skill or Perception check consumes nothing). */
export function aiRevealPolicy(rollContext) {
  const type = rollContext?.type;
  return type === "attack-roll" || type === "saving-throw";
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/**
 * Creates the "Unveil Secret" marker on `ctx.target`, replacing an earlier one
 * from the same dragon. `deps.createEffect` is createTimedEffectFromRules
 * (injected: this file imports no module code). Returns the created marker.
 */
export async function applyUnveilSecret(ctx, effect, { createEffect }) {
  const targetActor = ctx.target?.actor;
  const sourceTokenId = ctx.combatant?.token?.id ?? null;
  const stale = (targetActor?.itemTypes?.effect ?? []).filter((e) => {
    const flag = markerFlag(e);
    return flag && flag.sourceTokenId === sourceTokenId;
  });
  if (stale.length) await targetActor.deleteEmbeddedDocuments("Item", stale.map((e) => e.id));
  const dragon = ctx.combatant?.name ?? "the dragon";
  return createEffect(ctx.combatant, ctx.item, ctx.target, [], effect.durationSeconds ?? 60, {
    name: "Unveil Secret",
    description: `<p>${esc(dragon)} knows an embarrassing secret of this creature. Its Frightened can't be reduced for 1 minute or until the dragon reveals the secret. As a reaction when this creature attempts a check, the dragon can reveal the secret: the creature rolls twice and takes the lower result (misfortune), which ends this effect.</p>`,
    flags: {
      [MODULE_ID]: {
        agentSelfEffect: true,
        saveOutcome: { kind: "unveilSecret" },
        [UNVEIL_SECRET_FLAG]: {
          sourceTokenId,
          sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
          sourceCombatantId: ctx.combatant?.id ?? null,
          lockedCondition: "frightened",
        },
      },
    },
  });
}
