/**
 * #1097: the pure half of aura-linked save abilities (Focus Gaze, Focus
 * Beauty -- the reviewed table in npc-aura-linked-abilities.mjs): reading
 * whether the target was already affected BEFORE the save, choosing the
 * greater or the normal outcome block, collecting the GM notes for the pieces
 * the module cannot model, and resolving rolled durations ("Fleeing for 1d4
 * rounds"). No Foundry API surface beyond the actor/effect fields it reads;
 * dungeon-combat.mjs wires it to the save executor.
 */

import { counteractRank, rollCounteract as defaultRollCounteract } from "./counteract.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #3289

const MODULE_ID = "pf2e-dungeon-crawl";
const SECONDS_PER_ROUND = 6;

const effectsOf = (actor) => Array.from(actor?.itemTypes?.effect ?? []);

/**
 * #1784: the module flags a condition item carries when an aura-linked ability created it
 * (`flags.pf2e-dungeon-crawl.sourceFamily` since #1607, `sourceActorId` since #1784: the actor id
 * of the creature that applied it). Pure readers; null for an unflagged condition.
 */
export const sourceFamilyOf = (conditionItem) => conditionItem?.flags?.[MODULE_ID]?.sourceFamily ?? null;
export const sourceActorOf = (conditionItem) => conditionItem?.flags?.[MODULE_ID]?.sourceActorId ?? null;

/**
 * #1784: whether an existing condition (`{ value, sourceFamily, sourceActorId }`) is "drained by this
 * creature's gaze". Flagged by this very creature (`sourceActorId`) and family: yes. Flagged by anyone
 * else, or by another family: no. Unflagged: no, whatever its value. The gaze aura's own Drained is now
 * applied by the module's aura save (#2145) and carries the flag, so an unflagged Drained is some other
 * source's (a spell, a hand-applied one) and is never raised or claimed as the gaze's.
 */
export function isOwnRaisable(existing, { sourceActorId, family, raise }) {
  if (!existing) return false;
  const { sourceFamily = null, sourceActorId: by = null } = existing;
  if (sourceFamily || by) return sourceFamily === family && !!sourceActorId && by === sourceActorId;
  return false;
}

/**
 * #1784: the new value of the condition a `raise` ability applies: `null` for a success degree (never
 * affects the target); otherwise the fresh value (`raise.failure` / `raise.criticalFailure`) unless the
 * target already carries this creature's own condition, which rises by that amount to `raise.max`.
 * A condition of another source gets the fresh value, which PF2e's "take the higher value" (and
 * applyNpcAbilityCondition, which never lowers) leaves alone when it is already as high.
 */
export function raisedValue({ existing = null, sourceActorId = null, family, degree, raise }) {
  if (degree !== "failure" && degree !== "criticalFailure") return null;
  const increment = degree === "criticalFailure" ? raise.criticalFailure : raise.failure;
  if (!isOwnRaisable(existing, { sourceActorId, family, raise })) return increment;
  return Math.min(raise.max, existing.value + increment);
}

/** #1784: the larger of the existing temporary HP and a new grant (temp HP never stack). */
export function largerTempHp(existing, amount) {
  return Math.max(Number(existing) || 0, Number(amount) || 0);
}

/** Whether `effect` is the `auraSlug` aura's effect applied by `source`
 * (matched on the module flags the aura marker carries, token first, then
 * actor). */
export function isAuraEffectFrom(effect, auraSlug, source) {
  const flags = effect?.flags?.[MODULE_ID] ?? {};
  if (flags.auraSlug !== auraSlug) return false;
  const tokenUuid = source?.token?.uuid ?? null;
  const actorUuid = source?.actor?.uuid ?? null;
  return (!!tokenUuid && flags.auraSourceTokenUuid === tokenUuid) || (!!actorUuid && flags.auraSourceActorUuid === actorUuid);
}

/**
 * Whether `target` was already affected -- the state read before the save is
 * rolled. A condition predicate reads the actor's condition; an `auraEffect`
 * predicate looks for the aura's effect item on the target whose source is
 * `source`. An error is "not affected" plus an `error` string, so a failed
 * lookup can never apply a greater effect by mistake.
 */
