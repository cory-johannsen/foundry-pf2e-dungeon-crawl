/**
 * #3339: a Take Cover effect ends "when you move from your current space, use an attack action, become unconscious" (pf2e 8.7.2 Take Cover);
 * the combat end is the sweep (the effect is flagged `endsWithCombat`, see take-cover.mjs). Three hooks, active GM client only, so one client
 * removes it once:
 *  - updateToken: a position change (x, y or a `_movement` record; placement.mjs `isPositionChange`) on the token of a creature that has one.
 *    A rotation or other change leaves it. Forced movement counts ("move from your current space"), and so does a resnap of a drifted token.
 *  - createChatMessage: an attack roll or spell attack roll by the creature (`flags.pf2e.context.type`). A reaction Strike counts too, which is
 *    stricter than "attack action"; the module cannot tell it apart from the roll alone (named limit).
 *  - createItem: an Unconscious condition item on the creature.
 * Only effects this module flagged `takeCover` are removed; a system Effect: Cover is never touched. Never imports dungeon-combat.mjs.
 */
import { takeCoverEffectsOf, MODULE_ID } from "./take-cover-level.mjs";
import { isPositionChange } from "./placement.mjs";

const isGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;

async function endTakeCover(actor, why) {
  try {
    const effects = takeCoverEffectsOf(actor);
    if (!effects.length) return false;
    await actor.deleteEmbeddedDocuments("Item", effects.map((e) => e.id));
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3339: ending Take Cover (${why}) failed:`, err?.message ?? err);
    return false;
  }
}

/** updateToken: ends the mover's Take Cover. */
export async function onTakeCoverTokenUpdated(tokenDoc, changes) {
  try {
    if (!isGm() || !changes || !isPositionChange(changes)) return false;
    return await endTakeCover(tokenDoc?.actor, "moved");
  } catch {
    return false;
  }
}

const ATTACK_ROLLS = new Set(["attack-roll", "spell-attack-roll"]);

/** createChatMessage: ends the attacker's Take Cover. */
export async function onTakeCoverChatMessage(message) {
  try {
    if (!isGm() || !ATTACK_ROLLS.has(message?.flags?.pf2e?.context?.type)) return false;
    const actor = message.actor ?? message.token?.actor ?? globalThis.game?.actors?.get?.(message.speaker?.actor);
    return await endTakeCover(actor, "attacked");
  } catch {
    return false;
  }
}

/** createItem: ends it when the creature falls unconscious. */
export async function onTakeCoverItemCreated(item) {
  try {
    if (!isGm() || item?.type !== "condition" || (item.slug ?? item.system?.slug) !== "unconscious") return false;
    return await endTakeCover(item.parent, "unconscious");
  } catch {
    return false;
  }
}

export function registerTakeCoverHooks(hooks = globalThis.Hooks) {
  hooks.on("updateToken", (tokenDoc, changes) => onTakeCoverTokenUpdated(tokenDoc, changes));
  hooks.on("createChatMessage", (message) => onTakeCoverChatMessage(message));
  hooks.on("createItem", (item) => onTakeCoverItemCreated(item));
}
