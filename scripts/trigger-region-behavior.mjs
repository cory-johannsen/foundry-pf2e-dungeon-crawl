/**
 * #1611: the module's Region behavior type "pf2e-dungeon-crawl.trigger". It
 * subscribes to Foundry's native tokenEnter / tokenTurnEnd / tokenExit region
 * events (they fire for any movement source, forced movement and teleports
 * included) and forwards each to one injected handler; the rune logic lives in
 * trigger-rune.mjs / dungeon-combat.mjs, so this file imports no combat code.
 * Built lazily from Foundry's globals so tests can stub `foundry`/`CONST`.
 * Declared under `documentTypes.RegionBehavior` in module.json.
 */
import { TRIGGER_BEHAVIOR_TYPE } from "./trigger-rune.mjs";

export { TRIGGER_BEHAVIOR_TYPE };

const MODULE_ID = "pf2e-dungeon-crawl";
let handler = null;

/** Sets the function every event is forwarded to: `({ event: "enter" | "turnEnd" | "exit", region, tokenDocument })`. */
export function setTriggerHandler(fn) {
  handler = typeof fn === "function" ? fn : null;
}

function forward(event) {
  return async function onRegionEvent(regionEvent) {
    try {
      const tokenDocument = regionEvent?.data?.token;
      if (!handler || !tokenDocument) return;
      await handler({ event, region: regionEvent.region ?? this?.parent, tokenDocument });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1611: trigger region ${event} handler failed:`, err?.message ?? err);
    }
  };
}

export function buildTriggerRegionBehaviorType() {
  const Base = foundry.data.regionBehaviors?.RegionBehaviorType ?? foundry.abstract.TypeDataModel;
  const events = globalThis.CONST?.REGION_EVENTS ?? {};
  return class TriggerRegionBehaviorType extends Base {
    static LOCALIZATION_PREFIXES = ["PF2EDC.Region.Trigger"];

    static defineSchema() {
      return {};
    }

    static events = {
      [events.TOKEN_ENTER ?? "tokenEnter"]: forward("enter"),
      [events.TOKEN_TURN_END ?? "tokenTurnEnd"]: forward("turnEnd"),
      [events.TOKEN_EXIT ?? "tokenExit"]: forward("exit"),
    };
  };
}

/** Registers the behavior at `init`. Returns the class. */
export function registerTriggerRegionBehavior(config = globalThis.CONFIG) {
  const Type = buildTriggerRegionBehaviorType();
  config.RegionBehavior.dataModels[TRIGGER_BEHAVIOR_TYPE] = Type;
  config.RegionBehavior.typeIcons[TRIGGER_BEHAVIOR_TYPE] = "fa-solid fa-bolt";
  config.RegionBehavior.typeLabels[TRIGGER_BEHAVIOR_TYPE] = "PF2EDC.Region.Trigger.Label";
  return Type;
}
