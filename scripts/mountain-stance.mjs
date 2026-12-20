/**
 * #2587: what the system's `Stance: Mountain Stance` effect lacks (pf2e 8.7.2 gives the falling-stone Strike, +4 item AC, Dexterity cap 0,
 * -5 Speed and +2 against Shove and Trip). Added here, never by editing or copying the system's rules:
 *  - the feat's requirement "You are unarmored and touching the ground": the AI is offered the stance only when it holds; a player's stance
 *    effect is refused when it fails (stance-guard.mjs, #2587 live), and the card gets a note when a value cannot be read (`ok: null`: allowed);
 *  - the +2 circumstance bonus "against Reposition and other forced movement": a separate module effect on the Monk, added when the stance effect
 *    appears and removed when it goes (Reposition is checked against Fortitude DC; the module's own push/pull saves carry the `forced-movement`
 *    roll option, see area-move.mjs).
 * A feat whose text no longer matches the pinned hash turns the additions off; the system effect keeps working. Never imports dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MOUNTAIN_STANCE_FEAT_SLUG = "mountain-stance";
export const MOUNTAIN_STANCE_EFFECT_SLUG = "stance-mountain-stance";
export const COMPANION_SLUG = "effect-mountain-stance-forced-movement";
/** descriptionHash of the 8.7.2 feat text (feats/class/monk/level-1/mountain-stance.json). */
export const MOUNTAIN_STANCE_HASH = "09970e6f61cc2f";
// The three AdjustModifier rows of the system effect: these count as unarmored (mage armor is a spell effect and leaves no worn armor).
const UNARMORED_SLUGS = new Set(["explorers-clothing", "bands-of-force", "bracers-of-armor", "mage-armor"]);
const AIRBORNE_ACTIONS = new Set(["fly", "swim"]);

const slugOf = (item) => item?.slug ?? item?.system?.slug ?? null;

/** True for the real Mountain Stance feat text; a drifted text is false. */
export function isMountainStance(item) {
  if (!item || slugOf(item) !== MOUNTAIN_STANCE_FEAT_SLUG) return false;
  return descriptionHash(item.system?.description?.value) === MOUNTAIN_STANCE_HASH;
}

/** True when wearing no armor (or armor of the unarmored category or an exception), false when armored, null when unreadable. */
export function isUnarmoredForStance(actor) {
  if (!actor) return null;
  let worn;
  if (actor.wornArmor !== undefined) worn = actor.wornArmor;
  else if (Array.isArray(actor.itemTypes?.armor)) worn = actor.itemTypes.armor.find((a) => a?.system?.equipped?.carryType === "worn" && a.system.equipped.inSlot !== false) ?? null;
  else return null;
  if (!worn) return true;
  return worn.system?.category === "unarmored" || UNARMORED_SLUGS.has(slugOf(worn));
}

/** True at elevation 0 without an active fly or swim movement, false otherwise, null when the elevation cannot be read. */
export function touchingGround(tokenDoc) {
  const elevation = tokenDoc?.elevation;
  if (typeof elevation !== "number" || !Number.isFinite(elevation)) return null;
  return elevation === 0 && !AIRBORNE_ACTIONS.has(tokenDoc.movementAction);
}

/** `{ ok, unarmored, grounded }`: ok false when either fails, null when a value could not be read (and none failed), true when both hold. */
export function mountainStanceRequirement(actor, tokenDoc) {
  const unarmored = isUnarmoredForStance(actor);
  const grounded = touchingGround(tokenDoc);
  const ok = unarmored === false || grounded === false ? false : unarmored === null || grounded === null ? null : true;
  return { ok, unarmored, grounded };
}

/** The card note for a requirement that fails or could not be read; "" when it holds. */
export function mountainStanceNote(req) {
  if (!req || req.ok === true) return "";
  if (req.ok === null) return "Mountain Stance needs you unarmored and touching the ground: that could not be read, check it by hand";
  const parts = [];
  if (req.unarmored === false) parts.push("wearing armor");
  if (req.grounded === false) parts.push("not touching the ground");
  return `Mountain Stance needs you unarmored and touching the ground, but you are ${parts.join(" and ")}`;
}

