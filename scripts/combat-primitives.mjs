/**
 * #2388: the leaf layer of scripts/dungeon-combat.mjs (layer 0 of the symbol graph: nothing here refers to anything left in the
 * core). Moved verbatim, in source order; every export is re-exported by dungeon-combat.mjs, which also imports what it still uses.
 * This module never imports dungeon-combat.mjs. The module-level `let` bindings stay in the core: their writers are above layer 0.
 */
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import { SIZE_ORDER } from "./foundry-api.mjs";
import { healApplyArgs } from "./heal-args.mjs"; // #3228, #3277
import { areHostile, forceIdOf, readForces } from "./force-hostility.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #2965
import { getRunState } from "./dungeon-runner.mjs";
import { hasSpellUsesRemaining, hasSpellSlotRemaining, parseBreathWeaponEffect, parseMultiStrikeBundle, parseChainHopDistance, parseAreaSpellTierOverrides, parseActionGlyphTiers, parseTargetCountFormula, parseAutoHitAreaTiers } from "./agent-candidates.mjs";
import { sourceActorOf, sourceFamilyOf, raisedValue, isOwnRaisable, largerTempHp, requiresHolds } from "./aura-linked-save.mjs";
import { beginOwnDamage, damageTypesOfRoll, attackIsSneakAttack } from "./npc-own-event.mjs";
import { entrySlug, lockedOut as healLockedOut, readCounter, ensureCounter } from "./npc-heal-records.mjs";
import { isLivingTarget } from "./npc-own-state-apply.mjs";
import { allyAudience } from "./npc-marked-target.mjs";
import { fireEntryFor, attunementMet, getFireTable } from "./npc-fire-abilities.mjs";
import { getCarryTable, loadCarryTable, carryEntries } from "./npc-carry.mjs";
import { makeTerrainContext, terrainAt } from "./terrain.mjs";
import { readLightSources } from "./light-adapter.mjs";
import { lightAt } from "./light-model.mjs";
import { ambushToggleRule } from "./npc-spell-riders.mjs";
import { standardArmorClass } from "./npc-corpse-targeting-parse.mjs";
import { clearHeldBrain } from "./npc-brain-collect.mjs";
import { getTimedTable, timedEntryFor, teleportPreconditionHolds, lockedOut, buildShedArmorEffect, buildImbueRighteousnessEffect, buildCrimsonShroudEffect, isDeactivatedItem } from "./npc-timed-self-state.mjs";
import { refreshTokenFilter } from "./curse.mjs";
import { immunitySourceKey, readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { timedEffectDuration } from "./save-outcome-effects.mjs";
import { escalate, extendMarkEffect } from "./sustained-effects.mjs";
import { isNeverOffered } from "./spell-never-offered.mjs"; // #3924
import { descriptionHash } from "./npc-prose-table.mjs";
import { entryActorOf } from "./troop-area-fanout.mjs"; // #4431
import { troopHasCondition, troopConditionValue } from "./troop-segments.mjs"; // #3480
import { formRestrictsStrike } from "./form-state.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs";
import { getCreatureLog } from "./creature-events.mjs";
import { auraCenterPoint } from "./aura-source.mjs";
import { minionCombatantsOf, summonRecordOf } from "./npc-summon.mjs";
import { findPath, stepCostOf, blockedEdgesFromWalls, wallBlocksMovement } from "./pathfinding.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { isEmptyLoot, payoutFromLoot } from "./encounter-loot.mjs";
import { playHealSound } from "./dungeon-sound.mjs";
import { currentGrabTarget, currentGrabTargets, grabEntriesOf } from "./dungeon-strike-riders.mjs";
import { drawAndApplyCriticalCard } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { classifyTargetEffect } from "./targeted-feat-actions.mjs";
import { effectiveSpellRank, rechargesSpellstrike, spellstrikeEligibleSpell, spellstrikeSpellRank } from "./spellstrike.mjs";
import { npcReloadEntries } from "./stat-block-firearm.mjs"; // #2744
import { damagedWithinMinute, isHeadless, ammoLoaded, blackPowderItems, findReloadAmmo, firearmFunctional, handsOf, isFlaggedBroken, hasEmptyChamber, isJammed, isLoadable, rangeIncrementFeet, reloadCost, wieldedWeapons } from "./firearm-state.mjs";
import { isSpellstrikeCharged, recordSpellstrikeCharge } from "./agent-feature-state.mjs";
import { summarizeTargetedFeat } from "./feat-action-shapes.mjs";
import { applyModificationToCast, spellshapeHistory } from "./spellshape-state.mjs";
import { impulseElementOf, kineticHistory, kineticRequiresHold, kineticState } from "./kinetic-state.mjs";
import { isHitOutcome, isGmLessRunState, reactionGmNoteHtml, reactionDefById } from "./npc-reactions.mjs";
import { createPromptRegistry } from "./player-reactions.mjs";
import { strikeAvailable, chariotFlagState, chariotState } from "./ostovite-chariot.mjs";
import { isPickBrokenItem, loadStakePickTable, cachedStakePickTable } from "./vool-stake-pick.mjs";
import { GO_DARK_TOGGLE } from "./go-dark-reveal.mjs";
import { degreeName } from "./npc-check-heal.mjs";
import { DETECTION, avoidingNoticeActorIds } from "./stealth-detection.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { frequencySpendUpdate, isFrequencyAvailable } from "./frequency-refill.mjs"; // #3338

export const MODULE_ID = "pf2e-dungeon-crawl";
// #361 revert of #141's own fix -- see dungeon-follow.mjs's own matching
// comment for the full story: {animation:{duration:0}} correctly stopped
// the interrupted-animation drift #141 diagnosed, but live-confirmed it
// also reliably triggers a genuine Foundry v14 core bug in its own
// #preUpdateMovement, aborting the calling function before any move could
// complete -- strictly worse than the drift it fixed. Reverted pending a
// fix that doesn't trigger the Foundry-core bug (see #361).

/** Ids of the actual party characters — this module's own definition of
 * "a real party member," used instead of Foundry's `hasPlayerOwner` wherever
 * a combatant needs to be told apart from an automated one. A solo-GM world
 * with no separate player-role users (confirmed live on the real deployed
 * world: one `Gamemaster`-role user owns every party actor directly) makes
 * `hasPlayerOwner` false for actual party characters too, since that getter
 * only counts non-GM users — this membership check doesn't depend on how
 * the world's users/ownership happen to be set up. */
export function partyActorIds() {
  return new Set((game.actors?.party?.members ?? []).map((m) => m.id));
}

/** Whether a combatant with this actor id should default to
 * agent-controlled: every non-party actor always does (unchanged NPC
 * behavior); a party actor only does when this run flagged it AI-controlled
 * at start (#20 — its owning player isn't logged in). */
export function isAgentEligible(actorId, partyIds, aiControlledIds) {
  return !partyIds.has(actorId) || aiControlledIds.has(actorId);
}

/** #1327: combat ids whose pending-initiative finish is running (guards two
 * players rolling at once / Start now racing the last roll). */
export const finishing = new Set();

/** #616: display conditions this module applies to a sneaker. */
export const DISPLAY_CONDITIONS = new Set([DETECTION.UNNOTICED, DETECTION.UNDETECTED]);

export const stealthDefaults = {
  rollStealth: (actor) =>
    withDialogsSuppressed(() => rollStatisticForActor(actor, "skill:stealth", { createMessage: true })), // #2863
  hasCondition: (actor, slug) =>
    Boolean(actor.hasCondition?.(slug) ?? actor.conditions?.bySlug?.(slug)?.length) || troopHasCondition(actor, slug), // #3480: any troop segment
  // #616: Statistic#roll resolves to the CheckRoll, which carries
  // degreeOfSuccess (0 crit fail .. 3 crit success). Falling back to the last
  // chat message's context outcome is racy under concurrent rolls, so it is
  // only used when the roll result itself is unavailable.
  rollPerception: (actor, dc) =>
    withDialogsSuppressed(async () => {
      const roll = await rollStatisticForActor(actor, "perception", { dc: { value: dc }, createMessage: true }); // #2863
      const byDegree = ["criticalFailure", "failure", "success", "criticalSuccess"];
      if (byDegree[roll?.degreeOfSuccess]) return byDegree[roll.degreeOfSuccess];
      // Fallback only when the roll carried no degree AND the newest chat
      // message is this actor's own roll (racy otherwise).
      const last = game.messages?.contents?.at(-1);
      const speakerActor = last?.actor?.id ?? last?.speaker?.actor;
      return speakerActor === actor.id
        ? (last?.flags?.pf2e?.context?.outcome ?? "failure")
        : "failure";
    }),
  setCondition: async (actor, slug, active) => {
    if (active) await actor.increaseCondition(slug);
    else await actor.decreaseCondition(slug, { forceRemove: true });
  },
  chat: async (key, data) => {
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    const safe = Object.fromEntries(
      Object.entries(data ?? {}).map(([k, v]) => [k, esc(v)]),
    );
    await ChatMessage.create({ content: game.i18n.format(key, safe) });
  },
};

/**
 * #616: Rolls initiative for a freshly created combat. Party members who are
 * Avoiding Notice roll Stealth (PF2e "Initiative with Stealth"); everyone else
 * goes through `combat.rollInitiative` exactly as before. With no sneaker this
 * is a single unchanged `rollInitiative(allIds, {skipDialog:true})` call and
 * nothing else. Otherwise it stores the detection matrix
 * (`flags[MODULE_ID].detection`) and, for display, applies the `unnoticed` /
 * `undetected` condition when uniform across hostiles (recorded in
 * `appliedConditions` so `clearDetection` removes only what we added).
 */
export function findSneakers(combatants, partyIds) {
  const partyCombatants = combatants.filter((c) => partyIds.has(c.actor?.id));
  const sneakingActorIds = new Set(
    avoidingNoticeActorIds(
      partyCombatants.map((c) => ({
        id: c.actor.id,
        exploration: c.actor.system?.exploration ?? [],
        items: Array.from(c.actor.items ?? []).map((i) => ({ id: i.id, slug: i.slug })),
      })),
    ),
  );
  return partyCombatants.filter(
    (c) => sneakingActorIds.has(c.actor.id) && c.actor.skills?.stealth,
  );
}

export const ambushEscape = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);

/** #616: an unaware hostile ends its turn at once (no agent call, no timeout wait). */
export async function endUnawareTurn(combat, combatant) {
  if (game.combats.has(combat.id) && combat.combatant?.id === combatant.id) {
    await combat.nextTurn();
  }
}

export const STEALTH_BREAK_TYPES = new Set(["attack-roll", "spell-attack-roll"]);

/**
 * A human GM's deliberate pause (e.g. a table break) is only ever unpaused
 * by that human — this module never touches it. A GM-less run has no human
 * GM present to do that, so the Agent-GM client driving it unpauses the
 * game itself; otherwise the pause overlay blocks every party member's own
 * turn with nobody able to lift it. Scoped to runs `dungeon-runner.mjs`
 * reports as non-GM-hosted (`hostUserId` set) so a normal GM-run table is
 * never affected.
 *
 * #18: called from `startCombat` and every combat turn/round change below,
 * but also — and most importantly — from `startDungeonRun`
 * (ui/dungeon-app.mjs) right as a GM-less run begins. Nothing else in this
 * module ever sets `game.paused`; it comes from Foundry's own core
 * behavior (e.g. the game re-pausing on world reactivation or a GM client
 * reconnecting), which can land at any point, not just mid-combat. Without
 * the run-start call, a run that began already paused had no code path
 * that would ever lift it until its first combat happened to start.
 */
export function unpauseIfGmLessRun(sceneId) {
  if (game.paused && sceneId && getRunState(sceneId)?.hostUserId) {
    game.togglePause(false, { broadcast: true });
  }
}

/** #1633: true on the single active GM client (any GM when none is flagged active). */
export function defaultIsActiveGm() {
  return globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? true;
}

/**
 * #1296: copies the lootable items and coins of defeated hostiles onto the
 * party actor. Returns what moved; skips safely with no party or no loot.
 * #1562: `loot` (the GM's list from the Generate Encounter dialog) is paid in the same transfer; with
 * `includeNpcGear: false` it replaces the defeated hostiles' own gear and coins.
 */
export async function moveLootToParty(defeatedCombatants, party, { loot = null, includeNpcGear = true } = {}) {
  if (!party) return { items: 0, coins: false, coinText: "" };
  const itemDataList = [];
  const totals = {};
  for (const c of includeNpcGear ? (defeatedCombatants ?? []) : []) {
    const source = c.actor.toObject();
    for (const i of source.items ?? []) {
      // Coins are `treasure` items; addCoins pays them below. The pf2e
      // compendium "Gold Pieces" has category "coin" and no stackGroup (#1598).
      if (i.system?.stackGroup === "coins" || i.system?.category === "coin") continue;
      if (LOOTABLE_ITEM_TYPES.includes(i.type)) itemDataList.push({ ...i, _id: undefined });
    }
    const coinsObj = c.actor.inventory?.coins?.toObject?.() ?? { ...(c.actor.inventory?.coins ?? {}) };
    for (const [k, v] of Object.entries(coinsObj)) {
      if (Number(v) > 0) totals[k] = (totals[k] ?? 0) + Number(v);
    }
  }
  if (loot && !isEmptyLoot(loot)) {
    const extra = payoutFromLoot(loot);
    itemDataList.push(...extra.itemDataList);
    for (const [k, v] of Object.entries(extra.totals)) totals[k] = (totals[k] ?? 0) + v;
  }
  const hasCoins = Object.keys(totals).length > 0;
  if (!itemDataList.length && !hasCoins) return { items: 0, coins: false, coinText: "" };
  if (itemDataList.length) await party.createEmbeddedDocuments("Item", itemDataList);
  if (hasCoins) await party.inventory.addCoins(totals);
  const coinText = ["pp", "gp", "sp", "cp"]
    .filter((k) => totals[k])
    .map((k) => `${totals[k]} ${k}`)
    .join(", ");
  return { items: itemDataList.length, coins: hasCoins, coinText };
}

/**
 * Guards against `autoResolveIfDecided` running more than once concurrently
 * for the same combat. Foundry does not await the async hook callbacks this
 * module registers (`updateActor`/`updateCombatant`) — when several
 * combatants are defeated close together (routine under fully-automated
 * play: agent-controlled turns and cascading kills happen far faster than a
 * human GM ever clicks through them), each defeat's hook firing can reach
 * `autoResolveIfDecided` before an earlier firing's own `resolveCombat` call
 * has finished, and the `game.combats.has(combat.id)` check alone doesn't
 * close that window — the combat document isn't deleted until near the end
 * of `resolveCombat`, well after several concurrent callers may have
 * already read it. The result, confirmed live: several overlapping
 * `resolveCombat` calls each doing their own read-increment-write on the
 * same party members' XP, racing each other and losing updates — see
 * BUG-4 in docs/bugs.md.
 *
 * The check-and-claim below is safe with no lock needed beyond a plain
 * `Set`: JS has no true parallelism, so nothing can run between the
 * `.has()` check and the `.add()` claim on the same line — whichever
 * invocation's hook callback is scheduled first always wins the claim
 * before any other can observe it unclaimed, even though the two
 * invocations themselves originate from independent, unawaited hook
 * dispatches.
 */
export const resolvingCombatIds = new Set();

export async function stakePickTable() {
  return cachedStakePickTable() ?? (await loadStakePickTable());
}

