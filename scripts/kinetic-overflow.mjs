/**
 * #2915: the overflow trait for an agent-controlled kineticist (Rage of Elements pg. 15). Using an overflow impulse deactivates the
 * kinetic aura until it is revitalized (Channel Elements), and only one overflow impulse may be used per round, even after the aura
 * returns. The overflow trait is read from the impulse item itself (a candidate's gating traits drop it). Never imports dungeon-combat.mjs.
 */
import { findFeatItem } from "./combat-primitives.mjs";
import { KINETIC_SLUGS, MODULE_ID } from "./kinetic-state.mjs";

const FLAG = "overflowRound";

/** True when the item's own trait list carries `overflow`. */
export function isOverflowImpulseItem(item) {
  const traits = item?.system?.traits?.value;
  return Array.isArray(traits) && traits.includes("overflow");
}

/** The combat round an overflow impulse last ran for `actor`, or null. */
export function overflowRoundOf(actor) {
  try {
    const stored = actor?.getFlag?.(MODULE_ID, FLAG) ?? actor?.flags?.[MODULE_ID]?.[FLAG];
    return Number.isInteger(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** True when no overflow impulse has run in `round` (an unknown round never blocks). */
export function overflowAvailable(actor, round) {
  return !Number.isInteger(round) || overflowRoundOf(actor) !== round;
}

/** Records that an overflow impulse ran in `round` (never throws; true when written). */
export async function markOverflowUsed(actor, round) {
  try {
    if (!Number.isInteger(round)) return false;
    await actor.setFlag(MODULE_ID, FLAG, round);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2915: could not record the overflow impulse:`, err?.message ?? err);
    return false;
  }
}

/** Deletes the kinetic aura effect (never throws; true when one was deleted). */
export async function deactivateKineticAura(actor) {
  try {
    const effects = actor?.itemTypes?.effect ?? [];
    const aura = [...effects].find((e) => (e?.system?.slug ?? e?.slug) === KINETIC_SLUGS.auraEffect);
    if (!aura) return false;
    await actor.deleteEmbeddedDocuments("Item", [aura.id]);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2915: could not deactivate the kinetic aura:`, err?.message ?? err);
    return false;
  }
}

/** After an executed action: an overflow impulse records its round, then drops the aura. Never throws. */
export async function afterOverflowImpulse(actor, candidate, executionResult, { combat } = {}) {
  const none = { overflow: false, deactivated: false };
  try {
    if (executionResult?.performed !== true) return none;
    const item = findFeatItem(actor, candidate?.itemId);
    if (!isOverflowImpulseItem(item)) return none;
    await markOverflowUsed(actor, combat?.round);
    return { overflow: true, deactivated: await deactivateKineticAura(actor) };
  } catch {
    return none;
  }
}
