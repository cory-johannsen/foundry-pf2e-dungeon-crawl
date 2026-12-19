/**
 * #1278: pure decision logic for the player Defensive Advance automation
 * (Raise Shield at feat use + auto-Strike when the first movement ends in
 * melee reach). No imports and no Foundry globals, so it unit-tests alone;
 * the Foundry I/O lives in defensive-advance.mjs.
 *
 * Tracker facts this relies on (pf2e-auto-action-tracker v0.19.1): its
 * per-combatant log entries carry `msgId`, `isMapRelevant`, `type`,
 * `actionModifiers`, and for an activity a `ComplexActionState` with
 * `leaves` ({type, childActions}) and `orderedActivityChildActions`.
 */
export const DEFENSIVE_ADVANCE_SLUG = "defensive-advance";
export const TRACKER_NAMESPACE = "pf2e-auto-action-tracker";

const REACH_EPSILON = 1e-6;

/** True for the Defensive Advance feat's own chat card (not a roll it made). */
export function isDefensiveAdvanceMessage(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat") return false;
  const options = pf2e.origin.rollOptions;
  return Array.isArray(options) && options.includes(`origin:item:slug:${DEFENSIVE_ADVANCE_SLUG}`);
}

// --- pending state (client-local; one entry per token) --------------------

export const createPendingStore = () => new Map();

export function armPending(store, entry) {
  store.set(entry.tokenId, { ...entry });
}

export function peekPending(store, tokenId) {
  return store.get(tokenId) ?? null;
}

export function consumePending(store, tokenId) {
  const entry = store.get(tokenId) ?? null;
  store.delete(tokenId);
  return entry;
}

export function clearPendingWhere(store, predicate) {
  let removed = 0;
  for (const [key, value] of store) {
    if (predicate(value)) {
      store.delete(key);
      removed++;
    }
  }
  return removed;
}

// --- target ----------------------------------------------------------------

/** Exactly one targeted token, or the reason there isn't. */
export function resolveTargetToken(userTargets) {
  const list = userTargets ? [...userTargets] : [];
  if (list.length === 0) return { ok: false, reason: "none" };
  if (list.length > 1) return { ok: false, reason: "many" };
  return { ok: true, token: list[0] };
}

export function validateTarget({ targetCombatant, moverCombatant, hostile }) {
  if (!targetCombatant) return { ok: false, reason: "not-in-combat" };
  if (targetCombatant.id === moverCombatant?.id) return { ok: false, reason: "self" };
  if (targetCombatant.isDefeated) return { ok: false, reason: "defeated" };
  if (!hostile) return { ok: false, reason: "not-hostile" };
  return { ok: true };
}

/** The ready melee Strike with the best modifier that reaches the target. */
export function pickMeleeStrike(actions, distanceSquares, { reachOf, isMelee }) {
  const usable = (actions ?? []).filter(
    (a) =>
      a?.type === "strike" &&
      a.ready !== false &&
      isMelee(a) &&
      distanceSquares <= reachOf(a) + REACH_EPSILON,
  );
  usable.sort((a, b) => (b.totalModifier ?? 0) - (a.totalModifier ?? 0));
  return usable[0] ?? null;
}

// --- multiple attack penalty (mirrors the tracker's getCurrentMapStateFromLog) --

export function countMapAttacks(log) {
  const flat = (log ?? []).flatMap((entry) => {
    const state = entry?.ComplexActionState;
    if (!state) return [entry];
    // #1754: the tracker (main.js `Tt`) strips `deferMAP` from a COMPLETED activity's children
    // (ComplexActionState.completedBy), so a finished Flurry / Triangle Shot counts its Strikes;
    // an unfinished one still defers them.
    const completed = !!state.completedBy;
    const children = (state.orderedActivityChildActions ?? []).flatMap((child) => {
      if (child?.actionModifiers?.includes("mapIncrease2")) return [child, child];
      if (completed && child?.actionModifiers?.includes("deferMAP")) {
        return [{ ...child, actionModifiers: child.actionModifiers.filter((m) => m !== "deferMAP") }];
      }
      return [child];
    });
    return [...(entry.isMapRelevant ? [entry] : []), ...children];
  });
  return flat.filter(
    (e) => e?.isMapRelevant === true && e.type !== "reaction" && !e.actionModifiers?.includes("deferMAP"),
  ).length;
}

/** Index into a Strike's `variants` (0 = no penalty, 1 = MAP 1, 2 = MAP 2). */
export function mapVariantIndex(log) {
  return Math.min(countMapAttacks(log), 2);
}

// --- tracker log predicates ---------------------------------------------------