export const gmNote = (text) =>
  ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML(text)}</p>`, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) });

export const goDarkGM = (deps) => (deps?.isActiveGM ? deps.isActiveGM() : Boolean(game.users?.activeGM?.isSelf));

/** The wisp can no longer be Invisible through Go Dark: no Invisible
 * condition left, or the go-dark option is off. */
export const goDarkInvisibleGone = (actor) => !actor?.hasCondition?.("invisible") || !rollOptionIsOn(actor, GO_DARK_TOGGLE);

export const REBUILD_ACTION = "pf2edc-rebuild-chariot";

export const REBUILD_SECONDS = 600;

/** Pure: the Rebuild button is offered to a GM for a destroyed ostovite that
 * is not in a started combat. */
export function chariotRebuildAvailable({ actor, isGM, table }) {
  if (!isGM || !actor || chariotState(actor, table) !== "destroyed") return false;
  return actor.combatant?.combat?.started !== true;
}

export const rebuildText = (key, fallback, data) => {
  const out = globalThis.game?.i18n?.format?.(key, data);
  return out && out !== key ? out : fallback;
};

export async function confirmChariotRebuild() {
  const loc = (k) => game.i18n.localize(k);
  const result = await foundry.applications.api.DialogV2.confirm({
    window: { title: loc("PF2EDC.Ostovite.RebuildTitle") },
    content: `<p>${loc("PF2EDC.Ostovite.RebuildPrompt")}</p><label><input type="checkbox" name="advance" checked> ${loc("PF2EDC.Ostovite.RebuildAdvance")}</label>`,
    yes: { callback: (_event, button) => ({ advance: Boolean(button.form?.elements?.advance?.checked) }) },
    rejectClose: false,
  });
  return result ? { ok: true, advance: Boolean(result.advance) } : { ok: false, advance: false };
}

export async function postPublicChat(html) {
  await ChatMessage.create({ content: html });
}

export const AUTO_PLAY_DELAY_MS = 700;

// #479: how long an agent-controlled combatant's turn pauses between one
// applied action and the next decision, on both the agent-decision path
// (runAgentDecisionLoop) and the heuristic fallback (playHeuristicTurn) --
// so a turn's actions resolve visibly one at a time instead of all at
// once. Shared by both paths rather than two separate constants.
// Deliberately a different value from AUTO_PLAY_DELAY_MS so a test spying
// on setTimeout by delay value can never confuse the two.
// DEFAULT value (ms); the live value is the world setting
// `actionPaceDelayMs`, read at call time by actionPaceDelayMs().
export const ACTION_PACE_DELAY_MS = 1200;

// How long an agent-controlled combatant's turn waits for an external
// decision (via getPendingAgentTurn/applyAgentDecision, Task 3) before
// falling back to the heuristic for the rest of that turn — re-armed after
// every applied action, not just once per turn, so a poller that stalls
// mid-turn (rather than never starting at all) still recovers.
export const AGENT_TIMEOUT_MS = 45000;

/** #1204: cap on the once-per-turn candidates call; a slow call then costs only
 * the maneuver/ability picks, not the turn. Reused by #1148's timeout text. */
export const CANDIDATES_TIMEOUT_MS = 20000;

// #952: why an agent-controlled turn's fallback fired, noted at the moment
// the cause is known (runAgentDecisionLoop) and read when armAgentTimeout's
// timer fires. Kept in memory on this client -- the loop and the timer
// always run in the same client -- rather than in the agentTurnState flag,
// because every setAgentTurnState write bumps the counter armAgentTimeout
// uses to detect a superseded timer, so recording the reason there would
// silently cancel the very fallback it describes. Keyed by the exact turn
// (combat, combatant, round, turn) so a stale reason never leaks into a
// later turn.
export const agentFallbackReasons = new Map();

export const AGENT_FALLBACK_REASONS_MAX = 200;

export function agentTurnKey(combat, combatantId) {
  return `${combat?.id}:${combatantId}:${combat?.round}:${combat?.turn}`;
}

// #1148: the candidate-stage block of the current turn, kept beside the
// fallback reasons (same turn key, bounded, consumed once) because the
// loop-local `candidateStage` is lost when the decision call fails and the
// loop returns -- armAgentTimeout takes it for the heuristic's first record.
export const candidateStageInfos = new Map();

// #1234: tell the GM once per outage when the candidate stage keeps falling
// back. The run lives in a combat flag (shared by every AI combatant); only
// the active GM writes it and whispers. Best effort: never throws.
export const CANDIDATE_FAILURE_FLAG = "candidateFailureRun";

export const CANDIDATE_FAILURE_DEFAULT_THRESHOLD = 3;

export function escapeChatHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// #1205: the phase of the turn the fallback timer is currently watching
// ("setup" | "candidates" | "decision"), kept beside the fallback reasons
// (same turn key, bounded, consumed when the timer fires). A turn resumed
// after a reload has none, and the fallback then reads as it always did.
export const AGENT_PHASES = new Set(["setup", "candidates", "decision", "held"]);

export const AGENT_PHASE_MAX = 200;

export const agentPhases = new Map();

// #1205: each arm of the fallback timer takes a fresh generation for its
// turn; a timer fires only while it is still the latest, so a re-arm at a
// phase boundary supersedes the earlier timer without a turn-state write
// (which would bump the write counter). The value comes from one monotonic
// counter so an evicted-then-reused key can never collide with an old one.
export const agentTimerGenerations = new Map();

export function isTimeoutError(err) {
  try {
    return err?.kind === "timeout" || err?.name === "TimeoutError" || err?.name === "AbortError";
  } catch {
    return false;
  }
}

/** #2033: a player character flagged defeated that is still dying and not dead (a downed PC normally never reads defeated). */
export function isDyingDefeatedCharacter(combatant) {
  if (!combatant?.isDefeated || combatant.actor?.type !== "character") return false;
  const slugs = Array.from(combatant.actor?.conditions ?? []).map((c) => c.slug);
  return slugs.includes("dying") && !slugs.includes("dead");
}

/** #410: true for a player character who is currently unconscious or dying.
 * Monsters/NPCs are never "downed" for targeting purposes. */
export function isDownedCharacter(combatant) {
  if (combatant.actor?.type !== "character") return false;
  return Array.from(combatant.actor?.conditions ?? []).some(
    (c) => c.slug === "unconscious" || c.slug === "dying",
  );
}

/** Every other still-alive combatant on `combatant`'s own side — the
 * mirror image of `combatantOpponents`, added for #126's ally-aware area
 * spell placement scoring (which opponents an area candidate catches is
 * only half the picture; which allies it would also catch is the other
 * half). */
export function combatantAllies(combat, combatant) {
  const side = sideCombatant(combat, combatant); // #2965: a controlled creature's allies are its controller's
  if (readForces(combat))
    return combat.combatants.filter(
      (c) =>
        c.id !== combatant.id &&
        !c.isDefeated &&
        c.token &&
        forceIdOf(sideCombatant(combat, c)) === forceIdOf(side),
    );
  const mySide = side.token?.disposition;
  return combat.combatants.filter(
    (c) =>
      c.id !== combatant.id &&
      !c.isDefeated &&
      c.token &&
      sideCombatant(combat, c).token?.disposition === mySide,
  );
}

/** #551: footprint-aware -- the nearest-cell gap, per axis, between the two
 * tokens' rectangles (width/height in cells, default 1, minimum 1), in squares. For two
 * 1x1 tokens this is the |top-left delta| / gridSize exactly. */
export function footprintGapSquares(a, b, gridSize) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    // #2899: a Tiny token (width/height 0.5) still occupies its square for adjacency, so a size under 1 counts as 1.
    const aMax = aMin + (Math.max(aSize ?? 1, 1) - 1);
    const bMax = bMin + (Math.max(bSize ?? 1, 1) - 1);
    return Math.max(aMin - bMax, bMin - aMax, 0);
  };
  return { dx: axis(a.x, a.width, b.x, b.width), dy: axis(a.y, a.height, b.y, b.height) };
}

export const REACH_EPSILON = 1e-6;

/**
 * True for a spell squarely inside #118's scope: single-target (no `area`,
 * and `target.value` names exactly one creature — not "plus any number of
 * additional creatures", Chain Lightning's multi-target shape, explicitly
 * deferred to a follow-up issue), save-based damage (a `defense.save`
 * statistic and at least one damage instance), and a fixed 1/2/3-action
 * cost (excludes a variable range like "1 to 3" and a ritual-style
 * duration like "1 hour"). Confirmed live against the real bestiary
 * (Spirit Blast, Void Warp, Vitality Lash all match; Chain Lightning,
 * Harm/Heal's variable cost, and no-save utility spells don't). Also
 * excludes any spell with the `healing` trait (#132) — confirmed live that
 * casting a dual-nature heal-the-living/damage-the-undead spell like Heal
 * at a living enemy via this exact save/damage mechanism produces zero
 * effect (a wasted turn, not a harmful one): the resulting damage roll
 * carries ambiguous `kinds: ["damage", "healing"]` that `applyDamage`
 * doesn't resolve on its own. Harm itself has no `healing` trait and stays
 * in scope — it's a genuine damage spell against a living target.
 */
export function isSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.traits?.value?.includes("healing")) return false;
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (!/^1\b/.test(targetValue) || /plus|additional/i.test(targetValue))
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]$/.test(system.time?.value ?? "");
}

/** Squares a single-target spell reaches, from its free-text `range.value`
 * ("30 feet", confirmed live) — `null` when unparseable, since a spell we
 * can't validate as reachable is safer to leave off the candidate list
 * than to guess a range for.
 * #4199: `{ touchSquares }` is the caller's own reach for a `"touch"` range (pf2e 8.7.2 and the live item: `range = { value: "touch" }`). RAW: a touch spell needs the caster to
 * touch the target, so the target must be within the caster's reach (5 ft, more for a creature with a longer reach). Only a caller that passes it reads touch: the chain and buff
 * builders do not, so a touch spell there is still not offered (named limit). */
export function spellRangeSquares(spell, gridDistanceFt, { touchSquares } = {}) {
  const text = (spell.system?.range?.value ?? "").trim();
  const match = /^(\d+)\s*feet$/i.exec(text);
  if (match) return Number(match[1]) / gridDistanceFt;
  if (/^touch$/i.test(text) && Number.isFinite(touchSquares) && touchSquares > 0) return touchSquares;
  return null;
}

/**
 * True for a spell squarely inside #174's scope: a dual-nature spell whose
 * SHAPE changes with action cost, not just its magnitude — Harm/Heal-
 * shaped, confirmed live as the only real examples: single-target at 1-2
 * actions, a self-centered area at 3, living creatures take one effect and
 * undead take the opposite. Detected structurally, not by spell name: a
 * genuinely variable cost ("1 to 3"), a `defense.save` statistic, a single
 * damage instance, `target.value` mentioning both "living" and "undead"
 * (the dual-nature signal — #122's own broadened single-target regex also
 * matches Harm/Heal's target text, but doesn't distinguish a dual-nature
 * spell from an ordinary one), and at least one action-glyph tier
 * (`parseActionGlyphTiers`) carrying an `area` — the actual shape-change
 * signal, mirroring #140's `isTierScalingAreaSpellInScope`'s own "at least
 * one parseable override" gate.
 */
export function isDualNatureTieredSpellInScope(spell) {
  const system = spell.system ?? {};
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  if (!system.defense?.save?.statistic) return false;
  if (Object.keys(system.damage ?? {}).length !== 1) return false;
  const targetValue = system.target?.value ?? "";
  if (!/living/i.test(targetValue) || !/undead/i.test(targetValue))
    return false;
  const tiers = parseActionGlyphTiers(system.description?.value ?? "");
  return Object.values(tiers).some((t) => t.area != null);
}

/**
 * Which creature type a #174-scoped dual-nature spell's damage side
 * targets — derived from the `healing` trait, the same signal #132 already
 * uses to tell Harm and Heal apart: Heal (has `healing`) heals the living
 * and damages the undead; Harm (no `healing` trait) damages the living and
 * heals the undead.
 */
export function dualNatureHarmfulTrait(spell) {
  return spell.system?.traits?.value?.includes("healing") ? "undead" : "living";
}

/**
 * True for a spell squarely inside #175's scope: a target-count-scaling
 * spell whose number of independent targets grows with action cost
 * (Rebuke Death-shaped — "1 living creature per action spent to Cast this
 * Spell", confirmed live), rather than #140's shared area or #174's
 * shape-changing pattern. Detected via `parseTargetCountFormula` directly
 * against the spell's own structured `target.value` field — unlike #140/
 * #174, no description-HTML parsing is needed at all, since PF2e already
 * structures this signal. A genuinely variable cost and at least one
 * damage/healing instance round out the check, mirroring every other
 * variable-cost scope filter in this file.
 */
export function isTargetCountSpellInScope(spell) {
  const system = spell.system ?? {};
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return parseTargetCountFormula(system.target?.value ?? "") != null;
}

/**
 * True for a spell squarely inside #176's scope: an area spell whose lower
 * tiers are ordinary save-scaled damage but whose top tier bypasses the
 * save entirely (Force Rain-shaped — confirmed live: "Creatures in the
 * area don't attempt a saving throw and instead automatically take 20
 * force damage"). Broadens #140's own `burst`/`emanation`-only area-type
 * check to also accept `square` — confirmed live Force Rain's own
 * structured minimum tier is a single 5-foot square, not a burst/
 * emanation, so #140's existing filter never sees it at all regardless of
 * this ticket's own scope (no risk of double-matching). A genuinely
 * variable cost, a save statistic (present for the lower, save-scaled
 * tiers even though the top tier ends up bypassing it), a damage instance,
 * and at least one parsed tier actually flagged `noSave` (the real
 * shape-defining signal, mirroring #140's own "at least one parseable
 * override" gate) round out the check.
 */
export function isAutoHitAreaSpellInScope(spell) {
  const system = spell.system ?? {};
  const areaType = system.area?.type;
  if (areaType !== "burst" && areaType !== "emanation" && areaType !== "square")
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  const tiers = parseAutoHitAreaTiers(system.description?.value ?? "");
  return Object.values(tiers).some((t) => t.noSave);
}

/**
 * Every cost tier of a #176-scoped auto-hit-at-max-tier area spell, keyed
 * by cost — unlike #140's `resolveAreaSpellTiers`, every tier (including
 * the minimum) comes from `parseAutoHitAreaTiers` directly, since Force
 * Rain's own action-glyph clauses reliably carry a damage phrase at every
 * tier, even the one with no `@Template` enricher; only `radiusFeet` falls
 * back to the spell's own structured `system.area` when a tier's clause
 * has no `@Template` of its own (true for the minimum tier). A structured
 * `area.type` of `"square"` means a single grid cell — a *footprint size*,
 * not a radius-from-center the way `burst`/`emanation`'s `value` is —
 * confirmed live Force Rain's own minimum tier is exactly this shape
 * ("a single 5-foot square"), so treating its `value` as a radius would
 * wrongly pull in the center's neighbors too; it resolves to radius 0
 * (the chosen center only) instead. A hypothetical minimum tier with a
 * genuine `burst`/`emanation` structured area (no real example exists
 * today) still falls back to that area's own `value` as a true radius,
 * matching #140's established convention.
 */
export function resolveAutoHitAreaTiers(spell) {
  const system = spell.system ?? {};
  const parsed = parseAutoHitAreaTiers(system.description?.value ?? "");
  const tiers = {};
  for (const [costStr, tier] of Object.entries(parsed)) {
    const cost = Number(costStr);
    const radiusFeet = tier.area
      ? tier.area.value
      : system.area?.type === "square"
        ? 0
        : (system.area?.value ?? 0);
    tiers[cost] = {
      cost,
      radiusFeet,
      noSave: tier.noSave,
      damage: tier.noSave
        ? []
        : [{ formula: tier.damageFormula, type: tier.damageType }],
      flatDamage: tier.noSave ? tier.flatDamage : null,
      damageType: tier.damageType,
    };
  }
  return tiers;
}

/** The cheapest action-cost tier of a #122-scoped variable-cost spell
 * ("1 to 3" → 1), or `null` if unparseable. */
export function minimumVariableCost(spell) {
  const match = /^([123])\s+to\s+[123]$/.exec(spell.system?.time?.value ?? "");
  return match ? Number(match[1]) : null;
}

/**
 * True for an area spell squarely inside #119's scope: a `burst` or
 * `emanation` (both simple "radius from a point" shapes — confirmed live
 * against the real bestiary that cone/line/cylinder/square/cube exist too,
 * but need directional geometry this module doesn't compute, so they're
 * deferred to a follow-up issue), save-based damage (a `defense.save`
 * statistic and at least one damage instance), and a fixed 1/2/3-action
 * cost — the same damage/save/cost shape as #118's isSpellInScope, just
 * without the single-target requirement.
 */
export function isAreaSpellInScope(spell) {
  const system = spell.system ?? {};
  const areaType = system.area?.type;
  if (areaType !== "burst" && areaType !== "emanation") return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]$/.test(system.time?.value ?? "");
}

/**
 * True for a spell squarely inside #140's scope: otherwise shaped exactly
 * like #119's area spells (burst/emanation, save-based damage), but with a
 * genuinely variable `time.value` ("1 to 3") *and* at least one parseable
 * tier override (`parseAreaSpellTierOverrides`) — a variable-cost area
 * spell whose higher tiers can't be parsed at all (no "If you use N
 * actions..." phrasing found) is left to #122's fixed-at-minimum-cost
 * handling instead, same as any other variable-cost spell.
 */
export function isTierScalingAreaSpellInScope(spell) {
  const system = spell.system ?? {};
  const areaType = system.area?.type;
  if (areaType !== "burst" && areaType !== "emanation") return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  return (
    Object.keys(parseAreaSpellTierOverrides(system.description?.value ?? ""))
      .length > 0
  );
}

/**
 * True for a spell squarely inside #120's scope: single-target, attack-roll
 * damage (confirmed live: `system.defense = {passive: {statistic: 'ac'},
 * save: null}` is the real discriminator — `rollAttack`/`rollDamage` exist
 * as methods on every spell document regardless of type, so their mere
 * presence isn't a signal), a non-empty damage instance, and a fixed 1/2/3
 * action cost. Unlike #118's `isSpellInScope`, `target.value` must be
 * exactly `"1 creature"` rather than matched with a loose leading-"1"
 * regex — sampling turned up real spells like Slashing Gust
 * (`"1 or 2 creatures"`) that a looser match would wrongly let through.
 */
export function isAttackSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.area != null) return false;
  if ((system.target?.value ?? "") !== "1 creature") return false;
  if (system.defense?.passive?.statistic !== "ac") return false;
  if (system.defense?.save != null) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]$/.test(system.time?.value ?? "");
}

/**
 * True for a spell squarely inside #121's scope: single-target, save-based,
 * no damage component (a pure debuff/condition spell — #118 already covers
 * save-based *damage* spells), a fixed 1/2/3 action cost, and — the part
 * that actually determines whether this module can do anything useful with
 * it — at least one outcome in its raw description text tags a condition
 * via `parseConditionsByOutcome`'s `@UUID[...]{...}` syntax. A spell that's
 * otherwise in scope but has zero parseable condition tags (a narrative-only
 * effect like "the target must commit to an action") is deliberately
 * excluded rather than offered as a cast-with-no-automated-effect
 * candidate — confirmed live this scope filter would only pick up a
 * meaningful subset of narratively-varied debuff spells, by design.
 */
export function isDebuffSpellInScope(spell) {
  if (isNeverOffered(spell)) return false; // #3924: a reviewed never-offered spell (data/spell-never-offered.json); a changed text reopens it
  const system = spell.system ?? {};
  if (system.area != null) return false;
  if ((system.target?.value ?? "") !== "1 creature") return false;
  if (!system.defense?.save?.statistic) return false;
  if (Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]$/.test(system.time?.value ?? "")) return false;
  return /@UUID\[Compendium\.pf2e\.conditionitems\.Item\.[^\]]+\]\{[^}]+\}/.test(
    system.description?.value ?? "",
  );
}

/**
 * True for a spell squarely inside #127's scope: a Chain Lightning-shaped
 * chain spell — no area, save-based damage, a fixed 1/2/3 action cost, and
 * a `target.value` of the exact "plus any number of additional creatures"
 * shape #118's `isSpellInScope`/#119's area scope both explicitly exclude.
 * Also requires a parseable hop distance (`parseChainHopDistance`), since
 * without one there's no way to know how far the chain can reach between
 * targets.
 */
export function isChainSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (!/^1\s+creature/i.test(targetValue)) return false;
  if (!/plus/i.test(targetValue) || !/additional/i.test(targetValue))
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]$/.test(system.time?.value ?? "")) return false;
  return parseChainHopDistance(system.description?.value ?? "") != null;
}

/**
 * True for a non-spell NPC action item squarely inside #123's scope: an
 * offensive action with a fixed action cost whose description parses as a
 * breath weapon via `parseBreathWeaponEffect` (cone, basic-save damage).
 * Confirmed live this correctly identifies a real dragon's breath weapon
 * among its other action items (reactions, passive traits, multi-strike
 * bundles) without needing to special-case any of those other shapes —
 * they simply never match `parseBreathWeaponEffect`'s enricher pattern.
 */
export function isBreathWeaponInScope(item) {
  if (item.type !== "action") return false;
  if (item.system.category !== "offensive") return false;
  if (typeof item.system.actions?.value !== "number") return false;
  return parseBreathWeaponEffect(item.system.description?.value ?? "", { actor: item.actor }) != null; // #4353: a power-source text reads its actor
}

/** A readable, stable identifier for a non-spell action item — confirmed
 * live `item.slug` is null for these (unlike a spell, where it reliably
 * falls back to a slugified name), so this derives one from the item's own
 * name instead, falling back to its document id only if that's somehow
 * empty too. */
export function actionItemSlug(item) {
  const fromName = (item.name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return item.slug || fromName || item.id;
}

/**
 * True for a non-spell NPC action item squarely inside #154's scope: a
 * fixed-action-cost item whose description parses as a multi-strike bundle
 * via `parseMultiStrikeBundle` (Draconic Frenzy-shaped: "N <name> Strike(s)
 * ... in any order"). Naturally mutually exclusive with
 * `isBreathWeaponInScope` — a breath weapon's description carries
 * `@Damage`/`@Template`/`@Check` enrichers and no "Strike(s)" prose at all,
 * confirmed live across the same real dragon bestiary actors used to
 * research this feature.
 */
export function isMultiStrikeBundleInScope(item) {
  if (item.type !== "action") return false;
  if (typeof item.system.actions?.value !== "number") return false;
  return parseMultiStrikeBundle(item.system.description?.value ?? "") != null;
}

/**
 * Fuzzy-matches a multi-strike bundle's parsed strike name (e.g. "claw",
 * "horns") against `readyActions`' own slugs/labels, stripping a trailing
 * "s" from both sides before comparing — confirmed live real content uses a
 * plural noun as the strike name ("one horns Strike") even when the actual
 * Strike's own slug/label is singular, and the reverse could just as
 * plausibly occur, so both sides are normalized the same way. Returns the
 * matched ready action, or `null` if none matches.
 */
export function matchMultiStrikeActionSlug(name, readyActions) {
  const normalized = name.toLowerCase().replace(/s$/, "");
  return (
    readyActions.find((a) => {
      const slugNormalized = (a.slug ?? "").toLowerCase().replace(/s$/, "");
      const labelNormalized = (a.label ?? "").toLowerCase().replace(/s$/, "");
      return slugNormalized === normalized || labelNormalized === normalized;
    }) ?? null
  );
}

/** #915: an actor's own action items (bestiary abilities are always
 * `type: "action"`). */
export function actorActionItems(actor) {
  return (
    actor?.itemTypes?.action ??
    Array.from(actor?.items ?? []).filter((i) => i?.type === "action")
  );
}

/**
 * True for a non-spell NPC action item squarely inside #202's scope: a
 * reaction (`system.actionType.value === "reaction"`) named "Reactive
 * Strike" or "Attack of Opportunity" (PF2e Remaster renamed the same core
 * mechanic; both names appear across real bestiary content depending on
 * a creature's own publication era) — confirmed live this correctly
 * identifies the single most common reaction across a broad bestiary
 * sample, distinct from every other reaction shape (Twisting Tail,
 * Freezing Blood, Wing Deflection, etc. — #202's own research found these
 * too varied to parse generally, hence the narrow v1 scope).
 */
export function isReactiveStrikeInScope(item) {
  // #962: a character's Reactive Strike is a class feat; an NPC's is an action.
  if (item.type !== "action" && item.type !== "feat") return false;
  if (item.system.actionType?.value !== "reaction") return false;
  return /^(Reactive Strike|Attack of Opportunity)\b/i.test(item.name ?? "");
}

/**
 * #1646: whether Petrifying Glance cannot affect `targetActor`. True when the
 * item has the `visual` trait and the target is Blinded (or its conditions
 * cannot be read: unreadable counts as not seeing), or when the target already
 * carries Slowed (value >= 1; Slowed does not stack).
 */
export function glanceBlocked(targetActor, item) {
  let conditions = null;
  try {
    conditions = targetActor?.conditions ? Array.from(targetActor.conditions) : null;
  } catch {
    conditions = null;
  }
  const visual = (item?.system?.traits?.value ?? []).includes("visual");
  if (visual && !conditions) return true;
  if (!conditions) return false;
  if (visual && conditions.some((c) => c?.slug === "blinded")) return true;
  return conditions.some((c) => c?.slug === "slowed" && (c.value ?? 1) >= 1);
}

/** #1422: the `def.kind`s `executeInvokingReaction` dispatches. */
export const INVOKING_REACTION_KINDS = new Set(["escapeMove", "burrowAway", "counteractEffect"]);

/** `actor uuid (or id)` -> the HP it had before its latest HP-changing update
 * (written by the preUpdateActor handler); the damage seam's baseline. */
export const hpBeforeUpdate = new Map();

export function actorKey(actor) {
  return actor?.uuid ?? actor?.id ?? null;
}

/** combat id -> Set of `combatantId:round:turn:hpAfter` keys already offered
 * Crumble, so one HP drop never emits twice (damage seam + updateActor
 * fallback). Pruned of finished combats on every emission. */
export const crumbleEmitted = new Map();

/** combat id -> Set of `combatantId:round:hpAfter` keys already offered a
 * damaged-reaction pass, so one HP drop delivered twice never emits twice.
 * Pruned of finished combats on every emission (like `crumbleEmitted`). */
export const damagedEmitted = new Map();

/** Chat message ids already used as a damage source (bounded). */
export const damagerMessagesUsed = new Set();

/** The centre point of a token-shaped position, for Region containment. */
export function positionCentre(pos, gridSize, elevation = 0) {
  return { x: pos.x + ((pos.width ?? 1) * gridSize) / 2, y: pos.y + ((pos.height ?? 1) * gridSize) / 2, elevation };
}

/**
 * #1888: the radius in feet of the aura an NPC's own item declares: the action item carrying the
 * `aura` trait. Live, such an item carries pf2e's `Aura` rule element (`system.rules[].radius`,
 * the system's own aura radius; the Gimmerling's and Werendegar's both say 15); an item without
 * one (a compendium/text-only shape) falls back to its plain text opening "N feet". The traits
 * collection is an Array on a live item (`system.traits.value`, a Set is tolerated). null when
 * there is no such item, no radius is readable, or the actor's aura items disagree on the number
 * (a trigger keyed to "the aura" would be ambiguous). Named apart from `auraRadiusFeet`
 * (npc-area-heal.mjs), which looks an aura up by name.
 */
export function ownAuraRadiusFeet(actor) {
  const radii = new Set();
  for (const item of Array.from(actor?.items ?? [])) {
    if (item?.type !== "action") continue;
    if (![...(item.system?.traits?.value ?? [])].includes("aura")) continue;
    const rule = (item.system?.rules ?? []).find((r) => r?.key === "Aura" && Number(r.radius) > 0);
    const text = String(item.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const match = /^(\d+)\s*(?:-\s*)?(?:feet|foot|ft\.?)\b/i.exec(text);
    const radius = rule ? Number(rule.radius) : match ? Number(match[1]) : null;
    if (radius == null) return null;
    radii.add(radius);
  }
  return radii.size === 1 ? [...radii][0] : null;
}

/** #1344: reactors already offered the end-of-turn trigger for a subject this
 * turn (`${combat.id}:${subject.id}` -> Set of reactor ids), so a Stride that
 * ends adjacent and a turn end that follows never offer the same reactor
 * twice -- even when it declined the first time. Cleared at each turn change. */
export const proximityEndTurnOffered = new Map();

/** #1344: the combatant whose turn was current after the last turn change
 * (combat id -> combatant id); the previous-combatant fallback when
 * `combat.previous` is missing. */
export const lastTurnCombatantId = new Map();

/** #931: the combatants' initiative order (`combat.turns`), falling back to
 * the combatant collection's own order. */
export function initiativeIndexOf(combat) {
  const order = Array.isArray(combat.turns) && combat.turns.length
    ? combat.turns
    : Array.from(combat.combatants ?? []);
  const index = new Map(order.map((c, i) => [c?.id, i]));
  return (id) => index.get(id) ?? Number.MAX_SAFE_INTEGER;
}

/** #1386: the module's pending player reaction prompts (GM client). Timers
 * go through `globalThis` at call time so tests can fake them. */
export const playerReactionRegistry = createPromptRegistry({
  setTimeout: (...a) => globalThis.setTimeout(...a),
  clearTimeout: (...a) => globalThis.clearTimeout(...a),
  randomId: () => foundry.utils.randomID(),
});

/** One-line effect text for a reaction option on a prompt card. */
export function promptEffectText(option) {
  const { def, ctx } = option;
  // #1859: Coordinated Charge's Stride must end closer to the creature that was hit.
  if (def.kind === "allyStride") return `Stride toward ${ctx?.struck?.name ?? "the creature that was hit"}, ending closer to it.`;
  if (def.kind === "acBonus") return `+${def.acBonus} circumstance bonus to AC against this attack.`;
  if (def.kind === "allyAcBonus") return `${ctx?.allyName ?? "The ally"} gains a +${def.acBonus} circumstance bonus to AC against this attack.`; // #1880
  // #1878: Cover Fire's duck.
  if (def.kind === "fatedDuelAccept") return ctx?.promptText ?? "Accept the Fated Duel."; // #2175
  if (def.kind === "coverFireDuck") return "+2 circumstance bonus to AC against this attack (+4 with cover); -2 circumstance penalty to your ranged attack rolls until the end of your next turn.";
  if (def.kind === "damageReduction") {
    return `Block ${ctx?.incomingDamage ?? "the"} damage with ${ctx?.shieldName ?? "your shield"} (Hardness ${ctx?.shieldHardness ?? "?"}).`;
  }
  return "";
}

/** #1030: the plain `{ traits, conditions }` snapshot `unableToChoose` reads. */
export function enemyChoiceSnapshot(enemy) {
  const actor = enemy?.actor;
  const traits = [];
  try {
    const t = actor?.traits ?? actor?.system?.traits?.value ?? [];
    for (const x of Array.from(t)) traits.push(String(x?.slug ?? x));
  } catch {
    // unreadable traits count as none
  }
  const conditions = ["unconscious", "paralyzed", "dead"].filter((slug) => {
    try {
      return troopHasCondition(actor, slug);
    } catch {
      return false;
    }
  });
  return { traits, conditions };
}

export function reactionLabelFor(reaction) {
  return reactionDefById(reaction)?.label ?? reaction;
}

/** #931: the GM-only "why" of a reaction -- the model's rationale or the
 * fallback's reason; deterministic single-option reactions carry none. */
export function reactionDecisionNote(decision, extra = null) {
  const parts = [];
  if (decision?.source === "model" && decision.rationale) parts.push(decision.rationale);
  else if (decision?.source === "fallback") {
    parts.push(decision.rationale ?? "Several reactions were possible; used the default priority.");
  }
  if (extra) parts.push(extra);
  return parts.join(" ");
}

/** #931: the public announcement for a registry reaction (#202's own line
 * for Reactive Strike, unchanged), plus a GM-only note of why. */
export async function postReactionChat(reactor, target, def, note = "") {
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content =
    def.id === "reactive-strike"
      ? game.i18n.format("PF2EDC.Dungeon.Combat.ReactiveStrikeChat", {
          name: esc(reactor.name),
          target: esc(target.name),
        })
      : game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
          name: esc(reactor.name),
          reaction: esc(def.label),
          target: esc(target.name),
        });
  await ChatMessage.create({ content: content + reactionGmNoteHtml(note) });
}

/** #931: whether `item` carries its own roll-option + FlatModifier rule
 * elements for `option` (Monster Core's Twisting Tail does: toggling the
 * `twisting-tail` roll option applies the -2 via the system, confirmed live
 * on pf2e 8.5.0). */
export function itemHasRollOptionModifier(item, option) {
  const rules = item?.system?.rules ?? [];
  return (
    rules.some((r) => r?.key === "RollOption" && r.option === option) &&
    rules.some((r) => r?.key === "FlatModifier" && (r.predicate ?? []).includes(option))
  );
}

/** #3326: the roll option the module's own Recall Knowledge checks carry (`<option>:<target token uuid>`), because the live pf2e Recall Knowledge card has
 * `context.target: null` (a hidden numeric DC builds no target context); Strategist Stance reads the creature it was about from it. */
export const RECALL_TARGET_OPTION = "pf2e-dungeon-crawl:recall-target";

/** #1880: whether an attack-roll chat context is a Strike (live shape, 14.371: `action: "strike"` and the roll options
 * `action:strike` / `self:action:slug:strike`; a spell attack carries `action:cast-a-spell` instead). */
export function isStrikeAttackContext(context) {
  const options = Array.from(context?.options ?? []);
  return context?.action === "strike" || options.includes("action:strike") || options.includes("self:action:slug:strike");
}

/** #961: the trigger kinds this module emits attack-roll events for. */
export const OTHER_TRIGGERED_KINDS = ["allyAttacked", "attackedInReach", "actionInReach", "reactorHit"];

/**
 * #1402: the +N untyped modifier that cancels a thrown Strike's range-increment
 * penalty (-2 per increment beyond the first) while the target is within the
 * `throughIncrement`-th range increment (Vengeful Throw: the second). null when
 * there is no penalty to cancel (first increment), the target is past that
 * increment, or the weapon's increment or the distance is unknown.
 */
export function noRangePenaltyOffset(strike, distanceFeet, throughIncrement) {
  const increment = rangeIncrementFeet(strike?.item);
  if (!increment || !Number.isFinite(distanceFeet)) return null;
  const n = Math.ceil(distanceFeet / increment);
  if (n < 2 || n > throughIncrement) return null;
  return 2 * (n - 1);
}

/**
 * #1893: the Escape DC of a grab `record` held by `grabber`: the record's own (an impaling grab), else the
 * grabber's Athletics DC (`dc.value`, else 10 + its modifier), else NaN. Shared by Liberating Step's Escape and
 * the escape-critical-failure reactions.
 */
export function grabEscapeDc(grabber, record) {
  let dc = Number(record?.escapeDc);
  if (Number.isFinite(dc)) return dc;
  const stat = grabber?.actor?.getStatistic?.("athletics") ?? grabber?.actor?.skills?.athletics ?? null;
  dc = Number(stat?.dc?.value);
  if (!Number.isFinite(dc) && Number.isFinite(Number(stat?.mod))) dc = 10 + Number(stat.mod);
  return dc;
}

/** Escape cards #1893 already answered (bounded; a card is delivered to the handler once per client). */
export const escapeCardsHandled = new Set();

/** #1402: Hell's Sting -- "Holy creatures use an outcome one degree of success worse"; a
 * critical failure stays a critical failure. */
export function degreeOneWorse(outcome) {
  return { criticalSuccess: "success", success: "failure", failure: "criticalFailure", criticalFailure: "criticalFailure" }[outcome] ?? outcome;
}

/** #1402: the basic-save damage multiplier of an outcome (critical failure doubles, failure
 * is full, success halves, critical success none). */
export const BASIC_SAVE_MULTIPLIER = { criticalFailure: 2, failure: 1, success: 0.5, criticalSuccess: 0 };

export const hasTrait = (actor, trait) => !!(actor?.traits?.has?.(trait) || (actor?.system?.traits?.value ?? []).includes?.(trait));

/** The public announcement for a reaction whose effect is on the reactor
 * itself (no "against <target>" phrasing), plus the GM-only note. */
export async function postSelfReactionChat(reactor, def, text, note = "") {
  const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
  await ChatMessage.create({
    content: `<p><strong>${esc(reactor.name)}</strong> uses <strong>${esc(def.label)}</strong>: ${esc(text)}</p>${reactionGmNoteHtml(note)}`,
  });
}

/** #1030: the conditions that leave an ally something for Liberating Step to
 * free it from (the reaction is not worth spending otherwise). */
export const FREEABLE_CONDITION_SLUGS = Object.freeze(["grabbed", "restrained", "immobilized", "paralyzed"]);

export function actorHasAnyConditionOf(actor, slugs) {
  try {
    return slugs.some((s) => troopHasCondition(actor, s));
  } catch {
    return false;
  }
}

/** The pf2e compendium's own Effect: Champion's Extra Damage (granted by
 * Destructive Vengeance, Iron Command and Selfish Shield): a `TokenMark`
 * (`champions-extra-damage`) plus the level-scaled spirit FlatModifier
 * (predicated on the mark, doubled for an Iniquity champion), duration 1
 * round to the end of the champion's next turn. */
export const CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2a6fuugiPpICe3Li";

/** #1030: whether `actor` is immune / resistant to mental damage. */
export function mentalDamageProfile(actor) {
  let mentalImmune = false;
  let mentalResistant = false;
  try {
    mentalImmune =
      Array.from(actor?.attributes?.immunities ?? []).some((i) => i?.type === "mental") || actor?.isImmuneTo?.("mental") === true;
    mentalResistant = Array.from(actor?.attributes?.resistances ?? []).some(
      (r) => (r?.type === "mental" || r?.type === "all-damage") && Number(r?.value) > 0,
    );
  } catch {
    // unreadable IWR data counts as none
  }
  return { mentalImmune, mentalResistant };
}

export const IMMOBILIZING_CONDITION_SLUGS = Object.freeze(["grabbed", "restrained", "immobilized", "paralyzed"]);

/** #1865: the limb (body part) `grabberId` holds `targetId` with, or null. */
export function grabLimbOf(combat, grabberId, targetId) {
  return grabEntriesOf(combat, grabberId).find((e) => e.targetId === targetId)?.limb ?? null;
}

/** #1022: the damage types of a PF2e DamageRoll (`instances[].type`). */
export function damageRollTypes(roll) {
  try {
    return (roll?.instances ?? []).map((i) => i.type).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * #3154: whether two chat-message speakers are the same roller. pf2e names only a linked
 * token in a speaker, so an unlinked actor's cards carry `speaker.actor` and no
 * `speaker.token`: a token on either side decides by token; with none on both, the actor
 * id decides; a speaker with neither matches nothing.
 */
export function sameSpeaker(a, b) {
  if (a?.token || b?.token) return !!a?.token && a.token === b?.token;
  return !!a?.actor && a.actor === b?.actor;
}

/**
 * #976: the attack-roll chat message a manual Strike's damage-roll
 * `damageMessage` was rolled from -- the nearest earlier
 * `context.type === "attack-roll"` message from the same speaker token and
 * the same weapon (`flags.pf2e.origin.uuid`), accepted only when its own
 * stored target and outcome also match the damage roll's. Scans back from
 * the damage message's own position (not blindly `.at(-1)`), since other
 * messages (riders, reminders, other combatants' rolls) can land in
 * between. Returns `null` when no such message is found or the nearest one
 * disagrees -- callers treat that as "natural face unknown", which draws
 * no card.
 *
 * Named limit (#3154): a speaker with no token pairs by actor id, with no
 * combatant knowledge, so two tokens of one actor hitting the same target
 * with the same weapon within one window could be paired with each other's
 * attack message.
 */
export function findAttackMessageForDamage(damageMessage) {
  const all = game.messages?.contents ?? [];
  const context = damageMessage?.flags?.pf2e?.context;
  const speaker = damageMessage?.speaker;
  if (!context || !(speaker?.token || speaker?.actor)) return null;
  const originUuid = damageMessage.flags?.pf2e?.origin?.uuid ?? null;
  const ownIndex =
    damageMessage.id != null
      ? all.findIndex((m) => m?.id === damageMessage.id)
      : -1;
  const start = (ownIndex >= 0 ? ownIndex : all.length) - 1;
  for (let i = start; i >= 0; i--) {
    const candidate = all[i];
    const candidateContext = candidate?.flags?.pf2e?.context;
    if (candidateContext?.type !== "attack-roll") continue;
    if (!sameSpeaker(candidate.speaker, speaker)) continue;
    if (
      originUuid &&
      candidate.flags?.pf2e?.origin?.uuid !== originUuid
    )
      continue;
    const targetMatches =
      !context.target?.token ||
      candidateContext.target?.token === context.target.token;
    return targetMatches && candidateContext.outcome === context.outcome
      ? candidate
      : null;
  }
  return null;
}

/** #931: attack-roll message ids whose reaction check is still running, so
 * the paired damage roll waits for it instead of racing it. */
export const attackReactionsInFlight = new Map();

/** #931: whether `combat` belongs to a hosted GM-less run (no human GM --
 * the relay's always-connected Agent account is a GM user, so the user list
 * cannot tell). Unreadable run state reads as "a GM is present". */
export function isGmLessCombat(combat) {
  try {
    return isGmLessRunState(getRunState(combat.scene?.id));
  } catch {
    return false;
  }
}

export const soulI18n = (key, data) => game.i18n.format(key, data);

export const soulEsc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);

export const SOUL_RESULT_KEYS = {
  allowed: "PF2EDC.Dungeon.Combat.SoulConfirmAllowed",
  alwaysAllowed: "PF2EDC.Dungeon.Combat.SoulConfirmAlwaysAllowed",
  declined: "PF2EDC.Dungeon.Combat.SoulConfirmDeclined",
  timedOut: "PF2EDC.Dungeon.Combat.SoulConfirmTimedOut",
  expired: "PF2EDC.Dungeon.Combat.SoulConfirmExpired",
};

/** #1188: the AI-history `confirmation` block for `outcome`. */
export function soulConfirmationRecord(rec, outcome, extra = {}) {
  const answeredBy = outcome === "timedOut" || outcome === "expired" ? null : (game.user?.name ?? game.user?.id ?? null);
  return {
    requested: true,
    answer: outcome === "aborted" ? "declined" : outcome,
    ...(answeredBy ? { answeredBy } : {}),
    ms: Math.max(0, Date.now() - Number(rec.postedAt ?? Date.now())),
    ...extra,
  };
}

/** #931: a dragged/keyboard move's path as one position per square --
 * origin first, then every square entered along each waypoint segment. */
export function expandMovementPath(points, gridSize) {
  const cells = [];
  const push = (gx, gy, w, h) => {
    const last = cells.at(-1);
    if (last && last.gx === gx && last.gy === gy) return;
    cells.push({ gx, gy, w, h });
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const gx = Math.round(p.x / gridSize);
    const gy = Math.round(p.y / gridSize);
    if (i === 0) {
      push(gx, gy, p.width, p.height);
      continue;
    }
    const from = cells.at(-1);
    const n = Math.max(Math.abs(gx - from.gx), Math.abs(gy - from.gy));
    for (let k = 1; k <= n; k++) {
      push(
        from.gx + Math.round(((gx - from.gx) * k) / n),
        from.gy + Math.round(((gy - from.gy) * k) / n),
        p.width,
        p.height,
      );
    }
  }
  return cells.map((c) => ({ x: c.gx * gridSize, y: c.gy * gridSize, width: c.w ?? 1, height: c.h ?? 1 }));
}

/**
 * The real Foundry-computed set of opponents caught by a cone template
 * aimed at each of `rawOpponents` in turn (one placement option per
 * opponent, matching #119's per-opponent burst placements) — confirmed
 * live this is exact containment, not the Chebyshev-square approximation
 * #119 itself uses (see #150, filed to bring #119 in line with this).
 * Creates every candidate template in one batch, computes each one's
 * shape, reads containment, then deletes all of them — the scene must be
 * the currently *viewed* one for `_computeShape()` to populate `.shape`,
 * the same constraint #120's `rollAttack` has for its own reason. Caller
 * is responsible for the scene already being viewed (or accepting that
 * this returns empty placements if it isn't).
 */
/** A token's true geometric center in pixels — `token.x`/`token.y` is
 * always its top-left corner, and `token.width`/`token.height` (in grid
 * squares, not pixels) is 1 for a Medium creature but larger for
 * Large/Huge/Gargantuan ones (confirmed live: an adult dragon's own token
 * is 3×3). Assuming a fixed one-square offset silently miscenters the cone
 * origin — and every candidate aim-direction computed from it — for any
 * non-Medium creature, exactly the size class most breath-weapon-bearing
 * creatures fall into. */
export function tokenCenter(token, gridSize) {
  return {
    x: token.x + ((token.width ?? 1) * gridSize) / 2,
    y: token.y + ((token.height ?? 1) * gridSize) / 2,
  };
}

export const MELEE_MANEUVER_SLUGS = ["trip", "shove", "grapple", "disarm"];

/**
 * #909: whether `actor` can satisfy a melee maneuver's free-hand
 * requirement — either a literal free hand (`handsFree`, confirmed
 * present only on CharacterPF2e actors in the installed system — not
 * NPCs) or a currently-held weapon carrying `slug` as one of its own
 * traits (PF2e's own "or a weapon with the matching trait" exception,
 * e.g. a trip-trait weapon for Trip). An actor with no `handsFree` getter
 * at all (every NPC) defaults to eligible, matching
 * dungeon-strike-riders.mjs's resolveAthleticsRider precedent of gating
 * NPC maneuvers on skill existence alone, never hand state.
 */
export function hasFreeHandOrManeuverWeapon(actor, slug) {
  if (typeof actor?.handsFree === "number" && actor.handsFree > 0) return true;
  const heldWeapons = (actor?.itemTypes?.weapon ?? []).filter(
    (w) => w.system?.equipped?.carryType === "held",
  );
  if (heldWeapons.some((w) => (w.system?.traits?.value ?? []).includes(slug))) return true;
  return actor?.handsFree === undefined;
}

/** #911: the slugs of `actor`'s own feat items (the maneuver-feat table's
 * input). Unreadable item data yields no slugs -- base RAW, never more
 * permissive. */
export function actorFeatSlugs(actor) {
  try {
    return Array.from(actor?.items ?? [])
      .filter((i) => i?.type === "feat" && typeof i.slug === "string")
      .map((i) => i.slug);
  } catch {
    return [];
  }
}

/** #909: PF2e's own "target no more than one size larger than you"
 * prerequisite, shared verbatim by Trip/Shove/Grapple/Disarm (confirmed
 * in each action's own lang/action-en.json text). `capSteps` widens it
 * (#911: Titan Wrestler, 2 or 3). Unreadable size data on either side
 * defaults to allowed rather than blocking the maneuver on a data gap. */
export function sizeOkForManeuver(attackerActor, targetActor, capSteps = 1) {
  const attackerIdx = SIZE_ORDER.indexOf(attackerActor?.system?.traits?.size?.value);
  const targetIdx = SIZE_ORDER.indexOf(targetActor?.system?.traits?.size?.value);
  if (attackerIdx < 0 || targetIdx < 0) return true;
  return targetIdx - attackerIdx <= capSteps;
}

/** #909: Demoralize carries the emotion, fear and mental traits (the
 * installed system's own `demoralize` action definition), so a target
 * immune to any of those (e.g. a mindless undead's mental immunity) can
 * never be affected by it -- excluded from the vocabulary rather than
 * offered as a wasted action. */
export const DEMORALIZE_BLOCKING_IMMUNITIES = new Set(["mental", "emotion", "fear-effects"]);

/** #909: Disarm "knock[s] an item out of a creature's grasp" -- a target
 * holding nothing (e.g. an NPC with only natural attacks) can't be
 * Disarmed. Unreadable item data counts as holding nothing. */
export function holdsAnItem(actor) {
  return Array.from(actor?.items ?? []).some(
    (i) => i?.system?.equipped?.carryType === "held",
  );
}

/** #914: at most this many self-effect entries are sent per turn (spec
 * Decision 5), most tactically relevant first. */
export const SELF_EFFECT_VOCABULARY_CAP = 12;

/** #914/#946: the deterministic checks against a linked effect's OWN rule
 * elements/duration that decide whether this module can apply it to an AI
 * actor unattended. True (unsafe) on any hit: an unresolved ChoiceSet (the
 * system would open a choice dialog), GrantItem (granted items this module
 * doesn't track or clean up), no rules at all (nothing to apply), an
 * hours/days duration (outlives the encounter by design), or a target
 * dependence classifyTargetEffect calls `marked` (needs a chosen creature --
 * the targetedSelfEffect kind, #922/#946) or `unsupported`. #946: a
 * `targetConditional` effect (only `target:` roll-option predicates, which
 * the system tests against each roll's own target -- Point Blank Stance,
 * Spell Parry) is safe; #914's old blanket target: rule wrongly excluded
 * it. The classified live compendium population is
 * tests/fixtures/self-effect-audit-snapshot.json. */
export function isUnsafeSelfEffect(rules, duration, classification = classifyTargetEffect(rules)) {
  if (rules.length === 0) return true;
  if (duration?.unit === "hours" || duration?.unit === "days") return true;
  if (classification === "marked" || classification === "unsupported") return true;
  return rules.some((r) => r?.key === "ChoiceSet" || r?.key === "GrantItem");
}

/** #934: the NPC counterpart of isUnsafeSelfEffect, for monster abilities
 * (npc-self-parse.mjs). Same exclusions, refined both ways:
 *  - a `GrantItem` is allowed in exactly one shape: `inMemoryOnly` and
 *    pointing at a `conditionitems` entry (Thesis Shield's Concealed) -- a
 *    condition that exists only while the effect does, nothing to track.
 *    Every other GrantItem stays excluded for #914's reason.
 *  - a sustained effect (needs a Sustain action every turn) is excluded.
 *  - an `unlimited` duration is excluded unless the ability is a stance: a
 *    monster's unlimited effect ends on a prose condition the effect doesn't
 *    model (Harden Chitin "until they next take a move action", Death Gasp),
 *    whereas a stance lasts until the encounter ends -- which
 *    cleanupAgentSelfEffects enforces.
 *  - #1758: a `reviewed` effect (a table entry whose rules were checked
 *    against its text) may be unlimited (Lantern of Hope, swept at combat
 *    end) and may carry a `target:` predicate (Call to Blood's off-guard
 *    attack bonus is the benefit itself).
 *    #1759: a reviewed single-ally effect may also last hours (Sting of the
 *    Lash, swept at combat end) and carry a ChoiceSet the executor presets
 *    (the Commands). */
export function isUnsafeSelfEffectForNpc(rules, duration, { stance = false, reviewed = false } = {}) {
  if (rules.length === 0) return true;
  if ((duration?.unit === "hours" || duration?.unit === "days") && !reviewed) return true;
  if (duration?.sustained) return true;
  if (duration?.unit === "unlimited" && !stance && !reviewed) return true;
  return rules.some((r) => {
    if (r?.key === "GrantItem") {
      return !(r.inMemoryOnly === true && /^Compendium\.pf2e\.conditionitems\./.test(r.uuid ?? ""));
    }
    if (r?.key === "TokenMark" || (r?.key === "ChoiceSet" && !reviewed)) return true;
    if (reviewed) return false;
    const text = JSON.stringify(r);
    return text.includes("target:") || /@target\b/.test(text);
  });
}

/** #914: PF2e `frequency.per` values (ISO-8601 durations or plain units)
 * as words the reasoning model can read. Unknown values pass through. */
export const FREQUENCY_PER_LABELS = {
  PT1M: "minute",
  PT10M: "10 minutes",
  PT1H: "hour",
  PT24H: "day",
  P1W: "week",
  P1M: "month",
};

/** #910: traits that keep an activatable item out of the turn-time
 * vocabulary (not usable in an encounter turn). */
export const FEAT_EXCLUDED_TRAITS = new Set(["exploration", "downtime"]);

/** #910: the action traits that gate per-turn reuse, carried on vocabulary
 * entries so agent-candidates.mjs can enforce PF2e's one-flourish-per-turn
 * and one-stance-action-per-round rules. */
export const FEAT_TURN_GATING_TRAITS = ["flourish", "stance", "finisher"];

/** #910: an action/free-action item's real cost, or null for anything else
 * (passive, reaction, unreadable). */
export function featActionCost(item) {
  const actionType = item.system?.actionType?.value;
  if (actionType === "free") return 0;
  if (actionType !== "action") return null;
  const cost = item.system?.actions?.value;
  return typeof cost === "number" && cost > 0 ? cost : null;
}

/** #910: a PF2e `ChoiceSet` rule still unresolved on this item (no
 * selection recorded under its flag) -- such an item is excluded; this
 * module never invents a choice for an AI actor's own feat. */
export function hasUnresolvedChoiceSet(item) {
  const rules = item.system?.rules ?? [];
  return rules.some(
    (r) =>
      r?.key === "ChoiceSet" &&
      typeof r.flag === "string" &&
      item.flags?.pf2e?.rulesSelections?.[r.flag] === undefined,
  );
}

/** #910: whether `actor` already has the effect `item` would apply --
 * either an effect created from this very item (PF2e's own self-effect
 * handler writes `system.context.origin.item` = the action's uuid) or the
 * same linked effect from any other source (same slug), so a buff is never
 * re-offered while active (Rage: "you aren't ... raging"). */
export function actorAlreadyHasEffectFrom(actor, item, effectSlug) {
  return (actor.itemTypes?.effect ?? []).some(
    (e) =>
      e.system?.context?.origin?.item === item.uuid ||
      (effectSlug && e.slug === effectSlug),
  );
}

/** #910: the id of an active stance effect on `actor`, or null. An effect
 * is a stance when it carries the stance trait itself (the system copies
 * the action's effect-valid traits onto it) or its origin item does. PF2e
 * RAW: entering a stance ends any stance you're already in. */
export async function findActiveStanceEffectId(actor) {
  for (const effect of actor.itemTypes?.effect ?? []) {
    if ((effect.system?.traits?.value ?? []).includes("stance")) return effect.id;
    const originItemUuid = effect.system?.context?.origin?.item;
    if (!originItemUuid) continue;
    const originItem = await fromUuid(originItemUuid);
    if (originItem?.system?.traits?.value?.includes("stance")) return effect.id;
  }
  return null;
}

/** #3480: whether the creature has condition `slug`; a troop is one creature, so any of its segment actors having it counts (see `troopHasCondition`). */
export function actorHasCondition(actor, slug) {
  return troopHasCondition(actor, slug);
}

/** #3480: the condition's value on the creature (0 absent, 1 for a valueless condition); a troop's value is the maximum across its segments. */
export function actorConditionValue(actor, slug) {
  return troopConditionValue(actor, slug);
}

export const localizeKey = (key) => globalThis.game?.i18n?.localize?.(key) ?? key;

export function actorIsRaging(actor) {
  return (actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-rage");
}

export const weaponIsRanged = (w) => w?.isRanged ?? !!w?.system?.range;

/** #934: an actor's held items (weapons, shields) -- PF2e's own
 * `system.equipped.carryType`. */
export function heldItemsOf(actor) {
  return Array.from(actor?.items ?? []).filter((i) => i?.system?.equipped?.carryType === "held");
}

/** #1686: whether a requirement reads the opponents' distances (enemyWithin, and hpBelow with enemyAdjacent). */
export const requirementNeedsOpponents = (r) => r.type === "enemyWithin" || (r.type === "hpBelow" && !!r.enemyAdjacent);

export function itemNameIncludes(item, name) {
  return String(item?.name ?? "").toLowerCase().includes(name);
}

/** #1688: the creature log an evaluator context names: `ctx.events`, else the combatant's own in the combat flag. */
export const eventsOfCtx = (ctx) => ctx.events ?? getCreatureLog(ctx.combat, ctx.combatantId);

/** #1700: `{ rank, cantrip }` of the spell a cast candidate names, or null when it cannot be read. */
export function castSpellOf(actor, candidate) {
  if (!String(candidate?.type ?? "").startsWith("cast")) return null;
  const entry = actor?.spellcasting?.get?.(candidate.entryId) ?? actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
  const spell = entry?.spells?.get?.(candidate.spellId) ?? entry?.spells?.contents?.find((sp) => sp.id === candidate.spellId);
  if (!spell) return null;
  const rank = spell.rank ?? spell.system?.level?.value;
  const cantrip = spell.isCantrip === true || (spell.system?.traits?.value ?? []).includes("cantrip");
  return Number.isFinite(rank) ? { rank, cantrip } : null;
}

/** #1688: the feet an npcMove walked: the squares of `steps` reached (a disrupted move stops at `here`). */
export function walkedFeet(steps, { disrupted = false, here = null, gridDistanceFt = 5 } = {}) {
  let walked = steps ?? [];
  if (disrupted) {
    const idx = walked.findIndex((c) => here && c.gx === here.gx && c.gy === here.gy);
    walked = idx >= 0 ? walked.slice(0, idx + 1) : [];
  }
  return walked.length * gridDistanceFt;
}

/** #934: the condition slugs an effect's own `GrantItem` rules grant. */
export async function grantedConditionSlugs(rules) {
  const slugs = new Set();
  for (const rule of rules) {
    if (rule?.key !== "GrantItem" || !/^Compendium\.pf2e\.conditionitems\./.test(rule.uuid ?? "")) continue;
    const condition = await fromUuid(rule.uuid);
    if (condition?.slug) slugs.add(condition.slug);
  }
  return slugs;
}

export const ALLY_BUFF_FAMILIES = new Set(["allyEffectArea", "allyEffectSingle"]);

/** #1758: an actor's trait slugs, or null when its traits cannot be read at all. */
export function actorTraitSet(actor) {
  const system = actor?.system?.traits?.value;
  const own = Array.from(actor?.traits ?? []);
  if (!Array.isArray(system) && !own.length) return null;
  return new Set([...(Array.isArray(system) ? system : []), ...own]);
}

export const ALLY_HEAL_CAP = 3;

/** #1759: the feet a Strike of `actor` reaches: the longest `reach-N`, `range-N` or `range-increment-N` trait on its
 * melee items, at least 5 ft; 0 for a creature with no Strike at all. */
export function strikeReachFeet(actor) {
  const strikes = actor?.itemTypes?.melee ?? [];
  if (!strikes.length) return 0;
  let feet = 5;
  for (const strike of strikes) {
    for (const trait of strike?.system?.traits?.value ?? []) {
      const m = /^(?:reach|range|range-increment)-(\d+)$/.exec(trait);
      if (m) feet = Math.max(feet, Number(m[1]));
    }
  }
  return feet;
}

/** #1056: the creature's melee reach in feet: the longest `reach-N` trait on
 * its melee Strikes, never less than 5 ft. */
export function npcMeleeReachFeet(actor) {
  let feet = 5;
  for (const melee of actor?.itemTypes?.melee ?? []) {
    for (const trait of melee?.system?.traits?.value ?? []) {
      const m = /^reach-(\d+)$/.exec(trait);
      if (m) feet = Math.max(feet, Number(m[1]));
    }
  }
  return feet;
}

export const HEAR_COMMAND_FAMILIES = new Set(["hearCommandQuickened", "telepathicStride"]);

export const CHECK_HEAL_CAP = 3;

/** #1057: where an aura is centered -- the bearer's token, or (#1078) the
 * point its halo was tossed to while a Direct Halo marker is out. The point
 * has the token-like shape `{x, y, width: 1, height: 1}`. */
export function auraCenterOf(combatant) {
  const scene = combatant.combat?.scene ?? combatant.parent?.scene ?? combatant.token?.parent ?? null;
  return auraCenterPoint(combatant.actor, scene) ?? combatant.token;
}

/** #1057: orders area-heal entries: heal entries with a positive net score
 * first (highest score, then fewer enemies healed, then effect name), then
 * the non-heal effects. A non-positive heal is dropped. */
export function rankAreaHealEntries(entries) {
  const byName = (a, b) => String(a.effect).localeCompare(String(b.effect));
  const heals = entries
    .filter((e) => e.kind === "heal" && e.score > 0)
    .sort((a, b) => b.score - a.score || (a.enemiesHealed ?? 0) - (b.enemiesHealed ?? 0) || byName(a, b));
  const others = entries.filter((e) => e.kind !== "heal").sort(byName);
  return [...heals, ...others];
}

export const hpMissing = (c) => {
  const hp = c.actor?.system?.attributes?.hp;
  return hp && typeof hp.max === "number" && typeof hp.value === "number" ? Math.max(0, hp.max - hp.value) : 0;
};

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** #2088: whether the slain creature behind `corpse` was a foe of `combatant` (its combatant in this combat, hostile
 * by forces when set, else by token disposition). A corpse with no combatant in the combat is not a known foe. */
export function isFoeCorpse(combat, combatant, corpse) {
  const dead = combat.combatants.find((c) => c.id !== combatant.id && (c.token?.id ?? c.tokenId) === corpse.tokenId);
  if (!dead?.token) return false;
  return readForces(combat) ? areHostile(combat, combatant, dead) : !sameSideAs(combat, combatant, dead); // #3289
}

/** #1064: how many dying targets one Drain Soul / Trap Soul offers. */
export const DYING_TARGET_CAP = 3;

export const actorLevelOf = (actor) => Number(actor?.system?.details?.level?.value ?? actor?.level ?? 0) || 0;

export const conditionValue = (actor, slug) => Number(actor?.getCondition?.(slug)?.value ?? 0) || 0; // one actor, valued conditions (dying, doomed); #3480: actorConditionValue is the troop-aware read

export const EIGHT_DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

export const PUPPETEER_CAP = 3;

/** #1063: a token-like rectangle for `token` placed at pixel (x, y). */
export const placedAt = (token, x, y) => ({ x, y, width: token.width ?? 1, height: token.height ?? 1 });

export function isUndeadActor(actor) {
  if (!actor) return false;
  if (actor.traits?.has?.("undead")) return true;
  return (actor.system?.traits?.value ?? []).includes("undead");
}

/** #1063: the AC a Strike against a corpse must beat -- the corpse actor's own
 * AC while its token still has an actor, else the GM Core standard AC for the
 * level recorded at death. */
export function corpseArmorClass(token, record) {
  const ac = token?.actor?.armorClass?.value;
  return Number.isFinite(ac) ? ac : standardArmorClass(record?.level);
}

export const INFUSED_FLAG = "infusedCorpse";

export const INFUSED_BY_FLAG = "infusedBy";

export function indefiniteArticle(name) {
  return /^[aeiou]/i.test(name) ? "an" : "a";
}

export function summonSlug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/** #1069: the `resolveSummonChoice` input for a derivedMount's stock steed. */
export function mountBaseChoice(descriptor) {
  const { pack, name } = descriptor.params.base;
  return { name, uuid: `Compendium.${pack}.Actor.${name}` };
}

/** #922: at most this many targeted self-effect entries (one per legal
 * target) are sent per turn, in opponent order -- the same order the Strike
 * candidates use. */
export const TARGETED_SELF_EFFECT_VOCABULARY_CAP = 12;

/** #922: whether `actor` has a ready Strike Devise a Stratagem's attack
 * stratagem can apply to -- the effect's own SubstituteRoll predicate: an
 * agile or finesse weapon, or a ranged one that isn't thrown. Without one
 * the stored d20 can never replace a Strike roll. */
/** #990: whether `actor` has the feat `slug`. */
export function actorHasFeatSlug(actor, slug) {
  return (actor?.itemTypes?.feat ?? []).some((f) => f?.slug === slug);
}

/** #1077: whether the actor's form forbids the Strike named `slug`. */
export function formBlocksStrikeSlug(actor, slug) {
  const action = (actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === slug);
  return !!action && formRestrictsStrike(actor, action);
}

/** #1051: a Strike the owner can actually make. PF2e leaves `ready` true for
 * a weapon that is broken or destroyed (it only checks equipped/hands), so
 * the module excludes them from every Strike candidate/vocabulary it builds. */
export function strikeUsable(action) {
  return (
    action?.type === "strike" &&
    action.ready !== false &&
    action.item?.isBroken !== true &&
    action.item?.isDestroyed !== true &&
    // #1156: the ostovite's bone spike needs its chariot.
    strikeAvailable(action, chariotFlagState(action.item?.actor)) &&
    // #1249: Vool's broken wooden stake pick is useless until he repairs it.
    !isPickBrokenItem(action.item) &&
    // #1747: a melee attack Recalibrate permanently deactivated.
    !isDeactivatedItem(action.item) &&
    // #1077: a form that can't attack (Crystalline Dust Form) removes the Strike.
    !formRestrictsStrike(action.item?.actor, action) &&
    // #1390: PF2e leaves `ready` true for an unloaded firearm or crossbow, and its roll then
    // warns "no ammo" and returns null. Read live each call: the round a Strike spends makes
    // the next one unusable. Melee weapons and weapons with no ammo model are unaffected.
    !(isLoadable(action.item) && !ammoLoaded(action.item)) &&
    // #1876: a misfire jams the firearm until an Interact clears it.
    !isJammed(action.item) &&
    // #2341: a firearm with no hit points broken by a Scatter Blast explosion.
    !isFlaggedBroken(action.item)
  );
}

/**
 * #1390: spends one round from a loaded firearm or crossbow through the
 * system's own `consumeAmmo`, for a shot that is not a Strike roll (the
 * system's Strike roll already spends its round after the attack, so the Strike
 * path never calls this). Never throws; true when a round was spent.
 */
export async function spendFirearmRound(weapon) {
  try {
    if (!isLoadable(weapon) || !ammoLoaded(weapon) || typeof weapon.consumeAmmo !== "function") return false;
    await weapon.consumeAmmo();
    return true;
  } catch (err) {
    console.warn("#1390: could not spend a firearm round:", err?.message ?? err);
    return false;
  }
}

/** #947: at most this many targeted-action entries per turn. */
export const TARGETED_ACTION_VOCABULARY_CAP = 12;

/** #947: the system's own finisher toggle on a finisher feat -- a
 * toggleable `RollOption` for `finisher` with the feat's suboption
 * (Unbalancing Finisher: `finisher:unbalancing`), which switches Precise
 * Strike's finisher dice and the feat's own Note on for the Strike. Null
 * when the item has none (its finisher damage couldn't be rolled). */
export function finisherRollOption(item) {
  const rule = (item?.system?.rules ?? []).find(
    (r) => r?.key === "RollOption" && r.option === "finisher" && r.toggleable && Array.isArray(r.suboptions),
  );
  const suboption = rule?.suboptions?.[0]?.value;
  return typeof suboption === "string" && suboption ? { suboption } : null;
}

/** #947: the turn-level gates a parsed targeted feat must pass before any
 * target is considered: cost, frequency, the action traits' own rules
 * (rage: only while raging, and a raging actor can't use a concentrate
 * action without the rage trait; finisher: only with panache, never after a
 * finisher this turn, and only with the system's finisher toggle to roll it;
 * press: only while a multiple attack penalty applies), and a `targetEffect`
 * needs an active token for its TokenMark. Flourish/stance are
 * buildFeatVocabulary's own gates. */
/** #1120: whether a descriptor's kinetic `requires` hold for `actor` now
 * (`assumeAura`: as if the aura were up). Closed-world -- never throws. */
export function kineticImpulseRequirementsHold(actor, descriptor, { assumeAura = false, round } = {}) {
  try {
    let state = kineticState(actor, { round });
    if (assumeAura) state = { ...state, auraActive: true };
    return kineticRequiresHold(descriptor.requires, { state, actionCost: descriptor.cost, impulseElement: impulseElementOf(descriptor.traits) });
  } catch {
    return false;
  }
}

/** #1120: the `kinetic` / `spellshape` AI-history fields for an action just taken
 * (`{}` for an ordinary action, so those records are unchanged). Never throws. */
export function historyStateFields(candidate, executionResult, combatant, round) {
  try {
    const out = {};
    const kinetic = kineticHistory(candidate, executionResult, kineticState(combatant.actor, { round }));
    if (kinetic) out.kinetic = kinetic;
    const spellshape = spellshapeHistory(candidate);
    if (spellshape) out.spellshape = spellshape;
    return out;
  } catch {
    return {};
  }
}

/** #1120: the executor options for a cast candidate carrying a spellshape, or null
 * (an un-shaped cast, or a modification with no executor -- the latter never reaches
 * here because applyPendingSpellshape filters it). */
export function spellshapeCastOptions(candidate) {
  return candidate.spellshape ? applyModificationToCast({ candidate, modification: candidate.spellshape.modification }) : null;
}

/** #1389: Spellstrike is a two-action activity whatever the spell's own cost
 * (1 or 2 actions); this many entries per base action are offered at most. */
export const SPELLSTRIKE_ACTIONS = 2;

export const SPELLSTRIKE_VOCABULARY_CAP = 8;

/** #2241: the most foes one Whirlwind Spell entry carries. */
export const WHIRLWIND_TARGET_CAP = 8;

/** #2246: the most weapon-to-foe assignments offered per spell for Split Spellstrike. */
export const SPLIT_ASSIGNMENT_CAP = 4;

export const CASCADING_RAY_RANGE_FEET = 120;

/** #1389: the spells `actor` may channel into a Spellstrike now, highest rank
 * first: eligible (spellstrike.mjs), uses and a slot of that rank left, and a
 * focus point for a focus spell. */
export function spellstrikeSpellChoices(actor) {
  const focusPoints = actor?.system?.resources?.focus?.value ?? 0;
  const choices = [];
  for (const entry of actor?.spellcasting?.contents ?? []) {
    for (const spell of entry.spells?.contents ?? []) {
      if (!spellstrikeEligibleSpell(spell)) continue;
      if (!hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) continue;
      if ((spell.system?.traits?.value ?? []).includes("focus") && !(focusPoints > 0)) continue;
      choices.push({ spell, entry, rank: spellstrikeSpellRank(spell) });
    }
  }
  return choices.sort((a, b) => b.rank - a.rank || String(a.spell.slug).localeCompare(String(b.spell.slug)));
}

/** #1873: how many casts of `spell` the entry still has at its rank, for the
 * Double Spellstrike pair builder: unexpended prepared instances of that spell, a
 * spontaneous slot count, else 1 (the single-cast check spellstrikeSpellChoices
 * already made), capped by a per-spell `uses` count. */
export function spellCastsLeft(spell, entry) {
  const type = entry?.system?.prepared?.value;
  const rank = spellstrikeSpellRank(spell);
  const slot = entry?.system?.slots?.[`slot${rank}`];
  let n = 1;
  if (slot && type === "spontaneous") n = Number(slot.value ?? 0);
  else if (slot && type === "prepared") {
    const mine = (slot.prepared ?? []).filter((p) => p.id === spell.id);
    if (mine.length) n = mine.filter((p) => !p.expended).length;
  }
  const uses = spell.system?.location?.uses?.value;
  return Number.isFinite(uses) ? Math.min(n, uses) : n;
}

/** #1873: a spontaneous entry's slot count at `rank`, shared by all its spells; null for any other entry. */
export function spontaneousSlotPool(entry, rank) {
  if (entry?.system?.prepared?.value !== "spontaneous") return null;
  const slot = entry.system?.slots?.[`slot${rank}`];
  return slot ? Number(slot.value ?? 0) : null;
}

/**
 * #1390: the Reload candidates for buildFeatVocabulary's `reloadEntries`: one
 * per held, loadable firearm or crossbow with an empty chamber that the actor
 * can afford (the weapon's own `system.reload.value` in actions, 3 for a
 * repeating magazine) and has ammunition for. A capacity weapon is offered
 * until every chamber is full, one chamber per Reload (an Interact). Each entry
 * has a slug unique per weapon (`reload:<weapon slug>`, `:<id>` appended on a
 * clash), `baseSlug` "reload", `weaponId` (= `itemId`), `cost`, `summary`.
 */
export function computeReloadVocabularyEntries(actor, actionsRemaining) {
  try {
    if (actor?.type === "npc") return npcReloadEntries(actor, actionsRemaining); // #2744: a pack NPC's pistol, reloaded from its ammo stack
    if (actor?.type !== "character") return [];
    const used = new Set();
    const entries = [];
    for (const weapon of wieldedWeapons(actor)) {
      // #1876: a jammed firearm is offered the one-action Interact that clears the jam, and nothing else.
      if (isJammed(weapon) && isLoadable(weapon) && weapon.isBroken !== true) {
        if (actionsRemaining >= 1) {
          const jamBase = `clear-jam:${weapon.slug ?? weapon.system?.slug ?? weapon.id}`;
          const jamSlug = used.has(jamBase) ? `${jamBase}:${weapon.id}` : jamBase;
          used.add(jamSlug);
          entries.push({
            kind: "reload", itemId: weapon.id, weaponId: weapon.id, slug: jamSlug, baseSlug: "clear-jam", clearJam: true,
            name: `Clear the jam in ${weapon.name}`, cost: 1, targetId: null,
            summary: `Clear the jam (1 action, Interact): your ${weapon.name} misfired; it cannot be reloaded or fired until the jam is cleared`,
          });
        }
        continue;
      }
      if (!hasEmptyChamber(weapon) || weapon.isBroken === true) continue;
      const cost = reloadCost(weapon);
      if (cost === null || cost < 1 || cost > actionsRemaining) continue;
      if (!findReloadAmmo(actor, weapon)) continue;
      const base = `reload:${weapon.slug ?? weapon.system?.slug ?? weapon.id}`;
      const slug = used.has(base) ? `${base}:${weapon.id}` : base;
      used.add(slug);
      entries.push({
        kind: "reload", itemId: weapon.id, weaponId: weapon.id, slug, baseSlug: "reload",
        name: `Reload ${weapon.name}`, cost, targetId: null,
        summary: `Reload (${cost} ${cost === 1 ? "action" : "actions"}, manipulate): load a round into your ${weapon.name} so it can be fired`,
      });
    }
    return entries;
  } catch (err) {
    console.warn("#1390: could not build the Reload vocabulary:", err?.message ?? err);
    return [];
  }
}

export const GUNSLINGER_VOCABULARY_CAP = 12;

/** #1879: whether Headshot can be aimed at `foe` with the weapon whose Strike is `weaponKey` now: damaged with it in
 * the last minute (the Gunslinger's `headshotMemory`), not headless, and no live 1-day immunity. `target` is
 * `{ id, actor, token }`, whose token UUID keys the immunity record (#1817's source key, here keyed by the target). */
export function headshotTargetOk(actor, foe, target, weaponKey, memory, worldNow) {
  if (isHeadless(foe.actor)) return false;
  if (!damagedWithinMinute(memory, { targetId: foe.id, weaponKey, worldTime: worldNow })) return false;
  return !(readActorImmunity(actor, immunitySourceKey(target.actor, target.token), "headshot") > worldNow);
}

/** #1879: the Headshot feat on `actor` (a feat item). */
export const hasHeadshotFeat = (actor) => Array.from(actor?.itemTypes?.feat ?? []).some((i) => i?.slug === "headshot");

/** #1876: Final Shot ("an unloaded firearm") and Scatter Blast ("a loaded firearm that has the scatter trait") state
 * Requirements the closed predicate set does not read. The parsed predicate is `{ type: "wielding", name }` with
 * exactly these names; the vocabulary builder and the executor check the weapon's real state themselves
 * (`loadedRounds`, `scatterFeet`), so the generic check passes them through and nothing else. */
export const GUNSLINGER_OWN_REQUIREMENT = { finalShot: "unloaded firearm", scatterBlast: "loaded firearm that has the scatter trait", pistolTwirl: "loaded one-handed ranged weapon", twinShotKnockdown: "loaded crossbow or loaded firearm in each hand" }; // #1877, #1879

/** #1877: Pistol Twirl's prerequisite, "trained in Deception". */
export const trainedInDeception = (actor) => Number(actor?.skills?.deception?.rank) >= 1;

/** #1877: Pistol Twirl's Requirements -- "a loaded one-handed ranged weapon": ranged (it has a first range increment;
 * a thrown weapon reads as unloaded and is not offered), loaded and held in one hand. */
export const pistolTwirlWeapon = (weapon) => rangeIncrementFeet(weapon) !== null && ammoLoaded(weapon) && handsOf(weapon) === 1;

/** #1876: `weapon`'s Strike action as the actor lists it, whether or not it is loaded yet (Risky Reload and Final
 * Shot reload first); null when it is broken, jammed or not ready. */
export function misfireStrikeFor(actor, weapon) {
  return (actor.system?.actions ?? []).find((a) => a?.type === "strike" && a.ready !== false && a.item?.id === weapon.id && firearmFunctional(a.item)) ?? null;
}

/** #1390: whether `weapon` can be reloaded by ONE Interact now: an empty chamber, ammunition on hand and a reload
 * of exactly 1 action (a slower weapon needs more Interacts than Reloading Strike or Running Reload give). */
export function reloadsWithOneInteract(actor, weapon) {
  // #1876: a jammed or broken firearm cannot be reloaded.
  return firearmFunctional(weapon) && hasEmptyChamber(weapon) && reloadCost(weapon) === 1 && !!findReloadAmmo(actor, weapon);
}

/** #1117: "2 Mythic Points: <summary>; +1 extra weapon damage die" -- the
 * deterministic summary of a point-spending feat at spend level `k`. */
export function mythicSpendSummary(descriptor, targetName, k) {
  const extra = k - descriptor.mythic.mythicCost;
  const points = `${k} Mythic Point${k === 1 ? "" : "s"}`;
  const rider = extra > 0 ? `; +${extra} extra weapon damage ${extra === 1 ? "die" : "dice"}` : "";
  return `${points}: ${summarizeTargetedFeat(descriptor, targetName)}${rider}`;
}

/** #1118: the Strike a sequence's `strike` step makes, as the strikePlus-shaped
 * descriptor targetedStrikeActionAllowed/executeTargetedStrikeFeat read: its
 * `weaponRequirement` (melee / a damage type) and its `onHit` conditions. */
export function sequenceStrikeDescriptor(step) {
  const wr = step.weaponRequirement ?? {};
  const onHit = { conditions: step.onHit ?? [] };
  return {
    shape: "strikePlus",
    traits: [],
    requirements: { weapon: wr.damageType ? { melee: true, damageType: wr.damageType } : null },
    params: { melee: wr.melee === true || !!wr.damageType, degrees: { success: onHit, criticalSuccess: onHit } },
  };
}

/** #910: whether a strike action is a melee one -- the same "finite
 * positive range increment means ranged" rule actionReachSquares uses
 * (number on PC weapons, `{increment}` on NPC items). */
export function isMeleeStrikeAction(action) {
  const range = action?.item?.system?.range;
  const increment = typeof range === "number" ? range : range?.increment;
  if (Number.isFinite(increment) && increment > 0) return false;
  return !(action?.item?.system?.traits?.value ?? []).some((t) =>
    String(t).startsWith("range-increment"),
  );
}

/** #910: Lunge's "You are wielding a melee weapon" -- a real weapon item,
 * not an unarmed attack. */
export function isMeleeWeaponStrike(action) {
  return action.item?.type === "weapon" && action.item?.system?.category !== "unarmed";
}

export const COMPOSITE_FEAT_SLUGS = new Set(["sudden-charge", "lunge", "twin-feint"]);

export const MELEE_REACH_SQUARES = 1;

/** Grid-square {gx, gy} for a token's position. Tokens here are always
 * exactly grid-aligned (one square), same "pixel / gridSize, no center
 * offset" convention chebyshevSquares already uses. */
export function tokenCell(token, gridSize) {
  return {
    gx: Math.round(token.x / gridSize),
    gy: Math.round(token.y / gridSize),
  };
}

/** {gx0, gy0, gx1, gy1} bounding every grid square the scene actually
 * covers, so findPath's search space stays finite even on this generator's
 * deliberately over-provisioned canvas (ITEM-20). Null (unbounded search) if
 * the scene has no usable dimensions yet. */
export function sceneBounds(combat, gridSize) {
  const width = combat.scene?.width;
  const height = combat.scene?.height;
  if (!width || !height) return null;
  return {
    gx0: 0,
    gy0: 0,
    gx1: Math.ceil(width / gridSize) - 1,
    gy1: Math.ceil(height / gridSize) - 1,
  };
}

// wallBlocksMovement (shared, pathfinding.mjs, #884): a wall blocks movement
// if its own `move` sense says so, unless it's a door currently standing
// open — this generator's doors transition CLOSED/LOCKED -> OPEN when a
// player opens one (handleDungeonDoorOpened, dungeon-scene.mjs), so a party
// that's already opened a door shouldn't find it treated as a wall.

/** The isBlocked(a, b) predicate for this combat's real scene walls alone
 * (no combatant-occupancy blocking) — the shared wall-lookup both
 * `movementBlockedEdges` (movement, below) and `hasLineOfSight` (#91,
 * ranged/spell target eligibility) build on, so a wall/door blocks both the
 * same way from one single source of wall data. */
export function sceneWallBlockedEdges(combat) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const walls = (combat.scene?.walls?.contents ?? [])
    .filter(wallBlocksMovement)
    .map((w) => ({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] }));
  return blockedEdgesFromWalls(walls, gridSize);
}

/** Whether the mover's own `moverFootprint.gw × moverFootprint.gh` block,
 * anchored top-left at `cell`, overlaps any footprint in `footprints` — the
 * shared occupancy check `movementBlockedEdges` and `walkPath` both need.
 * `moverFootprint` defaults to a single square (#140: every pre-existing
 * caller that doesn't pass one keeps today's exact 1x1 behavior). */
export function cellOccupied(cell, footprints, moverFootprint = { gw: 1, gh: 1 }) {
  return footprints.some((f) =>
    overlaps(
      { gx: cell.gx, gy: cell.gy, gw: moverFootprint.gw, gh: moverFootprint.gh },
      f,
    ),
  );
}

/**
 * A real, wall-aware path from `start` toward `targetCell` (#100) — straight
 * to it for an approach, or toward a point projected directly away from it
 * for a retreat, trying progressively shorter retreat distances if the
 * farthest one isn't reachable (a wall directly behind the retreater
 * shouldn't cancel the retreat outright, just shorten it). `speedSquares`
 * bounds how far a retreat goal is projected; how much of the returned path
 * is actually walked is still the caller's own speed clamp. Returns `null`
 * if no path exists at all. `reposition` (#103, hazard avoidance) shares
 * this exact "project directly away" branch with `retreat` — mechanically
 * identical (move away from a point), just away from a hazard's own
 * position instead of an opponent's, kept as its own `posture` value
 * upstream in `buildMovementCandidates`'s candidate data purely for a
 * distinct summary/intent, not a different movement algorithm.
 */
export function posturePath(
  start,
  targetCell,
  posture,
  speedSquares,
  isBlocked,
  bounds,
  moverFootprint = { gw: 1, gh: 1 },
  cellCost = undefined,
) {
  if (posture !== "retreat" && posture !== "reposition")
    return findPath(start, targetCell, isBlocked, bounds, 20000, moverFootprint, cellCost);

  const dx = Math.sign(start.gx - targetCell.gx) || 1;
  const dy = Math.sign(start.gy - targetCell.gy) || 1;
  for (let dist = Math.max(1, speedSquares); dist >= 1; dist -= 1) {
    let gx = start.gx + dx * dist;
    let gy = start.gy + dy * dist;
    if (bounds) {
      gx = Math.min(Math.max(gx, bounds.gx0), bounds.gx1);
      gy = Math.min(Math.max(gy, bounds.gy0), bounds.gy1);
    }
    const path = findPath(
      start,
      { gx, gy },
      isBlocked,
      bounds,
      20000,
      moverFootprint,
      cellCost,
    );
    if (path && path.length > 1) return path;
  }
  return null;
}

/** #551 diagnostic: an agent Strike was about to roll but the target is
 * beyond the action's reach. Warns and whispers the GM once; never throws. */
export async function reportStrikeOutOfReach({
  combat,
  combatant,
  target,
  candidate,
  distance,
  reach,
}) {
  try {
    const tok = (c) => ({
      id: c.id,
      name: c.name ?? c.token?.name ?? null,
      x: c.token?.x,
      y: c.token?.y,
      width: c.token?.width,
      height: c.token?.height,
    });
    const payload = {
      attacker: tok(combatant),
      target: tok(target),
      candidateId: candidate.id,
      actionSlug: candidate.actionSlug,
      distance,
      reach,
      round: combat.round ?? null,
      turn: combat.turn ?? null,
    };
    console.warn(
      "pf2e-dungeon-crawl | strike skipped: target out of reach",
      payload,
    );
    const esc = (t) =>
      String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    await ChatMessage.create({
      content:
        `<p>Diagnostic #551: ${esc(payload.attacker.name ?? payload.attacker.id)} ` +
        `tried ${esc(candidate.actionSlug)} vs ` +
        `${esc(payload.target.name ?? payload.target.id)} but the target is ` +
        `${distance} squares away (reach ${reach}) — strike skipped</p>` +
        `<details><summary>Payload</summary><pre>${esc(
          JSON.stringify(payload, null, 2),
        )}</pre></details>`,
      whisper: gmIds,
    });
  } catch (err) {
    console.debug("pf2e-dungeon-crawl | reportStrikeOutOfReach failed", err);
  }
}