export function evaluatePriorState({ target, priorState, source }) {
  if (!priorState) return { affected: false };
  try {
    if (priorState.kind === "condition") {
      const actor = target?.actor;
      // #1607: a tagged prior state counts only a condition of that slug the
      // module flagged with `taggedBy` (Petrifying Gaze's own Slowed, never a
      // spell's). Every condition item of the slug is scanned.
      if (priorState.taggedBy) {
        const conditions = Array.from(actor?.itemTypes?.condition ?? actor?.conditions ?? []);
        // #1785: `sameSource` also requires the flag's actor id to be the creature using the
        // ability (a Slowed from another creature's gaze is not "slowed by my gaze").
        const sourceId = source?.actor?.id ?? null;
        return {
          affected: conditions.some(
            (c) =>
              (c?.slug ?? c?.system?.slug) === priorState.slug &&
              sourceFamilyOf(c) === priorState.taggedBy &&
              (!priorState.sameSource || (!!sourceId && sourceActorOf(c) === sourceId)),
          ),
        };
      }
      const has = typeof actor?.hasCondition === "function" ? actor.hasCondition(priorState.slug) : !!actor?.getCondition?.(priorState.slug);
      return { affected: has === true || (has && typeof has === "object") };
    }
    if (priorState.kind === "auraEffect") {
      return { affected: effectsOf(target?.actor).some((e) => isAuraEffectFrom(e, priorState.auraSlug, source)) };
    }
    return { affected: false, error: `unknown prior-state kind ${priorState.kind}` };
  } catch (err) {
    return { affected: false, error: err?.message ?? String(err) };
  }
}

/** The outcome block for `degree`: the greater block only for a failure or
 * critical failure of an already-affected target (a critical failure falls
 * back to the failure greater block when none is defined of its own); the
 * normal degree block otherwise. */
export function pickBlock({ descriptor, degree, affected }) {
  if (affected && descriptor?.greater && (degree === "failure" || degree === "criticalFailure")) {
    const greater = descriptor.greater[degree] ?? descriptor.greater.failure;
    if (greater) return greater;
  }
  return descriptor?.degrees?.[degree] ?? null;
}

/** The GM notes a block carries (the pieces the module cannot model). */
export function collectGmNotes(block) {
  return block?.gmNote ? [block.gmNote] : [];
}

const diceMax = (dice) => {
  const m = /^(\d+)d(\d+)$/.exec(dice);
  return m ? Number(m[1]) * Number(m[2]) : 1;
};

/**
 * Resolves rolled condition durations (`{ dice: "1d4", unit: "rounds" }`) to
 * seconds, rolling each once through `roll(dice) -> Promise<number>`. A failed
 * roll uses the maximum and says so. Returns a copy and one note per roll.
 */
export async function resolveBlockDurations(block, roll) {
  const notes = [];
  if (!block?.conditions?.some((c) => c.durationSeconds && typeof c.durationSeconds === "object")) return { block, notes };
  const conditions = [];
  for (const condition of block.conditions) {
    const spec = condition.durationSeconds;
    if (!spec || typeof spec !== "object") {
      conditions.push(condition);
      continue;
    }
    let rounds;
    try {
      rounds = await roll(spec.dice);
      if (!Number.isFinite(rounds)) throw new Error("no total");
      notes.push(`${condition.slug} for ${rounds} ${spec.unit ?? "rounds"}`);
    } catch {
      rounds = diceMax(spec.dice);
      notes.push(`${condition.slug}: rolling ${spec.dice} failed, used the maximum (${rounds} ${spec.unit ?? "rounds"}); shorten it by hand if needed`);
    }
    conditions.push({ ...condition, durationSeconds: rounds * SECONDS_PER_ROUND });
  }
  return { block: { ...block, conditions }, notes };
}

// ---------------------------------------------------------------------------
// Once per turn per target (agent turn state `usedOnTargets`)
// ---------------------------------------------------------------------------

/** `{ allowed: false }` when `abilityName` was already used on `targetId`
 * this turn. `state` is the agent turn state ({ usedOnTargets }). */
