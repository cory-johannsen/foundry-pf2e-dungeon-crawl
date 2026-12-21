/**
 * #2225: the damage type Arcane Cascade carries. The stance's text: "If you Cast a Spell and then enter Arcane Cascade on the same
 * turn, you can change the damage from the stance to any one damage type that spell could deal instead of force." The module does
 * not observe the stance being entered, so two small hooks keep a record that `readMeteoricType` (meteoric-spellstrike.mjs) reads:
 *  - a chat message that casts a spell stamps the caster with `lastSpellCast: { round, turn, type, types }` (`type` the spell's first
 *    damage type, `types` every one of them; #3146);
 *  - the stance effect being created records the type it carries as `arcaneCascadeType` when the stamp is from this very round and
 *    turn (#3146: the effect's own ChoiceSet pick when it is one of the spell's types or force, else the stamp's first type), and
 *    clears any older record otherwise; the effect being deleted clears it.
 * An unreadable stamp, a spell with no damage type or a missing combat records nothing, and the trail then uses force plus a GM line.
 *
 * Shapes (UNVERIFIED LIVE: no Magus in the world to enter the stance; checked on fixtures only): a spell cast card is a ChatMessage
 * whose `flags.pf2e.origin.type` is "spell", `speaker.actor` the actor id, and `message.item` the spell (pf2e `ChatMessagePF2e#item`);
 * the stance is an effect with no `system.slug` whose derived `slug` is "stance-arcane-cascade" (confirmed live on 0.134.235).
 */
import { ARCANE_CASCADE_STANCE_SLUG, spellFirstDamageType } from "./spellstrike.mjs";
import { ARCANE_CASCADE_TYPE_FLAG } from "./meteoric-spellstrike.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
const STAMP_FLAG = "lastSpellCast";
/** The flag of the stance effect's ChoiceSet (pack `feat-effects/stance-arcane-cascade`); the system records the pick under `flags.pf2e.rulesSelections.<flag>`. */
const SELECTION_FLAG = "stanceArcaneCascade";

export const isArcaneCascadeEffect = (item) =>
  item?.type === "effect" && (item.slug === ARCANE_CASCADE_STANCE_SLUG || (!item.slug && String(item.name ?? "").trim().toLowerCase() === "stance: arcane cascade"));

const turnOf = (combat) => (combat && Number.isFinite(combat.round) && Number.isFinite(combat.turn) ? { round: combat.round, turn: combat.turn } : null);

const isType = (t) => typeof t === "string" && t.length > 0;

/**
 * #3146: the damage types of the spell this actor cast on this very round and turn (the stamp's `types`; a stamp from before `types`
 * existed gives its single `type`), else `[]`. Reads only; never throws.
 */
export function freshSpellTypes(actor, combat) {
  try {
    const stamp = actor?.getFlag?.(MODULE_ID, STAMP_FLAG);
    const at = turnOf(combat);
    if (!at || !stamp || stamp.round !== at.round || stamp.turn !== at.turn) return [];
    const list = Array.isArray(stamp.types) ? stamp.types : [stamp.type];
    return list.filter(isType);
  } catch {
    return [];
  }
}

/** createChatMessage: remember the damage types of a spell the actor just cast (the first, and all), with the round and turn. Never throws. */
export async function stampSpellCast(message, { combat, actorOf }) {
  try {
    if (message?.flags?.pf2e?.origin?.type !== "spell") return;
    const actor = actorOf(message);
    const at = turnOf(combat);
    const { type, all } = spellFirstDamageType(message.item) ?? {};
    if (!actor || !at || !type) return;
    await actor.setFlag(MODULE_ID, STAMP_FLAG, { ...at, type, types: all });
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
    if (fresh) {
      // #3146: the stance carries what its ChoiceSet says: force, or one of the cast spell's types; anything else is not a type it can carry.
      const picked = item.flags?.pf2e?.rulesSelections?.[SELECTION_FLAG];
      const carried = isType(picked) && (picked === "force" || freshSpellTypes(actor, combat).includes(picked)) ? picked : stamp.type;
      await actor.setFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG, carried);
    }
    else if (actor.getFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG) !== undefined) await clearFlag(actor, MODULE_ID, ARCANE_CASCADE_TYPE_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2225: recording the Arcane Cascade type failed:`, err?.message ?? err);
  }
}

/** deleteItem for the stance: the record ends with it. */
export async function clearStanceType(item) {
  try {
    if (!isArcaneCascadeEffect(item)) return;
    const actor = item.parent ?? item.actor;
    if (actor?.getFlag(MODULE_ID, ARCANE_CASCADE_TYPE_FLAG) !== undefined) await clearFlag(actor, MODULE_ID, ARCANE_CASCADE_TYPE_FLAG);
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
