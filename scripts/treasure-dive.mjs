/**
 * #2217: Treasure Dive (Distracted Zaluraak and the Fortune Dragons): "Requirements The dragon's body isn't covered in riches
 * and the dragon is adjacent to their hoard. Effect The dragon Strides or Burrows through their hoard using their land Speed ...
 * regain one expended spontaneous spell slot. The dragon can move through other creatures ... Creatures in the dragon's path ...
 * must succeed at a Reflex save or be pushed 10 feet (or pushed 20 feet and knocked Prone on a critical failure)."
 *
 * The rows are the reviewed `hoardDive` entries of data/npc-carry-abilities.json (pinned to the 8.7.2 text by hash). The hoard is a
 * GM-drawn Scene marker Region labelled `hoard` (the row's `inMarker` requirement, evaluated by the carry gate); "covered in riches"
 * is a combatant flag set when the dive completes, so each dragon dives once per combat.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves that import this file: the descriptor
 * receives the row gate (carryRowGates), and the dive's rolls and pushes arrive as `core` (a frozen const in dungeon-combat.mjs).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { carryEntries, getCarryTable } from "./npc-carry.mjs";
import { affectedCreaturesAlongPath } from "./npc-move-parse.mjs";
import { regainSpontaneousSlot } from "./npc-reactions-spells.mjs";
import { markerRegionsOf, tokenInMarker } from "./scene-marker.mjs";
import { MODULE_ID, tokenCell, resolveCombatantName } from "./combat-primitives.mjs";

export const COVERED_FLAG = "coveredInRiches";

/** The reviewed `hoardDive` row `item` matches on `combatant`'s actor (by name and pinned text), or null. */
export function hoardDiveEntry(combatant, item) {
  if (!item) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return carryEntries(combatant?.actor, getCarryTable()).find((e) => e.kind === "action" && e.hoardDive && e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** Whether the dragon is covered in riches: the combatant flag (it lives on the combatant, so it ends with the combat). Never throws. */
export function isCoveredInRiches(combatant) {
  try {
    return combatant?.getFlag?.(MODULE_ID, COVERED_FLAG) === true;
  } catch {
    return false;
  }
}

/**
 * A parse-shaped descriptor for a reviewed Treasure Dive row: a full-Speed land Stride through every creature's square (an ally's
 * square is never blocked; `passThroughEnemies` opens the enemies') carrying the `hoardDive` rider. Null for a non-action item, a
 * drifted text, a dragon covered in riches, or when the row's `requires` (the `hoard` marker, adjacent) do not hold: `gates` is
 * carryRowGates, handed in by the descriptor chain. Sync: the table must be loaded.
 */
export function hoardDiveDescriptor(combat, combatant, item, gates) {
  const entry = hoardDiveEntry(combatant, item);
  if (!entry) return null;
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  if (isCoveredInRiches(combatant)) return null;
  if (typeof gates !== "function" || !gates(combat, combatant, entry)) return null;
  const { save, dc, pushFeet, criticalPushFeet } = entry.hoardDive;
  return {
    cost: Number(item.system?.actions?.value) || 2,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    plan: {
      kind: "move", modes: ["land"], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: null, jump: false, suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false,
      postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, strikeDamageBonus: null,
      hoardDive: { save, dc, pushFeet, criticalPushFeet },
      passThroughEnemies: true,
    },
  };
}

const HOARD_SLUG = "hoard";

/** The name of the `hoard` Region the dragon stood in or beside at `cell` (its footprint on that square), else "the hoard". */
function hoardNameAt(combat, mover, cell, gridSize) {
  try {
    const token = { x: cell.gx * gridSize, y: cell.gy * gridSize, width: mover.token?.width ?? 1, height: mover.token?.height ?? 1, elevation: mover.token?.elevation ?? 0 };
    const region = markerRegionsOf(combat.scene, HOARD_SLUG).find((r) => tokenInMarker(token, [r], HOARD_SLUG, { adjacent: true, gridSize }));
    return region?.name ? `the ${region.name}` : "the hoard";
  } catch {
    return "the hoard";
  }
}

/** Runs `fn` with the user's check dialogs off (the module rolls the AI's saves itself), restoring the setting after. */
async function withoutCheckDialogs(fn) {
  const user = globalThis.game?.user;
  const prev = user?.flags?.pf2e?.settings?.showCheckDialogs;
  await user?.update?.({ "flags.pf2e.settings.showCheckDialogs": false });
  try {
    return await fn();
  } finally {
    await user?.update?.({ "flags.pf2e.settings.showCheckDialogs": prev });
  }
}

/**
 * The dive's effects along the squares the dragon walked (`path`: cells `{ gx, gy }`, the start included). Every creature whose square
 * the path crosses (allies and enemies alike: "creatures in the dragon's path") makes the row's Reflex save through
 * `core.rollSaveWithReactions`; a failure is pushed `pushFeet` straight away from the path square the dragon came from, a critical
 * failure `criticalPushFeet` and knocked Prone (`core.pushTokenStraight` stops at walls, creatures and the map edge). Then the
 * dragon regains one expended spontaneous spell slot (none expended is a note) and is covered in riches (the combatant flag).
 * Never throws: a failure is a `lines` entry. Returns `{ results: [{ targetId, outcome, text }], lines, pushed: [names], slot, covered }`.
 */
export async function applyHoardDive(combat, mover, plan, path, core) {
  const out = { results: [], lines: [], pushed: [], slot: false, covered: false };
  try {
    const rider = plan?.hoardDive;
    if (!rider || !mover) return out;
    const gridSize = combat?.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
    const cells = Array.isArray(path) ? path : [];
    const victims = affectedCreaturesAlongPath(combat, mover, cells, { feet: 0, gridSize, gridDistanceFt });
    await withoutCheckDialogs(async () => {
      for (const victim of victims) {
        try {
          if (!victim.actor?.saves?.[rider.save]) {
            out.lines.push(`${victim.name}: no ${rider.save} save -- resolve by hand`);
            continue;
          }
          const outcome = await core.rollSaveWithReactions(combat, mover, victim, rider.save, rider.dc);
          if (!outcome) {
            out.lines.push(`${victim.name}: no save result -- resolve by hand`);
            continue;
          }
          const text = await applyDegree(combat, mover, victim, outcome, rider, cells, { gridSize, gridDistanceFt }, core, out);
          out.results.push({ targetId: victim.id, outcome, text });
        } catch (err) {
          console.error(`${MODULE_ID} | #2217: Treasure Dive against ${victim.name} failed:`, err?.message ?? err);
          out.lines.push(`${victim.name}: failed (${err?.message ?? err}) -- resolve by hand`);
        }
      }
    });
    try {
      out.slot = (await regainSpontaneousSlot(mover.actor)) === true;
    } catch (err) {
      console.error(`${MODULE_ID} | #2217: regaining a spontaneous slot failed:`, err?.message ?? err);
      out.lines.push("Treasure Dive: the spontaneous spell slot could not be restored -- restore one by hand");
    }
    try {
      await mover.setFlag(MODULE_ID, COVERED_FLAG, true);
      out.covered = true;
    } catch (err) {
      console.error(`${MODULE_ID} | #2217: recording covered in riches failed:`, err?.message ?? err);
      out.lines.push("Treasure Dive: could not record that the dragon is covered in riches -- it may dive again");
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2217: Treasure Dive failed:`, err?.message ?? err);
    out.lines.push(`Treasure Dive: failed (${err?.message ?? err}) -- resolve by hand`);
  }
  return out;
}

/** One creature's degree: success and critical success leave it; failure pushes; critical failure pushes farther and knocks Prone. Returns the card text. */
async function applyDegree(combat, mover, victim, outcome, rider, cells, { gridSize, gridDistanceFt }, core, out) {
  if (outcome === "success" || outcome === "criticalSuccess") return "unaffected";
  const critical = outcome === "criticalFailure";
  const feet = critical ? rider.criticalPushFeet : rider.pushFeet;
  const contact = cells.findIndex((cell) => affectedCreaturesAlongPath(combat, mover, [cell], { feet: 0, gridSize, gridDistanceFt }).some((c) => c.id === victim.id));
  const from = cells[Math.max(0, contact - 1)];
  const source = { token: { x: from.gx * gridSize, y: from.gy * gridSize, width: mover.token?.width ?? 1, height: mover.token?.height ?? 1 } };
  const push = await core.pushTokenStraight(combat, source, victim, feet);
  let text = push.movedFeet > 0 ? `pushed ${push.movedFeet} ft` : "not pushed";
  if (push.stoppedBy) text += ` (stopped by ${push.stoppedBy === "wall" ? "a wall" : push.stoppedBy === "occupied" ? "another creature" : push.stoppedBy})`;
  if (push.movedFeet > 0) out.pushed.push(victim.name ?? victim.id);
  if (critical) {
    const actor = victim.actor;
    const slugs = Array.from(actor?.conditions ?? []).map((c) => c?.slug);
    if (!slugs.includes("prone")) await actor.increaseCondition("prone");
    text += " and knocked Prone";
  }
  return text;
}

/**
 * The executor's tail for a `plan.hoardDive` move (one dispatch line in executeNpcMoveCandidate, after the walk): works out the squares
 * actually walked (a disrupted Stride stops where the token did, the start included; nothing walked is not a dive: no saves, no
 * slot, not covered), runs applyHoardDive and writes the card lines onto `result`. Never throws.
 */
export async function finishHoardDive(combat, mover, item, plan, planned, walk, result, { gridSize, gridDistanceFt }, core) {
  try {
    if (!plan?.hoardDive || mover.isDefeated) return;
    const start = planned.walk.start;
    const steps = planned.walk.waypoint.steps;
    let walked = steps;
    if (walk?.disrupted) {
      const here = tokenCell(mover.token, gridSize);
      const idx = steps.findIndex((c) => c.gx === here.gx && c.gy === here.gy);
      walked = idx >= 0 ? steps.slice(0, idx + 1) : [];
    }
    if (!walked.length) {
      const why = walk?.disrupted ? "disrupted before moving" : "had no square to move to";
      result.gmNote = [result.gmNote, `${item?.name ?? "Treasure Dive"}: the Stride ${why}; no saves were rolled and the dragon is not covered in riches.`].filter(Boolean).join("\n");
      return;
    }
    const hoard = hoardNameAt(combat, mover, start, gridSize);
    const dive = await applyHoardDive(combat, mover, plan, [start, ...walked], core);
    const names = (r) => resolveCombatantName(combat, r.targetId);
    result.results = dive.results;
    result.riders = [
      ...(result.riders ?? []),
      `dives through ${hoard}`,
      dive.results.length
        ? `${plan.hoardDive.save} save (DC ${plan.hoardDive.dc}): ${dive.results.map((r) => `${names(r)} ${r.text}`).join(", ")}`
        : "no creature along the path",
      dive.slot ? "regains one expended spontaneous slot" : "no expended spontaneous slot to regain",
      ...(dive.covered ? ["covered in riches for the rest of the combat"] : []),
    ];
    if (dive.lines.length) result.gmNote = [result.gmNote, ...dive.lines].filter(Boolean).join("\n");
  } catch (err) {
    console.error(`${MODULE_ID} | #2217: finishing Treasure Dive failed:`, err?.message ?? err);
  }
}
