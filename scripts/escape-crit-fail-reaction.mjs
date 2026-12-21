/**
 * #3505: the grabber's Savage / Tear Flesh counter-Strike for the module's OWN Escape roll.
 * "Trigger: A creature grabbed by the barnacle ghoul critically fails a skill check to Escape. Effect: The barnacle ghoul makes a claw
 * Strike against the triggering creature." A player's Escape is a chat card the createChatMessage handler (handleEscapeCritFail, #1893)
 * reads; the module's AI Escape (escape-grab.mjs) rolls through `rollSkillAgainstDc`, which posts no `action:escape` card, so the
 * reaction never ran. This runs the same collector and resolver for that roll, with the outcome it already knows, once per critical failure.
 *
 * Foundry-free and import-free (#2388): the collector, resolver and counter-Strike executor arrive in `deps`.
 */

/** Whether an Escape roll triggers the reaction: a critical failure of a SKILL check (an unarmed Escape is an attack roll, not a skill check). */
export const escapeRollTriggersReaction = (slug, degree) => degree === "criticalFailure" && !!slug && slug !== "unarmed";

/**
 * Runs the escapeCritFail reactions `roller`'s critical failure offers. `deps = { collect(combat, roller, { outcome }), resolve(combat, event, run),
 * execute(combat, chosen, roller, decision) }`. Returns `{ offered }` (the options collected). Never throws.
 */
export async function runEscapeCritFailReaction(combat, roller, deps = {}) {
  try {
    const found = deps.collect?.(combat, roller, { outcome: "criticalFailure" }) ?? [];
    if (!found.length) return { offered: 0 };
    await deps.resolve(combat, { trigger: "escapeCritFail", mover: roller, options: found }, (chosen, decision) => deps.execute(combat, chosen, roller, decision));
    return { offered: found.length };
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #3505: the Escape critical-failure reaction failed:`, err?.message ?? err);
    return { offered: 0 };
  }
}
