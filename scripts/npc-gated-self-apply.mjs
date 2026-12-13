/**
 * #1744: executing a reviewed gated self ability (the table of npc-gated-self.mjs): the item, coin, terrain and ungated entries.
 * The offer (`gatedSelfCandidate` in dungeon-combat.mjs) has already evaluated the gate; this file re-checks it
 * against fresh facts and orders the steps so nothing is consumed unless the rest can follow: gate re-check, the
 * effect resolved (a missing compendium effect refuses), the consumption (a stack that just changed refuses),
 * then the earlier effect of the same ability replaced, the new one created, and the heal rolled. Every
 * Foundry-touching step is injected (`deps`), so the file imports only the pure gate module.
 */
import { evaluateGate, entryWired, describeGate, wallowAmounts, tempHpOfEffect } from "./npc-gated-self.mjs";

/** #2266: the card text of a stacking use: the stack reached (counted live after the effect exists), the feet it adds and what they widen. */
function stackText(entry, deps) {
  let n = null;
  try {
    n = Number(deps.countStacks?.());
  } catch {
    n = null;
  }
  const { max, feetPerStack, widens, note } = entry.stacks;
  const tail = note ? `; ${note}` : "";
  return Number.isInteger(n) && n > 0
    ? `gains its effect (stack ${n} of ${max}: +${n * feetPerStack} ft to ${widens}${tail})`
    : `gains its effect (one more stack: +${feetPerStack} ft to ${widens}${tail})`;
}

/**
 * `ctx`: { item, entry }. `deps`:
 *  readFacts() -> facts, sync or async (fresh, the gate's own: `{ items, coinsSp, terrainKinds, roomTags }`);
 *  prepareEffect(uuid) -> a ready effect source or null (null: the compendium effect did not resolve);
 *  consume() -> boolean (false: the stack no longer covers it, nothing was taken);
 *  removeStale() (this ability's earlier effect on the actor); createEffect(prepared, { badgeTotal? }) -> boolean
 *  (`badgeTotal`: Wallow's rolled temp HP, written into the effect's badge); heal(formula) -> { performed, healed };
 *  rollTotal(formula) -> number | null (Wallow's dice); grantTempHp(amount) (larger-only, the module's own writer);
 *  recoverPersistent({ types, count, dcReduction }) -> { text } | null (the flat check to recover from one source of
 *  persistent damage); recordImmunity(seconds) (Jury-Rig's window, written once the ability was used);
 *  countStacks() -> number | null (#2266: a `stacks` entry's live effect count after creation, for the card; its `removeStale` is never called);
 *  endOtherStance() -> boolean (#2272: a `stance` entry ends any other stance first; an entry that needs it and gets no such dep refuses).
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

  // Wallow: the dice follow the surroundings (the facts just read); a roll that cannot be made refuses before anything is spent.
  const amounts = entry.amounts ? wallowAmounts(entry, facts) : null;
  let rolled = null;
  if (amounts) {
    try {
      rolled = Number(await deps.rollTotal(amounts.formula));
    } catch {
      rolled = NaN;
    }
    if (!Number.isFinite(rolled)) return { performed: false };
  }

  if (entry.stance && typeof deps.endOtherStance !== "function") return { performed: false };

  const parts = [];
  const notes = [];
  if (entry.consumes) {
    if (!(await deps.consume())) return { performed: false };
    parts.push(describeGate(entry));
  }

  if (prepared) {
    let made = false;
    try {
      if (entry.stance) await deps.endOtherStance(); // #2272: "entering a stance ends any stance you're already in"
      if (!entry.stacks) await deps.removeStale(); // #2266: a stacking entry adds one more effect and keeps the earlier ones
      made = await deps.createEffect(prepared, rolled !== null ? { badgeTotal: rolled } : {});
    } catch {
      made = false;
    }
    if (made) parts.push(entry.stacks ? stackText(entry, deps) : "gains its effect");
    else notes.push(`${item.name}: could not apply its effect; add it manually.`);
    // Temporary HP: the effect's own TempHP rule grants and ends them; this larger-only write is the module's
    // belt-and-braces (temp HP never stack, the higher stays), written only once the effect exists.
    const tempHp = rolled ?? tempHpOfEffect(prepared);
    if (made && tempHp) {
      try {
        await deps.grantTempHp(tempHp);
        parts.push(`${tempHp} temporary HP`);
      } catch {
        notes.push(`${item.name}: could not set ${tempHp} temporary HP; apply by hand.`);
      }
    }
  }

  if (entry.persistentRecovery && deps.recoverPersistent) {
    try {
      const recovery = await deps.recoverPersistent({ ...entry.persistentRecovery, dcReduction: amounts?.dcReduction ?? 0 });
      if (recovery?.text) parts.push(recovery.text);
    } catch {
      notes.push(`${item.name}: the persistent damage flat check did not resolve; roll it by hand.`);
    }
  }

  if (entry.immunityMinutes) {
    try {
      await deps.recordImmunity(entry.immunityMinutes * 60);
    } catch {
      notes.push(`${item.name}: could not record its ${entry.immunityMinutes} minute immunity; do not use it again for that long.`);
    }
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
