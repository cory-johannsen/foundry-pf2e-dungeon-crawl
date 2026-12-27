/**
 * #2359: the constant Share Life effect of a bonded guardian (Chakanaj; Tattoo Guardian; Thorn Guardian). Pack text (pf2e 8.7.2), Bond with Host / Bond
 * with Ward: "While worn, the [guardian] establishes a constant Share Life effect with its host/ward." Share Life: "The target takes half damage from all
 * effects that deal Hit Point damage, and you take the remainder of the damage. When you take damage through this link, you don't apply any resistances,
 * weaknesses, or other abilities you have to that damage; you simply take that amount of damage. ... If either you or the target is reduced to 0 Hit
 * Points, any damage from this spell is resolved and then the spell ends." The 10-minute duration and the 30-foot range do not apply (shared space).
 *
 * #2827: a hit through `applyDamage` (the system's apply-damage button, the module's own damage paths) is split in the RAW order by share-life-seam.mjs:
 * halve first, then the host's IWR, the guardian taking the remainder. While such a call is in flight (`isSeamInFlight`) the pair below stands down, so a
 * hit is never split twice. The pair is the FALLBACK for direct HP writes (a GM's edit, a third-party update) and for a client that is not the active GM,
 * where no `applyDamage` call exists to halve first; D1 applies only to those.
 *
 * RECORDED DEVIATION D1 (owner decision on #2359, 2026-12-14, option c; now only the fallback): this module splits the damage that LANDED on the host AFTER the host's own
 * immunities, weaknesses and resistances (`options.damageTaken`, or the stashed net HP drop). RAW, and the pf2e system's own order, is the reverse: halve
 * first, then the host's IWR. Example: the host has resistance 5 to fire and takes 20 fire damage. RAW: the host takes half (10), resists 5 and loses 5;
 * the guardian takes the remainder, 10, with no IWR. This module: 15 lands on the host, so the host loses 7 and the guardian 8. The two agree whenever the
 * host has no IWR that applies to the damage. The reason is the seam: the preUpdateActor/updateActor pair only sees the post-IWR HP change. The RAW order is tracked
 * in #2827.
 *
 * Shape: a pair on the stashed-HP pattern of fated-duel-guards.mjs. preUpdateActor stashes the host's HP before an update that sets it; updateActor (the
 * active GM) works out D, puts the host back to "its pre-hit HP minus its half" (`pf2edcShareLifeRevert`) and writes the guardian's remainder as a plain HP
 * write (`pf2edcShareLifeGuardian`, no IWR, temp HP first). Both writes carry an option so the pair never splits its own writes.
 *
 * Imports nothing from dungeon-combat.mjs (#2388) or bond-lifecycle.mjs (bond-lifecycle registers the pair and passes `guardiansBondedTo` in as `deps`).
 */
import { readBond, bondTargetToken } from "./bond.mjs";
import { whisperGmContent } from "./combat-primitives.mjs";
import { recordDamageTakenFor } from "./damage-taken-record.mjs"; // #2833: these direct NPC HP writes carry no damageTaken option

const MODULE_ID = "pf2e-dungeon-crawl";
export const SHARE_LIFE_BEFORE = "pf2edcShareLifeBefore";
export const SHARE_LIFE_REVERT = "pf2edcShareLifeRevert";
export const SHARE_LIFE_GUARDIAN = "pf2edcShareLifeGuardian";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const seamInFlight = new Map(); // #2827: host actor id -> seam calls in flight (the pair below stands down while > 0)
/** #2827: marks `actor` as inside a seam `applyDamage` call; returns the function that clears the mark. */
export function markSeamInFlight(actor) {
  const id = actor?.id ?? actor?.uuid ?? null;
  if (id === null) return () => {};
  seamInFlight.set(id, (seamInFlight.get(id) ?? 0) + 1);
  return () => {
    const n = (seamInFlight.get(id) ?? 1) - 1;
    if (n > 0) seamInFlight.set(id, n);
    else seamInFlight.delete(id);
  };
}
export const isSeamInFlight = (actor) => seamInFlight.has(actor?.id ?? actor?.uuid ?? null);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const warn = (what, err) => console.warn(`${MODULE_ID} | #2359: ${what}:`, err?.message ?? err);
const isGm = (deps) => (deps?.isActiveGm ?? (() => !!(globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM)))() === true;
const hpPair = (hp) => ({ value: isNum(hp?.value) ? hp.value : NaN, temp: isNum(hp?.temp) ? hp.temp : 0 });
const hpChanges = (changes) => changes?.system?.attributes?.hp;

