// #3385: the one rule for the `area-damage` roll option. pf2e tests an area-damage weakness or resistance against that roll option
// (not against a shape); a spell gets it exactly when it has an `area` and a damaging effect (pf2e.mjs getRollOptions:
// `damageKinds.has("damage") && area`), and an NPC ability's damage line carries it as `@Damage[...|options:area-damage]`.
// The module builds raw DamageRolls without that context, so callers of applyBasicSaveDamage pass this result as `rollOptions`.
// A leaf: it imports nothing and never the combat core (#2388).

export const AREA_DAMAGE_OPTION = "area-damage";

const isObj = (v) => v !== null && typeof v === "object";

/** True when `spell` has an area and a damaging effect. Live: `system.area` an object, `damageKinds` a Set; compendium: `system.damage` an object keyed by id. */
function spellDealsAreaDamage(spell) {
  const sys = spell?.system;
  if (!isObj(sys) || !isObj(sys.area)) return false;
  if (spell.damageKinds instanceof Set) return spell.damageKinds.has("damage");
  if (Array.isArray(spell.damageKinds)) return spell.damageKinds.includes("damage");
  const damage = sys.damage;
  if (!isObj(damage)) return false;
  return Object.values(damage).some((part) => {
    const kinds = part?.kinds;
    if (kinds === undefined || kinds === null) return true;
    const list = kinds instanceof Set ? [...kinds] : Array.isArray(kinds) ? kinds : [];
    return list.includes("damage");
  });
}

/** True when any `@Damage[...]` enricher in `text` lists `area-damage` among its `options:` (`options:area-damage,sinful-bite` included). */
function textCarriesAreaDamage(text) {
  if (typeof text !== "string" || !text) return false;
  for (const m of text.matchAll(/@Damage\[((?:[^\[\]]|\[[^\]]*\])*)\]/g)) {
    for (const opt of m[1].matchAll(/\|options:([^|\]]*)/g)) {
      if (opt[1].split(",").some((o) => o.trim() === AREA_DAMAGE_OPTION)) return true;
    }
  }
  return false;
}

/** `["area-damage"]` when the damage source has an area, else `[]`. `item`: a spell or an NPC ability (its description is read); `text`: ability text; `area`: a non-empty shape string the caller knows ("emanation", "burst", ...). */
export function areaDamageOptionsFor({ item = null, text = null, area = null } = {}) {
  if (spellDealsAreaDamage(item)) return [AREA_DAMAGE_OPTION];
  if (textCarriesAreaDamage(item?.system?.description?.value) || textCarriesAreaDamage(text)) return [AREA_DAMAGE_OPTION];
  if (typeof area === "string" && area.trim()) return [AREA_DAMAGE_OPTION];
  return [];
}
