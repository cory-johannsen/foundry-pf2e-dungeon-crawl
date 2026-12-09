// #1630: Foundry 14 calls get{Combat,Encounter}TrackerEntryContextOptions(app, menuItems)
// with entries shaped {label, icon, visible(el), onClick(event, el)}. The module builds
// {name, icon, condition(li), callback(li)} entries; this adapts them. Foundry 14 only.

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

/**
 * Hook handler for Foundry 14's `getCombatTrackerEntryContextOptions(app, menuItems)`:
 * the tracker app is the FIRST argument, the entry array the second.
 */
export function trackerEntryContextHandler(getEntries, localize) {
  return (_app, menuItems) => {
    if (Array.isArray(menuItems)) pushV14Entries(menuItems, getEntries(), localize);
  };
}
