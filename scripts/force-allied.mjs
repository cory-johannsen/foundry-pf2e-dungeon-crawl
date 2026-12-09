/**
 * #1443: "allied with the party" forces. Marking a non-party force allied sets
 * `allied: true` and `flipped: { [tokenId]: originalDisposition }` on its
 * `forces` table entry and flips its tokens to disposition 1 (friendly). The
 * forceId flag is left on the tokens, so forceIdOf (which already reports a
 * friendly token as party) makes every hostility consumer treat them as
 * party-side with no further change. Un-allying restores only the recorded
 * tokens to their recorded dispositions. Hostility pairings are never touched.
 *
 * Only the active GM writes. The table is written BEFORE any token flip when
 * allying (a crash mid-way leaves a recorded entry rather than an unrecorded
 * friendly token) and AFTER the restores when un-allying (so `flipped` is
 * still available if a restore is interrupted). Writes log on failure and
 * never throw into hooks.
 */
import { applyAlliedEdit, forcesWriteValue, isAlliedForce, PARTY_FORCE, rawForceIdOf, readForces } from "./force-hostility.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FRIENDLY = 1;

const defaultIsActiveGm = () => !!globalThis.game?.users?.activeGM?.isSelf;

// Serialize table read-modify-writes: createCombatant fires once per joiner and
// several can land in one batch; each must see the previous one's write.
let queue = Promise.resolve();
const enqueue = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

const tokenOf = (c) => c?.token ?? null;

function findToken(combat, tokenId) {
  for (const c of combat?.combatants ?? []) {
    if (tokenOf(c)?.id === tokenId) return tokenOf(c);
  }
  return combat?.scene?.tokens?.get?.(tokenId) ?? null;
}

// PF2e (8.5.0, TokenDocumentPF2e.prepareBaseData) overwrites `token.disposition`
// with a value derived from the actor's `system.details.alliance` (party ->
// friendly, opposition -> hostile, none -> neutral), so writing only the token's
// source disposition would not stick. The flip therefore writes the actor's
// alliance (an unlinked token's synthetic actor writes to its own delta) and also
// the token source disposition so the stored value agrees. PF2e's own
// isAllyOf/isEnemyOf and flanking read the alliance, so they follow too. A
// dispositions -> alliance mapping is exact for the three states we restore.
const ALLIANCE_FOR_DISPOSITION = { 1: "party", [-1]: "opposition", 0: null };

async function updateToken(token, disposition) {
  try {
    if (token.actor?.update && Object.hasOwn(ALLIANCE_FOR_DISPOSITION, disposition)) {
      await token.actor.update({ "system.details.alliance": ALLIANCE_FOR_DISPOSITION[disposition] });
    }
    await token.update({ disposition });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1443: setting disposition on token ${token?.id} failed:`, err?.message ?? err);
    return false;
  }
}

export async function setForceAllied(combat, forceId, allied, deps = {}) {
  const isActiveGm = deps.isActiveGm ?? defaultIsActiveGm;
  if (!isActiveGm()) return { ok: false, flipped: [], reason: "not-gm" };
  return enqueue(async () => {
    const forces = readForces(combat);
    if (!forces) return { ok: false, flipped: [], reason: "no-table" };
    if (forceId === PARTY_FORCE || !Object.hasOwn(forces, forceId)) {
      return { ok: false, flipped: [], reason: "unknown-force" };
    }
    try {
      if (allied) {
        const toFlip = [];
        const map = {};
        for (const c of combat.combatants ?? []) {
          const t = tokenOf(c);
          if (!t || rawForceIdOf(t) !== forceId || t.disposition === FRIENDLY) continue;
          toFlip.push(t);
          map[t.id] = t.disposition;
        }
        const { forces: next, changed } = applyAlliedEdit(forces, forceId, true, map);
        if (changed) await combat.setFlag(MODULE_ID, "forces", forcesWriteValue(forces, next));
        const flipped = [];
        for (const t of toFlip) if (await updateToken(t, FRIENDLY)) flipped.push(t.id);
        return { ok: true, flipped };
      }
      const recorded = forces[forceId]?.flipped ?? {};
      const restored = [];
      for (const [tokenId, original] of Object.entries(recorded)) {
        const t = findToken(combat, tokenId);
        if (t && (await updateToken(t, original))) restored.push(tokenId);
      }
      const { forces: next, changed } = applyAlliedEdit(forces, forceId, false, {});
      if (changed) await combat.setFlag(MODULE_ID, "forces", forcesWriteValue(forces, next));
      return { ok: true, flipped: restored };
    } catch (err) {
      console.error(`${MODULE_ID} | #1443: writing the allied force state failed:`, err?.message ?? err);
      return { ok: false, flipped: [], reason: "write-failed" };
    }
  });
}

/**
 * createCombatant: a token carrying an allied force's forceId flag that joins
 * late (a reinforcement dropped on the scene, a re-added combatant) becomes
 * friendly and is recorded in `flipped`. A token without the flag -- e.g. a
 * summon -- never inherits the allied state.
 */
export async function handleCombatantCreatedForAlliedForce(combatant, deps = {}) {
  try {
    const isActiveGm = deps.isActiveGm ?? defaultIsActiveGm;
    if (!combatant || !isActiveGm()) return;
    const token = tokenOf(combatant);
    const combat = combatant.parent ?? combatant.combat;
    const forceId = rawForceIdOf(token);
    if (!token || !combat || !forceId || token.disposition === FRIENDLY) return;
    await enqueue(async () => {
      const forces = readForces(combat);
      if (!isAlliedForce(forces, forceId)) return;
      const { forces: next, changed } = applyAlliedEdit(forces, forceId, true, { [token.id]: token.disposition });
      if (changed) await combat.setFlag(MODULE_ID, "forces", forcesWriteValue(forces, next));
      await updateToken(token, FRIENDLY);
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1443: flipping a late joiner failed:`, err?.message ?? err);
  }
}