export function oncePerTurnGuard(state, abilityName, targetId) {
  return { allowed: !(state?.usedOnTargets?.[abilityName] ?? []).includes(targetId) };
}

/**
 * #1795: whether an ability's `requires` gate holds (Anguished Flame's Focus Gaze: "the solar flare aura
 * is active", the aura's toggleable `solar-flare` roll option). `requires` null: always. `{ kind:
 * "rollOption", option }`: only while `rollOptions` (a Set or an array of the creature's roll options)
 * has `option`. An unreadable option set or an unknown kind never holds. Pure.
 */
export function requiresHolds(requires, rollOptions) {
  if (!requires) return true;
  if (requires.kind !== "rollOption" || !requires.option) return false;
  if (!rollOptions || typeof rollOptions.has !== "function" && !Array.isArray(rollOptions)) return false;
  return Array.isArray(rollOptions) ? rollOptions.includes(requires.option) : rollOptions.has(requires.option);
}

/**
 * #1785: the once-per-round-per-target limit (Focused Gaze): `lastRound` is the combat round the
 * ability last resolved against the target (the ability memory's value, null when never), `currentRound`
 * the round now. Pure.
 */
export function roundGuard(lastRound, currentRound) {
  if (lastRound === null || lastRound === undefined) return { allowed: true };
  return { allowed: lastRound !== currentRound };
}

/** A copy of `state` with `targetId` recorded as used for `abilityName`. */
export function recordUse(state, abilityName, targetId) {
  const used = state?.usedOnTargets ?? {};
  const list = used[abilityName] ?? [];
  return { ...state, usedOnTargets: { ...used, [abilityName]: list.includes(targetId) ? list : [...list, targetId] } };
}

// ---------------------------------------------------------------------------
// "Temporarily immune until the start of the source's next turn"
// ---------------------------------------------------------------------------

/** The `{ round, turn }` at which the source's next turn starts, as a
 * `roundTurn` expiry. Only `"untilSourceNextTurn"` is symbolic here; the
 * numeric `immuneSeconds` windows (#935) are handled where they were. `null`
 * when there is no window or the source has no turn in `combat.turns`. */
export function resolveImmuneUntil(value, { combat, source }) {
  if (value !== "untilSourceNextTurn") return null;
  const turns = Array.from(combat?.turns ?? []);
  const index = turns.findIndex((c) => c.id === source?.id);
  if (index < 0) return null;
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  return { roundTurn: { round: index > turn ? round : round + 1, turn: index } };
}

/** Whether `now` ({ round, turn }) is at or past `expiry` (a window ends at
 * the start of its expiry turn). No expiry is "reached". */
export function roundTurnReached(now, expiry) {
  if (!expiry) return true;
  return now.round > expiry.round || (now.round === expiry.round && now.turn >= expiry.turn);
}

// ---------------------------------------------------------------------------
// Giylea's counteract of a disguise / shape-change effect
// ---------------------------------------------------------------------------

/** The target's disguise or altered-shape effect, or null. Identified by the
 * PF2e `polymorph` trait first (every shape-altering effect carries it),
 * then by a slug naming a disguise (illusion disguises such as Illusory
 * Disguise carry `illusion` but not `polymorph`). */
export function findDisguiseEffect(actor) {
  const effects = Array.from(actor?.itemTypes?.effect ?? []);
  const traits = (e) => e?.system?.traits?.value ?? [];
  return effects.find((e) => traits(e).includes("polymorph")) ?? effects.find((e) => /disguise/.test(String(e?.slug ?? ""))) ?? null;
}

/** The counteract DC of an effect: the origin caster's spell DC (a spell
 * effect's counteract DC), or null when it cannot be determined. */
async function defaultResolveDc(effect) {
  const origin = effect?.origin ?? null;
  const entries = origin?.spellcasting;
  const list = Array.from(entries?.contents ?? entries ?? []);
  const entryId = effect?.system?.context?.origin?.spellcasting?.id;
  const entry = (entryId && entries?.get?.(entryId)) || list[0];
  const dc = entry?.statistic?.dc?.value;
  return Number.isFinite(dc) ? dc : null;
}

