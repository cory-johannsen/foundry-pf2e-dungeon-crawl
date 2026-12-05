// #1630: Foundry 14 renamed the combat tracker entry context hook
// (getCombatTrackerEntryContext -> get{Combat,Encounter}TrackerEntryContextOptions)
// and reshaped entries from {name, condition(li), callback(li)} to
// {label, visible(el), onClick(event, el)}. This adapts the module's legacy-shaped
// entries to both cores.

/** Combatant id from a menu target (jQuery li, element, or a descendant of the entry). */
export function combatantIdFromTarget(target) {
  const el = target?.jquery ? target[0] : target;
  if (!el) return undefined;
  return el.dataset?.combatantId ?? el.closest?.("[data-combatant-id]")?.dataset?.combatantId;
}

/** Normalise a menu target to an object exposing `dataset.combatantId`, as legacy callbacks expect. */
function asLegacyTarget(target) {
  const el = target?.jquery ? target[0] : target;
  const id = combatantIdFromTarget(el);
  return { dataset: { combatantId: id }, element: el };
}

/** Convert one legacy entry to the Foundry 14 shape (keeps legacy keys unused). */
export function toV14Entry(entry, localize = (k) => game.i18n.localize(k)) {
  return {
    label: localize(entry.name),
    icon: entry.icon,
    visible: (target) => (entry.condition ? !!entry.condition(asLegacyTarget(target)) : true),
    onClick: (_event, target) => entry.callback?.(asLegacyTarget(target)),
  };
}

/** Push entries into a v14 options array, skipping any already present (both hook names can fire). */
export function pushV14Entries(menuItems, legacyEntries, localize) {
  for (const e of legacyEntries) {
    const v = toV14Entry(e, localize);
    if (!menuItems.some((m) => m.label === v.label && m.icon === v.icon)) menuItems.push(v);
  }
}
