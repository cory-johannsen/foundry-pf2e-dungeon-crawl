import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildSceneMarkerRegionBehaviorType, registerSceneMarkerRegionBehavior } from "../scripts/scene-marker-region-behavior.mjs";
import { SCENE_MARKER_BEHAVIOR_TYPE } from "../scripts/scene-marker.mjs";

class Field { constructor(options = {}) { this.options = options; } }
class StringField extends Field {}

beforeEach(() => {
  globalThis.foundry = {
    data: { fields: { StringField }, regionBehaviors: { RegionBehaviorType: class {} } },
    abstract: { TypeDataModel: class {} },
  };
});

describe("SceneMarkerRegionBehaviorType (#1935)", () => {
  it("defines a required, non-blank slug with a kebab-case validator", () => {
    const schema = buildSceneMarkerRegionBehaviorType().defineSchema();
    expect(Object.keys(schema)).toEqual(["slug"]);
    expect(schema.slug.options).toMatchObject({ required: true, blank: false });
    const v = schema.slug.options.validate;
    expect(v("wax-cauldron")).toBeTruthy();
    expect(v("Wax Cauldron")).toBeFalsy();
    expect(v("-x")).toBeFalsy();
  });
  it("registers the data model, icon and label under the module's behavior type", () => {
    const config = { RegionBehavior: { dataModels: {}, typeIcons: {}, typeLabels: {} } };
    const Type = registerSceneMarkerRegionBehavior(config);
    expect(SCENE_MARKER_BEHAVIOR_TYPE).toBe("pf2e-dungeon-crawl.sceneMarker");
    expect(config.RegionBehavior.dataModels[SCENE_MARKER_BEHAVIOR_TYPE]).toBe(Type);
    expect(config.RegionBehavior.typeIcons[SCENE_MARKER_BEHAVIOR_TYPE]).toBeTruthy();
    expect(config.RegionBehavior.typeLabels[SCENE_MARKER_BEHAVIOR_TYPE]).toBe("PF2EDC.Region.SceneMarker.Label");
  });
  it("module.json declares the subtype and the lang strings exist", () => {
    const manifest = JSON.parse(readFileSync("module.json", "utf8"));
    expect(manifest.documentTypes.RegionBehavior).toHaveProperty("sceneMarker");
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    expect(lang["PF2EDC.Region.SceneMarker.Label"]).toBe("Dungeon Crawl Scene Marker");
    expect(lang["PF2EDC.Region.SceneMarker.Slug"]).toBe("Marker slug");
  });
});
