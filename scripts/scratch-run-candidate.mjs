/**
 * #4306: TEST/VERIFICATION entry point (`module.api.testing.runCandidate(combatId, { combatantId?, candidateId | name })`): runs ONE pending candidate of the current combatant of a
 * held scratch combat through the production decision path (`applyAgentDecision`), and returns the chat messages and GM-whisper notes it produced, so the ops-verifier reads what an
 * executor wrote (the #4190 troop geometry note, for one) without scraping chat. `module.api.applyAgentDecision` could run the same candidate but returns only the next pending turn,
 * has no scratch guard, and the verifier cannot list the candidate ids without a second, writing call (`getPendingAgentTurn` stores the held turn's vocabulary). Every guard runs BEFORE
 * `getPending` or `apply` and a refusal throws ("holdAi: ... refusing ..., nothing run"): the active GM client, a held `zz` scratch combat that is not real play, the combat's CURRENT
 * combatant (a given `combatantId` must equal it), an actor recorded in `scratch.actorIds` that is no character, Party member or player-owned actor (#4380: or a flagged zz clone with a token on the scene, `isScratchPlayerActor`), and no other call in flight.
 * An unknown id, an unknown or ambiguous name refuses before anything runs and lists the candidates. No model call; no setting is written. A leaf: imports the scratch guard only;
 * reads `game` inside calls.
 */
import { assertScratchHeldCombat, isScratchPlayerActor } from "./scratch-hazard-turn.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MAX_NOTES = 12;

const activeGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;
const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const refuse = (why) => new Error(`holdAi: ${why}; refusing to run a candidate, nothing run`);
const scratchActorIds = (scene) => {
  const rec = scene?.getFlag?.(MODULE_ID, "scratch") ?? scene?.flags?.[MODULE_ID]?.scratch;
  return Array.isArray(rec?.actorIds) ? rec.actorIds : [];
};

/** #4380: the Party's member actor ids, read at call time (`game.actors.party.members` is an Array of Actors). */
const partyMemberIdsNow = () => {
  try {
    return listOf(globalThis.game?.actors?.party?.members).map((m) => m?.id).filter(Boolean);
  } catch {
    return [];
  }
};

/** The ability name a candidate answers to: its `name`, else the summary's leading words up to a colon or a parenthesis. */
const nameOf = (c) => String(c?.name ?? String(c?.summary ?? "").split(/[:(]/)[0]).trim();
const listing = (candidates) => candidates.map((c) => `${c.id} (${nameOf(c)})`).join("; ");

/** The HTML as plain text lines: tags and entities removed, one line per block. */
function textLines(html) {
  return String(html ?? "")
    .replace(/<\/(p|div|li|tr|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean);
}
const isWhisper = (m) => Array.isArray(m?.whisper) ? m.whisper.length > 0 : listOf(m?.whisper).length > 0;

/** `deps = { isGm, getCombat, getPending, apply, messages }`; `messages()` lists chat messages `{ id, content, whisper }` (defaults read `game`). */
export function createRunCandidateApi(deps = {}) {
  let inFlight = false;
  return {
    async runCandidate(combatId, opts = {}) {
      const isGm = deps.isGm ?? activeGm;
      const getCombat = deps.getCombat ?? ((id) => globalThis.game?.combats?.get?.(id));
      const messagesNow = deps.messages ?? (() => listOf(globalThis.game?.messages));
      if (!isGm()) throw refuse("runCandidate is GM only");
      const combat = getCombat(combatId ?? globalThis.game?.combat?.id);
      if (!combat) throw refuse(`no combat "${combatId}"`);
      assertScratchHeldCombat(combat, "run a candidate", { requireZz: true });
      const combatant = combat.combatant;
      if (!combatant) throw refuse("the combat has no current combatant");
      if (opts?.combatantId && opts.combatantId !== combatant.id) throw refuse(`"${opts.combatantId}" is not the current combatant`);
      const actor = combatant.actor;
      // #4380: only a flagged zz clone with a token on this held scene plays as a player character; every other character, Party member and player-owned actor stays refused.
      const scratchPlayer = isScratchPlayerActor(actor, combat.scene, { partyMemberIds: (deps.partyMemberIds ?? partyMemberIdsNow)() });
      if (!actor || (!scratchPlayer && (actor.type === "character" || actor.type === "party"))) throw refuse("the current combatant is a character or a Party member");
      if (!scratchPlayer && actor.hasPlayerOwner) throw refuse("the current combatant's actor is player-owned");
      if (!scratchPlayer && !scratchActorIds(combat.scene).includes(actor.id)) throw refuse("the current combatant's actor is not recorded in this scratch scene's scratch.actorIds");
      if (inFlight) throw refuse("a candidate is already running (a second call)");
      inFlight = true;
      try {
        const pending = await deps.getPending(combat);
        if (!pending || pending.combatantId !== combatant.id) throw refuse("no pending turn for the current combatant");
        const candidates = Array.isArray(pending.candidates) ? pending.candidates : [];
        let picked;
        if (opts?.candidateId) {
          picked = candidates.find((c) => c.id === opts.candidateId);
          if (!picked) throw refuse(`no candidate with id "${opts.candidateId}"; the candidates are: ${listing(candidates)}`);
        } else if (typeof opts?.name === "string" && opts.name) {
          const named = candidates.filter((c) => nameOf(c) === opts.name);
          if (!named.length) throw refuse(`no candidate named "${opts.name}"; the candidates are: ${listing(candidates)}`);
          if (named.length > 1) throw refuse(`more than one candidate named "${opts.name}" (use candidateId); the candidates are: ${listing(candidates)}`);
          picked = named[0];
        } else {
          throw refuse(`give a candidateId or a name; the candidates are: ${listing(candidates)}`);
        }
        const seen = new Set(messagesNow().map((m) => m.id));
        const next = await deps.apply(combat, combatant.id, picked.id, null);
        const created = messagesNow().filter((m) => !seen.has(m.id));
        return {
          ok: true,
          ran: next !== null && next !== undefined,
          candidate: { id: picked.id, type: picked.type ?? null, name: nameOf(picked) },
          messages: created.map((m) => m.id),
          notes: created.filter(isWhisper).flatMap((m) => textLines(m.content)).slice(0, MAX_NOTES),
          round: combat.round ?? null,
          turn: combat.turn ?? null,
        };
      } finally {
        inFlight = false;
      }
    },
  };
}
