import { creaturesInEmanation, creaturesInShapeAt } from "./combat-leaves-2.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * #4383: the segment views the ability's own area catches (creaturesInEmanation / creaturesInShapeAt, the finders #2530 made segment-aware), or [] for an ability with no
 * emanation or burst (a single target, a cone, a line: those routes keep their own handling). The burst is centred on the aimed opponent's token like the #4306 note.
 */
export function areaCaughtViews(combat, combatant, descriptor, candidate) {
  try {
    const shape = descriptor.shape;
    if (shape?.areaType === "emanation") return creaturesInEmanation(combat, combatant, { area: { distanceFeet: shape.distanceFeet } });
    if (shape?.areaType === "burst") {
      const centre = (combat.combatants?.get?.(candidate?.centerId) ?? Array.from(combat.combatants ?? []).find((c) => c.id === candidate?.centerId))?.token;
      return centre ? creaturesInShapeAt(combat, centre, { feet: shape.distanceFeet, exclude: [] }) : [];
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #4383: measuring the area for ${descriptor?.name ?? "an ability"} failed; one save per creature:`, err?.message);
  }
  return [];
}

