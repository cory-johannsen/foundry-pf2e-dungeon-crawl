/**
 * #1065: corpses of dead party characters. A character that dies leaves the
 * same token-flag corpse record a defeated NPC does (see corpses.mjs), so the
 * corpse abilities (#982 Consume Flesh/Feed, #1062 Collect Brain, ...) can
 * use it; reviving the character clears it. Gated by the world setting
 * `deadPcCorpses` (corpses.mjs `pcCorpsesEnabled`).
 */
import { buildCorpseRecord, readCorpseRecord, pcCorpsesEnabled } from "./corpses.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "corpse";

/**
 * Whether a party character is dead.
 *
 * Discovery (#1065, read in the installed pf2e 8.5.0 source, pf2e.mjs):
 * the system marks a creature dead with the core `dead` STATUS EFFECT -- the
 * base actor `get isDead()` is `this.statuses.has("dead")` and the creature
 * override adds the 0-HP-without-dying/unconscious case. The status is applied
 * by `Combatant#toggleDefeated` -> `actor.toggleStatusEffect("dead", {overlay})`
 * and by the token HUD, and removed again by `ActorPF2e#_onUpdate` when HP
 * rises above 0 on a dead actor. `system.attributes.dying.max` is already
 * `4 - doomed` (the dying max is reduced by the doomed value). So the signal
 * is `actor.statuses.has("dead")`; documented fallback for a PC that reached
 * its dying limit without the status yet: `dying.value >= 4 - doomed`. A
 * merely-downed character (dying below its limit) is NOT dead.
 */
export function isPcDead(actor) {
  if (!actor) return false;
  if (actor.statuses?.has?.("dead")) return true;
  const dying = actor.system?.attributes?.dying;
  const value = Number(dying?.value ?? 0);
  if (!(value > 0)) return false;
  const doomed = Number(actor.getCondition?.("doomed")?.value ?? 0) || 0;
  // dying.max already has doomed subtracted; take the stricter of the two.
  const limit = Math.min(4 - doomed, Number.isFinite(Number(dying?.max)) ? Number(dying.max) : 4);
  return value >= Math.max(limit, 1);
}

/** The actor's token documents (dependent first, then active placeables). */
function actorTokens(actor) {
  let tokens = null;
  try {
    tokens = actor.getDependentTokens?.();
  } catch {
    tokens = null;
  }
  if (!tokens) tokens = actor.getActiveTokens?.() ?? [];
  return Array.from(tokens, (t) => t?.document ?? t).filter(Boolean);
}

/**
 * Writes a corpse record on every token of `actor` that lacks one (idempotent;
 * an existing record is never overwritten). Returns the number written.
 */
export async function writePcCorpseRecords(actor, { now = globalThis.game?.time?.worldTime, round = globalThis.game?.combat?.round ?? null } = {}) {
  if (!actor || !pcCorpsesEnabled()) return 0;
  if (!Number.isFinite(now)) return 0;
  const tokens = actorTokens(actor);
  if (!tokens.length) {
    console.debug(`pf2e-dungeon-crawl | #1065: ${actor.name} died with no token; no corpse record`);
    return 0;
  }
  let written = 0;
  for (const token of tokens) {
    try {
      if (typeof token.setFlag !== "function" || token.getFlag?.(MODULE_ID, FLAG)) continue;
      await token.setFlag(MODULE_ID, FLAG, buildCorpseRecord({ actor, token }, { now, round }));
      written += 1;
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | #1065: writing a party corpse record failed:", err?.message ?? err);
    }
  }
  return written;
}

/** Removes the `pc: true` corpse records from `actor`'s tokens. Returns the count. */
export async function clearPcCorpseRecords(actor) {
  if (!actor) return 0;
  let cleared = 0;
  for (const token of actorTokens(actor)) {
    try {
      if (!readCorpseRecord(token)?.pc) continue;
      await token.unsetFlag(MODULE_ID, FLAG);
      cleared += 1;
    } catch (err) {
      console.warn("pf2e-dungeon-crawl | #1065: clearing a party corpse record failed:", err?.message ?? err);
    }
  }
  return cleared;
}

const isActiveGm = () => !!globalThis.game?.users?.activeGM?.isSelf;

/** Hook body for a death signal. GM client only; character actors only; each
 * error is swallowed and logged. `assumeDead` skips the isPcDead check for a
 * signal that itself means death (a combatant marked defeated). */
export async function onPcDeadSignal(actor, { assumeDead = false } = {}) {
  try {
    if (!isActiveGm() || actor?.type !== "character") return 0;
    if (!assumeDead && !isPcDead(actor)) return 0;
    return await writePcCorpseRecords(actor);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1065: party corpse write failed:", err?.message ?? err);
    return 0;
  }
}

/** Hook body for a revival signal: clears the records when the character is no longer dead. */
export async function onPcReviveSignal(actor) {
  try {
    if (!isActiveGm() || actor?.type !== "character") return 0;
    if (isPcDead(actor)) return 0;
    return await clearPcCorpseRecords(actor);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1065: party corpse clear failed:", err?.message ?? err);
    return 0;
  }
}
