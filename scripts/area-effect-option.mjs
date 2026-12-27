// #4005: the one rule for the `area-effect` roll option on a module-rolled save. pf2e adds it to a save made against an item with an
// area (pf2e.mjs getRollOptions: `area && r.push("area-effect")`, whatever the save type), and an NPC ability's inline save link carries
// it as `@Check[fortitude|dc:43|basic|options:area-effect]` (Avatar of Yig's Erosion Aura). The module builds its own save roll without
// that context, and used to add the option only for a Reflex save with `area` (#1452), so a Fortitude or Will area save never carried it
// and a rule element predicated on `area-effect` never applied. Only an ability with an area descriptor gets it: not every save.
// A leaf: it imports nothing and never the combat core (#2388).

export const AREA_EFFECT_OPTION = "area-effect";

const isObj = (v) => v !== null && typeof v === "object";

/** True when `text` holds a `@Check[...]` whose `options:` list has `area-effect` (and, when `save` is given, whose save type is that one). */
function textCarriesAreaEffect(text, save) {
  if (typeof text !== "string" || !text) return false;
  for (const m of text.matchAll(/@Check\[((?:[^\[\]]|\[[^\]]*\])*)\]/g)) {
    const parts = m[1].split("|");
    if (save && parts[0] !== save) continue;
    for (const part of parts) {
      if (part.startsWith("options:") && part.slice(8).split(",").some((o) => o.trim() === AREA_EFFECT_OPTION)) return true;
    }
  }
  return false;
}

/** A caller's own area: a non-empty shape string, or saveAreaFor's `{ origin, shape }`. */
const callerHasArea = (area) => (typeof area === "string" ? area.trim() !== "" : isObj(area) && typeof area.shape === "string" && area.shape.trim() !== "");

/**
 * `["area-effect"]` when the save is against an area effect, else `[]`. `item`: a spell (live and compendium shape alike: `system.area` an
 * object) or an NPC ability (its description's `@Check` links are read, only those of the rolled `save` when given); `text`: ability text;
 * `area`: what the call site knows of its own area ("emanation", "burst", or `{ origin, shape }`).
 */
export function areaEffectOptionsFor({ item = null, text = null, area = null, save = null } = {}) {
  if (isObj(item?.system?.area)) return [AREA_EFFECT_OPTION];
  if (textCarriesAreaEffect(item?.system?.description?.value, save) || textCarriesAreaEffect(text, save)) return [AREA_EFFECT_OPTION];
  if (callerHasArea(area)) return [AREA_EFFECT_OPTION];
  return [];
}
