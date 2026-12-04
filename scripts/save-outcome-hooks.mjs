/**
 * #987: turn hooks for the custom save-ability outcomes rule elements cannot
 * express -- wasted/restricted actions (turn start) and air/suffocation
 * (turn end). They read the marker effects save-outcome-effects.mjs creates
 * (`flags.pf2e-dungeon-crawl.saveOutcome`). Everything that touches the rest
 * of the module (turn state, rolling a save, applying damage, chat) is
 * injected by the caller in dungeon-combat.mjs, so this file has no
 * dependency on the combat code.
 *
 * AI-controlled targets are enforced automatically, re-checked at the
 * target's OWN turn start (control can change between the ability landing
 * and that turn); a human-driven character gets a reminder instead.
 */

import { findSaveOutcomeEffects, SUFFOCATION_BASE_DC } from "./save-outcome-effects.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const stateOf = (effect) => effect.flags?.[MODULE_ID]?.saveOutcome ?? {};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function deleteEffects(actor, effects) {
  const ids = effects.map((e) => e.id).filter(Boolean);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
}


const warned = new Set();
/** Test seam. */
export function resetWarnOnce() {
  warned.clear();
}
function warnOnce(deps, key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  (deps.warn ?? ((m) => console.warn(`${MODULE_ID} | #1094: ${m}`)))(message);
}

/** The public reminder card for a human's wasted actions (#987). */
const wasteCard = (deps, name, n, waste) =>
  deps.announce(`<p><strong>${name}</strong> must waste ${plural(n, "action")} this turn (${esc(waste.map((e) => e.name).join(", "))}).</p>`);

/** #1094: a human-driven character's wasted actions go into the action
 * tracker's log; the owners are whispered. Falls back to the public card. */
async function humanWaste(combatant, actor, waste, n, name, deps) {
  const owners = deps.playerOwnersOf?.(actor) ?? [];
  const abilities = waste.map((e) => e.name).join(", ");
  let result = null;
  if (deps.trackerActive?.() && deps.appendWastedActions) {
    result = await deps.appendWastedActions(combatant, { n, label: `Wasted: ${abilities}` });
  } else if (deps.trackerActive) {
    result = { written: false, reason: "inactive" };
  } else {
    result = { written: false, reason: "legacy" };
  }
  if (result.written) {
    if (owners.length) await deps.whisperUsers(owners, `<p>${esc(abilities)} -- you must waste ${plural(result.cost ?? n, "action")}.</p>`);
    else await wasteCard(deps, name, n, waste);
    return;
  }
  if (result.reason === "duplicate" || result.reason === "no-capacity") return;
  if (result.reason === "inactive") {
    warnOnce(deps, "inactive", "the PF2E Automated Action Tracker is not active; wasted actions are announced as a reminder only.");
  } else if (result.reason === "shape") {
    warnOnce(deps, "shape", `unexpected action tracker flag shape (tracker version ${deps.trackerVersion?.() ?? "unknown"}); wasted actions are announced as a reminder only.`);
  } else if (result.reason === "write-failed") {
    await deps.whisper?.(`<p>Could not record ${name}'s wasted actions in the action tracker; they were announced instead.</p>`);
  }
  await wasteCard(deps, name, n, waste);
}

/** The human-driven tail of the turn start: delete the waste markers, then
 * the restriction prompt. */
async function finishHuman(combatant, actor, restrict, name, deps) {
  const waste = findSaveOutcomeEffects(actor, "wasteActions");
  await deleteEffects(actor, waste);
  if (restrict.length) await restrictPrompt(actor, restrict, name, deps);
}

async function restrictPrompt(actor, restrict, name, deps) {
  const owners = deps.playerOwnersOf?.(actor) ?? [];
  for (const e of restrict) {
    const s = stateOf(e);
    const dc = s.dc ? ` (DC ${esc(s.dc)})` : "";
    if (owners.length) {
      await deps.whisperUsers(owners, `<p>${esc(s.abilityName ?? "The ability")} -- the only action you can take is a ${esc(s.save)} save${dc}; a success ends the restriction.</p>`);
    } else {
      await deps.announce(
        `<p><strong>${name}</strong> can take no action except a ${esc(s.save)} save${s.dc ? ` (DC ${esc(s.dc)})` : ""} against ${esc(s.abilityName ?? "the ability")}; a success ends the restriction.</p>`,
      );
    }
  }
}

