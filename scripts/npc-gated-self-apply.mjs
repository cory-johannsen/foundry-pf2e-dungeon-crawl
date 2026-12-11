/**
 * #1744: executing a reviewed gated self ability (the table of npc-gated-self.mjs), the item and coin gates.
 * The offer (`gatedSelfCandidate` in dungeon-combat.mjs) has already evaluated the gate; this file re-checks it
 * against fresh facts and orders the steps so nothing is consumed unless the rest can follow: gate re-check, the
 * effect resolved (a missing compendium effect refuses), the consumption (a stack that just changed refuses),
 * then the earlier effect of the same ability replaced, the new one created, and the heal rolled. Every
 * Foundry-touching step is injected (`deps`), so the file imports only the pure gate module.
 */
import { evaluateGate, entryWired, describeGate } from "./npc-gated-self.mjs";

/**
 * `ctx`: { item, entry }. `deps`:
 *  readFacts() -> facts, sync or async (fresh, the gate's own: `{ items, coinsSp, terrainKinds, roomTags }`);
 *  prepareEffect(uuid) -> a ready effect source or null (null: the compendium effect did not resolve);
 *  consume() -> boolean (false: the stack no longer covers it, nothing was taken);
 *  removeStale() (this ability's earlier effect on the actor); createEffect(prepared) -> boolean;
 *  heal(formula) -> { performed, healed }.
 * Returns `{ performed, text?, tone?, healed?, gmNote? }`; `performed: false` means nothing was consumed.
 */
export async function applyGatedSelf(ctx, deps) {
  const { item, entry } = ctx;
  if (!entryWired(entry)) return { performed: false };
  let facts;
  try {
    facts = await deps.readFacts();
  } catch {
    return { performed: false };
  }
  if (!facts || !evaluateGate(entry, facts).ok) return { performed: false };

  let prepared = null;
  if (entry.effectUuid) {
    prepared = await deps.prepareEffect(entry.effectUuid);
    if (!prepared) return { performed: false };
  }

  const parts = [];
  const notes = [];
  if (entry.consumes) {
    if (!(await deps.consume())) return { performed: false };
    parts.push(describeGate(entry));
  }

  if (prepared) {
    let made = false;
    try {
      await deps.removeStale();
      made = await deps.createEffect(prepared);
    } catch {
      made = false;
    }
    if (made) parts.push("gains its effect");
    else notes.push(`${item.name}: could not apply its effect; add it manually.`);
  }

  let healed = null;
  if (entry.heal) {
    let result = null;
    try {
      result = await deps.heal(entry.heal);
    } catch {
      result = null;
    }
    if (result?.performed) {
      healed = result.healed ?? 0;
      parts.push(`regains ${healed} HP`);
    } else notes.push(`${item.name}: the healing did not apply; resolve it manually.`);
  }

  return {
    performed: true,
    text: parts.join("; "),
    tone: "success",
    ...(healed !== null ? { healed } : {}),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
