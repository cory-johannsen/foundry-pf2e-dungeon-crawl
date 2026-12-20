/**
 * #1102: sustainable save-ability effects -- the pure half. Targeting rules,
 * escalation arithmetic, the `sustaining` record on the SOURCE actor, the
 * AI's Sustain / Dismiss candidates and their executors, lapse rules,
 * compelled movement and Mark Target's trusted-ally riders. Everything that
 * touches the rest of the module (rolling, applying a degree, moving a token,
 * chat) is injected by dungeon-combat.mjs, so this file imports nothing.
 *
 * The record lives in `flags.pf2e-dungeon-crawl.sustaining[<abilitySlug>]` on
 * the source actor (it survives a combatant being re-created) and is cleared
 * when the combat ends:
 *
 *   { abilityName, actionName, itemId, abilitySlug, combatId, sourceCombatantId,
 *     targets: [{ id, outcome, values?: { <condition>: n }, compelled?, effectId? }],
 *     roundsSustained, maxRounds|null, repeatsWithoutSave,
 *     until: { round, turn } | null,        // the source's next turn end
 *     shape, dismissible, allyDesignation, trustedAllies: [tokenId], compulsion,
 *     sourceMoved?: boolean }  // #1626: the source's token changed cell (Hypnosis)
 *
 * `targets` is an array so a write replaces it whole (a nested object would
 * merge, and a dropped target could never be removed).
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

// ---------------------------------------------------------------- targeting

const traitsOf = (actor) =>
  actor?.traits instanceof Set ? actor.traits : new Set(actor?.system?.traits?.value ?? []);

const modeOf = (actor) => {
  const traits = traitsOf(actor);
  return actor?.modeOfBeing ?? (traits.has("undead") ? "undead" : traits.has("construct") ? "construct" : "living");
};

/** Whether `targeting` ({ allowModes?, includeTypes?, excludeTypes?,
 * excludeTraits? }) rules `actor` out. Creature types are traits. */
export function targetingExcludes(targeting, actor) {
  if (!targeting || !actor) return false;
  const traits = traitsOf(actor);
  if (targeting.allowModes?.length && !targeting.allowModes.includes(modeOf(actor))) return true;
  if (targeting.includeTypes?.length && !targeting.includeTypes.some((t) => traits.has(t))) return true;
  if ((targeting.excludeTypes ?? []).some((t) => traits.has(t))) return true;
  if ((targeting.excludeTraits ?? []).some((t) => traits.has(t))) return true;
  return false;
}

/** The creatures (combatants) that survive `targeting`. */
export function filterTargets(creatures, targeting) {
  return (creatures ?? []).filter((c) => !targetingExcludes(targeting, c.actor ?? c));
}

/** The system's own immunity test for `item`, except that an ability that
 * "affects mindless" creatures ignores a mental-only immunity (Haunting
 * Melody: "despite being a mental effect, this ability affects mindless
 * undead"): then only an immunity to one of the ability's OTHER traits counts. */
export function isImmuneToAbility(actor, item, targeting = null) {
  if (!actor) return false;
  if (!targeting?.affectsMindless) return actor.isImmuneTo?.(item) === true;
  const traits = new Set((item?.system?.traits?.value ?? []).filter((t) => t !== "mental"));
  const list = Array.from(actor.attributes?.immunities ?? actor.system?.attributes?.immunities ?? []);
  return list.some((i) => traits.has(i?.type));
}

// --------------------------------------------------------------- escalation

/** The condition value after a save of `degree`, given `current` (the value
 * this ability already gave the target, 0/null when none): a failure adds
 * `perFail`, a critical failure `perCritFail`, never above `max`; the first
 * failure gives `perFail` (a critical failure `perCritFail`). `null` when the
 * degree adds nothing (a success or critical success -- the degree's own
 * 1-round form applies instead, and a lower value never replaces a higher one). */
export function escalate({ current, degree, escalation }) {
  if (!escalation) return null;
  const add = degree === "failure" ? escalation.perFail : degree === "criticalFailure" ? escalation.perCritFail : null;
  if (add == null) return null;
  return Math.min(escalation.max, (current ?? 0) + add);
}

// ------------------------------------------------------------------- record

