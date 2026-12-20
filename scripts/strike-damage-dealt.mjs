/**
 * #3058: how much damage a Strike really dealt. The Strike executors report only an outcome string, so "the Strike hit" was all the records said
 * (recordLastAction's `dealtDamage`, #1688's event `damagedIds`). A hit fully absorbed by resistance or immunity deals no damage ("if the Strike
 * damages" = the target takes damage), but damage taken by temporary HP is still damage taken.
 *
 * The measure is the target's hit points (`hp.value` + `hp.temp`, the sum applyDamage lowers, temp HP first) before the action and after it:
 * `hitPointSnapshot` reads every combatant, `annotateDamaged` sets `damaged` on each hit Strike record. With ONE hit on a target the drop is exactly
 * that Strike's damage. With SEVERAL hits on one target a drop cannot be split between them (the executors do not report per Strike), so the records
 * stay unmeasured (`damaged` unset, read as "hit") and only "nothing lost" is certain (all false). A miss, an unreadable actor or a target outside the
 * snapshot stays unmeasured. Pure: no Foundry and no imports.
 */

const HIT = new Set(["success", "criticalSuccess"]);

function hitPointsOrNull(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || !Number.isFinite(Number(hp.value))) return null;
  return Number(hp.value) + (Number(hp.temp) || 0);
}

/** `Map<combatantId, hp + temp>` for every combatant whose hit points are readable (a null actor is left out). Never throws. */
export function hitPointSnapshot(combat) {
  const out = new Map();
  try {
    for (const c of combat?.combatants ?? []) {
      const hp = hitPointsOrNull(c?.actor);
      if (c?.id != null && hp !== null) out.set(c.id, hp);
    }
  } catch {
    /* an unreadable combat measures nothing */
  }
  return out;
}

/** The strike records with `damaged` set on each measured hit (a new array of new objects). */
export function annotateDamaged(records, before, after) {
  const list = Array.isArray(records) ? records : [];
  if (!(before instanceof Map) || !(after instanceof Map)) return list.map((r) => ({ ...r }));
  const hitsOn = new Map();
  for (const r of list) if (r && HIT.has(r.outcome) && r.targetId != null) hitsOn.set(r.targetId, (hitsOn.get(r.targetId) ?? 0) + 1);
  return list.map((r) => {
    if (!r || !HIT.has(r.outcome) || !before.has(r.targetId) || !after.has(r.targetId)) return { ...r };
    const lost = before.get(r.targetId) - after.get(r.targetId);
    if (lost > 0 && hitsOn.get(r.targetId) > 1) return { ...r };
    return { ...r, damaged: lost > 0 };
  });
}