/** Raw {x, y} of `token` for the #554 pre-snap capture; never throws. */
export function rawPosition(token) {
  return { x: token?.x, y: token?.y };
}

/** #973: total movement cost of `path` (every cell after the first); one
 * unit per step when there is no cost function. */
export function pathCost(path, cellCost) {
  if (!cellCost) return path.length - 1;
  let total = 0;
  for (let i = 1; i < path.length; i += 1) total += stepCostOf(cellCost, path[i]);
  return total;
}

/** Off-Guard conditions this module applied for Balance, per actor. */
export const balanceOffGuard = new WeakSet();

/** #931: tells the table a reaction disrupted `mover`'s move action. */
export async function postMoveDisruptedNote(mover, disruptor) {
  if (!disruptor) return;
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.ReactionDisruptedMove", {
      name: esc(disruptor.reactor.name),
      reaction: esc(disruptor.def.label),
      target: esc(mover.name),
    }),
  });
}

/** #1631: findPath's own step rule for a forced move's straight line -- every
 * cell of the mover's footprint is wall-checked, and a diagonal step is also
 * blocked by either orthogonal edge on both sides of the shared corner (no
 * corner-cutting past a wall), so a push walled in on all sides stays put. */
export function forcedStepBlocked(isBlocked, fp) {
  const gw = fp?.gw ?? 1;
  const gh = fp?.gh ?? 1;
  const crossed = (cur, dx, dy) => {
    for (let fx = 0; fx < gw; fx += 1)
      for (let fy = 0; fy < gh; fy += 1)
        if (isBlocked({ gx: cur.gx + fx, gy: cur.gy + fy }, { gx: cur.gx + fx + dx, gy: cur.gy + fy + dy })) return true;
    return false;
  };
  return (a, b) => {
    const dx = b.gx - a.gx;
    const dy = b.gy - a.gy;
    if (dx && dy) {
      const flankA = { gx: a.gx + dx, gy: a.gy };
      const flankB = { gx: a.gx, gy: a.gy + dy };
      if (crossed(a, dx, 0) || crossed(a, 0, dy) || crossed(flankA, 0, dy) || crossed(flankB, dx, 0)) return true;
    }
    return crossed(a, dx, dy);
  };
}