/** The effect flags a module-created effect carries for a sustained use. */
export function sustainFlags({ sourceTokenId, abilitySlug, maxRounds = null }) {
  return { sustainable: true, sourceTokenId, abilitySlug, roundsSustained: 0, maxRounds };
}

export function readSustaining(actor) {
  try {
    const map = actor?.getFlag?.(MODULE_ID, "sustaining");
    return map && typeof map === "object" ? map : {};
  } catch {
    return {};
  }
}

/** Writes (or, with `null`, removes) one ability's record. Never throws. */
export async function recordSustaining(actor, abilitySlug, entry) {
  try {
    if (entry === null) {
      if (readSustaining(actor)[abilitySlug]) await actor.update({ [`flags.${MODULE_ID}.sustaining.-=${abilitySlug}`]: null });
    } else {
      await actor.update({ [`flags.${MODULE_ID}.sustaining.${abilitySlug}`]: entry });
    }
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1102: recording the sustained use failed:`, err?.message);
    return false;
  }
}

const hasCap = (entry) => typeof entry.maxRounds === "number";
export const atCap = (entry) => hasCap(entry) && (entry.roundsSustained ?? 0) >= entry.maxRounds;

// ---------------------------------------------------------- Sustain candidate

/**
 * The AI's Sustain candidates for `actor`: one cost-1 candidate per live
 * record that is under its round cap and still has something to sustain --
 * at least one affected, living enemy (a refreshing ability) or, for Mark
 * Target, a marked enemy and room to designate a trusted ally.
 * ctx: { actionsRemaining?, isAffectedEnemy(target) -> bool,
 *        alliesAvailable?(entry) -> number }
 */
export function buildSustainCandidates(actor, ctx = {}) {
  if ((ctx.actionsRemaining ?? 3) < 1) return [];
  const out = [];
  for (const [slug, entry] of Object.entries(readSustaining(actor))) {
    if (!entry || atCap(entry)) continue;
    if (entry.self) { // #2490: a kineticist impulse's own effect; sustainable while that effect stands, in this combat
      if (ctx.hasOwnEffect?.(entry) !== true || (ctx.combatId !== undefined && entry.combatId !== ctx.combatId)) continue;
      out.push({
        id: `sustain:${slug}`, type: "sustain", cost: 1, abilitySlug: slug, name: `${entry.actionName}: ${entry.abilityName}`, affectedCount: 0, score: 1,
        summary: `${entry.actionName} ${entry.abilityName}: keep it going another round (${entry.roundsSustained ?? 0}${hasCap(entry) ? `/${entry.maxRounds}` : " used, no cap"}) (1 action)`,
      });
      continue;
    }
    const affected = (entry.targets ?? []).filter((t) => ctx.isAffectedEnemy?.(t) !== false);
    if (!affected.length) continue;
    let summary;
    if (entry.allyDesignation) {
      const room = entry.allyDesignation.max - (entry.trustedAllies?.length ?? 0);
      if (room <= 0 || !(ctx.alliesAvailable?.(entry) > 0)) continue;
      summary = `${entry.actionName} ${entry.abilityName}: designate up to ${room} more trusted ally(ies) against ${affected.length} marked enemy(ies) (1 action)`;
    } else {
      summary = `${entry.actionName} ${entry.abilityName}: keep ${affected.length} affected enemy(ies) under it another round${hasCap(entry) ? ` (${entry.roundsSustained ?? 0}/${entry.maxRounds} rounds used)` : ""} (1 action)`;
    }
    // The existing candidate list has no numeric scoring (the reasoning model
    // ranks it); the affected count is the signal it is given.
    const lastRound = hasCap(entry) && (entry.roundsSustained ?? 0) >= entry.maxRounds - 1;
    out.push({
      id: `sustain:${slug}`,
      type: "sustain",
      cost: 1,
      abilitySlug: slug,
      name: `${entry.actionName}: ${entry.abilityName}`,
      affectedCount: affected.length,
      score: affected.length - (lastRound ? 1 : 0),
      summary,
    });
  }
  return out;
}

/**
 * Executes a chosen Sustain candidate. A refreshing ability spends the action
 * and, for each target still alive and in its area, moves the expiry to the
 * source's NEXT turn end (re-applying a `repeatsWithoutSave` effect with no
 * roll); a target that died, left the area or lost the effect is dropped. One
 * target failing is logged and the rest continue. Mark Target designates
 * trusted allies instead.
 *
 * deps: { combat, targetOf(id) -> combatant|null, isAlive(combatant),
 *   inArea(targetCombatant, entry) -> bool, hasEffect(targetCombatant, entry, t) -> bool,
 *   refreshTarget(targetCombatant, t, entry) -> Promise<string>,
 *   nextUntil() -> { round, turn }, alliesInView(entry) -> [{ tokenId, name }],
 *   extendMark(targetCombatant, t, entry, trustedAllies) -> Promise, whisper(html) }
 * Returns { performed, text, tone, refreshed, dropped }.
 */
export async function executeSustain(combatant, candidate, deps) {
  const actor = combatant?.actor;
  const entry = readSustaining(actor)[candidate.abilitySlug];
  if (!entry || atCap(entry)) return { performed: false };
  try {
    if (entry.self) return await sustainSelf(actor, candidate, entry, deps);
    return entry.allyDesignation
      ? await sustainMarks(actor, candidate, entry, deps)
      : await sustainRefresh(actor, candidate, entry, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #1102: Sustain failed:`, err?.message);
    return { performed: false };
  }
}

