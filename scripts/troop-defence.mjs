/**
 * #2270: the end conditions of the troop-defence effects. Commanding Shout is auditory ("as long as the troop is within earshot"), so its effect ends
 * for a creature that becomes Deafened (`endsWhenDeafened`); Raise Defenses (added with the adjacency end) ends when the two creatures are no longer
 * adjacent (`endsWhenNotAdjacent`). The reviewed table entries ask for them; applyNpcAllyEffect stamps them on the effect it creates, and
 * troop-defence-hooks.mjs acts on them. Pure: no Foundry globals, no imports (the module id is repeated, as in the other pure table files).
 */
const MODULE_ID = "pf2e-dungeon-crawl";
export const ENDS_WHEN_DEAFENED = "endsWhenDeafened";

/** `source` (an effect's creation data) with the end flags its table entry's `params` ask for. Returns `source` unchanged when it asks for none. */
export function withEndFlags(source, params, _combatant, _target) {
  const flags = {};
  if (params?.endsWhenDeafened === true) flags[ENDS_WHEN_DEAFENED] = true;
  if (!Object.keys(flags).length) return source;
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], ...flags } } };
}

/** The ids of `actor`'s live effects flagged to end when it becomes Deafened. */
export function endsWhenDeafenedIds(actor) {
  return Array.from(actor?.itemTypes?.effect ?? [])
    .filter((e) => e?.flags?.[MODULE_ID]?.[ENDS_WHEN_DEAFENED] === true)
    .map((e) => e.id);
}