/**
 * D: the damage that landed on the host (after its own IWR, see D1). `damageTaken` when it is a positive number (pf2e's `totalApplied`: temp HP absorbed
 * included, positive for damage); a number <= 0 is a heal and gives 0; else the net drop of value + temp from `before` to `after`. 0 for a heal, no change
 * or unreadable state.
 */
export function landedDamage({ damageTaken, before, after } = {}) {
  if (isNum(damageTaken)) return damageTaken > 0 ? damageTaken : 0;
  const b = hpPair(before);
  const a = hpPair(after);
  if (!isNum(b.value) || !isNum(a.value)) return 0;
  return Math.max(0, b.value + b.temp - (a.value + a.temp));
}

const takeFrom = ({ value, temp }, amount) => {
  const fromTemp = Math.min(temp, amount);
  return { value: Math.max(0, value - (amount - fromTemp)), temp: temp - fromTemp };
};

/**
 * The split of D (D1: the damage that landed on the host after its own IWR). The host takes `floor(D / 2)` applied to its PRE-hit state; the guardian takes
 * `D - floor(D / 2)` applied to its current state as a plain HP loss (no resistance, weakness or immunity: "you simply take that amount of damage"). Temp
 * HP first on each side, `value` never below 0. `hostTaken` + `guardianTaken` is D. `host` / `guardian` are the resulting plain `{ value, temp }`.
 */
export function splitDamage({ damage, host, guardian }) {
  const d = isNum(damage) && damage > 0 ? Math.floor(damage) : 0;
  const hostTaken = Math.floor(d / 2);
  const guardianTaken = d - hostTaken;
  const nextHost = takeFrom(hpPair(host), hostTaken);
  const nextGuardian = takeFrom(hpPair(guardian), guardianTaken);
  return { host: nextHost, guardian: nextGuardian, hostTaken, guardianTaken, hostZero: nextHost.value === 0, guardianZero: nextGuardian.value === 0 };
}

/** Whether a guardian's bond lets Share Life act: a `bonded` record with a live host, HP above 0, not defeated, and the update is not this module's own write. */
export function isSplitEligible({ bondState, hostLive, guardianHp, guardianDefeated, ownWrite } = {}) {
  return bondState === "bonded" && hostLive === true && isNum(guardianHp) && guardianHp > 0 && guardianDefeated !== true && ownWrite !== true;
}

const tokensOf = (actor) => {
  if (actor?.token) return [actor.token];
  try {
    return Array.from(actor?.getActiveTokens?.(false, true) ?? []);
  } catch {
    return [];
  }
};

/** The first live bonded guardian of the host actor (`{ hostToken, guardian }`, `guardian` a token document), or null. `deps.guardiansBondedTo(scene, hostTokenId)` is injected by bond-lifecycle.mjs. */
export function findGuardian(actor, deps) {
  const scan = deps?.guardiansBondedTo;
  if (typeof scan !== "function") return null;
  for (const hostToken of tokensOf(actor)) {
    const scene = hostToken?.parent;
    if (!scene || !hostToken.id) continue;
    for (const guardian of scan(scene, hostToken.id)) {
      const ga = guardian?.actor;
      if (!ga || ga === actor) continue;
      const eligible = isSplitEligible({
        bondState: readBond(ga, scene)?.state,
        hostLive: bondTargetToken(ga, scene)?.id === hostToken.id,
        guardianHp: ga.system?.attributes?.hp?.value,
        guardianDefeated: guardian.combatant?.isDefeated === true || (ga.statuses?.has?.("dead") ?? false),
        ownWrite: false,
      });
      if (eligible) return { hostToken, guardian };
    }
  }
  return null;
}

/**
 * preUpdateActor: remembers the host's HP (`{ value, temp }`) in `options` before an update that sets `hp.value` or `hp.temp`, only when the actor is the host
 * of a live bonded guardian and the update is not this module's own write. Never throws.
 */
export function stashShareLifeHp(actor, changes, options, deps = {}) {
  try {
    if (!actor || !options || typeof options !== "object" || options[SHARE_LIFE_REVERT] || options[SHARE_LIFE_GUARDIAN] || isSeamInFlight(actor)) return;
    const hp = hpChanges(changes);
    if (!isNum(hp?.value) && !isNum(hp?.temp)) return;
    if (!findGuardian(actor, deps)) return;
    const before = hpPair(actor.system?.attributes?.hp);
    if (isNum(before.value)) options[SHARE_LIFE_BEFORE] = before;
  } catch (err) {
    warn("stashing the host's HP failed", err);
  }
}