async function sustainRefresh(actor, candidate, entry, deps) {
  const kept = [];
  const dropped = [];
  let refreshed = 0;
  for (const t of entry.targets ?? []) {
    const target = deps.targetOf(t.id);
    if (!target || !deps.isAlive(target) || !deps.inArea(target, entry) || !deps.hasEffect(target, entry, t)) {
      dropped.push(t.id);
      continue;
    }
    try {
      await deps.refreshTarget(target, t, entry);
      kept.push(t);
      refreshed += 1;
    } catch (err) {
      // Logged and reported; the target stays in the record and the rest go on.
      console.error(`${MODULE_ID} | #1102: refreshing ${entry.abilityName} on ${target.name} failed:`, err?.message);
      kept.push(t);
      await deps.whisper?.(`<p>${esc(entry.abilityName)}: could not refresh <strong>${esc(target.name)}</strong> (${esc(err?.message)}); handle it by hand.</p>`);
    }
  }
  const next = {
    ...entry,
    targets: kept,
    roundsSustained: (entry.roundsSustained ?? 0) + 1,
    until: deps.nextUntil?.() ?? entry.until ?? null,
  };
  await recordSustaining(actor, candidate.abilitySlug, kept.length ? next : null);
  const capNote = hasCap(entry) && next.roundsSustained >= entry.maxRounds ? "; that was the last allowed round" : "";
  return {
    performed: true,
    refreshed,
    dropped,
    text: `${entry.actionName.toLowerCase()}s ${entry.abilityName} on ${refreshed} creature${refreshed === 1 ? "" : "s"}${capNote}`,
    tone: "success",
  };
}

/** #2490: Sustains a self-flagged record. deps: { hasOwnEffect(entry), extendSelfEffect(actor, entry) -> Promise<boolean>, nextUntil() }.
 * A gone effect ends the record; a failed or throwing extender keeps it (and spends nothing); the cap ends it after the round counts. */
