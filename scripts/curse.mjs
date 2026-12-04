/**
 * #1096: curses on creatures -- the record every curse effect carries
 * (`flags.pf2e-dungeon-crawl.curse`), suppression for a round, removal by a
 * PF2e counteract result or the GM, and the unmodeled traits of Curse of
 * Darkness (a granted Light Blindness item and a grayscale token). The pure
 * helpers here take plain objects; the Foundry I/O is small and every
 * failure is returned or logged, never thrown into combat.
 *
 * Imports only counteract.mjs, so save-outcome-effects.mjs, save-outcome-
 * hooks.mjs and dungeon-combat.mjs can all depend on it.
 */

export const MODULE_ID = "pf2e-dungeon-crawl";

/** The curse record stored on a curse effect. `counteractLevel` is the
 * originating actor's level unless the ability text states a rank. */
export function buildCurseRecord({ sourceAbility, actor, dc, rankHint = null, suppressible = false, removableOnlyBy = null }) {
  return {
    sourceAbility,
    counteractLevel: rankHint ?? actor?.level ?? 0,
    counteractDC: dc ?? null,
    suppressible: suppressible === true,
    suppressedUntil: null,
    removableOnlyBy,
    grantedItemIds: [],
  };
}

/** The curse record of an effect, or `null`. */
export const curseOf = (effect) => effect?.flags?.[MODULE_ID]?.curse ?? null;

/** Every curse effect on `actor`. */
export function findCurses(actor) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => curseOf(e));
}

/** A curse with an unlimited duration: it outlives the encounter, so the
 * combat-end agent-effect cleanup leaves it alone. */
export const isUnlimitedCurse = (effect) => Boolean(curseOf(effect)) && effect?.system?.duration?.unit === "unlimited";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const clone = (v) => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

// ---------------------------------------------------------------------------
// Suppression (#1096)
//
// Discovery (PF2e 8.5, pf2e.mjs): an effect item has no per-item "disabled"
// switch -- a rule element's `ignored` is a runtime flag recomputed from its
// predicate on every prepare, so it cannot be written. The least invasive
// disable that needs no system feature is therefore the rules swap: the
// effect's `system.rules` are stashed in `flags...curse.stashedRules` and
// emptied in ONE update (so a failed update leaves the curse untouched), and
// put back by restoreCurse. The effect item itself stays (its duration keeps
// running), exactly as a suppressed curse should.
// ---------------------------------------------------------------------------

/** The damage type a damage-type curse forces, read from its rule element. */
export function cursedDamageType(effect) {
  const rules = curseOf(effect)?.stashedRules ?? effect?.system?.rules ?? [];
  const rule = rules.find((r) => r?.key === "DamageAlteration" && r.property === "damage-type");
  return rule?.value ?? null;
}

const averageOf = (formula) => {
  const text = String(formula ?? "");
  let total = 0;
  for (const m of text.matchAll(/(\d+)d(\d+)/g)) total += (Number(m[1]) * (Number(m[2]) + 1)) / 2;
  for (const m of text.replace(/\d+d\d+/g, "").matchAll(/([+-]\s*\d+)/g)) total += Number(m[1].replace(/\s+/g, ""));
  return total;
};

/** The damage type of `actor`'s strongest Strike (average damage), or `null`
 * when it cannot be read. A planning-time heuristic for shouldSuppressCurse. */
export function bestDamageTypeOf(actor) {
  let best = null;
  let bestAvg = -1;
  for (const item of [...(actor?.itemTypes?.melee ?? []), ...(actor?.itemTypes?.weapon ?? [])]) {
    for (const roll of Object.values(item?.system?.damageRolls ?? {})) {
      const a = averageOf(roll?.damage);
      if (roll?.damageType && a > bestAvg) {
        best = roll.damageType;
        bestAvg = a;
      }
    }
  }
  return best;
}

function weaknessTo(actor, type) {
  const list = actor?.system?.attributes?.weaknesses ?? actor?.attributes?.weaknesses ?? [];
  return Array.from(list).some((w) => w?.type === type && (w?.value ?? 1) > 0);
}

/**
 * Whether suppressing the curse is worth an action (pure): the creature is
 * weak to the cursed damage type, or the curse would override the damage type
 * of its best Strike. A neutral curse is left on.
 */
export function shouldSuppressCurse({ actor, curse, effect = null, bestDamageType = undefined }) {
  if (!curse?.suppressible || curse.suppressedUntil) return false;
  const cursedType = effect ? cursedDamageType(effect) : null;
  if (!cursedType) return false;
  if (weaknessTo(actor, cursedType)) return true;
  const best = bestDamageType === undefined ? bestDamageTypeOf(actor) : bestDamageType;
  return Boolean(best) && best !== cursedType;
}

/**
 * Suppresses `effect`'s curse until the start of the cursed creature's next
 * turn. One update: stash and empty the rules, mark the curse suppressed.
 * Never throws; `{ ok: false, reason }` leaves the curse active.
 */