export const isActiveGm = isGm;
const note = (deps, html) => (deps?.whisper ?? whisperGmContent)(html).catch?.(() => {});

/**
 * updateActor (active GM): when a host with a live bonded guardian took damage, D = the damage that landed (D1, see the file header), the host is put back
 * to its pre-hit HP minus floor(D / 2) and the guardian takes the remainder; a whispered GM card names both. The pre-hit state is the stash from the
 * preUpdateActor half (no stash: nothing to do). If a side reaches 0 HP the split is still resolved in full; later hits are not split (the guardian is at
 * 0 HP, or #2011 frees it when the host is defeated). `{ handled, split }`; never throws. A failed host put-back skips the guardian write; a failed
 * guardian write leaves the host put back; each posts a GM note.
 */
export async function handleShareLifeHpChange({ actor, changes, options, deps = {} } = {}) {
  const none = { handled: false, split: null };
  try {
    if (!actor || !options || options[SHARE_LIFE_REVERT] || options[SHARE_LIFE_GUARDIAN] || !isGm(deps) || isSeamInFlight(actor)) return none;
    const hp = hpChanges(changes);
    if (!isNum(hp?.value) && !isNum(hp?.temp)) return none;
    const before = options[SHARE_LIFE_BEFORE];
    if (!isNum(before?.value)) return none;
    const damage = landedDamage({ damageTaken: options.damageTaken, before, after: actor.system?.attributes?.hp });
    if (damage <= 0) return none;
    const found = findGuardian(actor, deps);
    if (!found) return none;
    const ga = found.guardian.actor;
    const split = splitDamage({ damage, host: before, guardian: ga.system?.attributes?.hp });
    const hostName = esc(found.hostToken.name ?? actor.name);
    const guardianName = esc(found.guardian.name ?? ga.name);
    try {
      await actor.update({ "system.attributes.hp.value": split.host.value, "system.attributes.hp.temp": split.host.temp }, { [SHARE_LIFE_REVERT]: true });
    } catch (err) {
      warn(`putting ${hostName} back to its half failed`, err);
      await note(deps, `<p><strong>Share Life:</strong> ${hostName} took ${damage} damage that could not be shared with ${guardianName}: apply ${split.guardianTaken} to ${guardianName} by hand and give ${split.guardianTaken} back to ${hostName}.</p>`);
      return { handled: true, split: null };
    }
    try {
      await ga.update({ "system.attributes.hp.value": split.guardian.value, "system.attributes.hp.temp": split.guardian.temp }, { [SHARE_LIFE_GUARDIAN]: true });
    } catch (err) {
      warn(`writing ${guardianName}'s share failed`, err);
      await note(deps, `<p><strong>Share Life:</strong> ${guardianName}'s ${split.guardianTaken} damage could not be applied: take it off its Hit Points by hand.</p>`);
      return { handled: true, split: null };
    }
    await recordDamageTakenFor(ga, split.guardianTaken); // #2833: the guardian's share is damage it took
    await recordDamageTakenFor(actor, split.hostTaken); // #2833: so is the host's own share (a direct GM edit carried no damageTaken)
    const ends = split.hostZero || split.guardianZero ? ` ${split.hostZero ? hostName : guardianName} is at 0 Hit Points: Share Life ends.` : "";
    await note(deps, `<p><strong>Share Life:</strong> ${damage} damage to ${hostName}: ${hostName} takes ${split.hostTaken}, ${guardianName} takes ${split.guardianTaken} (no resistances).${ends}</p>`);
    return { handled: true, split };
  } catch (err) {
    console.error(`${MODULE_ID} | #2359: Share Life failed:`, err?.message ?? err);
    return none;
  }
}

/**
 * #2827: the guardian's share from the seam: `amount` taken as a plain HP loss (no IWR, temp HP first) through the marked guardian write, recorded as damage
 * the guardian took. `{ guardianTaken, guardianZero }`; throws when the write fails (the seam turns that into a GM note).
 */
export async function writeGuardianShare(guardianActor, amount) {
  const next = takeFrom(hpPair(guardianActor.system?.attributes?.hp), amount);
  await guardianActor.update({ "system.attributes.hp.value": next.value, "system.attributes.hp.temp": next.temp }, { [SHARE_LIFE_GUARDIAN]: true });
  await recordDamageTakenFor(guardianActor, amount);
  return { guardianTaken: amount, guardianZero: next.value === 0 };
}