/** `${combatId}:${combatantId}` -> Set of rounds a death reaction already
 * ran for that combatant (mirrors the `deathReactionHandled` combat flag;
 * the in-memory copy is what makes two concurrent paths -- the damage seam
 * and the `updateActor` fallback -- agree synchronously). */
export const deathReactionsHandled = new Map();

/** `${combatId}:${combatantId}` -> promise of a death reaction in flight, so
 * a second defeat path waits instead of defeating the creature mid-reaction. */
export const deathReactionsInFlight = new Map();

/** The (round, turn) at which the reactor's next turn begins. */
export function nextTurnStartOf(combat, combatantId) {
  const turns = Array.from(combat.turns ?? combat.combatants ?? []);
  const index = turns.findIndex((c) => c.id === combatantId);
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (index < 0) return { round: round + 1, turn: 0 };
  return index > turn ? { round, turn: index } : { round: round + 1, turn: index };
}

/** `${combatId}:${subjectId}:${round}:${trigger}` already resolved, so the
 * damage seam and any second defeat path never run the same event twice. */
export const otherDeathHandled = new Set();

/** #4514: read-only: whether `key` (`combatId:subjectId:round:trigger`) was already resolved. */
export const isOtherDeathHandled = (key) => otherDeathHandled.has(key);

