/**
 * #973: the module's Region behavior type "pf2e-dungeon-crawl.terrain" (the
 * kind-only passability vocabulary plus the #984 zone parameters). Difficulty
 * itself comes from PF2e's `environmentFeature` and Foundry's native
 * `modifyMovementCost` behaviors, which terrain.mjs also reads. The class is
 * built lazily from Foundry's globals so this file imports outside Foundry
 * (tests stub `foundry`). Declared under `documentTypes.RegionBehavior` in
 * module.json, like PF2e declares `environmentFeature`.
 */
import { TERRAIN_BEHAVIOR_TYPE, TERRAIN_KINDS } from "./terrain.mjs";

const MODES = ["land", "fly", "swim", "burrow", "climb"];

export function buildTerrainRegionBehaviorType() {
  const Base = foundry.data.regionBehaviors?.RegionBehaviorType ?? foundry.abstract.TypeDataModel;
  return class TerrainRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["PF2EDC.Region.Terrain"];

    static defineSchema() {
      const { StringField, NumberField, ArrayField, BooleanField, SchemaField } = foundry.data.fields;
      return {
        kind: new StringField({ required: true, blank: false, choices: [...TERRAIN_KINDS], initial: "rubble", label: "PF2EDC.Region.Terrain.Kind", hint: "PF2EDC.Region.Terrain.KindHint" }),
        // Zone parameters (#984): only meaningful for temporary prose zones.
        balanceDC: new NumberField({ required: false, nullable: true, integer: true, min: 0, initial: null }),
        appliesToModes: new ArrayField(new StringField({ required: true, blank: false, choices: MODES }), { required: false, nullable: true, initial: null }),
        excludeSourceTokenId: new StringField({ required: false, nullable: true, blank: false, initial: null }),
        // #1702: when set, the zone is difficult terrain only to creatures that are enemies of this token.
        enemyOnlyOfTokenId: new StringField({ required: false, nullable: true, blank: false, initial: null }),
        // #1762: a difficulty level per movement mode (1 difficult, 2 greater) and a Speed that exempts its owner.
        levels: new SchemaField(Object.fromEntries(MODES.map((m) => [m, new NumberField({ required: false, nullable: true, integer: true, min: 0, max: 2, initial: null })])), { required: false, nullable: true, initial: null }),
        exemptIfSpeed: new StringField({ required: false, nullable: true, blank: false, choices: ["fly", "swim", "climb", "burrow"], initial: null }),
        // #1201: meaningful only with kind "water": a creature ending its movement here
        // starts holding its breath (submerged-regions.mjs); surface water leaves it off.
        submerged: new BooleanField({ required: false, nullable: false, initial: false, label: "PF2EDC.Region.Terrain.Submerged" }),
      };
    }
  };
}

/** Registers the behavior at `init`. Returns the class. */
export function registerTerrainRegionBehavior(config = globalThis.CONFIG) {
  const Type = buildTerrainRegionBehaviorType();
  config.RegionBehavior.dataModels[TERRAIN_BEHAVIOR_TYPE] = Type;
  config.RegionBehavior.typeIcons[TERRAIN_BEHAVIOR_TYPE] = "fa-solid fa-mountain";
  config.RegionBehavior.typeLabels[TERRAIN_BEHAVIOR_TYPE] = "PF2EDC.Region.Terrain.Label";
  return Type;
}
