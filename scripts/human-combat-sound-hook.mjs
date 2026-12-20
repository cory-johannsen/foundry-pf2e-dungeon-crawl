// #2543: combat sounds for a player's own sheet rolls in a module-created combat (isModuleCombat), so every actor in
// a generated encounter has sounds, not only the creatures the module rolls for. One createChatMessage hook, acting
// on the active GM only (playSound broadcasts, so each sound plays once, as handleManualStrikeDamage gates). The
// message-to-slot mapping is human-combat-sounds.mjs; a message the module rolled itself carries the marker
// (module-roll-marker.mjs) and is left to the module's own sound call. Overrides and missing files stay in playSlot.
import { soundSlotForMessage } from "./human-combat-sounds.mjs";
import { MODULE_ROLLED_FLAG, markModuleRolledMessage } from "./module-roll-marker.mjs";
import { playReactionSound } from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const HANDLED_CAP = 200;

const defaultIsActiveGm = () => game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false;

/** The damage type of a save's origin spell, read from the cached item; null when unreadable. */
function originSpellDamageTypeOf(message) {
  try {
    const uuid = message.flags?.pf2e?.origin?.uuid;
    if (!uuid) return null;
    return spellDamageType(fromUuidSync(uuid));
  } catch {
    return null;
  }
}

const isTokenLike = (t) => t && typeof t === "object";

/**
 * The actors a sheet-rolled spell targets, for a Heal-like damage roll (#2543). pf2e sets context.target ({actor,
 * token} uuids) for attack spells; a Heal damage roll has it null, so the AUTHOR's current targets are read:
 * game.users.get(id).targets is a UserTargets Set of Tokens on every client. Never throws; [] when none readable.
 */
export function targetActorsOf(message) {
  try {
    const target = message?.flags?.pf2e?.context?.target;
    if (target && (target.token || target.actor)) {
      const actor = (target.token ? fromUuidSync(target.token)?.actor : null) ?? (target.actor ? fromUuidSync(target.actor) : null);
      return actor ? [actor] : [];
    }
    const author = message?.author ?? message?.user;
    const id = typeof author === "string" ? author : author?.id;
    if (!id) return [];
    const targets = game.users?.get(id)?.targets;
    return targets ? [...targets].filter(isTokenLike).map((t) => t.actor ?? null) : [];
  } catch {
    return [];
  }
}

/**
 * Builds the createChatMessage handler. `deps.isModuleCombat(combat)` is injected (module.mjs passes the real one);
 * `isActiveGm`, `play` and `resolveTargetActors` are test seams. `play` defaults to playReactionSound (#2974): the slot, else its
 * fallback slot, so a cast slot with an empty pool plays the bundled spell-hit sound; for a slot with no fallback it is playSlotKey. The handler never throws and plays at most one sound per message id.
 */
export function createHumanCombatSoundHandler({ isModuleCombat, isActiveGm = defaultIsActiveGm, play = playReactionSound, resolveTargetActors = targetActorsOf } = {}) {
  const handled = new Set();
  return async function handleHumanCombatSound(message) {
    try {
      if (!isActiveGm()) return;
      if (message?.flags?.[MODULE_ID]?.[MODULE_ROLLED_FLAG]) return;
      const context = message?.flags?.pf2e?.context;
      const slot = soundSlotForMessage(message, {
        originSpellDamageType: context?.type === "saving-throw" || context?.type === "damage-roll" ? originSpellDamageTypeOf(message) : null,
        targetActors: context?.type === "damage-roll" ? resolveTargetActors(message) : null,
      });
      if (!slot) return;
      const sceneId = message.speaker?.scene;
      if (!sceneId) return;
      const combat = game.combats.contents.find((c) => c.scene?.id === sceneId && isModuleCombat(c));
      if (!combat) return;
      if (message.id != null) {
        if (handled.has(message.id)) return;
        handled.add(message.id);
        if (handled.size > HANDLED_CAP) handled.delete(handled.values().next().value);
      }
      await play(slot);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2543: human combat sound failed`, err);
    }
  };
}

/** Registers the marker (preCreateChatMessage: the ChatMessage document is the first argument) and the sound hook. */
export function registerHumanCombatSounds(hooks, { isModuleCombat } = {}) {
  const handler = createHumanCombatSoundHandler({ isModuleCombat });
  hooks.on("preCreateChatMessage", (message) => markModuleRolledMessage(message));
  hooks.on("createChatMessage", (message) => handler(message));
}
