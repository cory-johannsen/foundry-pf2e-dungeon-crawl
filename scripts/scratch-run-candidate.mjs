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
export const listOf = (c) => {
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
export function textLines(html) {
  return String(html ?? "")
    .replace(/<\/(p|div|li|tr|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean);
}
export const isWhisper = (m) => Array.isArray(m?.whisper) ? m.whisper.length > 0 : listOf(m?.whisper).length > 0;

/** `deps = { isGm, getCombat, getPending, apply, messages, partyMemberIds, registry, answer, burstCenters?, setCenter?, clearCenter? }` (#4483: the last three serve `centerId`: a burst candidate runs centred on the named foe, see scratch-burst-centers.mjs); `messages()` lists chat messages `{ id, content, whisper }` (defaults read `game`). */
export function createRunCandidateApi(deps = {}) {
  let inFlight = false;
  return {
    /**
     * #4380: answers the open reaction prompt of a scratch player character (a flagged zz clone, `isScratchPlayerActor`) as the GM, through the module's own prompt registry
     * (`deps.registry.openFor`, `deps.answer(promptId, choiceId, user)`): `{ reactorId, choiceId }` (null or "decline" declines) or `{ reactorId, name }` (an option's label, or "Decline").
     * The same guards as runCandidate run first; a refusal throws and answers nothing. The reactor's combatant must NOT be agent-controlled for a prompt to open (the verifier turns its
     * AI control off in the tracker); the refusal says so. No setting is written.
     */
    async answerReaction(combatId, opts = {}) {
      const isGm = deps.isGm ?? activeGm;
      const getCombat = deps.getCombat ?? ((id) => globalThis.game?.combats?.get?.(id));
      const why = (m) => new Error(`holdAi: ${m}; refusing to answer a reaction, nothing run`);
      if (!isGm()) throw why("answerReaction is GM only");
      const combat = getCombat(combatId ?? globalThis.game?.combat?.id);
      if (!combat) throw why(`no combat "${combatId}"`);
      assertScratchHeldCombat(combat, "answer a reaction", { requireZz: true });
      const reactor = listOf(combat.combatants).find((c) => c?.id === opts?.reactorId);
      if (!reactor) throw why(`no combatant "${opts?.reactorId}" in this combat`);
      if (!isScratchPlayerActor(reactor.actor, combat.scene, { partyMemberIds: (deps.partyMemberIds ?? partyMemberIdsNow)() })) throw why("the reactor is not a scratch player character (a flagged zz clone with a token on this scene)");
      const open = deps.registry?.openFor?.({ combatId: combat.id, reactorId: reactor.id }) ?? null;
      if (!open) {
        const ai = reactor.getFlag?.(MODULE_ID, "agentControlled") ? "; the reactor's combatant is still agent-controlled: turn off its AI control in the tracker first, or no prompt can open" : "";
        throw why(`no open reaction prompt for "${reactor.name}"${ai}`);
      }
      const labels = open.optionLabels ?? {};
      const choices = open.optionIds.map((id) => `${id} (${labels[id] ?? id})`).join("; ");
      let choiceId;
      if (opts?.choiceId !== undefined) {
        choiceId = opts.choiceId === null || opts.choiceId === "decline" ? null : String(opts.choiceId);
      } else if (typeof opts?.name === "string" && opts.name) {
        if (opts.name === "Decline") choiceId = null;
        else {
          const hit = open.optionIds.filter((id) => (labels[id] ?? id) === opts.name);
          if (hit.length !== 1) throw why(`${hit.length ? "more than one" : "no"} open option named "${opts.name}"; the open choices are: ${choices}, or Decline`);
          choiceId = hit[0];
        }
      } else {
        throw why(`give a choiceId or a name; the open choices are: ${choices}, or Decline`);
      }
      if (choiceId !== null && !open.optionIds.includes(choiceId)) throw why(`no open option "${choiceId}"; the open choices are: ${choices}, or Decline`);
      const settled = (deps.answer ?? (() => false))(open.promptId, choiceId, globalThis.game?.user);
      if (!settled) throw why(`the prompt "${open.promptId}" did not accept the answer (already settled?)`);
      return { ok: true, promptId: open.promptId, choiceId, source: choiceId === null ? "declined" : "player" };
    },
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
        // #4483: `centerId` runs a burst candidate centred on the foe the caller names; validated BEFORE anything is set or run.
        let centered = null;
        if (opts?.centerId !== undefined) {
          if (typeof opts.centerId !== "string" || !opts.centerId) throw refuse("centerId must be a combatant id string");
          if (!deps.burstCenters || !deps.setCenter) throw refuse("centerId is not available here");
          const found = await deps.burstCenters(combat, combatant, picked);
          if (!found) throw refuse(`this candidate has no burst centre (${picked.id}); centerId applies to a basic burst or a cast area spell centred on a foe`);
          centered = found.legal.find((l) => l.id === opts.centerId);
          if (!centered) throw refuse(`"${opts.centerId}" is not a legal centre for ${picked.id}; the legal centres are: ${found.legal.map((l) => `${l.id} (${l.name})`).join("; ") || "none"}`);
          deps.setCenter(combat.id, combatant.id, picked.id, centered.patch);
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
          ...(centered ? { center: { id: centered.id, name: centered.name }, affectedIds: centered.affectedIds, alliesCaught: centered.alliesCaught } : {}),
        };
      } finally {
        if (opts?.centerId !== undefined) deps.clearCenter?.(combat.id); // #4483: a one-shot override never outlives the call
        inFlight = false;
      }
    },
  };
}
