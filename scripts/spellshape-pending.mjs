/**
 * #1120: the pending-spellshape record machinery -- candidate modification,
 * consumption and the cast options per modification kind. Pure and IMPORT-FREE on
 * purpose: agent-candidates.mjs uses it, and spellshape-state.mjs (the audit
 * classifier) reaches npc-ability-parse.mjs, which imports agent-candidates.mjs --
 * keeping this half separate avoids that cycle.
 */

// --- pending record, candidate modification, consumption ----------------------------------------

/** Kinds the cast executors can honor today (dungeon-combat.mjs applySpellshapeEffects
 * and the candidate builders): extra damage instances, a condition rider on a failed
 * save, and (#1856) a range extension (Reach Spell), which widens the ranges the spell
 * candidate builders check, and (#2162) a second target (Split Shot, Split Hex). The other
 * reviewed kind (changeDamageType) is VALID but not executable yet -- a spellshape of that
 * kind is never offered, and while one is somehow pending every spell candidate is filtered
 * rather than silently ignoring the modification (#2163 owns it). */
export const EXECUTABLE_KINDS = Object.freeze(["addDamageType", "extraDice", "addRider", "extendRange", "extraTargets"]);

/** #2162: the two reviewed `extraTargets` modes: Split Shot (one attack roll against both ACs, half damage and no effects
 * on the second target) and Split Hex (the hex cast at maximum rank minus 2 against both targets). */
export const EXTRA_TARGET_MODES = Object.freeze(["singleRollHalf", "lowerRank"]);

/** The spell candidate types the executors support in this first batch. */
const SUPPORTED_SPELL_TYPES = new Set(["cast", "castArea", "castAttack"]);

const posInt = (v) => Number.isInteger(v) && v >= 1;

/** Whether `mod` is a shape-valid modification of a kind the executors can honor. A
 * rider's condition slug is checked by the stricter validateModification at the
 * feat-parse layer (spellshape-state.mjs); this module imports nothing so
 * agent-candidates.mjs can use it without an import cycle. */
export function modificationRunnable(mod) {
  if (mod === null || typeof mod !== "object" || !EXECUTABLE_KINDS.includes(mod.kind)) return false;
  if (mod.kind === "addRider") return !!(mod.onFailure || mod.onCriticalFailure);
  if (mod.kind === "extendRange") return posInt(mod.feet) && (mod.touchFeet === undefined || posInt(mod.touchFeet));
  if (mod.kind === "extraTargets") return mod.count === 1 && EXTRA_TARGET_MODES.includes(mod.mode);
  return typeof mod.dice === "string" && typeof mod.damageType === "string";
}
export const modificationExecutable = modificationRunnable;

/**
 * #1856: the ready-spell list with each range widened by a pending `extendRange`
 * record (Reach Spell): "increase that spell's range by 30 feet ... if the spell
 * normally has a range of touch, you extend its range to 30 feet". A touch spell
 * (`touch: true`) becomes `touchFeet` (not touch plus feet); any other kind of record
 * returns `spells` itself. Returns new objects; inputs are untouched. Pure.
 */
export function widenSpellRanges(spells, mod, gridDistanceFt = 5) {
  if (mod?.kind !== "extendRange") return spells;
  return spells.map((spell) => {
    if (spell.touch) return mod.touchFeet === undefined ? { ...spell } : { ...spell, rangeSquares: mod.touchFeet / gridDistanceFt };
    return { ...spell, rangeSquares: spell.rangeSquares + mod.feet / gridDistanceFt };
  });
}

/**
 * #1856: the ready-list range entry for a spell whose free-text `range.value` is
 * `rangeText`: `{ rangeSquares }` for "N feet", `{ rangeSquares: 1, touch: true }` for a
 * touch spell ONLY while an `extendRange` record is pending (a touch spell is not a
 * ranged candidate without Reach Spell, so nothing changes without the feat), else null.
 */
export function readyRange(rangeText, gridDistanceFt, mod) {
  const text = String(rangeText ?? "").trim();
  const feet = /^(\d+)\s*feet$/i.exec(text);
  if (feet) return { rangeSquares: Number(feet[1]) / gridDistanceFt };
  if (mod?.kind === "extendRange" && /^touch$/i.test(text)) return { rangeSquares: 1, touch: true };
  return null;
}