/** Whether `a` and `b` are on the same side (forces when the combat has
 * them, token disposition otherwise) -- combatantAllies' own rule, minus its
 * defeated filter (a dead subject is still the reactor's ally). */
export function sameSideAs(combat, a, b) {
  [a, b] = [sideCombatant(combat, a), sideCombatant(combat, b)]; // #2965: a controlled creature is on its controller's side
  if (readForces(combat)) return forceIdOf(a) === forceIdOf(b);
  return a.token?.disposition === b.token?.disposition;
}

/** The reactor's own Heal spell with a slot/use left, plus the 2-action
 * tier's bonus ("increase the hit points restored by 8"), or null. */
export function findPreparedHeal(actor) {
  for (const entry of actor?.spellcasting?.contents ?? []) {
    for (const spell of entry.spells?.contents ?? []) {
      if (spell.slug !== "heal" || !hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) continue;
      const tiers = parseActionGlyphTiers(spell.system?.description?.value ?? "");
      return { spellId: spell.id, entryId: entry.id, bonus: tiers[2]?.bonus ?? 0 };
    }
  }
  return null;
}

/** Terrain kinds that make a Scuttle Away destination a hazard to avoid. */
export const SCUTTLE_HAZARD_KINDS = new Set(["uneven", "lava", "chasm", "water"]);

