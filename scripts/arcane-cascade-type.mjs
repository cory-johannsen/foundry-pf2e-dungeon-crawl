/**
 * #2225: the damage type Arcane Cascade carries. The stance's text: "If you Cast a Spell and then enter Arcane Cascade on the same
 * turn, you can change the damage from the stance to any one damage type that spell could deal instead of force." The module does
 * not observe the stance being entered, so two small hooks keep a record that `readMeteoricType` (meteoric-spellstrike.mjs) reads:
 *  - a chat message that casts a spell stamps the caster with `lastSpellCast: { round, turn, type }` (the spell's first damage type);
 *  - the stance effect being created copies that type to `arcaneCascadeType` when the stamp is from this very round and turn, and
 *    clears any older record otherwise; the effect being deleted clears it.
 * An unreadable stamp, a spell with no damage type or a missing combat records nothing, and the trail then uses force plus a GM line.
 *
 * Shapes (UNVERIFIED LIVE: no Magus in the world to enter the stance; checked on fixtures only): a spell cast card is a ChatMessage
 * whose `flags.pf2e.origin.type` is "spell", `speaker.actor` the actor id, and `message.item` the spell (pf2e `ChatMessagePF2e#item`);
 * the stance is an effect with no `system.slug` whose derived `slug` is "stance-arcane-cascade" (confirmed live on 0.134.235).
 */
import { ARCANE_CASCADE_STANCE_SLUG, spellFirstDamageType } from "./spellstrike.mjs";
import { ARCANE_CASCADE_TYPE_FLAG } from "./meteoric-spellstrike.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const STAMP_FLAG = "lastSpellCast";

export const isArcaneCascadeEffect = (item) =>
  item?.type === "effect" && (item.slug === ARCANE_CASCADE_STANCE_SLUG || (!item.slug && String(item.name ?? "").trim().toLowerCase() === "stance: arcane cascade"));

const turnOf = (combat) => (combat && Number.isFinite(combat.round) && Number.isFinite(combat.turn) ? { round: combat.round, turn: combat.turn } : null);

/** createChatMessage: remember the first damage type of a spell the actor just cast, with the round and turn. Never throws. */
export async function stampSpellCast(message, { combat, actorOf }) {
  try {
    if (message?.flags?.pf2e?.origin?.type !== "spell") return;
    const actor = actorOf(message);
    const at = turnOf(combat);
    const type = spellFirstDamageType(message.item)?.type ?? null;
    if (!actor || !at || !type) return;
    await actor.setFlag(MODULE_ID, STAMP_FLAG, { ...at, type });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2225: stamping a spell cast failed:`, err?.message ?? err);
  }
}

/** createItem for the stance: record the stamped type if the spell was cast this round and turn, else clear the old record. */
export async function recordStanceType(item, { combat }) {
  try {
    if (!isArcaneCascadeEffect(item)) return;
    const actor = item.parent ?? item.actor;
    if (!actor) return;
    const stamp = actor.getFlag(MODULE_ID, STAMP_FLAG);
    const at = turnOf(combat);
    const fresh = at && stamp && stamp.round === at.round && stamp.turn === at.turn && typeof stamp.type === "string" && stamp.type;
    if (fresh) await actor.setFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG, stamp.type);
    else if (actor.getFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG) !== undefined) await actor.unsetFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2225: recording the Arcane Cascade type failed:`, err?.message ?? err);
  }
}

/** deleteItem for the stance: the record ends with it. */
export async function clearStanceType(item) {
  try {
    if (!isArcaneCascadeEffect(item)) return;
    const actor = item.parent ?? item.actor;
    if (actor?.getFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG) !== undefined) await actor.unsetFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2225: clearing the Arcane Cascade type failed:`, err?.message ?? err);
  }
}

/** Registers the three hooks; each runs on the active GM only (flags are written once). */
export function registerArcaneCascadeTypeHooks(Hooks, { isActiveGM, activeCombat, actorOf }) {
  Hooks.on("createChatMessage", async (message) => { if (isActiveGM()) await stampSpellCast(message, { combat: activeCombat(), actorOf }); });
  Hooks.on("createItem", async (item) => { if (isActiveGM()) await recordStanceType(item, { combat: activeCombat() }); });
  Hooks.on("deleteItem", async (item) => { if (isActiveGM()) await clearStanceType(item); });
}