/**
 * Turn start. deps: { isAgentControlled(combatant), initTurnState(),
 * setTurnState(combat, combatantId, state), announce(html) }.
 * Never throws: a hook failure leaves the turn unmodified.
 */
export async function onCombatantTurnStart(combat, combatant, deps) {
  try {
    const actor = combatant?.actor;
    if (!actor) return;
    const waste = findSaveOutcomeEffects(actor, "wasteActions");
    const restrict = findSaveOutcomeEffects(actor, "restrictActions");
    if (!waste.length && !restrict.length) return;
    const automatic = deps.isAgentControlled(combatant);
    const name = esc(combatant.name ?? actor.name ?? "The creature");
    if (waste.length) {
      const n = waste.reduce((sum, e) => sum + (stateOf(e).n ?? 0), 0);
      if (automatic) {
        const fresh = deps.initTurnState();
        await deps.setTurnState(combat, combatant.id, { ...fresh, actionsRemaining: Math.max(0, fresh.actionsRemaining - n) });
      } else {
        await humanWaste(combatant, actor, waste, n, name, deps);
        return finishHuman(combatant, actor, restrict, name, deps);
      }
      await deleteEffects(actor, waste);
    }
    if (restrict.length && !automatic) await restrictPrompt(actor, restrict, name, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #987: turn-start outcome hook failed:`, err?.message);
  }
}

/** The restrictActions marker on `actor`, or `null`; an unreadable one is
 * treated as absent so the AI's normal candidates are used. */
export function restrictionFor(actor) {
  try {
    const effect = findSaveOutcomeEffects(actor, "restrictActions")[0];
    const s = effect ? stateOf(effect) : null;
    return s?.save
      ? { effectId: effect.id, save: s.save, dc: s.dc ?? null, abilityName: s.abilityName ?? "the ability", restricts: s.restricts ?? ["action"], allowOnce: s.allowOnce ?? null }
      : null;
  } catch {
    return null;
  }
}

/** The single permitted candidate under a restrictActions outcome: the
 * escape save, as a cost-1 action. */
export function buildEscapeSaveCandidate(restriction) {
  return {
    id: "saveOutcomeEscape",
    type: "saveOutcomeEscape",
    cost: 1,
    save: restriction.save,
    dc: restriction.dc,
    effectId: restriction.effectId,
    name: `${restriction.save} save`,
    summary: `Attempt a ${restriction.save} save${restriction.dc ? ` (DC ${restriction.dc})` : ""} against ${restriction.abilityName} (the only action available)`,
  };
}

/** `candidates` narrowed to the escape save (plus ending the turn, which is
 * always allowed) for a restricted AI combatant; unchanged without one. */
export function restrictCandidates(candidates, actor, actionsRemaining = 3) {
  const restriction = restrictionFor(actor);
  if (!restriction) return candidates;
  const endTurn = candidates.filter((c) => c.type === "endTurn");
  return actionsRemaining >= 1 ? [buildEscapeSaveCandidate(restriction), ...endTurn] : endTurn;
}

/** Rolls the escape save; a success (or critical success) removes the
 * restriction. deps: { rollSave(combatant, {save, dc}) -> outcome|null }.
 * Returns `{ performed, outcome, text }`. */
export async function executeEscapeSave(combatant, candidate, deps) {
  const actor = combatant.actor;
  const marker = (actor?.itemTypes?.effect ?? []).find((e) => e.id === candidate.effectId);
  if (!marker) return { performed: false };
  const outcome = await deps.rollSave(combatant, { save: candidate.save, dc: candidate.dc });
  if (!outcome) return { performed: true, outcome: null, text: "no save result" };
  const escaped = outcome === "success" || outcome === "criticalSuccess";
  if (escaped) await deleteEffects(actor, [marker]);
  return { performed: true, outcome, text: escaped ? "escaped" : "still restricted" };
}

/** PF2e "Drowning and Suffocating": DC 20, +5 on each check after the first. */
export function suffocationDc(checks) {
  return SUFFOCATION_BASE_DC + 5 * checks;
}

/** PF2e: 1d10 on a failed check, +1d10 on each check after the first. */
export function suffocationDamageFormula(checks) {
  return `${checks + 1}d10`;
}

/**
 * Turn end. deps: { isAgentControlled(combatant), attackedOrCast(combat,
 * combatant) -> boolean, startSuffocating(combatant), rollSave(combatant,
 * {save, dc}), applyDamage(combatant, formula), kill(combatant),
 * announce(html), whisper(html) }. Never throws.
 */
export async function onCombatantTurnEnd(combat, combatant, deps) {
  try {
    const actor = combatant?.actor;
    if (!actor) return;
    const air = findSaveOutcomeEffects(actor, "remainingAir");
    const suffocating = findSaveOutcomeEffects(actor, "suffocating");
    const name = esc(combatant.name ?? actor.name ?? "The creature");
    for (const effect of air) await tickAir(combat, combatant, effect, deps, name);
    for (const effect of suffocating) await suffocationCheck(combat, combatant, effect, deps, name);
  } catch (err) {
    console.error(`${MODULE_ID} | #987: turn-end outcome hook failed:`, err?.message);
  }
}

async function tickAir(combat, combatant, effect, deps, name) {
  const actor = combatant.actor;
  // whileGrabbed: the effect lives only as long as the grab/restraint.
  if (stateOf(effect).whileGrabbed && !actor.getCondition?.("grabbed") && !actor.getCondition?.("restrained")) {
    await deleteEffects(actor, [effect]);
    return;
  }
  const loss = deps.attackedOrCast(combat, combatant) ? 2 : 1;
  const next = (effect.system?.badge?.value ?? 0) - loss;
  if (next > 0) {
    await effect.update({ "system.badge.value": next });
    return;
  }
  await deleteEffects(actor, [effect]);
  await deps.startSuffocating(combatant);
  await deps.announce(`<p><strong>${name}</strong> runs out of air, falls unconscious and begins suffocating.</p>`);
}

async function suffocationCheck(combat, combatant, effect, deps, name) {
  const actor = combatant.actor;
  const state = stateOf(effect);
  const checks = state.checks ?? 0;
  const dc = suffocationDc(checks);
  const automatic = deps.isAgentControlled(combatant) || actor.type !== "character";
  if (!automatic) {
    // Full automation for player characters is out of scope (#1095).
    await deps.announce(
      `<p><strong>${name}</strong> is suffocating: attempt a DC ${dc} Fortitude save at the end of this turn; a failure deals ${suffocationDamageFormula(checks)} damage, a critical failure is death. Each later check, the DC rises by 5 and the damage by 1d10.</p>`,
    );
    await effect.update({ [`flags.${MODULE_ID}.saveOutcome.checks`]: checks + 1 });
    return;
  }
  const outcome = await deps.rollSave(combatant, { save: "fortitude", dc });
  if (!outcome) {
    await deps.whisper(`<p>${name}'s suffocation save (DC ${dc}) had no result: resolve it by hand.</p>`);
    return;
  }
  if (outcome === "success" || outcome === "criticalSuccess") {
    if (state.escape) {
      await deleteEffects(actor, [effect]);
      await deps.announce(`<p><strong>${name}</strong> coughs up the water and can breathe again.</p>`);
      return;
    }
  } else if (outcome === "criticalFailure") {
    await deps.announce(`<p><strong>${name}</strong> fails the suffocation save critically and dies.</p>`);
    await deps.kill(combatant);
    return;
  } else {
    await deps.applyDamage(combatant, suffocationDamageFormula(checks));
  }
  await effect.update({ [`flags.${MODULE_ID}.saveOutcome.checks`]: checks + 1 });
}