/** Conditions that stop a creature moving at all, so it cannot Leap. */
export const LEAP_BLOCKING_CONDITIONS = ["immobilized", "grabbed", "restrained"];

export async function announceScuttle(reactor, outcome) {
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  const key = outcome === "moved" ? "PF2EDC.Ostovite.Scuttles" : "PF2EDC.Ostovite.ScuttleBlocked";
  await ChatMessage.create({ content: `<p>${game.i18n.format(key, { name: esc(reactor.name) })}</p>` });
}

/** #1699: notes `attacker` as the source of the damage about to land on `target`. */
export const beginDamageBy = (attacker, target, roll, kind, extra = {}) =>
  beginOwnDamage(attacker, target, { damageTypes: damageTypesOfRoll(roll), kind, ...extra });

export const SAVE_SLUGS = ["fortitude", "reflex", "will"];

export const SAVE_OUTCOME_LABELS = {
  criticalSuccess: "a critical success",
  success: "a success",
  failure: "a failure",
  criticalFailure: "a critical failure",
};

/** Save messages / condition items the system-owned handlers already ran. */
export const handledSaveMessages = new Set();

/** The PF2e system's own "Effect: Cover" item (#1441): pack
 * pf2e.other-effects, id I9lfZUiCwMiGogVi (also the Take Cover action's
 * selfEffect). Its rules[0] is a ChoiceSet `{flag: "cover"}` whose choices are
 * `{bonus, level}` objects; a rule source already carrying `selection` equal
 * to one of them skips the prompt, and the system writes
 * `flags.pf2e.rulesSelections.cover = {bonus, level}` on the created item. */
export const COVER_EFFECT_UUID = "Compendium.pf2e.other-effects.Item.I9lfZUiCwMiGogVi";

export const COVER_EFFECT_SLUG = "effect-cover";

/** Every grid cell a token occupies (#1869): its `width x height` footprint
 * as `{gx, gy}` cells, so cover counts the creature's whole space. */
export function footprintCells(token, gridSize) {
  const f = footprint(token, gridSize);
  const cells = [];
  for (let dy = 0; dy < f.gh; dy += 1) for (let dx = 0; dx < f.gw; dx += 1) cells.push({ gx: f.gx + dx, gy: f.gy + dy });
  return cells;
}

export const AREA_ORIGIN_TOKEN_ID = "__area-origin__";

export const AREA_SHAPES = new Set(["burst", "cone", "line", "emanation"]);

export const isCell = (c) => !!c && Number.isFinite(c.gx) && Number.isFinite(c.gy);

/** #1452: the " (+N cover vs <hostile>)" clause appended to a Stealth chat
 * line; "" for no notes. */
export function stealthCoverClause(notes) {
  return notes
    .map(({ bonus, hostile }) =>
      globalThis.game?.i18n?.format?.("PF2EDC.Dungeon.Combat.StealthCoverNote", { bonus, hostile }) ??
      ` (+${bonus} cover vs ${hostile})`,
    )
    .join("");
}

/**
 * The plain-value context playStrikeSound (dungeon-sound.mjs) needs to pick
 * a hit sound, pulled off a live strike/target — kept as a thin extraction
 * step so the actual bucketing logic stays pure and testable there.
 *
 * `weaponGroup` comes from `item.system.group`, which only a real Weapon
 * item carries (a party member's own gear) — a monster's synthetic
 * "melee"/"ranged" strike item has no group at all, so `weaponGroup` only
 * ever matters for the ranged bow/crossbow split, where it's a player
 * weapon either way.
 *
 * `damageType` needed two different paths, confirmed live against both a
 * real weapon and a monster's natural attack — a real Weapon item (a
 * Longsword) carries it as the *singular* `system.damage.damageType`, but a
 * monster's synthetic strike item has no `system.damage` at all and carries
 * it instead in `system.damageRolls`, a map of one-or-more named damage
 * instances. Checking only the first (monster) path silently left every
 * player weapon attack with no damage type at all, always falling through
 * to the bludgeoning default regardless of the weapon actually swung.
 *
 * `blocked` is a heuristic, not a confirmed Shield Block reaction: PF2e
 * exposes no "was Shield Block used on this hit" flag to check directly, so
 * this reads whether the target's shield was raised at the moment the hit
 * landed instead — true whenever Shield Block was available to use, whether
 * or not the player actually triggered it.
 */
export function strikeSoundContext(strike, target, attackMessage = null) {
  const damageRolls = Object.values(strike.item?.system?.damageRolls ?? {});
  return {
    isRanged: !!strike.item?.isRanged,
    weaponGroup: strike.item?.system?.group ?? null,
    damageType:
      strike.item?.system?.damage?.damageType ??
      damageRolls[0]?.damageType ??
      null,
    blocked: target.actor?.system?.attributes?.shield?.raised === true,
    sneakAttack: attackIsSneakAttack(attackMessage, strike.item), // #2233
  };
}

/**
 * Draws a hit-deck critical card and returns its damage multiplier (#61 --
 * 1/2/3, default 1) -- the one "draw + extract damageMultiplier" step
 * shared by both #61 (Strikes, via `drawCriticalCardForStrike` below) and
 * #75 (spell-attack crits, `castAttackSpellAndApplyRoll`). Deliberately
 * does NOT decide how a caller applies the multiplier: `strike.critical()`
 * already pre-doubles on a critical hit, so a Strike only needs an
 * ADDITIONAL scaling on top of that (`.alter(1.5, 0)` for a card's
 * "Triple damage."). The scaled roll is the value alter() RETURNS (#1289).
 * `spell.rollDamage()` never pre-doubles, so a spell
 * needs the FULL multiplier applied instead (`.alter(3, 0)`). That math
 * genuinely differs per caller and stays at each call site -- unifying it
 * here would be the wrong kind of "sharing" (deduping code that isn't
 * actually the same operation).
 */
export async function drawHitCardMultiplier(
  category,
  { combatant, target, damageType },
) {
  const draw = await drawAndApplyCriticalCard("hit", category, {
    combatant,
    target,
    damageType,
  });
  return draw?.damageMultiplier ?? 1;
}

export const SWALLOWS_FLAG = "swallows";

/** #1760 Task 3: the combatants that receive the ally effect for the foe at `foeTokenUuid` (allyAudience over the facts). */
export function markedAudience(entry, allyFacts, foeTokenUuid) {
  const chosen = allyAudience(entry, allyFacts.map((a) => ({ ...a, alreadyMarked: a.marks.includes(foeTokenUuid) })));
  return chosen.map((a) => a.combatant);
}

/**
 * #1744: the Region kinds in `combatant`'s own cells and every cell within `squares` of them (a Set), read from the
 * scene's Regions (terrain.mjs terrainAt at each cell centre, the token's elevation); null when the scene cannot be
 * read, so a gate that needs it fails.
 */
export function terrainKindsAround(combat, combatant, squares = 1) {
  try {
    const scene = combat?.scene;
    const doc = combatant?.token?.document ?? combatant?.token;
    if (!scene || !doc) return null;
    const size = scene.grid?.size ?? 100;
    const gx0 = Math.round((doc.x ?? 0) / size);
    const gy0 = Math.round((doc.y ?? 0) / size);
    const w = Math.max(1, Math.round(doc.width ?? 1));
    const h = Math.max(1, Math.round(doc.height ?? 1));
    const kinds = new Set();
    for (let gx = gx0 - squares; gx < gx0 + w + squares; gx++) {
      for (let gy = gy0 - squares; gy < gy0 + h + squares; gy++) {
        const point = { x: (gx + 0.5) * size, y: (gy + 0.5) * size, elevation: doc.elevation ?? 0 };
        for (const kind of terrainAt(scene, point).kinds) kinds.add(kind);
      }
    }
    return kinds;
  } catch {
    return null;
  }
}

/** #1421: an @Damage formula as one DamageRoll formula (a comma list is a group). */
export function swallowDamageFormula(damage) {
  return String(damage).includes(",") ? `{${damage}}` : String(damage);
}

/** #1980: the fire-table families that are Totum Font self abilities (offered through computeNpcSelfEntries). */
export const FIRE_SELF_FAMILIES = new Set(["eruptionPush", "afterStrikeUse", "areaSaveCondition"]);

/** The names of `combatants` for a summary line. */
export const namesOf = (combatants) => combatants.map((c) => c.name ?? c.actor?.name ?? c.id);

/** The origin flag the Off-Guard effect Task 5 puts on a swallower carries (the swallowed creature's combatant id). */
export const SWALLOW_OFF_GUARD_FLAG = "swallowOffGuardOrigin";

/** Chat message ids already read for a Rupture check (bounded). */
export const ruptureMessagesUsed = new Set();

/** #1421: the damage instance types and per-type totals of a damage-roll message, or null. */
export function damageOfMessage(message) {
  const roll = message?.rolls?.[0];
  if (!roll) return null;
  const instances = Array.isArray(roll.instances) ? roll.instances : [];
  const typed = instances.filter((i) => typeof i?.type === "string");
  if (typed.length) return { instances: typed.map((i) => ({ type: i.type, total: Number(i.total) || 0 })) };
  const base = roll.options?.damage?.damage?.base;
  if (Array.isArray(base) && base.length === 1) return { instances: [{ type: base[0].damageType, total: Number(roll.total) || 0 }] };
  return null;
}

export const SWALLOW_CUT_ACTION = "pf2edc-swallow-cut";

/** The movement mode (npcMoveBudget's vocabulary) -> the carry table's mode.
 * Only Stride, Fly and Swim moves can carry; a climb or burrow move (and a
 * teleport) releases the grab exactly as it always did. */
export const CARRY_MODE_OF = Object.freeze({ land: "stride", stride: "stride", fly: "fly", swim: "swim" });

/** Loads the reviewed carry table, but only when `combatant` really holds a
 * grab (nothing to decide otherwise), so a scene without grabs never fetches it. */
export async function ensureCarryTable(combat, combatant) {
  if (currentGrabTargets(combat, combatant).length) await loadCarryTable();
}

