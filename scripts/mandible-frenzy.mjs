/**
 * #2230: the Giant Ant Army's Mandible Frenzy (1 to 3 actions, once per round): "The army makes a savage bite
 * attack against each enemy in a 5-foot emanation (basic Reflex DC 22, area effect). The damage dealt depends on
 * the number of actions: 1d8, 2d8+6 or 2d8+11 slashing (the first two plus Grasping Mandibles)."
 *
 * The reviewed entry (npc-cost-scaled-area-save.mjs, data/npc-cost-scaled-area-saves.json) is offered as one vocabulary
 * entry per action count the creature can afford (family `costScaledAreaSave`, the count in `effect` and `cost`), and
 * `executeCostScaledAreaSave` runs the chosen one: the damage is rolled once, each enemy in the emanation makes its
 * own basic save, and the creatures that fail the 1- and 2-action uses are recorded for #2229's Grasping Mandibles
 * (mandible-frenzy-record.mjs). The module's combat machinery comes in through `deps` (dungeon-combat.mjs builds them),
 * so this file imports nothing from the core.
 *
 * `deps`: opponents(combat, combatant) -> combatants hostile to it; lineOfSight(combat, fromToken, toToken) -> boolean;
 * rollSave(combatant, target, item, descriptor) -> outcome | null (the NPC-ability save funnel);
 * applyBasicSaveDamage(roll, outcome, target, attacker); areaOriginFor(shape, { casterCell }) -> cell | null.
 */
import { actionItemSlug, whisperGmContent, tokenCell, footprintGapSquares, REACH_EPSILON, FEAT_TURN_GATING_TRAITS, FREQUENCY_PER_LABELS } from "./combat-primitives.mjs";
import { loadCostScaledTable, costScaledEntryFor, costScaledOffers, describeCostScaledOffer } from "./npc-cost-scaled-area-save.mjs";
import { usesLeft, spendUse } from "./npc-skill-reactions.mjs";
import { recordMandibleFrenzyFailures, clearMandibleFrenzyFailures } from "./mandible-frenzy-record.mjs";
import { trampleMultiplier, describeTrampleResult } from "./npc-trample.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const COST_SCALED_FAMILY = "costScaledAreaSave";

const failedSave = (outcome) => outcome === "failure" || outcome === "criticalFailure";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The living enemies in the entry's emanation: opponents with an actor and a token, within the emanation measured
 * edge to edge in squares (the footprint-aware gap, so a Gargantuan creature's edge is the origin) and with a clear
 * line to it. Allies and defeated creatures never count. */
export function enemiesInEmanation(combat, combatant, entry, deps) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor(entry.emanationFeet / gridDistanceFt);
  return deps.opponents(combat, combatant).filter((c) => {
    if (!c.actor || !c.token || c.isDefeated || c.id === combatant.id) return false;
    const { dx, dy } = footprintGapSquares(combatant.token, c.token, gridSize);
    return Math.max(dx, dy, 0) <= squares + REACH_EPSILON && deps.lineOfSight(combat, combatant.token, c.token);
  });
}

/**
 * The vocabulary entries for `item` when it is a reviewed cost-scaled area save, else null (the caller then treats the
 * item as any other). `[]` when it is reviewed but not offered now (the use is spent, no enemy is in the emanation, no
 * action is left); never falls through to the parser, so a drifted text is simply not offered.
 */
export async function costScaledAreaSaveEntries(combat, combatant, item, actionsRemaining, deps) {
  const table = await loadCostScaledTable();
  const found = costScaledEntryFor({ name: combatant?.actor?.name, items: [item] }, table);
  if (!found) return null;
  const { entry } = found;
  if (!(usesLeft(item) > 0)) return [];
  const rows = costScaledOffers(entry, actionsRemaining);
  if (!rows.length) return [];
  const enemies = enemiesInEmanation(combat, combatant, entry, deps);
  if (!enemies.length) return [];
  const traits = (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t));
  const frequency = item.system?.frequency;
  const frequencyLabel = frequency ? `${frequency.max ?? 1}/${FREQUENCY_PER_LABELS[frequency.per ?? "day"] ?? frequency.per}` : null;
  return rows.map((row) => ({
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: COST_SCALED_FAMILY, cost: row.actions, traits,
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel,
    targetId: null, affectedIds: enemies.map((c) => c.id), effect: String(row.actions),
    summary: describeCostScaledOffer(entry, row, { targetCount: enemies.length }),
  }));
}

/**
 * Executes a chosen cost-scaled area save. Re-resolves the entry, the cost row and the enemies from the live board;
 * `{ performed: false }` (nothing spent) when the text drifted, the cost is not a table row, the use is spent (the GM
 * is told when it returns) or no enemy is in the emanation. Otherwise: the use is spent, the item card posted, the
 * damage rolled once, and each enemy saves and takes that degree's share independently (one failure never stops the
 * others). Returns `{ performed, attacks: 0, text, tone, results, failedIds, gmNote }`.
 */