/**
 * #2162: the second target of a pair: the first sibling candidate of the same type, spell and entry with a different target,
 * in the builders' order (nearest first). The builders already filtered each sibling by the spell's own range and sight, so
 * "within range" holds. Null when there is none. Pure.
 */
export function pickSecondTarget(candidate, all) {
  return (all ?? []).find((o) => o !== candidate && o?.type === candidate?.type && o.spellId === candidate.spellId && o.entryId === candidate.entryId && o.targetId !== candidate.targetId) ?? null;
}

/** The second target's name: the part of its summary ("<spell> vs <name>") after the prefix shared with the first target's. */
function secondTargetName(first, second) {
  const a = String(first.summary ?? "");
  const b = String(second.summary ?? "");
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  const cut = a.slice(0, n).lastIndexOf(" vs ");
  return cut >= 0 ? b.slice(cut + 4) : String(second.targetId);
}

/** Whether `c` (a cast or castAttack candidate) is eligible for the extraTargets `mod` (the candidate carries the spell's traits, duration and castability, #2162). */
function extraTargetsApplies(mod, c) {
  if (mod.mode === "singleRollHalf") return c.type === "castAttack" && c.hasDuration === false;
  if (mod.mode === "lowerRank") return (c.type === "cast" || c.type === "castAttack") && Array.from(c.traits ?? []).includes("hex") && c.lowerRankCastable !== false;
  return false;
}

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
      return `+${mod.count} target${mod.count === 1 ? "" : "s"}${mod.mode === "singleRollHalf" ? " (half damage)" : mod.mode === "lowerRank" ? " (rank -2)" : ""}`;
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

/** #2190: appended to a non-spell candidate's summary while a spellshape is pending. */
export const WASTES_SPELLSHAPE_NOTE = " [wastes the pending spellshape]";

/** #2190: whether a reaction that just ran wastes the reactor's pending spellshape: only when it is the
 * reactor's own turn and the option spent a reaction (a #1699 free option is a passive trigger, not an action). */
export const reactionWastesSpellshape = ({ currentCombatantId, reactorId, free } = {}) =>
  !!currentCombatantId && currentCombatantId === reactorId && !free;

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
  // #1856: only a spell that has a range benefits -- a single-target or attack spell (the
  // ready lists hold ranged spells only) or a burst centred on a creature, never a self emanation
  if (mod.kind === "extendRange") return c.type !== "castArea" || c.centerType === "opponent";
  if (mod.kind === "extraTargets") return extraTargetsApplies(mod, c);
  // extra damage: a basic-save spell's damage scales with the save; an attack spell's with the hit
  return c.type === "castAttack" || c.basic === true;
}

/**
 * Applies the pending spellshape to the combined candidate list (one join point
 * for every builder): a spell candidate the modification applies to is rewritten
 * with `spellshape: { slug, modification }` and a summary suffix; a spell
 * candidate it cannot apply to is FILTERED OUT (the rule: the modification
 * applies to the next spell cast); a second spellshape feat is dropped; every
 * other non-spell candidate is offered with a note that it wastes the spellshape
 * (#2190; `endTurn` stays plain). With nothing pending the SAME array is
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
      out.push(c?.type === "endTurn" ? c : { ...c, summary: `${c.summary}${WASTES_SPELLSHAPE_NOTE}` });
      continue;
    }
    if (!applies(mod, c)) continue;
    if (mod.kind === "extraTargets") {
      // #2162: offered as a pair; a candidate with no sibling is filtered (the shape would be wasted on a lone target)
      const second = pickSecondTarget(c, candidates);
      if (!second) continue;
      const name = secondTargetName(c, second);
      out.push({ ...c, spellshape: { slug: pending.slug, modification: mod, baseSummary: c.summary, extraTargets: { mode: mod.mode, secondTargetId: second.targetId, secondTargetName: name } }, summary: `${c.summary} [${spellshapeName(pending.slug)}: ${describeModification(mod)}; second target ${name}${mod.mode === "singleRollHalf" ? ": half damage, no effects" : ", cast at maximum rank minus 2"}]` });
      continue;
    }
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
  // #1856: a range extension has no cast-time option; it acts in the candidate list (widenSpellRanges).
  if (modification.kind === "extendRange") return null;
  const label = describeModification(modification);
  if (modification.kind === "extraTargets") {
    const second = candidate.spellshape?.extraTargets?.secondTargetId;
    return second ? { extraTargets: { mode: modification.mode, secondTargetId: second }, label } : null; // #2162: an unpaired record has no options
  }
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