async function sustainSelf(actor, candidate, entry, deps) {
  if (deps.hasOwnEffect?.(entry) !== true) {
    await recordSustaining(actor, candidate.abilitySlug, null);
    return { performed: false };
  }
  let extended = false;
  try {
    extended = (await deps.extendSelfEffect?.(actor, entry)) === true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2490: extending ${entry.abilityName} failed:`, err?.message);
  }
  if (!extended) return { performed: false };
  const next = { ...entry, roundsSustained: (entry.roundsSustained ?? 0) + 1, until: deps.nextUntil?.() ?? entry.until ?? null };
  const atLimit = hasCap(entry) && next.roundsSustained >= entry.maxRounds;
  await recordSustaining(actor, candidate.abilitySlug, atLimit ? null : next);
  const capNote = atLimit ? "; that was the last allowed round" : "";
  return { performed: true, text: `sustains ${entry.abilityName} (round ${next.roundsSustained}${hasCap(entry) ? ` of ${entry.maxRounds}` : ""})${capNote}`, tone: "success" };
}

async function sustainMarks(actor, candidate, entry, deps) {
  const existing = entry.trustedAllies ?? [];
  const designated = designateAllies({
    candidates: deps.alliesInView(entry),
    max: entry.allyDesignation.max,
    existing,
  });
  if (designated.length === existing.length) return { performed: false };
  const live = [];
  for (const t of entry.targets ?? []) {
    const target = deps.targetOf(t.id);
    if (!target || !deps.isAlive(target)) continue;
    try {
      await deps.extendMark(target, t, entry, designated);
    } catch (err) {
      console.error(`${MODULE_ID} | #1102: extending the mark on ${target.name} failed:`, err?.message);
      await deps.whisper?.(`<p>${esc(entry.abilityName)}: could not extend the mark on <strong>${esc(target.name)}</strong> (${esc(err?.message)}); edit its effect by hand.</p>`);
    }
    live.push(t);
  }
  await recordSustaining(actor, candidate.abilitySlug, live.length ? { ...entry, targets: live, trustedAllies: designated, roundsSustained: (entry.roundsSustained ?? 0) + 1 } : null);
  const added = designated.length - existing.length;
  return { performed: true, text: `sustains ${entry.abilityName}: designates ${added} more trusted ally(ies) (${designated.length}/${entry.allyDesignation.max})`, tone: "success", designated };
}

// ----------------------------------------------------------------- lapse

/** Why a record must be dropped now, or `null`: `"sourceLost"` (the source is
 * dead, unconscious or gone -- a turn-limited effect ends at once), `"expired"`
 * (the source's turn end came and it did not Sustain). A record with no
 * `until` (Mark Target: a day-long effect) never lapses on the turn clock.
 * `now` = { round, turn }. */
export function lapseReason(entry, { sourceAlive, now }) {
  if (!entry?.until) return null;
  if (!sourceAlive) return "sourceLost";
  const { round, turn } = entry.until;
  return now.round > round || (now.round === round && now.turn >= turn) ? "expired" : null;
}

// -------------------------------------------------------------- compulsion

/** Whether a compelled creature `distanceFeet` from the source can still end
 * its turn within `stayWithin` after using up to `reachFeet` of movement
 * (Hypnosis: "if a creature is unable to end its turn within 30 feet ... the
 * effect ends for that creature"). */
export function compulsionRangeEnds({ distanceFeet, stayWithin, reachFeet = 0 }) {
  if (stayWithin == null) return false;
  return distanceFeet - reachFeet > stayWithin;
}

/** #1626: slugs of `actor`'s sustaining records that still wait for their
 * source to move (a compulsion marked `onlyIfSourceMoved`, `sourceMoved` not
 * yet true). */
export function pendingMoveMarks(actor) {
  return Object.entries(readSustaining(actor))
    .filter(([, e]) => e?.compulsion?.onlyIfSourceMoved === true && e.sourceMoved !== true)
    .map(([slug]) => slug);
}

/** #1626: whether two points fall in different grid cells (a real move, as
 * opposed to sub-cell drift or its resnap correction). Non-finite -> false. */
export function cellChanged(from, to, gridSize) {
  const nums = [from?.x, from?.y, to?.x, to?.y, gridSize];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n)) || gridSize <= 0) return false;
  return Math.round(from.x / gridSize) !== Math.round(to.x / gridSize) || Math.round(from.y / gridSize) !== Math.round(to.y / gridSize);
}

/** The live compulsion on combatant `combatantId`, or `null`:
 * `{ sourceCombatantId, abilitySlug, abilityName, compulsion, entryActor }`.
 * A compulsion with `onlyIfSourceMoved` binds only once the record says the
 * source has moved (`entry.sourceMoved === true`, set by #1626's move handler). */
