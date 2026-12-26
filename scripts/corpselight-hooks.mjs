/**
 * #2301: the Foundry-touching half of the Corpselight (corpselight.mjs holds the pure state and rules): the Claim Corpse execution, the
 * collapse of a merged corpselight at 0 HP (called from the module's defeat seam), and the wisp-form turn bookkeeping (called from the
 * `pf2e.startTurn` / `pf2e.endTurn` hooks). This file never imports the combat core: the claim is handed the corpse the core's own
 * `eligibleCorpsesFor` re-resolved, and the end-of-turn defeat is injected.
 *
 * The claim: effect and merge flag first (what a failure must undo), then the corpselight takes the corpse's cell, heals 3d6, the corpse token
 * is hidden (not deleted: its loot and record stay) and its record is stamped `claimedByCorpselightAt`. Any failure logs, undoes the merge
 * flag and effect and puts the token back, and the claim is refused with a GM note.
 */
import { applyNpcSelfHeal } from "./combat-primitives.mjs";
import { agentSelfEffectSource } from "./combat-leaves.mjs";
import {
  MERGE_FLAG, WISP_TURN_FLAG, WISP_FLAT_DC, chooseClaimEffect, claimWindowOpen, collapseOutcome, isCorpselight, isWispForm, readMerge, sceneIsSunlit, wispLossFails,
} from "./corpselight.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { placeToken } from "./scripted-move.mjs"; // #3820

const MODULE_ID = "pf2e-dungeon-crawl";
const CORPSE_FLAG = "corpse";
const CLAIM_SIZES = new Set(["sm", "med"]);
const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
const worldNow = () => globalThis.game?.time?.worldTime;

/** Whether the corpselight may be OFFERED Claim Corpse now: in wisp form and not in sunlight (an unreadable scene is allowed; the use then carries a note). */
export function claimOffered(combat, combatant) {
  return isWispForm(combatant?.actor) && sceneIsSunlit(combat?.scene) !== true;
}

/** Best-effort undo of a partly applied claim; never throws. */
async function undoClaim({ actor, token, from, corpseToken, effectId, flagged, hidden, stamped, record }) {
  const attempt = async (step, fn) => {
    try {
      await fn();
    } catch (err) {
      console.error(`${MODULE_ID} | #2301: undoing the claim (${step}) failed:`, err?.message ?? err);
    }
  };
  if (stamped) await attempt("stamp", () => corpseToken.setFlag(MODULE_ID, CORPSE_FLAG, record));
  if (hidden) await attempt("unhide", () => corpseToken.update({ hidden: false }));
  if (from) await attempt("token", () => placeToken(token, { x: from.x, y: from.y }));
  if (flagged) await attempt("flag", () => clearFlag(actor, MODULE_ID, MERGE_FLAG));
  if (effectId) await attempt("effect", () => actor.deleteEmbeddedDocuments("Item", [effectId]));
}

/**
 * Claim Corpse. `corpse` is one of `eligibleCorpsesFor`'s results (`{ tokenId, token, record }`), already filtered for size, adjacency and the
 * 24-hour window; this re-reads the prerequisites that depend on the corpselight and the scene. Resolves `{ performed, text, tone, gmNote? }`
 * and never throws; `{ performed: false }` spends nothing.
 */
