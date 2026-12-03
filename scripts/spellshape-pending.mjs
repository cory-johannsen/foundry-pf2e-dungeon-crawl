/**
 * #1120: the pending-spellshape record machinery -- candidate modification,
 * consumption and the cast options per modification kind. Pure and IMPORT-FREE on
 * purpose: agent-candidates.mjs uses it, and spellshape-state.mjs (the audit
 * classifier) reaches npc-ability-parse.mjs, which imports agent-candidates.mjs --
 * keeping this half separate avoids that cycle.
 */

// --- pending record, candidate modification, consumption ----------------------------------------

/** Kinds the cast executors can honor today (dungeon-combat.mjs applySpellshapeEffects):
 * extra damage instances and a condition rider on a failed save. The other
 * reviewed kinds (extendRange, extraTargets, changeDamageType) are VALID but not
 * executable yet -- a spellshape of one of those kinds is never offered, and while
 * one is somehow pending every spell candidate is filtered rather than silently
 * ignoring the modification (follow-up: widening targets/range needs a vocabulary
 * rebuild). */
export const EXECUTABLE_KINDS = Object.freeze(["addDamageType", "extraDice", "addRider"]);

/** The spell candidate types the executors support in this first batch. */
const SUPPORTED_SPELL_TYPES = new Set(["cast", "castArea", "castAttack"]);

/** Whether `mod` is a shape-valid modification of a kind the executors can honor. A
 * rider's condition slug is checked by the stricter validateModification at the
 * feat-parse layer (spellshape-state.mjs); this module imports nothing so
 * agent-candidates.mjs can use it without an import cycle. */
export function modificationRunnable(mod) {
  if (mod === null || typeof mod !== "object" || !EXECUTABLE_KINDS.includes(mod.kind)) return false;
  if (mod.kind === "addRider") return !!(mod.onFailure || mod.onCriticalFailure);
  return typeof mod.dice === "string" && typeof mod.damageType === "string";
}
export const modificationExecutable = modificationRunnable;

/** Every candidate type that casts a spell (agent-candidates.mjs builders). */
export const isSpellCandidate = (c) => typeof c?.type === "string" && c.type.startsWith("cast");

/** Order-insensitive structural equality of two modifications. */
export function sameModification(a, b) {
  const norm = (v) => (v && typeof v === "object" ? (Array.isArray(v) ? v.map(norm) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]))) : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** "test-shape" -> "Test Shape". */
export const spellshapeName = (slug) => String(slug ?? "").split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

const riderText = (r) => `${r.slug}${r.value != null ? ` ${r.value}` : ""}`;

/** A short deterministic description of a modification. */
export function describeModification(mod) {
  switch (mod?.kind) {
    case "extraDice":
    case "addDamageType":
      return `+${mod.dice} ${mod.damageType} damage`;
    case "addRider": {
      const base = `${riderText(mod.onFailure ?? mod.onCriticalFailure)} on a failed save`;
      return mod.onFailure && mod.onCriticalFailure && riderText(mod.onFailure) !== riderText(mod.onCriticalFailure) ? `${base} (${riderText(mod.onCriticalFailure)} on a critical failure)` : base;
    }
    case "extendRange":
      return `+${mod.feet} ft range`;
    case "extraTargets":
      return `+${mod.count} target${mod.count === 1 ? "" : "s"}`;
    case "changeDamageType":
      return `damage becomes ${mod.to}`;
    default:
      return "unknown modification";
  }
}

/** The pending record a spellshape feat candidate sets (`setAtAction`: the 1-based
 * ordinal of the action that set it this turn). */
export function pendingRecord(candidate, turnState, maxActions = 3) {
  return { slug: candidate.slug, modification: candidate.modification, setAtAction: maxActions - (turnState?.actionsRemaining ?? maxActions) + 1 };
}

/** The turn state after a spell is cast: the pending record is spent. */
export const consumeSpellshape = (turnState) => ({ ...turnState, pendingSpellshape: null });

/** Whether a cast with a spellshape attached failed to start (no result): the
 * record is kept and the action not spent. Without a spellshape: never (the
 * pre-#1120 behavior is unchanged). */
export const spellshapeCastFailed = (candidate, executionResult) => !!candidate?.spellshape && isSpellCandidate(candidate) && executionResult == null;

/** Whether `mod` can legally and executably modify spell candidate `c`. */
function applies(mod, c) {
  if (!modificationExecutable(mod) || !SUPPORTED_SPELL_TYPES.has(c.type)) return false;
  const at = mod.appliesTo ?? {};
  if (at.save && c.save !== at.save) return false;
  if (at.singleTarget && c.type === "castArea") return false;
  if (mod.kind === "addRider") return c.type !== "castAttack" && !!c.save;
  // extra damage: a basic-save spell's damage scales with the save; an attack spell's with the hit
  return c.type === "castAttack" || c.basic === true;
}

/**
 * Applies the pending spellshape to the combined candidate list (one join point
 * for every builder): a spell candidate the modification applies to is rewritten
 * with `spellshape: { slug, modification }` and a summary suffix; a spell
 * candidate it cannot apply to is FILTERED OUT (the rule: the modification
 * applies to the next spell cast); a second spellshape feat is dropped; every
 * non-spell candidate is untouched. With nothing pending the SAME array is
 * returned. Pure.
 */
export function applyPendingSpellshape(candidates, pending) {
  if (!pending) return candidates;
  const mod = pending.modification;
  const suffix = ` [${spellshapeName(pending.slug)}: ${describeModification(mod)}]`;
  const out = [];
  for (const c of candidates) {
    if (c?.type === "feat" && c.kind === "spellshape") continue;
    if (!isSpellCandidate(c)) {
      out.push(c);
      continue;
    }
    if (!applies(mod, c)) continue;
    out.push({ ...c, spellshape: { slug: pending.slug, modification: mod, baseSummary: c.summary }, summary: `${c.summary}${suffix}` });
  }
  return out;
}

/**
 * The executor-side options for a modified cast, or null when the modification
 * has no executor (never a silent no-op): `{ extraDamage: [{ dice, damageType }],
 * rider?: { onFailure, onCriticalFailure }, label }`, rider durations in seconds.
 */
export function applyModificationToCast({ candidate, modification } = {}) {
  if (!modificationExecutable(modification) || !isSpellCandidate(candidate ?? {})) return null;
  const label = describeModification(modification);
  if (modification.kind === "addRider") {
    const sec = (r) => (r ? { slug: r.slug, ...(r.value != null ? { value: r.value } : {}), durationSeconds: (r.durationRounds ?? 1) * 6 } : undefined);
    return { rider: { onFailure: sec(modification.onFailure), onCriticalFailure: sec(modification.onCriticalFailure) }, label };
  }
  return { extraDamage: [{ dice: modification.dice, damageType: modification.damageType }], label };
}

/** The AI-history `spellshape` field for an action just taken (GM-only): the feat
 * that set the record -> `{ slug }`; a cast that consumed one -> `{ slug,
 * consumedBy: <the spell's summary> }`; anything else -> null. */
export function spellshapeHistory(candidate) {
  if (candidate?.type === "feat" && candidate.kind === "spellshape" && typeof candidate.slug === "string") return { slug: candidate.slug };
  if (candidate?.spellshape && typeof candidate.spellshape.slug === "string" && isSpellCandidate(candidate)) {
    return { slug: candidate.spellshape.slug, consumedBy: String(candidate.spellshape.baseSummary ?? candidate.summary ?? "") };
  }
  return null;
}