export async function executeCostScaledAreaSave(combat, combatant, candidate, item, deps) {
  const found = costScaledEntryFor({ name: combatant?.actor?.name, items: [item] }, await loadCostScaledTable());
  if (!found) return { performed: false };
  const { entry } = found;
  const row = entry.costs.find((r) => r.actions === candidate.cost && String(r.actions) === String(candidate.effect));
  if (!row) return { performed: false };
  if (!(usesLeft(item) > 0)) {
    await whisperGmContent(`<p>${esc(item.name)}: already used this round (once per round); it is available again at the start of ${esc(combatant.name ?? combatant.actor?.name)}'s next turn.</p>`);
    return { performed: false };
  }
  const victims = enemiesInEmanation(combat, combatant, entry, deps);
  if (!victims.length) return { performed: false };

  await spendUse(item);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2230: posting ${item.name} failed:`, err?.message ?? err);
  }

  const label = `${item.name} (${row.actions} ${row.actions === 1 ? "action" : "actions"})`;
  const nameOf = (c) => c.name ?? c.actor?.name ?? c.id;
  const lines = [];
  const results = [];
  let damageRoll = null;
  try {
    const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
    if (DamageRollClass) {
      damageRoll = new DamageRollClass(`(${row.formula})[${row.type}]`);
      await damageRoll.evaluate();
      try {
        await damageRoll.toMessage?.({ flavor: `${esc(label)}: ${row.formula} ${row.type}`, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant.actor, token: combatant.token }) });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2230: posting ${item.name}'s damage roll failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2230: rolling ${item.name}'s damage failed:`, err?.message ?? err);
    damageRoll = null;
  }
  if (!damageRoll) {
    lines.push(`${label}: the ${row.formula} ${row.type} damage roll failed; resolve it by hand for ${victims.map(nameOf).join(", ")}.`);
    return { performed: true, attacks: 0, text: `${label}: the damage roll failed; the GM resolves it by hand`, tone: "neutral", results, failedIds: [], gmNote: lines.join("\n") };
  }

  const gridSize = combat.scene?.grid?.size ?? 100;
  const origin = deps.areaOriginFor?.("emanation", { casterCell: tokenCell(combatant.token, gridSize) }) ?? null;
  const descriptor = {
    save: entry.save, dc: entry.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: ["area-effect"],
    ...(origin ? { area: { origin, shape: "emanation" } } : {}),
  };
  const failedIds = [];
  const described = [];
  for (const victim of victims) {
    try {
      const outcome = await deps.rollSave(combatant, victim, item, descriptor);
      if (!outcome) {
        lines.push(`${nameOf(victim)}: no save result -- resolve by hand`);
        results.push({ targetId: victim.id, text: "no save result -- resolve by hand", tone: "neutral" });
        continue;
      }
      await deps.applyBasicSaveDamage(damageRoll, outcome, victim, combatant);
      const amount = Math.floor((Number(damageRoll.total) || 0) * trampleMultiplier(outcome));
      const text = describeTrampleResult({ name: nameOf(victim), outcome, amount: Number.isFinite(damageRoll.total) ? amount : null });
      if (failedSave(outcome)) failedIds.push(victim.id);
      described.push(text);
      results.push({ targetId: victim.id, outcome, text, tone: failedSave(outcome) ? "success" : "failure" });
    } catch (err) {
      console.error(`${MODULE_ID} | #2230: ${item.name} on ${nameOf(victim)} failed:`, err?.message ?? err);
      lines.push(`${nameOf(victim)}: failed (${err?.message ?? err}) -- resolve by hand`);
      results.push({ targetId: victim.id, text: "could not be resolved -- resolve by hand", tone: "neutral" });
    }
  }
  // Grasping Mandibles reads which creatures failed; the 3-action use has no such follow-up, so it records an empty list.
  await recordMandibleFrenzyFailures(combat, combatant.id, row.recordsFailures ? failedIds : []);
  const failedNames = victims.filter((v) => failedIds.includes(v.id)).map(nameOf);
  const text = [`${label}: ${described.join("; ") || "no creature resolved"}`, failedNames.length ? `Failed the save: ${failedNames.join(", ")}` : "No creature failed the save"].join(". ");
  return { performed: true, attacks: 0, text, tone: failedIds.length ? "success" : "neutral", results, failedIds, gmNote: lines.length ? lines.join("\n") : `${entry.save} DC ${entry.dc}, ${entry.emanationFeet}-foot emanation` };
}

/**
 * When a turn or round changes, the combatant whose turn just ended (`combat.previous.combatantId`) loses its
 * Mandible Frenzy record. The active GM only. A stale record already reads empty (it is valid only in the round and
 * turn it was written), so this is hygiene; a failure is logged and never thrown.
 */
export async function clearMandibleFrenzyOnTurnEnd(combat, changes, { isActiveGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM } = {}) {
  try {
    if (!combat || (changes?.turn === undefined && changes?.round === undefined)) return;
    if (!isActiveGm()) return;
    const previousId = combat.previous?.combatantId;
    if (!previousId) return;
    await clearMandibleFrenzyFailures(combat, previousId);
  } catch (err) {
    console.error(`${MODULE_ID} | #2230: clearing the Mandible Frenzy record failed:`, err?.message ?? err);
  }
}
