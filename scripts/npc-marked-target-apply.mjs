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
 * `ctx`: { combatant, item, entry, foe } (`foe` is the chosen foe's combatant). `deps`:
 *  createMark() -> the created effect or null (null: refused, nothing was created);
 *  priorMarkIds(newId) -> ids of this ability's earlier marks by this caster, the new one excluded;
 *  removeEffects(ids);
 *  demoralize() -> { status: 'done', text } | { status: 'immune' } | { status: 'none' } | null.
 * Returns `{ performed, text?, tone?, target?, gmNote? }`; `performed: false` means nothing was spent.
 */
export async function applyMarkedTarget(ctx, deps) {
  const { item, entry, foe } = ctx;
  const foeName = nameOf(foe);
  const notes = [];

  // #1760 Task 2: an entry whose caster does not gain the effect (Davai!) only has an ally half, and that
  // half is not delivered yet, so nothing may be spent on it. Task 3 removes this guard.
  if (entry.selfGains === false) return { performed: false, gmNote: `${item.name}: allies only (the ally half is not available yet), so nothing was done.` };

  const created = await deps.createMark();
  if (!created) return { performed: false };

  try {
    const stale = deps.priorMarkIds(created.id) ?? [];
    if (stale.length) await deps.removeEffects(stale);
  } catch (err) {
    notes.push(`${item.name}: could not remove the previous mark (${err?.message ?? err}); remove it manually.`);
  }

  const parts = [`marks ${foeName}`];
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
