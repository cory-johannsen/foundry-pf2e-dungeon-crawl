/**
 * #1893: the live half of the luck reactions (data/npc-skill-reactions.json, npc-skill-reactions.mjs): who may
 * reroll a skill check or saving throw (Halfling Luck, Fate's Threads) and the active GM's commit of that reroll.
 * The decision itself is `skillRerollDecision` in check-roll-intercept.mjs; this file is the Foundry-bound collector
 * and commit it is wired to (check-roll-install.mjs, module.mjs). Only `on` table rows are ever offered.
 */
import {
  chebyshevSquares,
  combatantAllies,
  getReactionUsed,
  hasLineOfSight,
  isActiveGmClient,
  isReactionActor,
  markReactionUsed,
} from "./dungeon-combat.mjs";
import { skillReactionFor, spendUse, usesLeft } from "./npc-skill-reactions.mjs";
import { unveilReactionAvailable } from "./reaction-intercept.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const REROLL_KINDS = new Set(["ownReroll", "allyReroll"]);

const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);

/** The `on` table row and the item it pins for each action item `actor` carries, `[{ row, item }]`. */
function skillRowsOf(actor) {
  const found = [];
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type !== "action") continue;
    const row = skillReactionFor(item);
    if (row?.status === "on") found.push({ row, item });
  }
  return found;
}

/** Whether `reactor` meets the row's range and perception terms toward `target` (a combatant). */
function inRange(combat, row, reactor, target) {
  const range = row.range;
  if (!range) return true;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (range.feet != null && chebyshevSquares(reactor.token, target.token, gridSize) * gridDistanceFt > range.feet) return false;
  if (range.requires?.includes("sees") && !hasLineOfSight(combat, reactor.token, target.token)) return false;
  return true;
}

/**
 * The reroll reactions `roller`'s skill check or saving throw can take: `[{ reactor, row, item }]` for each
 * agent-controlled, not-defeated reactor with an unused (and not locally reserved) reaction and an `on`
 * Halfling Luck (its own roll) or Fate's Threads (an ally it can see within 30 feet; combatantAllies never includes the reactor itself) row whose
 * roll kind matches and whose item still has a use left. `rollContext` is `{ type, slug, dc, options }`.
 */
export function collectSkillRerollOptions(combat, roller, rollContext) {
  const type = rollContext?.type;
  const options = [];
  for (const reactor of Array.from(combat?.combatants ?? [])) {
    if (reactor.isDefeated || !reactor.actor || !reactor.token || !isReactionActor(reactor)) continue;
    if (!unveilReactionAvailable(combat, reactor)) continue;
    for (const { row, item } of skillRowsOf(reactor.actor)) {
      if (!REROLL_KINDS.has(row.kind) || !row.rollTypes.includes(type) || !(usesLeft(item) > 0)) continue;
      if (row.kind === "ownReroll") {
        if (reactor.id !== roller.id) continue;
      } else {
        if (!combatantAllies(combat, reactor).some((a) => a.id === roller.id)) continue;
        if (!roller.token || !inRange(combat, row, reactor, roller)) continue;
      }
      options.push({ reactor, row, item });
    }
  }
  return options;
}

/**
 * Commits a luck reroll that already shaped a check's one chat card. `c` is the card's `skillReroll` flag. Active GM
 * only (the caller checks): re-validates against authoritative state (the round, the reaction unused, the item still
 * carrying its `on` row with a use left), then spends the reaction and one use and announces it. Returns true when
 * committed, false when it was no longer valid (the card stands, nothing is spent twice).
 */
export async function commitSkillRerollRecord(combat, c) {
  const members = Array.from(combat?.combatants ?? []);
  const reactor = members.find((m) => m.id === c?.reactorId);
  const roller = members.find((m) => m.id === c?.rollerId);
  if (!reactor || !roller || combat.round !== c.round || getReactionUsed(combat, reactor.id, combat.round)) return false;
  const item = Array.from(reactor.actor?.items ?? []).find((i) => i.id === c.itemId);
  const row = item ? skillReactionFor(item) : null;
  if (!row || row.key !== c.rowKey || row.status !== "on" || !(usesLeft(item) > 0)) return false;
  await markReactionUsed(combat, reactor.id, combat.round);
  try {
    await spendUse(item);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1893: could not spend ${row.name}'s use:`, err?.message ?? err);
  }
  await ChatMessage.create({
    content: `<p><strong>${esc(reactor.name)}</strong> uses <em>${esc(row.name)}</em>: ${esc(roller.name)} rerolls the ${esc(c.type === "saving-throw" ? "saving throw" : "skill check")} and takes the new result.</p>`,
  });
  return true;
}

/** Commit ids already handled (bounded): the one final card is delivered to the handler once per client. */
const committedIds = new Set();

/**
 * createChatMessage, ACTIVE GM only: commits a luck reroll that shaped this card (the flag on the one final message
 * is the relay, no socket). Idempotent per `commitId`; a stale record leaves the card standing and tells the GM.
 * Never throws. Registered in module.mjs.
 */
export async function commitSkillReroll(message) {
  try {
    if (!isActiveGmClient()) return;
    const c = message?.flags?.[MODULE_ID]?.skillReroll;
    if (!c?.commitId || committedIds.has(c.commitId)) return;
    committedIds.add(c.commitId);
    if (committedIds.size > 200) committedIds.delete(committedIds.values().next().value);
    const combat = game.combats?.get?.(c.combatId);
    if (!combat) return;
    if (!(await commitSkillRerollRecord(combat, c))) {
      await ChatMessage.create({
        content: `<p>${esc(c.rowKey)} was already spent (or no longer valid) when its commit arrived. The card already shows the rerolled result and stands; the reaction's own effects were not applied a second time.</p>`,
        whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
      });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1893: skill-reroll commit failed:`, err?.message ?? err);
  }
}