export function compulsionOf(combat, combatantId) {
  for (const source of Array.from(combat?.combatants ?? [])) {
    for (const [slug, entry] of Object.entries(readSustaining(source.actor))) {
      if (!entry?.compulsion) continue;
      const t = (entry.targets ?? []).find((x) => x.id === combatantId);
      if (!t) continue;
      const compelled = entry.compulsion.criticalFailureOnly ? t.compelled === true : true;
      if (!compelled) continue;
      if (entry.compulsion.onlyIfSourceMoved && entry.sourceMoved !== true) continue;
      return { sourceCombatantId: entry.sourceCombatantId ?? source.id, abilitySlug: slug, abilityName: entry.abilityName, compulsion: entry.compulsion, entry, entryActor: source.actor };
    }
  }
  return null;
}

/**
 * The AI's narrowed candidates for a compelled creature: the single Stride
 * toward the source (taken from `candidates`), or just ending the turn when it
 * is already adjacent / has no path (an unreachable source is reported and no
 * action is spent). Unchanged for a creature that is not compelled or is
 * human-driven. deps: { compulsion, isAgentControlled(combatant),
 * isAdjacent(combatant, sourceId) -> bool, report?(text) }
 */
export function compelledCandidates(candidates, combatant, deps) {
  const compelled = deps.compulsion;
  if (!compelled || !deps.isAgentControlled(combatant)) return candidates;
  const endTurn = candidates.filter((c) => c.type === "endTurn");
  // #2765: False Foe ("spending all its actions to reach and attack that creature"): the Strike against the chosen creature (the first Strike
  // candidate that targets it), else a Stride toward it, else the turn ends with a GM line. It never offers ending the turn while it can do one.
  if (compelled.compulsion?.kind === "attackTarget") {
    const foeId = compelled.targetCombatantId;
    const strike = candidates.find((c) => c.type === "strike" && c.targetId === foeId);
    const approach = candidates.find((c) => c.type === "stride" && c.posture === "approach" && c.targetId === foeId);
    const pick = strike ?? approach;
    if (!pick) {
      deps.report?.(`${combatant.name ?? "The creature"} is compelled by ${compelled.abilityName} to attack its chosen foe but can't reach it; it takes no action.`);
      return endTurn;
    }
    return [{ ...pick, summary: `Compelled by ${compelled.abilityName}: ${pick.summary ?? (strike ? "attack the chosen creature" : "move toward the chosen creature")}` }];
  }
  if (deps.isAdjacent(combatant, compelled.sourceCombatantId)) return endTurn;
  const stride = candidates.find((c) => c.type === "stride" && c.posture === "approach" && c.targetId === compelled.sourceCombatantId);
  if (!stride) {
    deps.report?.(`${combatant.name ?? "The creature"} is compelled toward the source of ${compelled.abilityName} but can't reach it; it takes no action.`);
    return endTurn;
  }
  return [{ ...stride, summary: `Compelled by ${compelled.abilityName}: ${stride.summary ?? "move toward the source"}` }, ...endTurn];
}

/** A target stops being compelled/affected when attacked. Returns the records
 * (`{ actor, slug, entry, target }`) it applies to, for the caller to end.
 * `victimId` is the attacked combatant's id. */
export function entriesEndedByAttack(combat, victimId) {
  const out = [];
  for (const source of Array.from(combat?.combatants ?? [])) {
    for (const [slug, entry] of Object.entries(readSustaining(source.actor))) {
      if (!entry?.compulsion?.endsOnAttack) continue;
      const target = (entry.targets ?? []).find((t) => t.id === victimId);
      if (target) out.push({ actor: source.actor, slug, entry, target });
    }
  }
  return out;
}

// ------------------------------------------------------------- Mark Target

/** The trusted allies a Sustain designates: `candidates` ([{ tokenId, name,
 * distance }]) nearest first, the existing ones kept, de-duplicated and
 * capped at `max`. The source itself must not be in `candidates`. */
export function designateAllies({ candidates = [], max = 5, existing = [] }) {
  const out = [...new Set(existing)].slice(0, max);
  const sorted = [...candidates].sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
  for (const c of sorted) {
    if (out.length >= max) break;
    if (c?.tokenId && !out.includes(c.tokenId)) out.push(c.tokenId);
  }
  return out;
}

/** #1625: the GM's edited trusted-ally list: `tokenIds` de-duplicated in
 * order, restricted to `validIds` (the source's current allies) and capped at
 * the entry's `allyDesignation.max`. Never mutates `entry`. */