/** The module effect giving the +2 the system's effect omits; flagged with the stance effect it follows. */
export function companionEffectSource(stanceEffect) {
  const row = (selector, option) => ({ key: "FlatModifier", selector, type: "circumstance", value: 2, predicate: [option], hideIfDisabled: true });
  return {
    name: "Effect: Mountain Stance (Reposition and forced movement)",
    type: "effect",
    img: "icons/commodities/treasure/statue-bust-stone-grey.webp",
    system: {
      slug: COMPANION_SLUG,
      description: { value: "<p>Mountain Stance: +2 circumstance bonus to defenses against Reposition and other forced movement.</p>" },
      rules: [row("fortitude", "action:reposition"), row("fortitude", "forced-movement"), row("reflex", "forced-movement"), row("will", "forced-movement")],
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
    },
    flags: { [MODULE_ID]: { mountainStanceCompanion: { stanceEffectId: stanceEffect?.id ?? null } } },
  };
}

/** Adds the companion while the stance effect is on and removes it when it is gone. Returns "added" | "removed" | "none" | "failed"; never throws. */
export async function syncCompanionEffect(actor) {
  try {
    const effects = actor?.itemTypes?.effect ?? [];
    const stance = effects.find((e) => slugOf(e) === MOUNTAIN_STANCE_EFFECT_SLUG);
    const companion = effects.find((e) => slugOf(e) === COMPANION_SLUG);
    if (stance && !companion) {
      await actor.createEmbeddedDocuments("Item", [companionEffectSource(stance)]);
      return "added";
    }
    if (!stance && companion) {
      await actor.deleteEmbeddedDocuments("Item", [companion.id]);
      return "removed";
    }
    return "none";
  } catch (err) {
    console.error(`${MODULE_ID} | #2587: syncing the Mountain Stance companion effect failed:`, err?.message ?? err);
    return "failed";
  }
}

/** The createItem / deleteItem hook body: a stance effect appearing or going re-syncs its actor's companion. Active GM only. */
export async function handleMountainStanceEffectChange(item, { sync = syncCompanionEffect } = {}) {
  try {
    if (item?.type !== "effect" || slugOf(item) !== MOUNTAIN_STANCE_EFFECT_SLUG) return;
    if (!(globalThis.game?.users?.activeGM?.isSelf ?? false)) return;
    const actor = item.parent;
    if (!actor || actor._deleting === true || actor._deleted === true) return;
    await sync(actor);
  } catch (err) {
    console.error(`${MODULE_ID} | #2587: Mountain Stance hook failed:`, err?.message ?? err);
  }
}

/** The token document an actor's requirement is read from (the combatant's own when given, else its first active token). */
export function tokenDocOf(actor, combatant = null) {
  return combatant?.token?.document ?? combatant?.token ?? actor?.getActiveTokens?.()?.[0]?.document ?? actor?.token ?? null;
}

/** True for the Mountain Stance feat's own chat card (not a roll it made). */
export function isMountainStanceCard(message) {
  const pf2e = message?.flags?.pf2e;
  if (!pf2e || pf2e.context) return false;
  if (pf2e.origin?.type !== "feat" && pf2e.origin?.type !== "action") return false;
  return Array.isArray(pf2e.origin.rollOptions) && pf2e.origin.rollOptions.includes(`origin:item:slug:${MOUNTAIN_STANCE_FEAT_SLUG}`);
}

/**
 * The createChatMessage hook body for a player's Mountain Stance card: a note when "unarmored and touching the ground" could not be read. Runs on the card's author's client only. `deps`: actorOf(message) -> actor, post(html).
 */
export async function handleMountainStanceCard(message, { actorOf, post }) {
  try {
    if (!isMountainStanceCard(message) || message.author?.isSelf !== true) return;
    const actor = actorOf(message);
    if (!actor) return;
    const feat = (actor.itemTypes?.feat ?? []).find((i) => slugOf(i) === MOUNTAIN_STANCE_FEAT_SLUG);
    if (feat && !isMountainStance(feat)) return;
    // A failing requirement is refused when the effect is created (stance-guard.mjs, which whispers why); only an unreadable one is noted here.
    const req = mountainStanceRequirement(actor, tokenDocOf(actor));
    if (req.ok === null) await post(`<p>${mountainStanceNote(req)}.</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2587: the Mountain Stance card note failed:`, err?.message ?? err);
  }
}
