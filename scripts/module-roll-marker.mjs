// #2543: the module-roll marker. The module rolls attacks, spell saves and heals itself for the creatures it
// drives and plays the matching sound from that code; the human-combat-sound hook (human-combat-sound-hook.mjs)
// must leave those chat messages alone. A message created while `withModuleRoll` is running carries
// `flags.pf2e-dungeon-crawl.moduleRolled`, set by the preCreateChatMessage handler below. The counter is per
// client, and preCreateChatMessage runs on the client that creates the message: a player's own sheet roll is
// created on the player's client, where the counter is 0, so it is never marked.
const MODULE_ID = "pf2e-dungeon-crawl";

export const MODULE_ROLLED_FLAG = "moduleRolled";

let moduleRollDepth = 0;

/** Whether the module is rolling something itself right now. */
export const isModuleRolling = () => moduleRollDepth > 0;

/** Runs `fn` with the marker on; the depth is restored whether `fn` returns or throws. */
export async function withModuleRoll(fn) {
  moduleRollDepth++;
  try {
    return await fn();
  } finally {
    moduleRollDepth--;
  }
}

/** preCreateChatMessage handler: marks `message` (the ChatMessage document) while the module is rolling. Never throws. */
export function markModuleRolledMessage(message) {
  try {
    if (moduleRollDepth > 0) message?.updateSource?.({ flags: { [MODULE_ID]: { [MODULE_ROLLED_FLAG]: true } } });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2543: marking a module-rolled message failed`, err);
  }
}
