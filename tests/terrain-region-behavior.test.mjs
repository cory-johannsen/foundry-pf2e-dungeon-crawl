import { describe, it, expect, beforeEach, vi } from "vitest";
import { buildTerrainRegionBehaviorType, registerTerrainRegionBehavior } from "../scripts/terrain-region-behavior.mjs";
import { TERRAIN_KINDS, TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";
import { readFileSync } from "node:fs";

class Field { constructor(options = {}) { this.options = options; } }
class StringField extends Field {}
class NumberField extends Field {}
class ArrayField extends Field { constructor(element, options) { super(options); this.element = element; } }
class BooleanField extends Field {}
class SchemaField extends Field { constructor(fields, options) { super(options); this.fields = fields; } }

beforeEach(() => {
  globalThis.foundry = {
    data: { fields: { StringField, NumberField, ArrayField, BooleanField, SchemaField }, regionBehaviors: { RegionBehaviorType: class {} } },
    abstract: { TypeDataModel: class {} },
  };
});

describe("TerrainRegionBehaviorType (#973, #984)", () => {
  it("#1762: defines optional levels (per mode) and exemptIfSpeed", () => {
    const schema = buildTerrainRegionBehaviorType().defineSchema();
    expect(Object.keys(schema.levels.fields).sort()).toEqual(["burrow", "climb", "fly", "land", "swim"]);
    expect(schema.exemptIfSpeed.options.initial).toBeNull();
  });

  it("defines the kind (every vocabulary kind, incl. uneven) plus the zone parameters", () => {
    const schema = buildTerrainRegionBehaviorType().defineSchema();
    expect(Object.keys(schema).sort()).toEqual(["appliesToModes", "balanceDC", "enemyOnlyOfTokenId", "excludeSourceTokenId", "exemptIfSpeed", "kind", "levels", "submerged"]);
    // #1201: a water Region can start creatures holding their breath; off by default.
    expect(schema.submerged.options).toMatchObject({ required: false, nullable: false, initial: false });
    expect(schema.kind.options.choices).toEqual(TERRAIN_KINDS);
    expect(schema.kind.options.choices).toContain("uneven");
    expect(schema.balanceDC.options.nullable).toBe(true);
    expect(schema.appliesToModes.element.options.choices).toEqual(["land", "fly", "swim", "burrow", "climb"]);
  });

  it("registers the data model, icon and label under the module's behavior type", () => {
    const config = { RegionBehavior: { dataModels: {}, typeIcons: {}, typeLabels: {} } };
    const Type = registerTerrainRegionBehavior(config);
    expect(TERRAIN_BEHAVIOR_TYPE).toBe("pf2e-dungeon-crawl.terrain");
    expect(config.RegionBehavior.dataModels[TERRAIN_BEHAVIOR_TYPE]).toBe(Type);
    expect(config.RegionBehavior.typeIcons[TERRAIN_BEHAVIOR_TYPE]).toBeTruthy();
    expect(config.RegionBehavior.typeLabels[TERRAIN_BEHAVIOR_TYPE]).toBe("PF2EDC.Region.Terrain.Label");
  });

  it("module.json declares the RegionBehavior subtype and the label key exists", () => {
    const manifest = JSON.parse(readFileSync("module.json", "utf8"));
    expect(manifest.documentTypes.RegionBehavior).toHaveProperty("terrain");
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    expect(lang["PF2EDC.Region.Terrain.Label"]).toBeTruthy();
  });
});
