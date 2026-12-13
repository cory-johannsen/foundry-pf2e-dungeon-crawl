/**
 * #2270: the end conditions of the troop-defence effects. Commanding Shout is auditory ("as long as the troop is within earshot"), so its effect ends
 * for a creature that becomes Deafened (`endsWhenDeafened`); Raise Defenses (added with the adjacency end) ends when the two creatures are no longer
 * adjacent (`endsWhenNotAdjacent`). The reviewed table entries ask for them; applyNpcAllyEffect stamps them on the effect it creates, and
 * troop-defence-hooks.mjs acts on them. Pure: no Foundry globals, no imports (the module id is repeated, as in the other pure table files).
 */
const MODULE_ID = "pf2e-dungeon-crawl";
export const ENDS_WHEN_DEAFENED = "endsWhenDeafened";
export const ENDS_WHEN_NOT_ADJACENT = "endsWhenNotAdjacent";

/** `source` (an effect's creation data) with the end flags its table entry's `params` ask for. `endsWhenNotAdjacent` records both token ids on an effect
 * given to a creature OTHER than the user (a self-targeted one has no adjacency to keep and ends only with its own duration). Returns `source`
 * unchanged when it asks for none. */
export function withEndFlags(source, params, combatant, target) {
  const flags = {};
  if (params?.endsWhenDeafened === true) flags[ENDS_WHEN_DEAFENED] = true;
  const sourceTokenId = combatant?.token?.id;
  const targetTokenId = target?.token?.id;
  if (params?.endsWhenNotAdjacent === true && target !== combatant && sourceTokenId && targetTokenId && sourceTokenId !== targetTokenId) {
    flags[ENDS_WHEN_NOT_ADJACENT] = { sourceTokenId, targetTokenId };
  }
  if (!Object.keys(flags).length) return source;
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], ...flags } } };
}

/** The ids of `actor`'s live effects flagged to end when it becomes Deafened. */
export function endsWhenDeafenedIds(actor) {
  return Array.from(actor?.itemTypes?.effect ?? [])
    .filter((e) => e?.flags?.[MODULE_ID]?.[ENDS_WHEN_DEAFENED] === true)
    .map((e) => e.id);
}

/**
 * Removes every effect flagged `endsWhenNotAdjacent` on the scene's tokens whose two tokens are no longer adjacent (`isAdjacent(a, b)`, the
 * module's footprint-aware one-square test, is injected) or one of which is gone. `tokenId` limits the check to the records naming that token (an
 * `updateToken` move); without it every record is checked (a turn boundary). Returns the number removed; idempotent (a removed effect is not found
 * again) and never throws.
 */
export async function endAdjacencyEffects(scene, { isAdjacent, tokenId = null } = {}) {
  let removed = 0;
  try {
    const tokens = Array.from(scene?.tokens ?? []);
    const tokenById = (id) => (typeof scene.tokens.get === "function" ? scene.tokens.get(id) : tokens.find((t) => t.id === id)) ?? null;
    for (const token of tokens) {
      try {
        const actor = token?.actor;
        const due = [];
        for (const effect of Array.from(actor?.itemTypes?.effect ?? [])) {
          const record = effect?.flags?.[MODULE_ID]?.[ENDS_WHEN_NOT_ADJACENT];
          if (!record?.sourceTokenId || !record.targetTokenId) continue;
          if (tokenId && record.sourceTokenId !== tokenId && record.targetTokenId !== tokenId) continue;
          const a = tokenById(record.sourceTokenId);
          const b = tokenById(record.targetTokenId);
          if (!a || !b || !isAdjacent(a, b)) due.push(effect.id);
        }
        if (due.length) {
          await actor.deleteEmbeddedDocuments("Item", due);
          removed += due.length;
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #2270: ending an adjacency effect failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2270: checking adjacency effects failed:`, err?.message ?? err);
  }
  return removed;
}
