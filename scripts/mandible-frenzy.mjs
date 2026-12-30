/**
 * #2230: the Giant Ant Army's Mandible Frenzy (1 to 3 actions, once per round): "The army makes a savage bite
 * attack against each enemy in a 5-foot emanation (basic Reflex DC 22, area effect). The damage dealt depends on
 * the number of actions: 1d8, 2d8+6 or 2d8+11 slashing (the first two plus Grasping Mandibles)."
 *
 * The reviewed entry (npc-cost-scaled-area-save.mjs, data/npc-cost-scaled-area-saves.json) is offered as one vocabulary
 * entry per action count the creature can afford (family `costScaledAreaSave`, the count in `effect` and `cost`), and
 * `executeCostScaledAreaSave` runs the chosen one: the damage is rolled once, each enemy in the emanation makes its
 * own basic save, and the creatures that fail the 1- and 2-action uses are recorded for #2229's Grasping Mandibles
 * (mandible-frenzy-record.mjs). The module's combat machinery comes in through `deps` (dungeon-combat.mjs builds them);
 * #3270: the emanation geometry is `creaturesInEmanation` (combat-leaves-2.mjs), which measures from every segment of a troop
 * and catches each segment of a troop enemy, and an entry with `oncePerRound` (Crush Skulls) is stamped with the round it ran in.
 * #3840: an entry with `pushOnFailure` (Wasshoi! Wasshoi!) pushes each creature that failed its save (cost-scaled-push.mjs).
 *
 * `deps`: opponents(combat, combatant) -> combatants hostile to it; lineOfSight(combat, fromToken, toToken) -> boolean (the cost-scaled path's sight check is creaturesInEmanation's own since #3270);
 * rollSave(combatant, target, item, descriptor) -> outcome | null (the NPC-ability save funnel);
 * applyBasicSaveDamage(roll, outcome, target, attacker); areaOriginFor(shape, { casterCell }) -> cell | null.
 */
