/**
 * #4112: the one call the hazard and trap save sites make before rolling a save: Guided by the Stars for the creature about to roll it (the module's other two save funnels
 * already do this, #3319 and #4104). trigger-timed-live.mjs imports combat-leaves.mjs, which imports trap-combat.mjs, so trap-combat.mjs and hazard-reaction-runtime.mjs cannot
 * import it statically (a cycle): this leaf has no static import of it and loads it on the first call. Never throws, never stops the save.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** `origin` the hazard actor, `target` `{ actor, token }`, `saveSlug` the save about to be rolled, `combat` the combat to look in (default game.combat). */
export async function guidedBeforeHazardSave(origin, target, saveSlug, combat = null) {
  try {
    const { guidedByTheStarsForToken } = await import("./trigger-timed-live.mjs");
    await guidedByTheStarsForToken(origin, target, saveSlug, combat);
  } catch (err) {
    console.error(`${MODULE_ID} | #4112: offering Guided by the Stars failed:`, err?.message ?? err);
  }
}
