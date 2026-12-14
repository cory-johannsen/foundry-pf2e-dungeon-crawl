/**
 * #2346: the turn side of the spells-in-play model: taking control of a spell (Manipulate Flames), the AI controller's
 * per-turn Sustain and the lapse of a spell nobody sustains. The store itself (`spells-in-play.mjs`) is pure over a scene;
 * this module reads the combat. It imports no `dungeon-combat.mjs` (#2388).
 *
 * Rules (the spec's calls where the pack is silent): an AI controller (`agentControlled`) of a record that is `sustained` is
 * offered one 1-action Sustain only when the spell is worth keeping (an opponent is in its area or within 1 square of it,
 * or it was `takenFromEnemy`); a Sustained spell that is not Sustained ends at the end of the controller's next turn; one
 * whose controller is dead or gone ends at once; a sustained spell past its `maxRounds` ends. A player-controlled record
 * never lapses automatically (the module cannot see a player's Sustain), and a spell that is not sustained is untouched.
 */
import { endOfTargetsNextTurn, sustainedAlive, tokenCell, isActiveGmClient, whisperGmContent, escHtml } from "./combat-primitives.mjs";
import { extinguish, fireSourcesOnScene, regionGridCells } from "./fire-sources.mjs";
import { lapseReason } from "./sustained-effects.mjs";
import { dropRecord, readRecords, recordOf, transferControl, writeRecord } from "./spells-in-play.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const isAiCombatant = (c) => c?.getFlag?.(MODULE_ID, "agentControlled") === true;

/**
 * Manipulate Flames' dependency: `combatant` takes the spell `source` (a fire source `{ id, regionId? }`) from its controller.
 * The record counts as sustained this round and lasts until the end of the combatant's next turn. A failed write rejects.
 */
export function takeSpellControl(combat, source, combatant, { takenFromEnemy = false } = {}) {
  return transferControl(combat.scene, source.id, { tokenId: combatant.token?.id ?? null, actorUuid: combatant.actor?.uuid ?? null }, {
    round: combat.round ?? null, until: endOfTargetsNextTurn(combat, combatant.id), takenFromEnemy,
  });
}

/** The combatant that controls `record`: by token id, else by actor uuid (an unlinked token). */
function controllerOf(combat, record) {
  const all = listOf(combat?.combatants);
  return all.find((c) => record.controllerTokenId && c.token?.id === record.controllerTokenId)
    ?? all.find((c) => record.controllerActorUuid && c.actor?.uuid === record.controllerActorUuid) ?? null;
}

/** Whether the spell has run its full duration (sustained "up to 1 minute" is 10 rounds from when it began). */
const pastMaxRounds = (record, combat) => Number.isFinite(record.maxRounds) && Number.isFinite(record.beganRound) && (combat.round ?? 0) - record.beganRound >= record.maxRounds;

const cellsOfBox = (gx0, gy0, w, h) => {
  const out = [];
  for (let gy = gy0; gy < gy0 + h; gy += 1) for (let gx = gx0; gx < gx0 + w; gx += 1) out.push({ gx, gy });
  return out;
};

/** The grid squares of the spell's area: a fire source's own squares, else the Region's; null when neither is known. */
function areaCellsOf(scene, record, gridSize) {
  const source = fireSourcesOnScene(scene).find((s) => s.id === record.sourceId);
  if (source) {
    if (source.cells?.length) return source.cells;
    return cellsOfBox(Math.floor(source.position.x / gridSize + 1e-6), Math.floor(source.position.y / gridSize + 1e-6), source.width ?? 1, source.height ?? 1);
  }
  const region = record.regionId ? listOf(scene?.regions).find((r) => r.id === record.regionId) : null;
  const area = region ? regionGridCells(region, gridSize) : null;
  if (!area) return null;
  return area.cells?.length ? area.cells : cellsOfBox(area.gx0, area.gy0, area.boxW, area.boxH);
}

/** The opponents standing in the area or within 1 square of it (every square an opponent covers counts). */
function opponentsNear(area, opponents, gridSize) {
  if (!area?.length) return [];
  const keys = new Set(area.map((c) => `${c.gx},${c.gy}`));
  return opponents.filter((o) => {
    if (!o || o.isDefeated) return false;
    const token = o.token?.document ?? o.token;
    if (!token) return false;
    const origin = tokenCell(token, gridSize);
    for (let dx = 0; dx < Math.max(1, token.width ?? 1); dx += 1) {
      for (let dy = 0; dy < Math.max(1, token.height ?? 1); dy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) for (let oy = -1; oy <= 1; oy += 1) if (keys.has(`${origin.gx + dx + ox},${origin.gy + dy + oy}`)) return true;
      }
    }
    return false;
  });
}

/**
 * The Sustain candidates of `combatant`'s spells in play (`[]` for a player-controlled or non-controlling combatant, without an
 * action, or nothing worth keeping). Never throws.
 */