import { actionItemSlug, whisperGmContent, tokenCell, footprintGapSquares, REACH_EPSILON, FEAT_TURN_GATING_TRAITS, FREQUENCY_PER_LABELS } from "./combat-primitives.mjs";
import { descriptionHash } from "./npc-prose-table.mjs"; // #3840
import { loadCostScaledTable, costScaledEntryFor, costScaledOffers, describeCostScaledOffer, usedThisRound, stampRound } from "./npc-cost-scaled-area-save.mjs";
import { creaturesInEmanation, emanationGeometryNote } from "./combat-leaves-2.mjs"; // #3270: the emanation reaches from every segment of a troop (#2530)
import { segmentLabel } from "./troop-segments.mjs"; // #3270
import { usesLeft, spendUse } from "./npc-skill-reactions.mjs";
import { recordMandibleFrenzyFailures, clearMandibleFrenzyFailures } from "./mandible-frenzy-record.mjs";
import { trampleMultiplier, describeTrampleResult } from "./npc-trample.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { pushFailed } from "./cost-scaled-push.mjs"; // #3840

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
 * #3270: `enemiesInEmanation` for a reviewed cost-scaled area save run by a creature that may be a troop. `creaturesInEmanation`
 * (#2530) measures the emanation from every segment token of a troop user and returns each segment of a troop enemy on its own
 * (a segment view that reads as its combatant); a non-troop pair measures as before. Only the opponents (`deps.opponents`) count.
 */
export function segmentEnemiesInEmanation(combat, combatant, entry, deps) {
  const enemyIds = new Set(deps.opponents(combat, combatant).map((c) => c.id));
  return creaturesInEmanation(combat, combatant, { area: { distanceFeet: entry.emanationFeet } })
    .filter((c) => enemyIds.has(c.id) && c.actor && c.token && !c.isDefeated && c.id !== combatant.id);
}

/**
 * The vocabulary entries for `item` when it is a reviewed cost-scaled area save, else null (the caller then treats the
 * item as any other). `[]` when it is reviewed but not offered now (the use is spent, no enemy is in the emanation, no
 * action is left); never falls through to the parser, so a drifted text is simply not offered.
 */
const TRACED = new Set();
/** #3840: one console.info per distinct (item, exit): why a reviewed cost-scaled area save was not offered. Behaviour is unchanged by it. Never throws. */
function why(key, message) {
  try {
    if (TRACED.has(key)) return;
    TRACED.add(key);
    console.info(`${MODULE_ID} | #3840: ${message.startsWith('(offering) ') ? message.slice(11).replace(/^/, 'offered: ') : `no offer: ${message}`}`);
  } catch { /* a trace never breaks the offer */ }
}
/** Test seam: forgets what was traced. */
export const resetCostScaledTrace = () => TRACED.clear();

export async function costScaledAreaSaveEntries(combat, combatant, item, actionsRemaining, deps) {
  const table = await loadCostScaledTable();
  const found = costScaledEntryFor({ name: combatant?.actor?.name, items: [item] }, table);
  const named = table.find((e) => e.name === item?.name);
  if (!found) {
    if (named) why(`unmatched|${combatant?.id}|${item?.id}`, `${item.name} on ${combatant?.actor?.name ?? "?"} is not matched: the row is held by ${JSON.stringify(named.heldBy)} (the actor's name is read, an unlinked token's actor carries the token's name) with hash ${named.descriptionHash}; the live text hashes to ${descriptionHash(item?.system?.description?.value)}`);
    return null;
  }
  const { entry } = found;
  if (!(usesLeft(item) > 0)) return why(`spent|${combatant?.id}|${item?.id}|${combat?.round}`, `${item.name} of ${combatant?.name}: the use is spent (frequency ${JSON.stringify(item.system?.frequency)})`), [];
  const round = combat?.round ?? null;
  const rows = costScaledOffers(entry, actionsRemaining, { round, usedRound: usedThisRound(combatant?.actor, round) ? round : null }); // #3270
  if (!rows.length) return why(`norows|${combatant?.id}|${item?.id}|${round}|${actionsRemaining}`, `${item.name} of ${combatant?.name}: no cost row is affordable or it was used this round (actions remaining ${actionsRemaining}, round ${round}, round stamp ${combatant?.actor?.getFlag?.(MODULE_ID, "areaUsedRound")})`), [];
  const enemies = segmentEnemiesInEmanation(combat, combatant, entry, deps);
  if (!enemies.length) return why(`noenemy|${combatant?.id}|${item?.id}`, `${item.name} of ${combatant?.name}: no enemy in the ${entry.emanationFeet}-foot emanation with a clear line (opponents ${deps.opponents(combat, combatant).map((c) => c.id).join(",") || "none"})`), [];
  const traits = (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t));
  const frequency = item.system?.frequency;
  const frequencyLabel = frequency ? `${frequency.max ?? 1}/${FREQUENCY_PER_LABELS[frequency.per ?? "day"] ?? frequency.per}` : null;
  why(`offered|${combatant?.id}|${item?.id}|${round}|${rows.length}|${actionsRemaining}`, `(offering) ${item.name} of ${combatant?.name}: ${rows.length} cost row(s) with ${actionsRemaining} action(s) remaining, ${enemies.length} enemy(ies) in the emanation (${enemies.map((e) => e?.id).join(',')})`);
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
  if (entry.oncePerRound === true && usedThisRound(combatant?.actor, combat?.round ?? null)) { // #3270
    await whisperGmContent(`<p>${esc(item.name)}: already used this round (once per round); it is available again next round.</p>`);
    return { performed: false };
  }
  if (!(usesLeft(item) > 0)) {
    await whisperGmContent(`<p>${esc(item.name)}: already used this round (once per round); it is available again at the start of ${esc(combatant.name ?? combatant.actor?.name)}'s next turn.</p>`);
    return { performed: false };
  }
  const victims = segmentEnemiesInEmanation(combat, combatant, entry, deps);
  if (!victims.length) return { performed: false };

  await spendUse(item);
  if (entry.oncePerRound === true) await stampRound(combatant.actor, combat?.round ?? null); // #3270: the stamp, not the item's count, is the once-per-round gate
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
    return { performed: true, attacks: 0, text: `${label}: the damage roll failed; the GM resolves it by hand`, tone: "neutral", results, failedIds: [], gmNote: [lines.join("\n"), ...emanationGeometryNote(combat, combatant, entry.emanationFeet, item.name)].join("\n") }; // #4306
  }

  const gridSize = combat.scene?.grid?.size ?? 100;
  const origin = deps.areaOriginFor?.("emanation", { casterCell: tokenCell(combatant.token, gridSize) }) ?? null;
  const descriptor = {
    save: entry.save, dc: entry.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: ["area-effect"],
    ...(origin ? { area: { origin, shape: "emanation" } } : {}),
  };
  const failedIds = [];
  const failedViews = []; // #3840: the segment views that failed (a troop victim's segments share one combatant id)
  const described = [];
  for (const victim of victims) {
    try {
      const outcome = await deps.rollSave(combatant, victim, item, descriptor);
      if (!outcome) {
        lines.push(`${nameOf(victim)}: no save result -- resolve by hand`);
        results.push({ targetId: victim.id, text: "no save result -- resolve by hand", tone: "neutral" });
        continue;
      }
      await deps.applyBasicSaveDamage(damageRoll, outcome, victim, combatant, { rollOptions: areaDamageOptionsFor({ area: "emanation" }) }); // #3385: the 5-foot emanation
      const amount = Math.floor((Number(damageRoll.total) || 0) * trampleMultiplier(outcome));
      const text = describeTrampleResult({ name: `${segmentLabel(victim)}${nameOf(victim)}`, outcome, amount: Number.isFinite(damageRoll.total) ? amount : null });
      if (failedSave(outcome)) { failedIds.push(victim.id); failedViews.push(victim); }
      described.push(text);
      results.push({ targetId: victim.id, outcome, text, tone: failedSave(outcome) ? "success" : "failure" });
    } catch (err) {
      console.error(`${MODULE_ID} | #2230: ${item.name} on ${nameOf(victim)} failed:`, err?.message ?? err);
      lines.push(`${nameOf(victim)}: failed (${err?.message ?? err}) -- resolve by hand`);
      results.push({ targetId: victim.id, text: "could not be resolved -- resolve by hand", tone: "neutral" });
    }
  }
  // Grasping Mandibles reads which creatures failed; the 3-action use has no such follow-up, so it records an empty list.
  if (entry.costs.some((r) => r.recordsFailures)) await recordMandibleFrenzyFailures(combat, combatant.id, row.recordsFailures ? failedIds : []); // #3270: an entry with no Grasping Mandibles follow-up records nothing
  const failedNames = victims.filter((v) => failedIds.includes(v.id)).map(nameOf);
  const push = await pushFailed(combat, combatant, entry, failedViews, deps); // #3840: an entry with pushOnFailure pushes what failed
  const text = [`${label}: ${described.join("; ") || "no creature resolved"}`, failedNames.length ? `Failed the save: ${failedNames.join(", ")}` : "No creature failed the save", push.text].filter(Boolean).join(". ");
  return { performed: true, attacks: 0, text, tone: failedIds.length ? "success" : "neutral", results, failedIds, gmNote: [lines.length ? lines.join("\n") : `${entry.save} DC ${entry.dc}, ${entry.emanationFeet}-foot emanation`, ...emanationGeometryNote(combat, combatant, entry.emanationFeet, item.name)].join("\n") }; // #4306: the #4190 troop geometry, GM-only, none without a troop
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
