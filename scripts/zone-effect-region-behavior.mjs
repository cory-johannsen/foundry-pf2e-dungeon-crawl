/**
 * #1762: the module's Region behavior type "pf2e-dungeon-crawl.zoneEffect". It
 * subscribes to Foundry's native tokenEnter / tokenExit region events (they fire
 * for any movement source, forced movement and teleports included) and forwards
 * each to one injected handler; the effect logic lives in prose-zones.mjs, so
 * this file imports no combat code. A copy of trigger-region-behavior.mjs's
 * pattern, built lazily from Foundry's globals so tests can stub `foundry`/`CONST`.
 * Declared under `documentTypes.RegionBehavior` in module.json.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
export const ZONE_EFFECT_BEHAVIOR_TYPE = `${MODULE_ID}.zoneEffect`;
let handler = null;

/** Sets the function every event is forwarded to: `({ event: "enter" | "exit", region, tokenDocument })`. */
export function setZoneEffectHandler(fn) {
  handler = typeof fn === "function" ? fn : null;
}

function forward(event) {
  return async function onRegionEvent(regionEvent) {
    try {
      const tokenDocument = regionEvent?.data?.token;
      if (!handler || !tokenDocument) return;
      await handler({ event, region: regionEvent.region ?? this?.parent, tokenDocument });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1762: zone effect region ${event} handler failed:`, err?.message ?? err);
    }
  };
}

export function buildZoneEffectRegionBehaviorType() {
  const Base = foundry.data.regionBehaviors?.RegionBehaviorType ?? foundry.abstract.TypeDataModel;
  const events = globalThis.CONST?.REGION_EVENTS ?? {};
  return class ZoneEffectRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["PF2EDC.Region.ZoneEffect"];

    static defineSchema() {
      return {};
    }

    static events = {
      [events.TOKEN_ENTER ?? "tokenEnter"]: forward("enter"),
      [events.TOKEN_EXIT ?? "tokenExit"]: forward("exit"),
    };
  };
}

/** Registers the behavior at `init`. Returns the class. */
export function registerZoneEffectRegionBehavior(config = globalThis.CONFIG) {
  const Type = buildZoneEffectRegionBehaviorType();
  config.RegionBehavior.dataModels[ZONE_EFFECT_BEHAVIOR_TYPE] = Type;
  config.RegionBehavior.typeIcons[ZONE_EFFECT_BEHAVIOR_TYPE] = "fa-solid fa-bolt-lightning";
  config.RegionBehavior.typeLabels[ZONE_EFFECT_BEHAVIOR_TYPE] = "PF2EDC.Region.ZoneEffect.Label";
  return Type;
}
