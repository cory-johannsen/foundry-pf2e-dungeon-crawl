/**
 * #1965: Sanguine Rain's bleed lock: "While in the area, a creature taking persistent bleed damage cannot end that
 * condition, even if it spends actions to attempt a flat check to do so."
 *
 * The system recovers by ConditionPF2e#rollRecovery (pf2e 8.7.2): a flat check through a statistic with slug
 * `pd-recovery` (type `flat-check`, `extraRollOptions` = the condition's `getRollOptions("item")`, which holds
 * `item:damage:type:<type>`), and it lowers the condition only when the returned roll succeeds. Cancelling that
 * `Check.roll` (check-roll-install.mjs) therefore blocks exactly the flat check and nothing else; healing and any
 * other removal never go through it. The module's own flat check (Wallow's recoverFromPersistent in
 * dungeon-combat.mjs) does not use `Check.roll`, so it asks `bleedLockedRecovery` directly.
 *
 * A zone is locked when its Region zone flag (prose-zones.mjs) has `bleedLock === true` and the creature's token
 * centre (light-adapter.mjs `tokenPoint`) is inside it. The zone ends through #1762's expiry, which deletes the
 * Region, and the lock ends with it. Read-only: runs on any client (a player's own roll happens on their client).
 */
import { tokenPoint } from "./light-adapter.mjs";
import { CHECK_ROLL_CANCELLED } from "./check-roll-intercept.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const zoneFlag = (region) => region?.getFlag?.(MODULE_ID, "zone") ?? region?.flags?.[MODULE_ID]?.zone ?? null;

/** Whether some zone Region containing `point` has `bleedLock === true`. Unreadable Regions are skipped; never throws. */
export function bleedLockedAt(scene, point) {
  try {
    for (const region of listOf(scene?.regions)) {
      try {
        if (zoneFlag(region)?.bleedLock === true && region.testPoint(point)) return true;
      } catch {
        // an unreadable Region is skipped
      }
    }
  } catch {
    // an unreadable scene is not locked
  }
  return false;
}

/** The roll is the system's persistent-damage recovery flat check for a bleed condition. `context.options` is a Set
 * live and an Array in fixtures; the bleed type is read from the condition's own roll options. */
export function isBleedRecovery(check, context) {
  try {
    if (context?.type !== "flat-check" || check?.slug !== "pd-recovery") return false;
    return Array.from(context.options ?? []).includes("item:damage:type:bleed");
  } catch {
    return false;
  }
}

/** The token document of a roll context (a Token placeable keeps it under `.document`). */
const tokenDocOf = (token) => token?.document ?? token ?? null;

const lockedToken = (tokenDoc, getScene) => {
  const scene = tokenDoc?.parent ?? getScene?.() ?? null;
  const point = scene ? tokenPoint(scene, tokenDoc) : null;
  return !!point && bleedLockedAt(scene, point);
};

/**
 * `(check, context) => { [CHECK_ROLL_CANCELLED]: true } | null` for check-roll-install.mjs: cancels a bleed
 * recovery flat check rolled by a creature standing in a bleedLock zone and tells the roller. Anything unreadable
 * lets the roll through.
 */
export function bleedLockIntercept({ getScene = () => globalThis.canvas?.scene ?? globalThis.game?.scenes?.active ?? null, notify } = {}) {
  const warn = notify ?? (() => globalThis.ui?.notifications?.warn(globalThis.game?.i18n?.localize?.("PF2EDC.BleedLock.Cancelled") ?? "Sanguine Rain: persistent bleed damage can't be ended while you are in the rain"));
  return (check, context) => {
    try {
      if (!isBleedRecovery(check, context)) return null;
      const tokenDoc = tokenDocOf(context.token);
      if (!tokenDoc || !lockedToken(tokenDoc, getScene)) return null;
    } catch {
      return null;
    }
    try {
      warn();
    } catch {
      // the warning is a courtesy; the lock stands
    }
    return { [CHECK_ROLL_CANCELLED]: true };
  };
}

/**
 * For the module's own flat check (`recoverFromPersistent`): `{ text }` when `condition` is persistent bleed damage
 * and the combatant stands in a bleedLock zone (no roll is made), else null.
 */
export function bleedLockedRecovery(combatant, condition) {
  try {
    if (condition?.system?.persistent?.damageType !== "bleed") return null;
    const tokenDoc = tokenDocOf(combatant?.token);
    if (!tokenDoc) return null;
    const scene = tokenDoc.parent ?? combatant?.combat?.scene ?? null;
    const point = scene ? tokenPoint(scene, tokenDoc) : null;
    if (!point || !bleedLockedAt(scene, point)) return null;
    return { text: `${combatant?.actor?.name ?? combatant?.name ?? "the creature"}: the rain keeps persistent bleed damage from ending` };
  } catch {
    return null;
  }
}