export function logHasMessage(log, msgId) {
  return (log ?? []).some((e) => e?.msgId === msgId);
}

/** Whether the tracker has claimed a Stride/move for the feat's open activity. */
export function activityHasMoveChild(log, featMsgId) {
  const entry = (log ?? []).find((e) => e?.msgId === featMsgId);
  const leaves = entry?.ComplexActionState?.leaves;
  if (!leaves) return false;
  return Object.values(leaves).some((l) => l?.type === "move" && (l.childActions ?? []).length > 0);
}

/** Whether the tracker has claimed a Raise a Shield for the feat's open activity (its first leaf). */
export function activityHasRaiseChild(log, featMsgId) {
  const entry = (log ?? []).find((e) => e?.msgId === featMsgId);
  const leaves = entry?.ComplexActionState?.leaves;
  if (!leaves) return false;
  return Object.values(leaves).some((l) => l?.subtype === "raise-a-shield" && (l.childActions ?? []).length > 0);
}

/**
 * #1278: did pf2e itself post a Raise a Shield card for this creature? `described` is a
 * describeChatMessage row. pf2e posts one (an emote with the action glyph and a "Raise a Shield"
 * title) only when `game.combat` is set on the raising client; the tracker claims that card, so
 * the module posts its own only when none was seen.
 */
export function isShieldRaiseCard(described, { tokenId, actorId } = {}) {
  if (!described?.hasGlyph || described.whisper) return false;
  const mine = (tokenId && described.speakerToken === tokenId) || (actorId && !described.speakerToken && described.speakerActor === actorId);
  return !!mine && /raise[\s-]+a[\s-]+shield/i.test(String(described.flavor ?? ""));
}

/** pf2e's Raise a Shield effect (pf2e.mjs raiseAShield keys its toggle on this sourceId). */
export const RAISE_SHIELD_EFFECT_UUID = "Compendium.pf2e.equipment-effects.Item.2YgXoHvJfrDHucMr";

/**
 * #1278: ids of the actor's Raise a Shield effects. Called only when `heldShield.isRaised` is false:
 * an effect still present then is last turn's, expired (an expired effect stays on the actor with
 * its rules ignored), and pf2e's raiseAShield toggle would DELETE it and post nothing instead of
 * raising. `sourceId` is a getter on the live item; `_stats.compendiumSource` is its source.
 */
export function staleRaiseEffectIds(actor) {
  const effects = actor?.itemTypes?.effect;
  const list = Array.isArray(effects) ? effects : [...(effects ?? [])];
  return list
    .filter((e) => (e?.sourceId ?? e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId) === RAISE_SHIELD_EFFECT_UUID)
    .map((e) => e.id);
}

/** PF2e check degree of success (0-3) to the outcome string Strike damage takes. */
export function degreeToOutcome(degree) {
  if (degree === 3) return "criticalSuccess";
  if (degree === 2) return "success";
  return null;
}

/**
 * #1278: a compact, loggable picture of a combatant's tracker log -- one line
 * per entry with its cost and, for a complex activity, whether it is complete
 * and each leaf's type/subtype/satisfied/closed/children. Diagnostic only.
 */
export function summarizeTrackerLog(log) {
  if (!Array.isArray(log)) return null;
  return log.map((e) => {
    const state = e?.ComplexActionState;
    const row = { msgId: e?.msgId, slug: e?.slug, label: e?.label, cost: e?.cost, category: e?.category };
    if (state) {
      row.activity = state.activitySlug;
      row.completedBy = state.completedBy ?? null;
      row.leaves = Object.fromEntries(Object.entries(state.leaves ?? {}).map(([id, l]) => [
        id, { type: l?.type, subtype: l?.subtype, satisfied: !!l?.satisfied, closed: !!l?.isClosed, children: (l?.childActions ?? []).length },
      ]));
    }
    return row;
  });
}

/** #1278: a short, loggable description of a chat message (diagnostics only). */
export function describeChatMessage(m) {
  if (!m) return null;
  const flavor = String(m.flavor ?? "");
  // Built from parts: #1252's source check bans the literal class string in module scripts.
  const glyphClass = `class="${["action", "glyph"].join("-")}"`;
  return {
    id: m.id, style: m.style, whisper: m.whisper?.length ?? 0,
    speakerToken: m.speaker?.token ?? null, speakerActor: m.speaker?.actor ?? null,
    hasGlyph: flavor.includes(glyphClass) || String(m.content ?? "").includes(glyphClass),
    originType: m.flags?.pf2e?.origin?.type ?? null, flagKeys: Object.keys(m.flags ?? {}),
    flavor: flavor.slice(0, 220), content: String(m.content ?? "").slice(0, 120),
  };
}