/** An effect's counteract rank: half its level rounded up (a spell effect's
 * level tracks its spell's rank). */
async function defaultResolveRank(effect) {
  return counteractRank({ level: effect?.system?.level?.value ?? effect?.level ?? 0 });
}

/**
 * Before the save: counteract the target's disguise effect with the stated
 * `counteract` ({ rank, modifier }). Never throws. `deps` (all optional):
 * `resolveDc(effect)`, `resolveRank(effect)`, `rollCounteract`, `rng`,
 * `removeEffect(effect)`. Returns `{ performed, removed, note }`.
 */
export async function runCounteractStep({ source, target, counteract, deps = {} }) {
  try {
    const effect = findDisguiseEffect(target?.actor);
    if (!effect) return { performed: false, removed: false, note: "nothing to counteract (no disguise or shape-change effect)" };
    const label = effect.name ?? effect.slug ?? "the disguise effect";
    const dc = await (deps.resolveDc ?? defaultResolveDc)(effect);
    if (dc == null) return { performed: false, removed: false, note: `${label}: could not determine its counteract DC; counteract it by hand` };
    const targetRank = await (deps.resolveRank ?? defaultResolveRank)(effect);
    const roll = (deps.rollCounteract ?? defaultRollCounteract)({
      modifier: counteract.modifier,
      dc,
      counteractorRank: counteract.rank,
      targetRank,
      rng: deps.rng,
    });
    if (!roll.counteracted) {
      return { performed: true, removed: false, note: `counteract ${roll.total} vs DC ${dc} (${roll.degree}): ${label} holds` };
    }
    try {
      await (deps.removeEffect ?? ((e) => e.delete()))(effect);
    } catch (err) {
      return { performed: true, removed: false, note: `counteracted ${label} (${roll.total} vs DC ${dc}) but removing it failed (${err?.message}); remove it by hand` };
    }
    return { performed: true, removed: true, note: `counteracted ${label} (${roll.total} vs DC ${dc}, ${roll.degree})` };
  } catch (err) {
    return { performed: false, removed: false, note: `counteract failed (${err?.message}); resolve it by hand` };
  }
}

// ---------------------------------------------------------------------------
// Dismiss (the Naiad Queen's "can Dismiss the effect")
// ---------------------------------------------------------------------------

const dismissibleOf = (effect) => effect?.flags?.[MODULE_ID]?.dismissible ?? null;
const dispositionOf = (combat, combatant) => {
  const side = sideCombatant(combat, combatant); // #3289: a controlled creature is on its controller's side
  return side?.token?.disposition ?? side?.token?.document?.disposition ?? 0;
};
const effectsOnCombatant = (combatant) => Array.from(combatant?.actor?.itemTypes?.effect ?? []);

/** Whether `source` should Dismiss `effect` (on `targetCombatant`): the effect
 * is dismissible and came from `source`, and its holder is an ally or a
 * neutral creature -- ending an effect on an enemy would only help the enemy. */
export function shouldDismiss(effect, source, targetCombatant, combat = null) {
  const dismissible = dismissibleOf(effect);
  if (!dismissible || dismissible.sourceActorUuid !== source?.actor?.uuid) return false;
  return dispositionOf(combat, targetCombatant) * dispositionOf(combat, source) >= 0;
}

/** The Dismiss candidate (cost 1, concentrate) listing every live dismissible
 * effect `combatant` should end; `[]` when there is none. */
export function dismissCandidates(combatant, combat) {
  const found = [];
  for (const other of Array.from(combat?.combatants ?? [])) {
    if (other.id === combatant.id) continue;
    for (const effect of effectsOnCombatant(other)) {
      if (shouldDismiss(effect, combatant, other, combat)) found.push({ effect, holder: other });
    }
  }
  if (!found.length) return [];
  const holders = [...new Set(found.map((f) => f.holder.name ?? f.holder.actor?.name ?? "a creature"))];
  return [
    {
      type: "dismissBeauty",
      id: "dismissBeauty",
      slug: "dismiss-beauty",
      name: "Dismiss",
      cost: 1,
      traits: ["concentrate"],
      effectIds: found.map((f) => f.effect.uuid),
      summary: `ends a lasting effect it placed on ${holders.join(", ")} (an ally or neutral creature), 1 action`,
    },
  ];
}

