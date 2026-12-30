/**
 * #4316: TEST/VERIFICATION entry point (`module.api.testing.disableHazard(sceneId, { actorId, skill, hazardTokenId? })`): runs the production disable attempt
 * (`attemptTrapDisableForScene`, trap-combat.mjs) exactly as a player's click does, from the relay GM, so a hazard's disable path (#3450's Dance of Death) can be checked live.
 * It calls the attempt UNCHANGED as `attempt(sceneId, actorId, skill, {})` with no `requestingUserId` (the trusted direct GM-client call); it sets no DC, invents no skill and
 * adds no rule. Every guard runs BEFORE the attempt and a refusal throws ("holdAi: ... refusing ..., nothing run"): the active GM client; a scene flagged `holdAi`, named `zz...`
 * and not real play (a scratch DUNGEON scene counts, #4284); an attempter recorded in the scene's `scratch.actorIds` that is no character, Party member or player-owned actor;
 * EXACTLY ONE live trap hazard token on the scene (the filter the attempt itself applies: `trapHazard`, not `trapSpent`, actor not `trapTriggered`), which `hazardTokenId` must
 * name when given (two live hazards refuse as ambiguous: the attempt picks the first itself); and no other call in flight. No model call; no setting is read or written.
 * A leaf: imports the scratch guard only; reads `game` inside calls.
 */
import { assertScratchHeldScene } from "./scratch-hazard-turn.mjs";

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
const refuse = (why) => new Error(`holdAi: ${why}; refusing to drive a disable attempt, nothing run`);
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
const scratchActorIds = (scene) => (Array.isArray(flagOf(scene, "scratch")?.actorIds) ? flagOf(scene, "scratch").actorIds : []);

/** The tokens the production attempt would pick from (trap-combat.mjs attemptTrapDisableForScene's own filter). */
const liveHazards = (scene) => listOf(scene?.tokens).filter((t) => flagOf(t, "trapHazard") && !flagOf(t, "trapSpent") && !flagOf(t.actor, "trapTriggered"));

function textLines(html) {
  return String(html ?? "")
    .replace(/<\/(p|div|li|tr|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean);
}

/** `deps = { isGm, attempt, messages }`: `attempt` is the production `attemptTrapDisableForScene`; `messages()` lists chat messages `{ id, content, rolls }` (defaults read `game`). */
export function createDisableHazardApi(deps = {}) {
  let inFlight = false;
  return {
    async disableHazard(sceneId, opts = {}) {
      const isGm = deps.isGm ?? activeGm;
      const messagesNow = deps.messages ?? (() => listOf(globalThis.game?.messages));
      if (!isGm()) throw refuse("disableHazard is GM only");
      const scene = globalThis.game?.scenes?.get?.(sceneId);
      if (!scene) throw refuse(`no scene "${sceneId}"`);
      assertScratchHeldScene(scene, "drive a disable attempt", { requireZz: true });
      const { actorId, skill, hazardTokenId } = opts ?? {};
      if (typeof actorId !== "string" || !actorId) throw refuse("give an actorId");
      if (typeof skill !== "string" || !skill) throw refuse("give a skill");
      const actor = globalThis.game?.actors?.get?.(actorId);
      if (!actor) throw refuse(`no actor "${actorId}"`);
      if (actor.type === "character" || actor.type === "party") throw refuse("the attempter is a character or a Party member");
      if (listOf(globalThis.game?.actors?.party?.members).some((m) => m?.id === actor.id)) throw refuse("the attempter is a Party member");
      if (actor.hasPlayerOwner) throw refuse("the attempter is a player-owned actor");
      if (!scratchActorIds(scene).includes(actor.id)) throw refuse("the attempter is not recorded in this scratch scene's scratch.actorIds");
      const live = liveHazards(scene);
      const names = live.map((t) => `${t.id} (${t.actor?.name ?? "?"})`).join("; ");
      if (!live.length) throw refuse("the scene has none live trap hazard (spent, triggered or absent)");
      if (live.length > 1) throw refuse(`the scene has more than one live trap hazard (ambiguous: the attempt picks the first itself): ${names}`);
      const hazard = live[0];
      if (hazardTokenId !== undefined && hazardTokenId !== hazard.id) throw refuse(`hazardTokenId "${hazardTokenId}" is not the scene's one live hazard (${names})`);
      if (inFlight) throw refuse("a disable attempt is already running (a second call)");
      inFlight = true;
      try {
        const seen = new Set(messagesNow().map((m) => m.id));
        const result = await deps.attempt(sceneId, actor.id, skill, {});
        const created = messagesNow().filter((m) => !seen.has(m.id));
        const combat = listOf(globalThis.game?.combats).find((c) => c?.scene?.id === scene.id);
        const rolled = [...created].reverse().find((m) => Number.isFinite(listOf(m?.rolls)[0]?.total));
        return {
          ok: true,
          ran: result !== null && result !== undefined,
          ...(result ? {} : { reason: actor.skills?.[skill] ? "in-flight" : "no-skill" }),
          hazard: { id: hazard.id, name: hazard.actor?.name ?? null },
          result: result ? { outcome: result.outcome ?? null, total: rolled ? listOf(rolled.rolls)[0].total : null, dc: result.dc ?? null, disabled: !!result.disabled, skill: result.skill ?? skill } : null,
          spent: !!flagOf(hazard, "trapSpent"),
          triggered: !!flagOf(hazard.actor, "trapTriggered"),
          messages: created.map((m) => m.id),
          notes: created.flatMap((m) => textLines(m.content)).slice(0, MAX_NOTES),
          round: combat?.round ?? null,
          turn: combat?.turn ?? null,
        };
      } finally {
        inFlight = false;
      }
    },
  };
}