export function applyAllyEdit(entry, tokenIds, validIds) {
  if (!Array.isArray(tokenIds)) return [];
  const max = Number(entry?.allyDesignation?.max) || 0;
  const valid = new Set(validIds ?? []);
  return [...new Set(tokenIds)].filter((id) => valid.has(id)).slice(0, max);
}

/** #1624: what a GM Dismiss removes: the targets that have a mark effect,
 * plus a one-line note. A missing / non-dismissible entry plans nothing. */
export function planDismissal(entry) {
  if (!entry?.dismissible) return { targets: [], note: "" };
  const targets = (entry.targets ?? []).filter((t) => t?.effectId).map((t) => ({ id: t.id, effectId: t.effectId }));
  return { targets, note: `dismissed ${entry.abilityName} (${targets.length} mark${targets.length === 1 ? "" : "s"})` };
}

/** Whether the AI should Dismiss a mark: no marked enemy is still a living,
 * hostile creature in the fight. `isHostileAlive(targetEntry) -> bool`. */
export function shouldDismissMark(entry, isHostileAlive) {
  const targets = entry?.targets ?? [];
  if (!targets.length) return false;
  return !targets.some((t) => isHostileAlive(t));
}

/** The Dismiss candidates for `actor`: one cost-1 candidate per dismissible
 * record the AI no longer needs. ctx: { actionsRemaining?, isHostileAlive }. */
export function buildDismissCandidates(actor, ctx = {}) {
  if ((ctx.actionsRemaining ?? 3) < 1) return [];
  return Object.entries(readSustaining(actor))
    .filter(([, entry]) => entry?.dismissible && shouldDismissMark(entry, ctx.isHostileAlive ?? (() => true)))
    .map(([slug, entry]) => ({
      id: `dismiss:${slug}`,
      type: "dismissMark",
      cost: 1,
      abilitySlug: slug,
      name: `Dismiss: ${entry.abilityName}`,
      summary: `Dismiss ${entry.abilityName} (no marked enemy is still a threat) (1 action)`,
    }));
}

/** Dismisses a mark: deletes each marked target's effect and clears the
 * record. deps: { targetOf(id), removeMark(targetCombatant, targetEntry) }. */
export async function executeDismissMark(combatant, candidate, deps) {
  const actor = combatant?.actor;
  const entry = readSustaining(actor)[candidate.abilitySlug];
  if (!entry) return { performed: false };
  let removed = 0;
  for (const t of entry.targets ?? []) {
    try {
      const target = deps.targetOf(t.id);
      if (target) {
        await deps.removeMark(target, t);
        removed += 1;
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1102: dismissing the mark failed:`, err?.message);
    }
  }
  await recordSustaining(actor, candidate.abilitySlug, null);
  return { performed: true, text: `dismisses ${entry.abilityName} (${removed} mark${removed === 1 ? "" : "s"} removed)`, tone: "neutral" };
}

/** Rule elements that extend Venator's Mark to `allies` (actor signatures):
 * the same -1 status penalty on attacks against, and saves against effects
 * from, each trusted ally (pf2e's own `target:signature:` / `origin:signature:`
 * roll options -- the system adds `self:signature:<sig>` to every actor). */
export function markAllyRules(signatures) {
  if (!signatures.length) return [];
  return [
    { key: "FlatModifier", selector: ["attack"], type: "status", value: -1, predicate: [{ or: signatures.map((s) => `target:signature:${s}`) }] },
    { key: "FlatModifier", selector: ["saving-throw"], type: "status", value: -1, predicate: [{ or: signatures.map((s) => `origin:signature:${s}`) }] },
  ];
}

/** Rebuilds a mark effect's rules: its base rules (anything not added by a
 * previous extension) plus the ally rules for `signatures`. Returns the
 * update to apply to the effect. */
export function extendMarkEffect(effect, signatures, trustedAllies) {
  const rules = (effect.system?.rules ?? effect.rules ?? []).filter((r) => r?.slug !== "trusted-ally");
  const extension = markAllyRules(signatures).map((r) => ({ ...r, slug: "trusted-ally" }));
  return {
    "system.rules": [...rules, ...extension],
    [`flags.${MODULE_ID}.trustedAllies`]: trustedAllies,
  };
}