export async function applyNpcClaimCorpse(combat, combatant, item, descriptor, corpse) {
  const actor = combatant?.actor;
  const token = combatant?.token;
  const now = worldNow();
  const record = corpse?.record;
  if (!actor || !token || !corpse?.token || !record) return { performed: false };
  if (!isWispForm(actor) || !claimWindowOpen(record, now) || !CLAIM_SIZES.has(record.size)) return { performed: false };
  const sunlit = sceneIsSunlit(combat?.scene);
  if (sunlit === true) return { performed: false };
  const kind = chooseClaimEffect(record);
  const state = { actor, token, corpseToken: corpse.token, record, from: null, effectId: null, flagged: false, hidden: false, stamped: false };
  let healed = 0;
  try {
    const effect = await fromUuid(kind === "skeletal" ? descriptor.params.skeletalUuid : descriptor.params.fleshyUuid);
    if (typeof effect?.toObject !== "function") return { performed: false };
    const [made] = await actor.createEmbeddedDocuments("Item", [agentSelfEffectSource(combatant, item, effect)]);
    state.effectId = made?.id ?? null;
    await actor.setFlag(MODULE_ID, MERGE_FLAG, { corpseTokenId: corpse.tokenId, corpseActorId: corpse.token.actor?.id ?? null, effectKind: kind, effectItemId: state.effectId, claimedAt: now });
    state.flagged = true;
    state.from = { x: token.x, y: token.y };
    await placeToken(token, { x: corpse.token.x ?? record.x, y: corpse.token.y ?? record.y });
    const heal = await applyNpcSelfHeal(combatant, item, { params: { formula: descriptor.params.formula } });
    if (!heal?.performed) throw new Error("the healing failed");
    healed = heal.healed ?? 0;
    await corpse.token.update({ hidden: true });
    state.hidden = true;
    await corpse.token.setFlag(MODULE_ID, CORPSE_FLAG, { ...record, claimedByCorpselightAt: now });
    state.stamped = true;
    return {
      performed: true,
      text: `merges with the ${record.name ?? "corpse"} corpse and regains ${healed} HP (${kind === "skeletal" ? "Skeletal" : "Fleshy"})`,
      tone: "success",
      ...(sunlit === null ? { gmNote: "Claim Corpse: the scene's lighting could not be read; Sunlight Powerlessness: confirm the corpselight is not in sunlight." } : {}),
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #2301: Claim Corpse failed:`, err?.message ?? err);
    await undoClaim(state);
    return { performed: false, gmNote: `Claim Corpse could not be completed (${err?.message ?? err}); nothing was claimed.` };
  }
}

/**
 * At 0 HP a corpselight merged with a corpse is reduced to 1 HP instead: the effect ends, the merge is cleared, the corpse token is unhidden
 * (the corpselight already stands where the corpse was) and the corpselight emerges in wisp form. Called from the defeat seam BEFORE any
 * defeat is recorded. Resolves true when it handled the drop (the caller then does not defeat the combatant); never throws.
 */
export async function collapseMergedCorpselight(target) {
  const actor = target?.actor;
  const outcome = collapseOutcome(actor);
  if (!outcome) return false;
  try {
    await actor.update({ "system.attributes.hp.value": outcome.hp });
    if (outcome.effectItemId) await actor.deleteEmbeddedDocuments("Item", [outcome.effectItemId]);
    await clearFlag(actor, MODULE_ID, MERGE_FLAG);
    const scene = (target.parent ?? target.combat)?.scene;
    const corpseToken = outcome.corpseTokenId ? scene?.tokens?.get?.(outcome.corpseTokenId) : null;
    if (corpseToken) await corpseToken.update({ hidden: false });
    await ChatMessage.create({ content: `${esc(target.name ?? actor.name)}: the corpse collapses and the corpselight emerges in wisp form (1 Hit Point).` });
  } catch (err) {
    console.error(`${MODULE_ID} | #2301: collapsing the merged corpselight failed:`, err?.message ?? err);
  }
  return true;
}

/** `pf2e.startTurn`: records whether the corpselight starts its turn in wisp form (the end-of-turn flat check applies only to one that did). */
export async function markWispTurnStart(combatant) {
  const actor = combatant?.actor;
  if (!isCorpselight(actor)) return;
  try {
    await actor.setFlag(MODULE_ID, WISP_TURN_FLAG, isWispForm(actor));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2301: recording the wisp turn start failed:`, err?.message ?? err);
  }
}

/**
 * `pf2e.endTurn`: "a corpselight that starts its turn in wisp form must attempt a flat DC 16 check at the end of its turn; if it fails, it loses 1 Hit
 * Point". The loss is a direct HP reduction (HP loss, not damage: no resistances or weaknesses), and a wisp at 0 HP is destroyed through the
 * injected defeat. Skipped for one that did not start in wisp form or has merged since. Resolves the card line, or null when nothing applied.
 */
export async function wispEndOfTurn(combat, combatant, { applyDefeat } = {}) {
  const actor = combatant?.actor;
  if (!isCorpselight(actor) || !isWispForm(actor) || actor.getFlag?.(MODULE_ID, WISP_TURN_FLAG) !== true) return null;
  try {
    const roll = await new Roll("1d20").evaluate();
    const total = Number(roll.total);
    await roll.toMessage?.({ flavor: `${combatant.name ?? actor.name}: Wisp Form, flat check DC ${WISP_FLAT_DC} at the end of its turn` });
    if (!wispLossFails(total)) return null;
    const hp = Number(actor.system?.attributes?.hp?.value);
    if (!Number.isFinite(hp)) return null;
    await actor.update({ "system.attributes.hp.value": Math.max(0, hp - 1) });
    const line = `${combatant.name ?? actor.name} loses 1 HP in wisp form (flat check ${total} vs DC ${WISP_FLAT_DC}).`;
    await ChatMessage.create({ content: esc(line) });
    if (hp - 1 <= 0) await applyDefeat?.(combatant);
    return line;
  } catch (err) {
    console.error(`${MODULE_ID} | #2301: the wisp-form end-of-turn check failed:`, err?.message ?? err);
    return null;
  }
}

export { readMerge };
