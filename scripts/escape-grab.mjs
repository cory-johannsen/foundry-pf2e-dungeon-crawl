/**
 * #2968: the generic Escape for a creature held by a recorded grab. PF2e Escape: "choose one creature ... imposing" Grabbed,
 * Immobilized or Restrained; the check is against that creature's Athletics DC (the hold's own `escapeDc` for an impaling grab); the
 * action has the attack trait (so the roll takes the multiple attack penalty and the action adds one); a success frees the creature
 * from that one holder; a critical failure bars another Escape until its next turn.
 *
 * Only holds with a recorded grabber are covered (the grab store, read through `currentGrabTargets`, which also drops a stale
 * record). A Grabbed/Restrained/Immobilized from a spell or another unrecorded source has no known DC, so nothing is offered. The
 * mist/rune/web/swallow/attach/ended-by builders keep their own candidates. The unarmed attack modifier is not modelled (the better
 * of Athletics and Acrobatics rolls, as `executeEscapeMist`). An actor with a player owner gets nothing: the GM adjudicates.
 * Never imports dungeon-combat.mjs (#2388).
 */
import { currentGrabTargets, endHold } from "./dungeon-strike-riders.mjs";
import { grabEscapeDc, rollSkillAgainstDc } from "./combat-primitives.mjs";
import { executeEscapeMist } from "./area-move.mjs";
import { maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const BLOCKED_FLAG = "escapeGrabBlocked";

const nameOf = (c) => c?.name ?? c?.actor?.name ?? "a creature";
const combatantsOf = (combat) => Array.from(combat?.combatants ?? []);

/** The record the DC is read from: the hold's own `escapeDc` only when it is a positive number (a stored `null` reads as 0 through Number()). */
const dcRecord = (record) => (Number(record?.escapeDc) > 0 ? record : {});

/** `[{ grabber, record }]`: every live hold on `combatant`, whoever holds it. */
function holdersOf(combat, combatant) {
  const out = [];
  for (const grabber of combatantsOf(combat)) {
    if (!grabber || grabber.id === combatant.id) continue;
    for (const { record, target } of currentGrabTargets(combat, grabber)) if (target?.id === combatant.id) out.push({ grabber, record });
  }
  return out;
}

/** True when a critical failure this round bars `combatantId` from Escaping again until its next turn. */
export function escapeBlockedThisRound(combat, combatantId) {
  const stored = combat?.getFlag?.(MODULE_ID, BLOCKED_FLAG);
  return !!stored && typeof stored === "object" && stored[combatantId] === combat.round;
}

/** Records a critical failure of `combatantId`'s Escape in this round. Never throws. */
export async function blockEscape(combat, combatantId) {
  try {
    await combat.setFlag(MODULE_ID, BLOCKED_FLAG, { [combatantId]: combat.round });
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: recording a critical-failure Escape block failed:`, err?.message ?? err);
  }
}

/**
 * The Escape candidates of an AI-controlled held creature, one per holder, lowest DC first. `[]` for a player-owned actor, a missing
 * actor or combat, a creature barred this round, or when no recorded hold has a finite DC.
 */
export function escapeGrabCandidates(combatant, { combat } = {}) {
  try {
    if (!combatant?.actor || !combat || combatant.actor.hasPlayerOwner) return [];
    if (escapeBlockedThisRound(combat, combatant.id)) return [];
    const out = [];
    for (const { grabber, record } of holdersOf(combat, combatant)) {
      const dc = grabEscapeDc(grabber, dcRecord(record));
      if (!Number.isFinite(dc)) continue;
      const name = nameOf(grabber);
      out.push({ type: "escapeGrab", slug: `escape-grab-${grabber.id}`, name: `Escape ${name}`, cost: 1, dc, grabberId: grabber.id, attacks: 1, summary: `Escape ${name} (Athletics or Acrobatics vs DC ${dc})` });
    }
    return out.sort((a, b) => a.dc - b.dc);
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: building the Escape candidates failed:`, err?.message ?? err);
    return [];
  }
}

/** Escape has the attack trait: the multiple attack penalty of the creature's next attack, as a pf2e Modifier list ([] at the first). */
function mapModifiers(mapIncrement) {
  const value = maneuverMapPenalty({ attackNumber: (Number(mapIncrement) || 0) + 1, weaponIsAgile: false });
  if (!value) return [];
  const Modifier = globalThis.game?.pf2e?.Modifier;
  if (typeof Modifier !== "function") {
    console.warn(`${MODULE_ID} | #2968: game.pf2e.Modifier unavailable -- Escape rolled without the multiple attack penalty`);
    return [];
  }
  return [new Modifier({ slug: "multiple-attack-penalty", label: "PF2E.MultipleAttackPenalty", modifier: value, type: "untyped" })];
}

const rollLive = async (combatant, slug, dc, modifiers) => (await rollSkillAgainstDc(combatant.actor, slug, dc, { modifiers }))?.degree ?? null;

async function sayLive(text) {
  try {
    const esc = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    await globalThis.ChatMessage?.create?.({ content: `<p>${esc}</p>` });
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: posting the Escape card failed:`, err?.message ?? err);
  }
}

/**
 * `combatant`'s Escape from the holder `candidate.grabberId`: re-resolves the hold (a stale candidate is `{ performed: false }`), rolls
 * the better of Athletics and Acrobatics against the DC with the multiple attack penalty of `mapIncrement`, frees it from that one
 * holder on a success (`endHold`: the Grabbed/Restrained the grab applied goes unless another holder remains), bars a further Escape
 * this round on a critical failure. Every performed path counts as one attack (`attacks: 1`). Never throws.
 * `rollSkill(combatant, slug, dc, modifiers) -> degree`, `say(text)`.
 */
export async function executeEscapeGrab(combat, combatant, candidate, { mapIncrement = 0, rollSkill = rollLive, say = sayLive } = {}) {
  try {
    const hold = holdersOf(combat, combatant).find((h) => h.grabber.id === candidate?.grabberId);
    if (!hold) return { performed: false };
    const { grabber, record } = hold;
    const dc = grabEscapeDc(grabber, dcRecord(record));
    if (!Number.isFinite(dc)) return { performed: false };
    const modifiers = mapModifiers(mapIncrement);
    let slug = null;
    let degree = null;
    const result = await executeEscapeMist(
      combatant,
      {
        markerOf: () => ({ escapeDC: dc }),
        rollSkill: async (c, skill, target) => { slug = skill; degree = await rollSkill(c, skill, target, modifiers); return degree; },
        free: () => endHold(combat, grabber.id, record),
      },
      { subject: nameOf(grabber) },
    );
    if (degree === "criticalFailure") await blockEscape(combat, combatant.id);
    let text = slug ? `${nameOf(combatant)} tries to Escape ${nameOf(grabber)} (${slug} vs DC ${dc}). ${result.text}` : result.text;
    if (degree === "criticalSuccess" && result.freed) text += " It can Stride up to 5 feet.";
    await say(text);
    return { performed: true, freed: !!result.freed, attacks: 1, text, ...(degree ? { degree } : {}) };
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: the Escape failed:`, err?.message ?? err);
    return { performed: false };
  }
}
