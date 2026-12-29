/**
 * #4147: the Start form's "Required enemies" group. It reuses #1222's pin rows and creature picker; the group id
 * ("required") only namespaces the row input names. Pure of Foundry globals (labels arrive localized).
 */
import { pinGroupHtml, readPinsFromForm } from "./encounter-forces-dialog.mjs";
import { addPin, removePin, normalizePins } from "./encounter-pins.mjs";

export const REQUIRED_GROUP_ID = "required";

/** The group's HTML: label, rows with count inputs and remove buttons, and the pick button (data-action="pickCreature"). */
export function requiredEnemiesHtml(pins, labels = {}, partyLevel = null) {
  return pinGroupHtml({ id: REQUIRED_GROUP_ID, pinned: normalizePins(pins) }, { ...labels, pinContext: { partyLevel } });
}

/** The rows as the GM left them (counts typed since the last render included), normalised; none = []. */
export const readRequiredEnemies = (root) => readPinsFromForm(root?.querySelector?.(".pf2edc-force-pins-group") ?? null);

/** The list after the picker returned `entry` (a repeat pick adds one to its count). */
export const withPickedEnemy = (pins, entry) => addPin(pins, entry);

/** The list without the row at `index` (by position, as the rendered rows are). */
export function withoutEnemyAt(pins, index) {
  const list = normalizePins(pins);
  return list[index] ? removePin(list, `${list[index].pack}|${list[index].id}`) : list;
}