export function spellSustainCandidates(combat, combatant, actionsRemaining, opponents) {
  try {
    const scene = combat?.scene;
    if (!scene || !combatant || (actionsRemaining ?? 3) < 1 || !isAiCombatant(combatant)) return [];
    const gridSize = scene.grid?.size ?? 100;
    const out = [];
    for (const record of Object.values(readRecords(scene))) {
      if (!record?.sustained || controllerOf(combat, record)?.id !== combatant.id || pastMaxRounds(record, combat)) continue;
      const near = opponentsNear(areaCellsOf(scene, record, gridSize), listOf(opponents), gridSize);
      if (!near.length && record.takenFromEnemy !== true) continue;
      const name = record.name ?? "the spell";
      out.push({
        id: `sustain:spell:${record.sourceId}`, type: "sustain", cost: 1, spellSourceId: record.sourceId, abilitySlug: `spell:${record.sourceId}`,
        name: `Sustain ${name}`, affectedCount: near.length, score: Math.max(1, near.length),
        summary: `Sustain ${name}: keep it in play another round (${near.length} enemy(ies) in or next to its area${record.takenFromEnemy ? "; taken from an enemy" : ""}) (1 action)`,
      });
    }
    return out;
  } catch (err) {
    console.error(`${MODULE_ID} | #2346: building the spell Sustain candidates failed:`, err?.message);
    return [];
  }
}

/** `list` with the spell Sustain candidates placed before "end turn" (the slot #1102's Sustain candidates use). */
export function withSpellSustainCandidates(list, combat, combatant, actionsRemaining, opponents) {
  const extra = spellSustainCandidates(combat, combatant, actionsRemaining, opponents);
  if (!extra.length) return list;
  const end = list.findIndex((c) => c.type === "endTurn");
  return end < 0 ? [...list, ...extra] : [...list.slice(0, end), ...extra, ...list.slice(end)];
}

/**
 * Executes a chosen spell Sustain: the record counts as sustained this round and lasts until the end of the controller's next
 * turn. `{ performed: false }` (nothing spent) when the record is gone, not sustained, not this combatant's, or the write fails.
 */
export async function executeSpellSustain(combat, combatant, candidate) {
  try {
    const scene = combat?.scene;
    const record = recordOf(scene, candidate?.spellSourceId);
    if (!record?.sustained || controllerOf(combat, record)?.id !== combatant?.id) return { performed: false };
    await writeRecord(scene, { ...record, sustainedRound: combat.round ?? null, until: endOfTargetsNextTurn(combat, combatant.id) });
    return { performed: true, text: `sustains ${record.name ?? "the spell"}`, tone: "success" };
  } catch (err) {
    console.error(`${MODULE_ID} | #2346: Sustain of a spell failed:`, err?.message);
    return { performed: false };
  }
}

const WHY = {
  unsustained: (who) => `${who} did not Sustain it`,
  sourceLost: () => "its controller is down or gone",
  duration: () => "it ran its full duration",
};

/** Ends the spell of `record`: a fire through `extinguish`, another Region by deleting it; the record goes either way and the GM is told why. */
async function endSpell(combat, record, reason, controller) {
  const scene = combat.scene;
  const notes = [];
  const source = fireSourcesOnScene(scene).find((s) => s.id === record.sourceId);
  if (source) {
    const result = await extinguish(scene, source);
    if (!result?.extinguished) notes.push(result?.note ?? "it could not be put out; remove it by hand");
  } else if (record.regionId && listOf(scene.regions).some((r) => r.id === record.regionId)) {
    await scene.deleteEmbeddedDocuments("Region", [record.regionId]);
  }
  await dropRecord(scene, record.sourceId);
  const why = WHY[reason](controller?.name ?? "its controller");
  try {
    await whisperGmContent(`<p><strong>${escHtml(record.name ?? "A spell")}</strong> ends: ${escHtml(why)}.${notes.length ? ` ${escHtml(notes.join("; "))}.` : ""}</p>`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2346: telling the GM that ${record.name ?? "a spell"} ended failed:`, err?.message);
  }
}

async function lapseOne(combat, record) {
  if (!record?.sustained) return;
  const controller = controllerOf(combat, record);
  if (!controller) {
    // not in this combat: gone only when its token is gone from the scene too (a player's token may simply not be fighting)
    const onScene = listOf(combat.scene.tokens).some((t) => t.id === record.controllerTokenId);
    if (record.controllerTokenId && !onScene) await endSpell(combat, record, "sourceLost", null);
    return;
  }
  if (!isAiCombatant(controller)) return;
  if (!sustainedAlive(controller)) return endSpell(combat, record, "sourceLost", controller);
  if (pastMaxRounds(record, combat)) return endSpell(combat, record, "duration", controller);
  if (lapseReason(record, { sourceAlive: true, now: { round: combat.round ?? 0, turn: combat.turn ?? 0 } }) === "expired") await endSpell(combat, record, "unsustained", controller);
}

/**
 * module.mjs's updateCombat hook (beside `sweepSustainedEffects`): ends the sustained spells of an AI controller that did not
 * Sustain by its turn end, those of a dead or gone controller at once, and those past their duration. Active GM only; never throws.
 */
export async function sweepSpellsInPlay(combat) {
  if (!combat?.scene || !isActiveGmClient()) return;
  for (const record of Object.values(readRecords(combat.scene))) {
    try {
      await lapseOne(combat, record);
    } catch (err) {
      console.error(`${MODULE_ID} | #2346: lapsing ${record?.name ?? "a spell"} failed:`, err?.message);
    }
  }
}
