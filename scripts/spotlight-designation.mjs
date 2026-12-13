/**
 * #2271: the Theater Phantasm's Spotlight keeps ONE designation: "If it uses this ability again on a new target, the former creature loses its
 * spotlight." The single-ally executor creates the pack Effect: Spotlight on the new target and flags it `flags.pf2e-dungeon-crawl.spotlightSource`
 * with the designator's key; this file finds the designator's earlier effect on the scene's actors and ends it first. Pure over the scene's tokens
 * and their actors' effect items, apart from the delete calls; imports nothing from the combat core (#2388).
 *
 * The key is the designator's TOKEN id: an unlinked token's synthetic actor has its base actor's id, so two phantasms of one stat block would
 * otherwise end each other's designations.
 */
import { effectIsLinked } from "./linked-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const SPOTLIGHT_FLAG = "spotlightSource";

const nameOf = (a) => a?.name ?? a?.actor?.name ?? a?.id ?? "a creature";

/** The key a designation is flagged with: the designating combatant's token id, else its actor id. */
export function spotlightKeyOf(combatant) {
  return combatant?.token?.id ?? combatant?.tokenId ?? combatant?.actor?.id ?? null;
}

const effectsOf = (actor) => Array.from(actor?.itemTypes?.effect ?? Array.from(actor?.items ?? []).filter((i) => i?.type === "effect"));

/** Every `{ actor, effect }` on the scene's token actors that is the linked effect (by compendium source, or its pack name) carrying
 * `spotlightSource === sourceKey`. An actor shared by two tokens is read once. */
export function previousSpotlightEffects(scene, effectUuid, sourceKey, effectName = null) {
  const found = [];
  const seen = new Set();
  for (const token of Array.from(scene?.tokens ?? [])) {
    const actor = token?.actor;
    if (!actor || seen.has(actor.uuid ?? actor)) continue;
    seen.add(actor.uuid ?? actor);
    for (const effect of effectsOf(actor)) {
      if (effect?.flags?.[MODULE_ID]?.[SPOTLIGHT_FLAG] !== sourceKey) continue;
      if (effectIsLinked(effect, effectUuid, effectName)) found.push({ actor, effect });
    }
  }
  return found;
}

/** Ends the designator's earlier spotlight(s) before the new one is made. Returns the names of the creatures that lost one; one that cannot be
 * deleted is logged and left (never stops the new designation). */
export async function removePreviousSpotlight(scene, effectUuid, sourceKey, effectName = null) {
  const lost = [];
  for (const { actor, effect } of previousSpotlightEffects(scene, effectUuid, sourceKey, effectName)) {
    try {
      if (typeof effect.delete === "function") await effect.delete();
      else await actor.deleteEmbeddedDocuments("Item", [effect.id]);
      lost.push({ id: actor.id, name: nameOf(actor) });
    } catch (err) {
      console.error(`${MODULE_ID} | #2271: ending ${nameOf(actor)}'s spotlight failed:`, err?.message ?? err);
    }
  }
  return lost;
}

/** The effect source flagged as this designator's. */
export function withSpotlightSource(source, sourceKey) {
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], [SPOTLIGHT_FLAG]: sourceKey } } };
}

/** "<names> loses its spotlight" for the creatures (other than the new target) that lost one, or "". */
export function spotlightLossText(lost, targetId = null) {
  const names = lost.filter((l) => l.id !== targetId).map((l) => l.name);
  return names.length ? `${names.join(", ")} loses ${names.length === 1 ? "its" : "their"} spotlight` : "";
}