/** The `pathDamage` carry row (Shoving Shield Wall) `item` matches on `combatant`'s actor (by name and pinned text), or null. */
export function shieldWallEntry(combatant, item) {
  if (!item) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return carryEntries(combatant?.actor, getCarryTable()).find((e) => e.kind === "action" && e.pathDamage && e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** #1863: the reviewed `impale` action row `item` matches on `combatant`'s actor (by name and pinned text), or null. */
export function impaleActionEntry(combatant, item) {
  if (!item) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return carryEntries(combatant?.actor, getCarryTable()).find((e) => e.impale?.trigger === "action" && e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** #1863: loads the carry table when `combatant` holds an Impaling Charge or Tail Impalement item (no grab needed to offer it). */
export async function ensureImpaleTable(combatant) {
  // #1864: Shoving Shield Wall is a carry-table row that needs no grab.
  if (Array.from(combatant?.actor?.items ?? []).some((i) => i?.name === "Impaling Charge" || i?.name === "Tail Impalement" || i?.name === "Shoving Shield Wall")) await loadCarryTable();
}

/** Default flying height (ft) a Fly move puts the token at. */
export const FLY_ELEVATION_FT = 10;

/** #1843: `steps` cut off at the first one that lands in a forbidden zone (a forced move stops at the last allowed cell). */
export function stepsBeforeForbidden(steps, isForbidden, fp) {
  if (!isForbidden) return steps;
  const at = steps.findIndex((cell) => isForbidden(cell, fp));
  return at < 0 ? steps : steps.slice(0, at);
}

export const NPC_MOVE_MODES = ["land", "fly", "swim", "burrow", "climb"];

export const NPC_MOVE_MODE_LABEL = { land: "land", fly: "fly", swim: "swim", burrow: "burrow", climb: "climb" };

/** `cell` as a token-shaped position for `token` (footprint-aware). */
export function positionAt(cell, token, gridSize) {
  return {
    x: cell.gx * gridSize,
    y: cell.gy * gridSize,
    width: token?.width ?? 1,
    height: token?.height ?? 1,
  };
}

/** #1408: the limb(s) a plan.strideStrikes Strike uses; none named
 * (Rampaging Strikes: "melee Strikes") means any ready melee Strike. */
export function strideStrikeLimbs(spec) {
  if (spec?.strikes) return spec.strikes; // #1898: Darting Flurry's named Strikes
  return spec?.limb ? [spec.limb] : [];
}

/** #1743: the lookup `parseMovementAbility` takes: the reviewed table entry for an item of `actor`. */
export const timedMoveLookup = (actor) => ({ entryFor: (item) => timedEntryFor(actor, item) });

/**
 * #1743: the place check for a reviewed teleport's terrain and light requirements. `holdsAt(cell)` reads the
 * terrain Region kinds (terrain.mjs, the same context movement planning uses; a scene with no terrain Regions
 * is unreadable) and the light level at the mover's footprint centre there (light-adapter.mjs's sources, with
 * light-model.mjs's `lightAt`; a scene whose darkness level cannot be read is unreadable). An unreadable
 * value never satisfies a requirement (`teleportPreconditionHolds`).
 */
export function teleportPlaceGate(combat, combatant, extras) {
  const scene = combat.scene;
  const gridSize = scene?.grid?.size ?? 100;
  const fp = footprint(combatant.token, gridSize);
  const elevation = Number(combatant.token?.elevation) || 0;
  const terrain = extras.requireTerrain ? makeTerrainContext(scene, gridSize) : null;
  let sources = null;
  if (extras.requireLight) {
    try {
      const read = readLightSources(scene);
      sources = read.some((src) => src.kind === "baseline") ? read : null;
    } catch {
      sources = null;
    }
  }
  const pointOf = (cell) => ({ x: cell.gx * gridSize + (fp.gw * gridSize) / 2, y: cell.gy * gridSize + (fp.gh * gridSize) / 2, elevation });
  return {
    holdsAt: (cell) =>
      teleportPreconditionHolds(
        { teleport: { extras } },
        {
          terrainKinds: extras.requireTerrain ? (terrain ? [...terrain.at(cell, elevation).kinds] : null) : [],
          lightLevel: extras.requireLight && sources ? lightAt(sources, pointOf(cell)).level : null,
        },
      ),
  };
}

/** The feet a charge clause measures: `pathLength` = the squares actually
 * walked (`steps`, each one grid square) and `straightLine` = the distance
 * between the start and end squares ("from its starting position"). */
export function computeChargeDistance({ steps = [], start, end, measure, gridDistanceFt = 5 }) {
  if (measure === "straightLine") {
    if (!start || !end) return 0;
    return Math.max(Math.abs(end.gx - start.gx), Math.abs(end.gy - start.gy)) * gridDistanceFt;
  }
  return steps.length * gridDistanceFt;
}

/** The type of a Strike's own first damage roll, for an override that
 * states none ("the Strike's damage is increased to 3d12+12"). */
export function strikeDamageType(strike) {
  const rolls = Object.values(strike?.item?.system?.damageRolls ?? {});
  return rolls.find((r) => r?.damageType)?.damageType ?? null;
}

/** #972: a charge rider's effect on one Strike: `{ applied, extras, note }`.
 * `extras` is what rollAndApplyStrikeAtVariant takes (a circumstance
 * modifier, a damage override). */
export function resolveChargeRider(charge, distanceFeet) {
  if (!charge) return { applied: false, extras: {}, note: null };
  if (distanceFeet < charge.minFeet) {
    return { applied: false, extras: {}, note: `charge not met (${distanceFeet} of ${charge.minFeet} ft)` };
  }
  const extras = {};
  const notes = [];
  if (charge.attackBonus) {
    const Modifier = game.pf2e?.Modifier;
    if (typeof Modifier === "function") {
      extras.modifiers = [
        new Modifier({ slug: "charge", label: "Charge", modifier: charge.attackBonus, type: "circumstance" }),
      ];
      notes.push(`+${charge.attackBonus} to hit`);
    } else {
      notes.push("attack bonus not applied");
    }
  }
  if (charge.damageOverride) {
    extras.damageOverride = charge.damageOverride;
    notes.push(`damage ${charge.damageOverride.formula}`);
  }
  // #1038: an extra damage term is rolled after the Strike, not through extras.
  if (charge.extraDamage) notes.push(`+${charge.extraDamage.formula} damage`);
  return { applied: true, extras, note: `charged ${distanceFeet} ft (${notes.join(", ")})` };
}

/** The conditions that keep a creature from being carried along by Shoving Shield Wall (Immobilized and Restrained
 * imply it; Paralyzed cannot be moved by its own accord and the creature is not on the copse's shields; Grabbed is held elsewhere). */
export const TOW_IMMOBILE_CONDITIONS = Object.freeze(["immobilized", "paralyzed", "grabbed", "restrained"]);

/** A combatant's display name by id (report lines). */
export function resolveCombatantName(combat, id) {
  return combat.combatants?.get?.(id)?.name ?? id;
}

export const NPC_STRIKE_HIT_TEXT = Object.freeze({
  criticalSuccess: "critical hit",
  success: "hit",
  failure: "miss",
  criticalFailure: "critical miss",
});

/** #933: the Strikes an executed candidate made, for the turn's Strike log.
 * A Strike whose weapon this can't name (a composite feat's) is logged with
 * `slug: null`, which breaks a Rend chain rather than faking one. */
export function strikeRecordsOf(candidate, executionResult) {
  const r = executionResult;
  if (!candidate) return [];
  if (candidate.type === "strike" && typeof r === "string") {
    return [{ slug: candidate.actionSlug, targetId: candidate.targetId, outcome: r }];
  }
  if (candidate.type === "multiStrike" && Array.isArray(r)) {
    return r.map((s) => ({ slug: s?.actionSlug ?? null, targetId: candidate.targetId, outcome: s?.outcome ?? null }));
  }
  if ((candidate.type === "npcMove" || candidate.type === "npcStrike") && Array.isArray(r?.strikeRecords)) {
    return r.strikeRecords;
  }
  // #1389: a feat that names its own Strikes (Spellstrike: one Strike, two attacks for MAP).
  if (candidate.type === "feat" && Array.isArray(r?.strikeRecords)) return r.strikeRecords;
  // #1747: a self ability that makes one Strike first (Defensive Slam).
  if (candidate.type === "npcSelf" && Array.isArray(r?.strikeRecords)) return r.strikeRecords;
  if (candidate.type === "feat" && (r?.attacks ?? 0) > 0) {
    return Array.from({ length: r.attacks }, (_v, i) => ({
      slug: null,
      targetId: candidate.targetId ?? null,
      outcome: r.strikeOutcomes?.[i] ?? null,
    }));
  }
  return [];
}

/** Grab requirements may name the body part ("Grabbed with its talons",
 * "Grabbed by claws only"); the record keeps the Strike the grab rode on. */
export function grabLimbMatches(required, recorded) {
  if (!required) return true;
  if (!recorded) return false;
  const norm = (s) => String(s).toLowerCase().replace(/s$/, "");
  return norm(recorded) === norm(required) || norm(recorded).includes(norm(required));
}

/** Lowest current HP first, then id -- the order secondary targets of a
 * multi-target ability are chosen in (focus the most hurt). */
export function byHpThenId(a, b) {
  const hp = (c) => c.actor?.system?.attributes?.hp?.value ?? Infinity;
  return hp(a) - hp(b) || String(a.id).localeCompare(String(b.id));
}

/** Hurl Net's "wielding a net": a physical Net item; each one can be hurled
 * once (it leaves the creature's hands with the throw). */
export function npcNetItem(actor) {
  return (
    Array.from(actor?.items ?? []).find(
      (i) => ["equipment", "weapon"].includes(i?.type) && /^net$/i.test(String(i?.name ?? "").trim()),
    ) ?? null
  );
}

export function actorSizeOf(actor) {
  return actor?.size ?? actor?.system?.traits?.size?.value ?? "med";
}

/** #1608: a token flying or otherwise raised above the ground (elevation > 0,
 * the same field setMoverElevation writes for Fly). Not "standing atop" ice. */
export function isAirborne(token) {
  return (Number(token?.elevation) || 0) > 0;
}

/**
 * #1980: the Strike-plus descriptor of a reviewed `multiStrike` fire-table ability (the Totum Font's Serrated Flurry:
 * two tendril Strikes, each at a different creature in reach), in the shape of the #978 multiStrikeVariant: normal
 * MAP, one Strike per distinct target. Null for a drifted text, an unmet attunement (an unreadable roll-option list
 * never meets it), a non-1..3-action item, a missing toggleable roll option of the item's own (the one that makes
 * its DamageAlteration apply) or the Strike's limb. Once per round is a one-round recharge (the same convention as
 * the other once-per-round abilities), so the item's own frequency is not consulted. Sync: the table must be loaded.
 */
export function fireStrikeDescriptor(combatant, item) {
  if (!item || item.system?.actionType?.value !== "action") return null;
  const entry = fireEntryFor(item, getFireTable());
  if (entry?.family !== "multiStrike") return null;
  let options = null;
  try {
    options = combatant?.actor?.getRollOptions?.() ?? null;
  } catch {
    options = null;
  }
  if (!attunementMet(options, entry.requiresRollOption)) return null;
  const cost = Number(item.system?.actions?.value);
  if (!(cost >= 1 && cost <= 3)) return null;
  const toggle = ambushToggleRule(item);
  if (!toggle || toggle.option !== entry.rollOption) return null;
  const frequency = item.system?.frequency ?? null;
  const perRound = frequency?.per === "round" && frequency?.max === 1;
  return {
    shape: "multiStrikeVariant",
    cost,
    frequency: perRound ? null : frequency,
    rechargeFormula: perRound ? "1" : null,
    requirement: { grabbed: false, grabLimb: null, item: null },
    toggle,
    params: { limb: entry.limb, count: entry.strikes, limbMode: "same", penalty: 0, targetMode: "different", mapRule: "normal", allHitRider: null },
  };
}

/** #933: a pf2e circumstance Modifier for an ability's attack bonus (Death
 * Roll's +2), or null when the system class is unavailable. */
export function circumstanceModifier(slug, label, value) {
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function" || !value) return null;
  return new Modifier({ slug, label, modifier: value, type: "circumstance" });
}

/** #3164: a pf2e item Modifier for a one-roll bonus (Clear a Path's weapon item bonus on the Athletics check), or null when the system class is unavailable. */
export function itemModifier(slug, label, value) {
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function" || !value) return null;
  return new Modifier({ slug, label, modifier: value, type: "item" });
}

/** #1949: a pf2e status Modifier for a one-roll attack bonus (I Am the Law!'s +2 status bonus), or null when the system class is unavailable. */
export function statusModifier(slug, label, value) {
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function" || !value) return null;
  return new Modifier({ slug, label, modifier: value, type: "status" });
}

export function strikeTone(outcomes) {
  if (!outcomes.length) return "neutral";
  if (outcomes.every(isHitOutcome)) return "success";
  if (!outcomes.some(isHitOutcome)) return "failure";
  return "neutral";
}

export const SAVE_OUTCOME_TEXT = Object.freeze({
  criticalSuccess: "critical success",
  success: "success",
  failure: "failure",
  criticalFailure: "critical failure",
});

/** #2049: the actor that rolled a damage card (origin UUID, else context/speaker id), or null. */
export function damageCardAttacker(message) {
  const flags = message?.flags?.pf2e;
  const originUuid = flags?.origin?.actor;
  const fromOrigin = typeof originUuid === "string" ? fromUuidSync?.(originUuid) : null;
  if (fromOrigin) return fromOrigin;
  const id = flags?.context?.actor ?? message?.speaker?.actor;
  return typeof id === "string" ? (game.actors?.get?.(id) ?? null) : null;
}

/** Damage chat messages already given a wound follow-up (bounded). */
export const woundCardsHandled = new Set();

/** #978: a pf2e Modifier for an ability's own explicit penalty/bonus. */
export function explicitModifier(slug, label, value, type) {
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function" || !value) return null;
  return new Modifier({ slug, label, modifier: value, type });
}

/** #1672: the actor's trait slugs (PF2e `actor.traits` is a Set; fall back to the system data). */
export function actorHasAnyTrait(actor, wanted) {
  try {
    const have = new Set(Array.from(actor?.traits ?? actor?.system?.traits?.value ?? []).map((x) => String(x?.slug ?? x)));
    return (wanted ?? []).some((t) => have.has(t));
  } catch {
    return false;
  }
}

/** #1672: hit points plus temporary HP, or null when unreadable. */
export function actorHpPool(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || typeof hp.value !== "number") return null;
  return hp.value + (Number(hp.temp) || 0);
}

export const NPC_STRIKE_MULTI_TARGET = new Set(["twoTargetStrikes", "singleRollMultiAC", "multiStrikeVariant", "eachInReach"]);

/** #1047: the one-line report of a counteract (default: a Dispel Magic cast; #2226: Dispelling Spellstrike passes "counteract"). */
export function dispelLine(prefix, label, dc, result, what = "Dispel Magic") {
  const rolled = `${result.roll.total} vs DC ${dc}, ${result.roll.degree}`;
  if (!result.counteracted) return `${prefix}: ${what} on ${label} (${rolled}) -- ${label} holds`;
  if (result.removed) return `${prefix}: ${what} on ${label} (${rolled}) -- ${label} is dispelled`;
  return `${prefix}: ${what} on ${label} (${rolled}) -- counteracted, but removing it failed (${result.error}); remove it by hand`;
}

/** #1046: strips the compendium's "Effect: " prefix for rider text. */
export function markedToggleLabel(item) {
  return String(item?.name ?? item?.slug ?? "effect").replace(/^Effect:\s*/, "");
}

/**
 * #1871: sets `bypass` (Overwhelming Spellstrike's `overwhelmingBypass`) on the DamageRoll about to be applied,
 * keeping any bypass the roll already carries (the lists are extended, not replaced). pf2e's applyIWR reads
 * `roll.options.bypass` of the roll it is handed, and `DamageRoll.alter()` (Roll.fromTerms) returns a roll
 * without the original's options, so this runs on the FINAL roll. No `bypass`: the roll is untouched.
 */
export function carryBypass(roll, bypass) {
  if (!roll || !bypass) return;
  const have = roll.options?.bypass;
  const merged = {
    immunity: {
      ...(have?.immunity ?? {}),
      ignore: [...(have?.immunity?.ignore ?? []), ...bypass.immunity.ignore],
      downgrade: [...(have?.immunity?.downgrade ?? []), ...bypass.immunity.downgrade],
      redirect: [...(have?.immunity?.redirect ?? []), ...bypass.immunity.redirect],
    },
    resistance: {
      ...(have?.resistance ?? {}),
      ignore: [...(have?.resistance?.ignore ?? []), ...bypass.resistance.ignore],
      redirect: [...(have?.resistance?.redirect ?? []), ...bypass.resistance.redirect],
    },
  };
  roll.options = { ...(roll.options ?? {}), bypass: merged };
}

/** #909: upper bound on waiting for a maneuver macro's callback. The
 * macro never returns its own promise and never calls `callback` when its
 * check can't be rolled at all (e.g. a CheckContextError for a missing
 * statistic, which it only reports via ui.notifications) -- without this,
 * that case would hang the agent's turn forever. */
export const MANEUVER_CHECK_TIMEOUT_MS = 30000;

/** #911: whether a tracked rider has run out at the combat's current
 * (round, turn). `untilRoundTurn` ("for 1 round": Terrified Retreat's
 * Fleeing) ends once that (round, turn) is reached or passed;
 * `afterRoundTurn` ("before the end of your turn": Sly Disarm's Off-Guard)
 * ends the moment the current (round, turn) differs from the granting one.
 * A malformed entry counts as expired so it never lingers. */
export function maneuverRiderExpired(combat, expiry) {
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (expiry?.untilRoundTurn) {
    const { round: r, turn: t } = expiry.untilRoundTurn;
    return round > r || (round === r && turn >= t);
  }
  if (expiry?.afterRoundTurn) {
    const { round: r, turn: t } = expiry.afterRoundTurn;
    return round !== r || turn !== t;
  }
  return true;
}

/** #1096: collaborators for the curse card (posting and the suppress button). */
export function curseCardDeps() {
  return {
    createMessage: (data) => ChatMessage.create(data),
    playerOwnersOf: (actor) =>
      (game.users?.filter?.((u) => !u.isGM && actor?.testUserPermission?.(u, "OWNER")) ?? []).map((u) => u.id),
    gmIds: () => (game.users?.filter?.((u) => u.isGM) ?? []).map((u) => u.id),
  };
}

/** #1096: the GM's counteract modifier and rank for "Counteract curse". */
export async function promptCurseCounteract() {
  const DialogV2 = foundry.applications.api.DialogV2;
  const content =
    `<div class="form-group"><label>Counteract modifier</label><input type="number" name="modifier" value="0" step="1"></div>` +
    `<div class="form-group"><label>Counteract rank</label><input type="number" name="rank" value="1" min="0" step="1"></div>`;
  const result = await DialogV2.prompt({
    window: { title: "Counteract curse" },
    content,
    ok: {
      label: "Counteract",
      callback: (_event, button) => ({
        modifier: Number(button.form.elements.modifier.value),
        rank: Number(button.form.elements.rank.value),
      }),
    },
    rejectClose: false,
  });
  return result && Number.isFinite(result.modifier) && Number.isFinite(result.rank) ? result : null;
}

/** #1096: module.mjs's refreshToken hook -- the curse's grayscale token filter. */
export function refreshCurseTokenFilter(token) {
  refreshTokenFilter(token);
}

/** #1095: the actor (as a combatant when in combat) a breath-relevant chat
 * message is about: the victim of a critical hit, or the speaker of a save /
 * spell card. */
export function resolveBreathSubject(c) {
  const tokenId = c.tokenId ?? null;
  let tokenDoc = null;
  if (c.tokenUuid && typeof fromUuidSync === "function") tokenDoc = fromUuidSync(c.tokenUuid);
  tokenDoc ??= tokenId ? game.scenes?.viewed?.tokens?.get?.(tokenId) ?? canvas?.scene?.tokens?.get?.(tokenId) : null;
  const combatant = tokenId ? combatantForTokenId(game.combat, tokenId) : null;
  if (combatant?.actor) return combatant;
  const actor = tokenDoc?.actor ?? (c.actorId ? game.actors?.get?.(c.actorId) : null);
  return actor ? { actor, name: tokenDoc?.name ?? actor.name, token: tokenDoc } : null;
}

/** #920: true on the one client that should mutate state from a global
 * hook (the active GM), matching the #616/#943 gates. */
export function isActiveGmClient() {
  return game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false;
}

/** #920: the combatant in `combat` with id `id` (an EmbeddedCollection or a
 * plain array alike). */
export function combatantById(combat, id) {
  return Array.from(combat?.combatants ?? []).find((c) => c.id === id) ?? null;
}

/** #920: the combat holding a combatant for `tokenId`, and that combatant. */
export function findCombatantByTokenId(tokenId) {
  if (!tokenId) return null;
  for (const combat of game.combats?.contents ?? []) {
    const combatant = combatantForTokenId(combat, tokenId); // #3495
    if (combatant) return { combat, combatant };
  }
  return null;
}

/** The trailing token-document id of a token UUID ("Scene.<id>.Token.<id>"),
 * which is what `Combatant#tokenId` carries. */
export function tokenIdFromUuid(uuid) {
  return typeof uuid === "string" && uuid ? uuid.split(".").pop() : null;
}

/** #933: whether the target of a tracked `whileCondition` entry no longer
 * carries that condition (Gnaw's Slowed ends once Sickened is gone). A
 * target that left the combat counts as expired. */
export function whileConditionEnded(combat, entry) {
  const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry?.targetId);
  if (!target?.actor) return true;
  return !troopHasCondition(entryActorOf(target, entry), entry.expiry.whileCondition); // #4431: a segment's own actor
}

export function remainingTimeLabel(seconds) {
  if (seconds >= 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.max(1, Math.ceil(seconds))} seconds`;
}

/** #2903: the one item a Disarm acts on -- the target's first held item (a held shield counts as
 * held; worn armor is never a Disarm target).  Both the critical-success drop and the Rust Monster's
 * Disarm rust read it, so the item rusted is the item disarmed.  Null when nothing is held. */
export function disarmTargetItem(actor) {
  return heldItemsOf(actor)[0] ?? null;
}

/** #909: Disarm's critical success -- "the item falls to the ground in the
 * target's space": the target's Disarm target item (#2903) stops being held. */
export async function dropHeldItem(actor) {
  const item = disarmTargetItem(actor);
  if (!item) return null;
  await item.update({
    "system.equipped.carryType": "dropped",
    "system.equipped.handsHeld": 0,
  });
  return item;
}

export const MANEUVER_RIDER_FEAT_NAMES = Object.freeze({
  crushingGrabDamage: "Crushing Grab",
  slyDisarmOffGuard: "Sly Disarm",
  terrifiedRetreatFleeing: "Terrified Retreat",
});

/** #940: whether `item` carries `trait` -- a real PF2e item exposes a
 * `traits` Set; a plain data object only `system.traits.value`. */
export function itemHasTrait(item, trait) {
  if (typeof item?.traits?.has === "function") return item.traits.has(trait);
  return (item?.system?.traits?.value ?? []).includes(trait);
}

/** #919: whether `actor` has panache -- the PF2e system tracks it as the
 * `effect-panache` effect item (confirmed live). Unreadable data reads as
 * no panache, never the more favorable value. */
export function actorHasPanache(actor) {
  try {
    return Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-panache");
  } catch {
    return false;
  }
}

/** #910: the action/feat item a feat candidate names, or null. */
export function findFeatItem(actor, itemId) {
  return (
    [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? [])].find(
      (i) => i.id === itemId,
    ) ?? null
  );
}

export const timedEntryByKey = (key) => getTimedTable().find((e) => e.key === key) ?? null;

export const systemFlagScope = () => globalThis.game?.system?.id ?? "pf2e";

/** The effect source for `entry`: the compendium effect (resolved now), or null when it cannot be built. */
export async function timedEffectSource(entry) {
  if (entry.effect?.uuid) {
    const effect = await fromUuid(entry.effect.uuid);
    return typeof effect?.toObject === "function" ? effect : null;
  }
  if (entry.effect?.module === "shedArmor") return { name: "Effect: Shed Armor", toObject: () => buildShedArmorEffect() };
  // #1747: module-authored effects (the compendium ones carry a level-based number or an unanswered ChoiceSet).
  if (entry.effect?.module === "crimsonShroud") return { name: "Effect: Crimson Shroud", toObject: () => buildCrimsonShroudEffect(entry.effect.fastHealing) };
  if (entry.effect?.module === "imbueRighteousness") return { name: "Effect: Imbue Righteousness", toObject: () => buildImbueRighteousnessEffect() };
  return null;
}

// --- #1747: the Strike an after-Strike entry makes (Defensive Slam), injectable for tests ----------------------

/** #1743: whether the entry's lockout (a world-time stamp on the actor) still holds. */
export const timedLockedOut = (actor, entry) => !!entry.lockoutSeconds && lockedOut(actor, entry.key, globalThis.game?.time?.worldTime);

/** The combat `actor` fights in, or null. */
export function timedCombatOf(actor) {
  const own = actor?.combatant?.combat;
  if (own) return own;
  return globalThis.game?.combats?.find?.((c) => Array.from(c.combatants ?? []).some((cb) => cb.actor?.uuid === actor?.uuid)) ?? null;
}

/** #1747: whether `candidate` is a move action (a Stride, or any ability with the move trait). */
export function isMoveActionCandidate(candidate) {
  return candidate?.type === "stride" || (candidate?.traits ?? []).includes("move");
}

/** #934: an npcSelf heal: rolls the ability's own formula (posted to chat)
 * and applies it as healing through the system's own `applyDamage` with a
 * negative amount -- the confirmed-live shape #132's castHealSpellAndApply
 * uses; the system clamps at maximum HP and applies healing-received
 * modifiers. Reports what was actually regained. */
export function applyNpcSelfHeal(...args) { return withModuleRoll(() => applyNpcSelfHealMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function applyNpcSelfHealMarked(combatant, item, descriptor, { target = combatant } = {}) {
  const actor = combatant.actor;
  const targetActor = target.actor;
  const before = targetActor.system?.attributes?.hp?.value;
  const max = targetActor.system?.attributes?.hp?.max;
  let total;
  try {
    const roll = await new Roll(descriptor.params.formula, actor.getRollData?.() ?? {}).evaluate();
    total = roll.total;
    try {
      await roll.toMessage?.({
        speaker: typeof ChatMessage?.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor, token: combatant.token }) : undefined,
        flavor: `${item.name}: healing`,
      });
    } catch (err) {
      console.warn(`#934: posting ${item.name}'s healing roll failed:`, err.message);
    }
    await targetActor.applyDamage(healApplyArgs({ amount: total, token: target.token, item })); // dmg-reaction: heal NPC self heal
  } catch (err) {
    console.error(`#934: applying ${item.name}'s healing failed:`, err.message);
    return { performed: false };
  }
  const after = targetActor.system?.attributes?.hp?.value;
  const healed =
    typeof before === "number" && typeof after === "number" && after !== before
      ? Math.max(0, after - before)
      : Math.max(0, Math.min(total, (typeof max === "number" ? max : Infinity) - (before ?? 0)));
  if (healed > 0) playHealSound(); // #2120
  return { performed: true, healed, text: `heals ${healed} HP`, tone: healed > 0 ? "success" : "neutral", target };
}

