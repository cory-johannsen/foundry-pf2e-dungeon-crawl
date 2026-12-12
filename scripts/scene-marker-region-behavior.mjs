/**
 * #1935: the module's Region behavior type "pf2e-dungeon-crawl.sceneMarker": one
 * kebab-case slug labelling a GM-drawn Region (the large wax cauldron, the Cradle
 * of Lamashtu) so an NPC ability's `inMarker` requirement can find it. Built lazily
 * from Foundry's globals like terrain-region-behavior.mjs; declared under
 * `documentTypes.RegionBehavior` in module.json.
 */
import { SCENE_MARKER_BEHAVIOR_TYPE, SCENE_MARKER_SLUG_PATTERN } from "./scene-marker.mjs";

export function buildSceneMarkerRegionBehaviorType() {
  const Base = foundry.data.regionBehaviors?.RegionBehaviorType ?? foundry.abstract.TypeDataModel;
  return class SceneMarkerRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["PF2EDC.Region.SceneMarker"];

    static defineSchema() {
      const { StringField } = foundry.data.fields;
      return {
        slug: new StringField({
          required: true,
          blank: false,
          initial: "",
          label: "PF2EDC.Region.SceneMarker.Slug",
          validate: (value) => SCENE_MARKER_SLUG_PATTERN.test(String(value ?? "")),
          validationError: "must be kebab-case (lowercase letters, digits and hyphens)",
        }),
      };
    }
  };
}

/** Registers the behavior at `init`. Returns the class. */
export function registerSceneMarkerRegionBehavior(config = globalThis.CONFIG) {
  const Type = buildSceneMarkerRegionBehaviorType();
  config.RegionBehavior.dataModels[SCENE_MARKER_BEHAVIOR_TYPE] = Type;
  config.RegionBehavior.typeIcons[SCENE_MARKER_BEHAVIOR_TYPE] = "fa-solid fa-location-dot";
  config.RegionBehavior.typeLabels[SCENE_MARKER_BEHAVIOR_TYPE] = "PF2EDC.Region.SceneMarker.Label";
  return Type;
}