/** Ends one dismissible effect: deletes it and the conditions it stands for
 * (`dismissible.conditions`, e.g. Blinded). */
async function endDismissibleEffect(effect, actor) {
  const target = actor ?? effect.parent ?? effect.actor ?? null;
  await effect.delete();
  for (const slug of dismissibleOf(effect)?.conditions ?? []) {
    try {
      await target?.decreaseCondition?.(slug, { forceRemove: true });
    } catch (err) {
      console.error(`${MODULE_ID} | #1097: removing ${slug} on dismiss failed:`, err?.message);
    }
  }
}

/** Executes a Dismiss candidate: ends each still-live effect it lists. Never
 * throws. deps: { combat, announce(html) }. */
export async function executeDismiss(combatant, candidate, deps = {}) {
  try {
    const wanted = new Set(candidate.effectIds ?? []);
    const ended = [];
    for (const other of Array.from(deps.combat?.combatants ?? [])) {
      for (const effect of effectsOnCombatant(other)) {
        if (!wanted.has(effect.uuid) || !dismissibleOf(effect)) continue;
        await endDismissibleEffect(effect, other.actor);
        ended.push(other.name ?? other.actor?.name ?? "a creature");
      }
    }
    if (!ended.length) return { performed: false };
    await deps.announce?.(`<p><strong>${combatant.name}</strong> dismisses its effect on ${ended.join(", ")}.</p>`);
    return { performed: true, text: `dismissed its effect on ${ended.join(", ")}`, tone: "neutral", attacks: 0 };
  } catch (err) {
    console.error(`${MODULE_ID} | #1097: dismiss failed:`, err?.message);
    return { performed: false };
  }
}

/** The GM's Dismiss: ends any dismissible effect, whoever the source or
 * holder. False for an effect that is not dismissible. */
export async function gmDismiss(effect) {
  if (!dismissibleOf(effect)) return false;
  await endDismissibleEffect(effect);
  return true;
}

const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Posts the GM's Dismiss card for a freshly created dismissible effect.
 * Never throws. deps: { createMessage(data), gmIds() -> userIds }. */
export async function postDismissCard(effect, target, deps) {
  try {
    if (!dismissibleOf(effect) || !effect.uuid) return false;
    await deps.createMessage({
      content:
        `<p><strong>${escapeHtml(target?.name ?? target?.actor?.name ?? "A creature")}</strong>: ${escapeHtml(effect.name ?? "a lasting effect")}.</p>` +
        `<button type="button" data-aura-dismiss="${escapeHtml(effect.uuid)}" data-gm-only>Dismiss effect</button>`,
      whisper: deps.gmIds?.() ?? [],
      flags: { [MODULE_ID]: { auraDismissCard: { effectUuid: effect.uuid } } },
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1097: posting the dismiss card failed:`, err?.message);
    return false;
  }
}

/** renderChatMessageHTML: binds the Dismiss card's button (GM only).
 * deps: { isGM(), fromUuid(uuid), notify(text) }. */
export function bindDismissCard(message, html, deps) {
  const card = message?.flags?.[MODULE_ID]?.auraDismissCard;
  if (!card) return;
  const root = html?.querySelector ? html : html?.[0];
  if (!root?.querySelector) return;
  if (deps.isGM?.() !== true) {
    for (const el of root.querySelectorAll?.("[data-gm-only]") ?? []) el.remove?.();
  }
  const button = root.querySelector("[data-aura-dismiss]");
  if (!button) return;
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    if (deps.isGM?.() !== true) return;
    try {
      const effect = await deps.fromUuid(card.effectUuid);
      if (!effect) return deps.notify?.("The effect is already gone.");
      if (await gmDismiss(effect)) button.disabled = true;
    } catch (err) {
      console.error(`${MODULE_ID} | #1097: the dismiss card button failed:`, err?.message);
    }
  });
}