export async function suppressCurse(effect, { combat = null, combatant = null } = {}) {
  const curse = curseOf(effect);
  if (!curse) return { ok: false, reason: "not a curse" };
  if (!curse.suppressible) return { ok: false, reason: "this curse cannot be suppressed" };
  if (curse.suppressedUntil) return { ok: false, reason: "already suppressed" };
  try {
    await effect.update({
      "system.rules": [],
      [`flags.${MODULE_ID}.curse.stashedRules`]: clone(effect.system?.rules ?? []),
      [`flags.${MODULE_ID}.curse.suppressedUntil`]: {
        kind: "nextTurnStart",
        combatId: combat?.id ?? null,
        combatantId: combatant?.id ?? null,
        round: combat?.round ?? null,
      },
    });
    return { ok: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: suppressing ${effect?.name} failed:`, err?.message);
    return { ok: false, reason: err?.message ?? "the effect could not be updated" };
  }
}

/** Puts a suppressed curse's rules back. `false` (a no-op) when it is not
 * suppressed or the update fails. */
export async function restoreCurse(effect) {
  const curse = curseOf(effect);
  if (!curse?.suppressedUntil) return false;
  try {
    await effect.update({
      "system.rules": curse.stashedRules ?? [],
      [`flags.${MODULE_ID}.curse.stashedRules`]: null,
      [`flags.${MODULE_ID}.curse.suppressedUntil`]: null,
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: restoring ${effect?.name} failed:`, err?.message);
    return false;
  }
}

/** Restores every suppressed curse on `actor` (the turn-start / combat-end
 * hook); returns the effects restored. */
export async function restoreCursesOf(actor) {
  const restored = [];
  for (const effect of findCurses(actor)) if (await restoreCurse(effect)) restored.push(effect);
  return restored;
}

/** The chat card posted when a suppressible curse lands on a human-driven
 * creature. Discovery (v14): an effect item has no native action button, so
 * the human action is a button on this card (`flags...curseCard`), bound by
 * bindCurseCard on every client; only the effect's owner or the GM can use it. */
export function curseCardHtml(effect, targetName) {
  const curse = curseOf(effect);
  return (
    `<p><strong>${esc(targetName)}</strong> is cursed (${esc(curse?.sourceAbility ?? effect.name)}). ` +
    `The cursed creature can temporarily suppress the curse for 1 round as an action.</p>` +
    `<button type="button" data-curse-suppress="${esc(effect.uuid)}">Suppress curse (1 action)</button>`
  );
}

/** Posts the suppress card for a human-driven target to the GM and the
 * target's player owners. Never throws. deps: { createMessage(data), playerOwnersOf(actor) -> userIds, gmIds() -> userIds }. */
export async function postCurseCard(effect, target, deps) {
  try {
    if (!curseOf(effect)?.suppressible) return false;
    const actor = target?.actor;
    const owners = deps.playerOwnersOf?.(actor) ?? [];
    if (!owners.length) return false;
    await deps.createMessage({
      content: curseCardHtml(effect, target?.name ?? actor?.name ?? "The creature"),
      whisper: [...new Set([...owners, ...(deps.gmIds?.() ?? [])])],
      flags: { [MODULE_ID]: { curseCard: { effectUuid: effect.uuid, actorUuid: actor?.uuid ?? null } } },
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: posting the curse card failed:`, err?.message);
    return false;
  }
}

/** renderChatMessageHTML: binds the card's button. deps: { fromUuid, canAct(actor)
 * -> boolean, combatantFor(actor) -> { combat, combatant }, humanDeps() }. */
export function bindCurseCard(message, html, deps) {
  const card = message?.flags?.[MODULE_ID]?.curseCard;
  if (!card) return;
  const root = html?.querySelector ? html : html?.[0];
  const button = root?.querySelector?.("[data-curse-suppress]");
  if (!button) return;
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    try {
      const effect = await deps.fromUuid(card.effectUuid);
      if (!effect) return deps.notify?.("The curse is already gone.");
      if (!deps.canAct(effect.parent ?? effect.actor)) return deps.notify?.("Only the cursed creature's owner or the GM can do that.");
      const { combat, combatant } = deps.combatantFor(effect.parent ?? effect.actor) ?? {};
      const result = await humanSuppressCurse(effect, { combat, combatant }, deps.humanDeps());
      if (result.ok) button.disabled = true;
      else deps.notify?.(result.text);
    } catch (err) {
      console.error(`${MODULE_ID} | #1096: the suppress button failed:`, err?.message);
    }
  });
}

/**
 * The human "Suppress curse (1 action)" action: the owner or GM clicked the
 * curse card's button. deps: { announce(html), appendWastedActions?(combatant,
 * {n, label}) -> {written}, trackerActive?() }. Logs a 1-cost "Suppress curse"
 * entry in the action tracker when the #1094 adapter is wired and the tracker
 * is active; otherwise the action is only announced.
 */
export async function humanSuppressCurse(effect, { combat = null, combatant = null } = {}, deps = {}) {
  const result = await suppressCurse(effect, { combat, combatant });
  const name = esc(combatant?.name ?? effect?.parent?.name ?? "The creature");
  if (!result.ok) return { ...result, text: `${name} could not suppress the curse: ${esc(result.reason)} (no action spent).` };
  let logged = false;
  try {
    if (combatant && deps.trackerActive?.() && deps.appendWastedActions) {
      logged = (await deps.appendWastedActions(combatant, { n: 1, label: "Suppress curse" }))?.written === true;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1096: logging the suppress action failed:`, err?.message);
  }
  const text = `${name} suppresses the curse from ${esc(curseOf(effect)?.sourceAbility ?? effect.name)} until the start of its next turn${logged ? "" : " (spend 1 action)"}.`;
  await deps.announce?.(`<p>${text}</p>`);
  return { ok: true, logged, text };
}
