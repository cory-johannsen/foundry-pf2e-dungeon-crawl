/**
 * #2829: use-time Hardness / HP / Broken Threshold for METAL weapons.
 *
 * The pf2e 8.7.2 pack gives every weapon `system.hp` 0/0 and `system.hardness`
 * 0, so a held sword was never a Rust target (`snapshotItem` rejects
 * `hp.max <= 0`). The pack is never edited; the module fills the numbers in
 * when it needs them, from the Game Master's Core rules:
 *
 *   GM Core pg. 252, Table 11-4 Material Statistics (AoN Rules.aspx?ID=3189):
 *   a weapon is a "thin" item; thin iron or steel = Hardness 5, HP 20,
 *   Broken Threshold (BT) 10. "Metal weapons and armor are assumed to be made
 *   of iron or steel unless noted otherwise."
 *   Player Core pg. 269-270, Item Damage: a shoddy item has half the HP and
 *   BT of a normal one (20 / 10 -> 10 / 5; no rounding arises).
 *
 * Which weapons are metal is decided by isMetalItem (metal-items.mjs): the
 * reviewed base-weapon table (tests/fixtures/metal-base-items-review.json,
 * every 8.7.2 pack weapon classified) first, then an explicit metal
 * `system.material.type`. GM Core Material Statistics: "If an object consists
 * of more than one material, the GM typically uses the statistics for the
 * strongest material involved", so a spear, halberd or maul with a metal head
 * is metal. Wood and leather weapons, and weapons whose pack description does
 * not name a metal part (most firearms and crossbows), are NOT metal and get
 * no stats -- unknown fails closed.
 * Runes change nothing. Pure; no Foundry globals.
 */
import { isMetalItem } from "./metal-items.mjs";

/** GM Core Table 11-4, thin iron or steel. */
export const IRON_STEEL_THIN_ROW = Object.freeze({ hardness: 5, hp: 20, brokenThreshold: 10 });

// OWNER APPROVAL NEEDED: the rules pages give no separate stats for silver,
// cold iron, adamantine, mithral or the other precious metals ("assumed to be
// iron or steel unless noted otherwise"), so a weapon of such a material uses
// the thin iron/steel row. A recorded assumption, not RAW.
export const OTHER_METAL_MATERIAL_ROW = IRON_STEEL_THIN_ROW;

/** Materials that are plain iron / steel (the table row itself). */
const IRON_STEEL_MATERIALS = new Set(["steel", "iron"]);

/** Shoddy: half HP and BT (Player Core). Floor only matters for odd rows. */
const halve = (n) => Math.floor(n / 2);

export function isShoddyItem(live) {
  if (live?.isShoddy === true) return true;
  const tags = live?.system?.traits?.otherTags;
  return Array.isArray(tags) ? tags.includes("shoddy") : tags instanceof Set ? tags.has("shoddy") : false;
}

/**
 * The use-time stats of a metal weapon: `{ hardness, max, brokenThreshold }`
 * (max = the full HP), or null when the item is not a weapon or not metal.
 * The caller applies it only to a weapon whose own `hp.max` is 0.
 */
export function weaponBackfill(live) {
  if (!live || live.type !== "weapon" || !isMetalItem(live)) return null;
  const material = live.system?.material?.type;
  const row = material && !IRON_STEEL_MATERIALS.has(material) ? OTHER_METAL_MATERIAL_ROW : IRON_STEEL_THIN_ROW;
  const shoddy = isShoddyItem(live);
  return {
    hardness: row.hardness,
    max: shoddy ? halve(row.hp) : row.hp,
    brokenThreshold: shoddy ? halve(row.brokenThreshold) : row.brokenThreshold,
  };
}
