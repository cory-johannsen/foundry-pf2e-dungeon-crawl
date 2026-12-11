/**
 * #1760: executing a reviewed marked-target ability (the table of npc-marked-target.mjs), caster half. The offer
 * (`markedTargetCandidates` in dungeon-combat.mjs) has already re-checked the foe's range and sight; this file
 * orders the steps and builds the report: the new mark is created FIRST (a refused creation spends and removes
 * nothing), only then are this ability's earlier marks of the same caster removed, then the entry's riders run
 * (Challenge Foe's Demoralize, which never undoes the mark). Every Foundry-touching step is injected (`deps`),
 * so the file imports nothing.
 */

/** Drawbacks and limits the table cannot model, told to the GM when the ability is used (by `abilitySlug`). */
const GM_NOTES = Object.freeze({
  "challenge-foe": "Challenge Foe: if the foe defeats the caster, the caster loses its devotion spells for 1 week (not modeled).",
});

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/**
 * `ctx`: { combatant, item, entry, foe, allies } (`foe` is the chosen foe's combatant; `allies` the combatants
 * allyAudience selected to receive the ally effect, [] for an entry without one). `deps`:
 *  createMark() -> the caster's effect or null (null: refused, nothing was created);
 *  createAllyMark(ally) -> that ally's effect or null (a throw counts as a failure);
 *  priorMarkIds(newIds) -> refs of this ability's earlier marks by this caster (on the caster and on allies, the
 *    just-created ones and any mark on the same foe excluded);
 *  removeEffects(refs);
 *  demoralize() -> { status: 'done', text } | { status: 'immune' } | { status: 'none' } | null.
 * An entry whose caster does not gain the effect (`selfGains` false, Davai!) is performed only when at least one
 * ally received the mark. One failed ally never stops the rest and adds a GM note.
 * Returns `{ performed, text?, tone?, target?, gmNote? }`; `performed: false` means nothing was spent.
 */
export async function applyMarkedTarget(ctx, deps) {
  const { item, entry, foe } = ctx;
  const foeName = nameOf(foe);
  const notes = [];
  const allies = Array.isArray(ctx.allies) ? ctx.allies : [];
  const selfGains = entry.selfGains !== false;
  if (!selfGains && !allies.length) return { performed: false };

  const newIds = [];
  if (selfGains) {
    const created = await deps.createMark();
    if (!created) return { performed: false };
    newIds.push(created.id);
  }

  const given = [];
  const failed = [];
  for (const ally of allies) {
    try {
      const made = await deps.createAllyMark(ally);
      if (made) {
        given.push(nameOf(ally));
        newIds.push(made.id);
      } else failed.push(nameOf(ally));
    } catch {
      failed.push(nameOf(ally));
    }
  }
  if (failed.length) notes.push(`${item.name}: could not give the mark to ${failed.join(", ")}.`);
  if (!selfGains && !given.length) return { performed: false, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };

  try {
    const stale = deps.priorMarkIds(newIds) ?? [];
    if (stale.length) await deps.removeEffects(stale);
  } catch (err) {
    notes.push(`${item.name}: could not remove the previous mark (${err?.message ?? err}); remove it manually.`);
  }

  const parts = [selfGains ? `marks ${foeName}` : `marks ${foeName} for allies`];
  if (given.length) parts[0] += selfGains ? ` (shared with ${given.join(", ")})` : ` (${given.join(", ")})`;
  if (entry.riders?.includes("demoralize")) {
    let result = null;
    try {
      result = await deps.demoralize();
    } catch {
      result = null;
    }
    if (result?.status === "done") parts.push(result.text ? `Demoralize: ${result.text}` : "Demoralize attempted");
    else if (result?.status === "immune") notes.push(`${item.name}: ${foeName} is immune to Demoralize (or was demoralized by this caster recently), so none was attempted.`);
    else notes.push(`${item.name}: no Demoralize result arrived for ${foeName} -- resolve it manually (the mark was applied).`);
  }

  if (GM_NOTES[entry.abilitySlug]) notes.push(GM_NOTES[entry.abilitySlug]);
  return {
    performed: true,
    text: parts.join("; "),
    tone: "success",
    target: { id: foe?.id, name: foeName },
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