/** #1685: temporary HP never lowers a larger existing amount (the larger of the two is written). */
export async function writeLargerTempHp(actor, amount) {
  const existing = actor.system?.attributes?.hp?.temp ?? 0;
  const next = largerTempHp(existing, amount);
  if (next !== existing) await actor.update({ "system.attributes.hp.temp": next });
}

/**
 * #1176: rolls `skillSlug` for `actor` against a numeric DC through the
 * system's own skill statistic (the call #8875's balance check uses; pf2e
 * 8.5.0 resolves it to a roll whose `degreeOfSuccess` is 0-3). Dialogs are
 * suppressed. `{ degree, total }` or `null` when the roll could not be made.
 * #2213: `modifiers` (pf2e Modifier instances, e.g. the multiple attack penalty) are added to the check; omitted when empty.
 */
export async function rollSkillAgainstDc(actor, skillSlug, dc, { createMessage = true, modifiers = [] } = {}) {
  try {
    const statistic = actor?.skills?.[skillSlug] ?? actor?.getStatistic?.(skillSlug);
    if (typeof statistic?.roll !== "function" || !Number.isFinite(dc)) return null;
    const roll = await withDialogsSuppressed(() => rollStatisticForActor(actor, `skill:${skillSlug}`, { dc: { value: dc }, createMessage, ...(modifiers.length ? { modifiers } : {}) })); // #2863
    const degree = degreeName(roll?.degreeOfSuccess);
    return degree ? { degree, total: roll.total } : null;
  } catch (err) {
    console.error(`#1176: ${skillSlug} check failed:`, err.message);
    return null;
  }
}

export const nameOfCombatantId = (combat, id) => (combat.combatants ?? []).find((c) => c.id === id)?.name ?? id;

/** A degree of success (0-3) of `total` against `dc`, shifted by a natural 20/1. */
export function degreeVsDc(total, dc, natural) {
  let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (natural === 20) degree = Math.min(3, degree + 1);
  else if (natural === 1) degree = Math.max(0, degree - 1);
  return degree;
}

export const SOUL_DRAINED_FLAG = "soulDrained";

// Fallback soul-return window (Drain Soul states 100 ft and 1 minute) for a
// record written without one.
export const SOUL_RETURN_FEET = 100;

export const SOUL_RETURN_SECONDS = 60;

/** PF2e: a creature dies when its dying value reaches 4 minus its doomed
 * value (pf2e.mjs prepareDerivedData: `dying.max = 4 - doomed.value`; the
 * Doomed condition text: "die upon reaching dying 3 instead of dying 4" at
 * Doomed 1). The installed system (8.5.0) does NOT turn a raised Doomed into
 * death by itself -- `ActorPF2e#isDead` only reads the dead status or 0 HP
 * without dying/unconscious -- so Drain Soul checks the threshold after the
 * increases and kills through killCombatant. */
export const DYING_DEATH_VALUE = 4;

export const DOOMED_MAX = 4;

export const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th")}`;

export const SOUL_RETURN_DONE_FLAG = "soulReturnDone";

export const SOUL_TRAPPED_FLAG = "soulTrapped";

/** #1062: drops every held brain on the combat's actors (combat end). */
export async function clearBrainHeld(combat) {
  for (const combatant of combat?.combatants ?? []) await clearHeldBrain(combatant?.actor);
}

/** #934: the shared tail of an npcSelf use: the item's usage card, then one frequency use spent. */
export async function postNpcSelfUsage(item) {
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#934: posting ${item.name}'s usage card failed:`, err.message);
  }
  if (item.system.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
}

/** #1686: the creature `combatant` really has Grabbed right now, when it is a living one (live read; null otherwise). */
export function grabbedLivingTarget(combat, combatant) {
  const target = currentGrabTarget(combat, combatant)?.target ?? null;
  return target && isLivingTarget(target.actor) ? target : null;
}

/** #1935: whether a heal entry's 24-hour lockout is running or its counter is spent (rolled and stored the first time). */
export async function ownStateHealBlocked(actor, entry, { roll = true } = {}) {
  const effect = entry.effect;
  if (effect.kind !== "heal") return false;
  const now = globalThis.game?.time?.worldTime ?? 0;
  if (effect.lockoutSeconds && healLockedOut(actor, entrySlug(entry), now)) return true;
  const spec = effect.spendsCounter;
  if (!spec) return false;
  if (!roll) return !((readCounter(actor, spec.key) ?? 0) > 0);
  const source = Array.from(actor?.items ?? []).find((i) => i?.name === spec.sourceItem.name);
  const value = await ensureCounter(actor, spec, {
    itemText: source?.system?.description?.value,
    roll: async (formula) => (await new Roll(formula).evaluate()).total,
  });
  return !(value > 0);
}

/** The per-combat memory key of the pending purge; the value is the slug of the breath it waits for. */
export const VOLCANIC_PURGE_KEY = "volcanic-purge";

export const CHECK_DEGREE_WORDS = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };

/**
 * #1872 (extracted from #1744's recoverFromPersistent): one flat check for one persistent-damage `condition`: its own DC
 * (`system.persistent.dc`, 15, or 10 once assisted) less `dcReduction`, posted to chat under `label`; a success deletes the
 * condition. Returns `{ removed, total, dc, type }`; throws when the roll has no total.
 */
export async function rollPersistentRecovery(actor, condition, label, dcReduction = 0) {
  const type = condition.system.persistent.damageType;
  const dc = (Number(condition.system.persistent.dc) || 15) - dcReduction;
  const flat = await rollForActor(actor, new Roll("1d20")); // #2863: a player's own dice when they opted in
  await flat.toMessage?.({ flavor: `${label}: flat check DC ${dc} to recover from persistent ${type} damage` });
  const total = Number(flat.total);
  if (!Number.isFinite(total)) throw new Error("no flat check total");
  if (total < dc) return { removed: false, total, dc, type };
  await actor.deleteEmbeddedDocuments("Item", [condition.id]);
  return { removed: true, total, dc, type };
}

export const escHtml = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);

/** The minion combatants (live or not yet cleaned up) a summoner has from one
 * ability item, optionally excluding some combatant ids. */
export function summonsOfItem(combat, summonerCombatantId, itemId, exceptIds = []) {
  return minionCombatantsOf(combat, summonerCombatantId).filter(
    (c) => summonRecordOf(c)?.itemId === itemId && !exceptIds.includes(c.id),
  );
}

/** Whether a summoner is gone for good: defeated, or at 0 HP though nothing
 * flagged it defeated (a damage path this module doesn't automate -- #476). */
export function summonerIsGone(summoner) {
  if (!summoner) return true;
  if (summoner.isDefeated) return true;
  const hp = summoner.actor?.system?.attributes?.hp?.value;
  return typeof hp === "number" && hp <= 0;
}

/** #991: after the effect cleanup, deletes any condition on a combat actor
 * whose `flags.pf2e.grantedBy` names an item that no longer exists on THAT
 * SAME actor (Come and Get Me's Off-Guard outliving its effect). The system
 * normally deletes granted items with their granter; this is the safety net
 * for when that didn't happen. Conditions only -- Off-Guard is the one
 * GrantItem this module introduces; scoped per actor, never cross-actor; an
 * error on one actor never blocks the rest. */
export async function sweepOrphanedGrantedConditions(combat) {
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant?.actor;
    if (!actor) continue;
    try {
      const items = Array.from(actor.items ?? []);
      const ids = new Set(items.map((i) => i.id));
      const orphans = items.filter((i) => {
        const grantedBy = i.flags?.pf2e?.grantedBy?.id;
        return i.type === "condition" && typeof grantedBy === "string" && grantedBy && !ids.has(grantedBy);
      });
      if (!orphans.length) continue;
      console.debug(`#991: removing orphaned granted ${orphans.map((i) => i.name).join(", ")} from ${actor.name}`);
      await actor.deleteEmbeddedDocuments("Item", orphans.map((i) => i.id));
    } catch (err) {
      console.error(`#991: orphaned granted-item sweep failed on ${actor?.name}:`, err.message);
    }
  }
}

export const TARGETED_ATTACK_TEXT = Object.freeze({
  criticalSuccess: "critical hit",
  success: "hit",
  failure: "miss",
  criticalFailure: "critical miss",
});

export function hitPointsOf(actor) {
  const hp = actor?.system?.attributes?.hp;
  return (Number(hp?.value) || 0) + (Number(hp?.temp) || 0);
}

/** #947: spends a used targeted feat's frequency and posts its card (the
 * system's own usage message). */
export async function spendTargetedFeatUse(item) {
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#947: posting ${item.name}'s usage card failed:`, err.message);
  }
  // #3338: an hourly use is spent with its refill stamp (#2289), so the feat returns an hour on; a daily one is spent as before.
  const now = globalThis.game?.time?.worldTime;
  const spend = isFrequencyAvailable(item, now) ? frequencySpendUpdate(item, now) : null;
  if (spend) await item.update(spend);
}

export async function removeMythicExtraDiceEffect(actor, effectId) {
  try {
    await actor.deleteEmbeddedDocuments("Item", [effectId]);
  } catch (err) {
    console.error("#1117: removing the Mythic extra-dice effect failed:", err.message);
  }
}

/** #935: a numeric duration as the system's effect duration (#987: now
 * shared in save-outcome-effects.mjs). */
export const npcPenaltyEffectDuration = timedEffectDuration;

/** #1855: the cells every OTHER visible token on `token`'s scene covers. */
export function otherVisibleTokenFootprints(token, gridSize) {
  return Array.from(token.parent?.tokens ?? [])
    .filter((t) => t && t.id !== token.id && t.hidden !== true)
    .map((t) => footprint(t, gridSize));
}

/** #1389: the damage types a spell lists (its `system.damage` instances). */
export function spellDamageTypes(spell) {
  const types = Object.values(spell?.system?.damage ?? {}).map((d) => d?.type).filter((t) => typeof t === "string" && t);
  return [...new Set(types)];
}

export const SPELLSTRIKE_HIT = new Set(["success", "criticalSuccess"]);

/** #1874: the slug Magus's Analysis' immunity is recorded under on the Magus (the feat's own slug). */
export const MAGUS_ANALYSIS_SLUG = "maguss-analysis";

/** #1874: "immune ... for 1 day": 86400 s of world time. */
export const MAGUS_ANALYSIS_IMMUNITY_SECONDS = 86400;

export const CASCADING_RAY_ENERGY = new Set(["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"]);

/** #1389: a cantrip's rank is half the caster's level rounded up; any other
 * spell's rank is the one the Spellstrike recorded. */
export function spellstrikeRayRank(actor, spell, recorded) {
  return effectiveSpellRank(spell, Number(actor?.system?.details?.level?.value ?? actor?.level), recorded);
}

/**
 * #1389: "You also recharge your Spellstrike when you cast a conflux spell that
 * takes at least 1 action to cast." Called at the one seam every AI spell cast
 * passes through (applyAgentDecision), with the candidate and what its executor
 * returned; recharges only when the cast really happened (same resolved test as
 * divineSlotCastRecorded, and not a null result). Never throws.
 */
export async function rechargeSpellstrikeFromConflux(combat, combatant, candidate, executionResult) {
  try {
    if (!String(candidate?.type ?? "").startsWith("cast")) return false;
    const resolved = executionResult !== undefined && executionResult !== null && !(executionResult.performed === false || executionResult.skipped);
    if (!resolved) return false;
    const actor = combatant?.actor;
    const entry = actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
    const spell = entry?.spells?.contents?.find((s) => s.id === candidate.spellId);
    if (!spell || !rechargesSpellstrike({ spell, cost: candidate.cost })) return false;
    const hasFeature = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].some((i) => i?.slug === "spellstrike");
    if (!hasFeature || isSpellstrikeCharged(combat, combatant.id)) return false;
    await recordSpellstrikeCharge(combat, combatant.id, true);
    return true;
  } catch (err) {
    console.warn("#1389: conflux recharge failed:", err?.message ?? err);
    return false;
  }
}

/** #1876: spends `count` black powder doses across the actor's dose stacks; false when it could not. */
export async function spendBlackPowder(actor, count) {
  let need = count;
  for (const item of blackPowderItems(actor)) {
    if (need <= 0) break;
    const have = Number(item.quantity ?? item.system?.quantity);
    const take = Math.min(have, need);
    if (take >= have) await item.delete();
    else await item.update({ "system.quantity": have - take });
    need -= take;
  }
  return need === 0;
}

/** #1876: a weapon damage formula string ("1d8 piercing", or "1d8 piercing + 1d6 fire") as shared-damage parts, or
 * null when it cannot be read. */
export function damagePartsFromFormula(formula) {
  if (typeof formula !== "string" || !formula.trim()) return null;
  const parts = [];
  // #2341: split only on a " + " outside parentheses ("(2d8 + 2) piercing + 1d6 fire").
  const chunks = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < formula.length; i++) {
    const ch = formula[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /^\s\+\s/.test(formula.slice(i, i + 3))) {
      chunks.push(formula.slice(from, i));
      from = i + 3;
      i += 2;
    }
    if (depth < 0) return null;
  }
  if (depth !== 0) return null;
  chunks.push(formula.slice(from));
  for (const chunk of chunks) {
    const m = /^(.+)\s+([a-z]+)$/i.exec(chunk.trim());
    // Dice, numbers, + - * and parentheses only: a persistent or otherwise worded chunk is not guessed at.
    if (!m || !/^[\d\sdD+\-*()]+$/.test(m[1])) return null;
    parts.push({ formula: m[1].trim().replace(/^\((.*)\)$/, (all, inner) => (/[()]/.test(inner) ? all : inner)), type: m[2].toLowerCase() });
  }
  return parts.length ? parts : null;
}

export const HIT_TONES = new Set(["success", "criticalSuccess"]);

/** #915: upper bound on one save roll -- a roll that never settles (a
 * dialog that slipped through, a broken hook) must not hang the turn. */
export const NPC_ABILITY_SAVE_TIMEOUT_MS = 30000;

export const DEGREE_OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** #1608: "rolled Acrobatics (+9 vs Reflex +7)" for the result card. */
export function describeAlternativeRoll({ rolled, reflexMod, skillMod }) {
  const fmt = (m) => (Number.isFinite(m) ? (m >= 0 ? `+${m}` : `${m}`) : "?");
  const label = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1);
  return rolled === "reflex"
    ? `rolled Reflex (${fmt(reflexMod)} vs Acrobatics ${fmt(skillMod)})`
    : `rolled ${label(rolled)} (${fmt(skillMod)} vs Reflex ${fmt(reflexMod)})`;
}

/** #1608: a statistic's check modifier (Statistic#mod, else its check's). */
export function statisticModifier(statistic) {
  const mod = statistic?.mod ?? statistic?.check?.mod;
  return typeof mod === "number" ? mod : NaN;
}

/** #915: when a condition "until the end of its next turn" ends: the
 * (round, turn) right after the target's next turn. */
export function endOfTargetsNextTurn(combat, targetId) {
  const turns = Array.from(combat.turns ?? combat.combatants ?? []);
  const index = turns.findIndex((c) => c.id === targetId);
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (index < 0) return { round: round + 1, turn };
  const nextRound = index > turn ? round : round + 1;
  return index + 1 >= turns.length
    ? { round: nextRound + 1, turn: 0 }
    : { round: nextRound, turn: index + 1 };
}

/** #2447: when a condition "until its next turn begins" ends: the (round, turn) of the start of the target's own next
 * turn. `maneuverRiderExpired` holds from that slot on, so the condition goes as the turn begins, not as it ends
 * (`endOfTargetsNextTurn` is the slot after the turn). A target still ahead this round: its slot this round; one that
 * has acted or is acting now: its slot next round; one not in the combat: the same one-round rule. No rollover is
 * needed at the last slot. */
export function startOfTargetsNextTurn(combat, targetId) {
  const turns = Array.from(combat.turns ?? combat.combatants ?? []);
  const index = turns.findIndex((c) => c.id === targetId);
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (index < 0) return { round: round + 1, turn };
  return { round: index > turn ? round : round + 1, turn: index };
}

/**
 * #1795: whether an ability's `requires` gate holds for `actor`: the roll options come from
 * `actor.getRollOptions()`; a missing method, a throw or an unreadable result counts as off.
 */
export function abilityRequiresHold(actor, requires) {
  if (!requires) return true;
  try {
    const options = actor?.getRollOptions?.();
    return requiresHolds(requires, options ? new Set(options) : null);
  } catch {
    return false;
  }
}

/** #1785: the ability-memory key of a once-per-round-per-target ability: the round it last resolved against the target. */
export const roundUseKey = (abilitySlug, targetId) => `${abilitySlug}:${targetId}`;

/**
 * #1784: the raised value of a `raise` ability's condition on `target` for this save `outcome`: reads the
 * existing condition item and its source flags; `claim` is true when it is an unflagged one (the aura's
 * own Drained) this creature is now raising, so it is flagged afterwards. `null` for a success.
 */
export function planRaise(raise, target, combatant, outcome) {
  const item = target.actor?.getCondition?.(raise.slug) ?? null;
  const existing = item ? { value: item.value ?? 0, sourceFamily: sourceFamilyOf(item), sourceActorId: sourceActorOf(item) } : null;
  const actorId = combatant.actor?.id ?? null;
  const value = raisedValue({ existing, sourceActorId: actorId, family: raise.family, degree: outcome, raise });
  if (value == null) return null;
  const claim = !!item && !existing.sourceFamily && !existing.sourceActorId && isOwnRaisable(existing, { sourceActorId: actorId, family: raise.family, raise });
  return { value, claim, item, actorId };
}

/** #1097: rolls `dice` ("1d4") and returns the total. */
export async function rollDiceTotal(dice) {
  const roll = new Roll(dice);
  await roll.evaluate();
  return roll.total;
}

// ---------------------------------------------------------------------------
// #1102: sustainable save-ability effects. sustained-effects.mjs holds the pure
// half (targeting, escalation, the `sustaining` record, candidates, lapse,
// compulsion, Mark Target); this is the Foundry-touching glue. The affected
// creatures carry ordinary conditions whose expiry entries (npcAbilityExpiry)
// are tagged `sustain: { sourceId, abilitySlug }`, so the existing turn-end
// sweep lapses them and a Sustain just moves them.
// ---------------------------------------------------------------------------

/** #1102: the degree with `escalation`'s condition raised for a target the
 * ability already affects (a failure +1, a critical failure +2, never above
 * the cap), and the per-condition values to record for it. */
export function escalatedDegree(degree, outcome, escalation, prior) {
  const carried = prior?.values ?? null;
  if (!escalation || !degree?.conditions?.some((c) => c.slug === escalation.condition)) return { degree, values: carried };
  const next = escalate({ current: prior?.values?.[escalation.condition] ?? 0, degree: outcome, escalation });
  if (next == null) return { degree, values: carried };
  return {
    degree: { ...degree, conditions: degree.conditions.map((c) => (c.slug === escalation.condition ? { ...c, value: next } : c)) },
    values: { ...(carried ?? {}), [escalation.condition]: next },
  };
}

export const sustainedAlive = (c) => !!c && !c.isDefeated && (c.actor?.system?.attributes?.hp?.value ?? 1) > 0;

export const sustainTagMatches = (e, sourceId, slug, targetId = null) =>
  e?.sustain?.sourceId === sourceId && e.sustain.abilitySlug === slug && (targetId === null || e.targetId === targetId);

/** #1626: a token's cell before an update, captured by `preUpdateToken`
 * (the document still holds the old `x`/`y` there; `updateToken` fires after). */
export const sustainPrevPositions = new Map();

export async function extendSustainedMark(combat, source, target, t, entry, designated) {
  const effect = t.effectId ? target.actor?.items?.get?.(t.effectId) : null;
  if (!effect) throw new Error("the mark effect is gone");
  const signatures = designated
    .map((tokenId) => Array.from(combat.combatants ?? []).find((c) => (c.tokenId ?? c.token?.id) === tokenId)?.actor?.signature)
    .filter(Boolean);
  await effect.update(extendMarkEffect(effect, signatures, designated));
}

export const compulsionReported = new Set();

export async function whisperGmContent(content, flags = null) {
  const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create({ content, whisper: gmIds, ...(flags ? { flags } : {}) }); // #3606: an optional message-flag bag (a card button's used marker)
}

export const SOUL_CONFIRMATION_ANSWERS = new Set(["allowed", "alwaysAllowed", "declined", "timedOut", "expired"]);
