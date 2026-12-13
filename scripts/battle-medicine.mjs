/**
 * #2588: Battle Medicine (pf2e 8.7.2, general and skill feat, 1 action, no rule elements): "Requirements You're holding or wearing a healer's
 * toolkit. ... Attempt a Medicine check with the same DC as for Treat Wounds and restore the corresponding amount of HP; this doesn't remove the
 * wounded condition. ... The target is then immune to your Battle Medicine for 1 day. This does not make them immune to, or otherwise count as,
 * Treat Wounds."
 *
 * A human runs the system's own Treat Wounds roll from the feat card; this module adds the toolkit / immunity pre-check and the 1-day immunity
 * afterwards. An AI-controlled character gets a candidate of its own (Task 3). A feat whose text no longer matches the pinned hash is ignored
 * (and the GM is told once).
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const TAG = `${MODULE_ID} | #2588:`;

export const BATTLE_MEDICINE = Object.freeze({ name: "Battle Medicine", slug: "battle-medicine", descriptionHash: "0a50ad572830ee" });

/**
 * The Treat Wounds numbers the system's macro uses (pf2e.mjs: the simple-DC map `ya`, the bonus map `am` and `treatWoundsMacroCallback`'s dice).
 * tests/battle-medicine.test.mjs pins this table against those constants.
 */
export const BATTLE_MEDICINE_TABLE = Object.freeze({
  ranks: Object.freeze({
    1: Object.freeze({ name: "trained", dc: 15, bonus: 0 }),
    2: Object.freeze({ name: "expert", dc: 20, bonus: 10 }),
    3: Object.freeze({ name: "master", dc: 30, bonus: 30 }),
    4: Object.freeze({ name: "legendary", dc: 40, bonus: 50 }),
  }),
  dice: Object.freeze({ success: "2d8", criticalSuccess: "4d8", criticalFailure: "1d8" }),
  magicHandsDice: Object.freeze({ success: "2d10", criticalSuccess: "4d10" }),
});

/** The pack's `Effect: Battle Medicine Immunity` (feat-effects, 1 day, no rule elements). */
export const IMMUNITY_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2XEYQNZTCGpdkyR6";
export const IMMUNITY_SLUG = "effect-battle-medicine-immunity";
/** `flags.pf2e-dungeon-crawl.battleMedicine = { healerActorId }` on the immunity effect. */
export const IMMUNITY_FLAG = "battleMedicine";
const TOOLKIT_SLUGS = new Set(["healers-toolkit", "healers-toolkit-expanded"]);

const itemsOf = (actor) => Array.from(actor?.items ?? []);
/** The actor's items of one type: the prepared per-type array on a live actor, else a filter over `items`. */
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : itemsOf(actor).filter((i) => i?.type === type));

/** True for the real Battle Medicine text (name and description hash); a drifted text is false. */
export function isBattleMedicine(item) {
  if (!item || item.name !== BATTLE_MEDICINE.name) return false;
  return descriptionHash(item.system?.description?.value) === BATTLE_MEDICINE.descriptionHash;
}

/** A healer's toolkit worn or held (not stowed): `system.slug` healers-toolkit or healers-toolkit-expanded, `equipped.carryType` held or worn. */
export function hasHealersToolkit(actor) {
  return itemsOfType(actor, "equipment").some((i) => TOOLKIT_SLUGS.has(i?.system?.slug ?? i?.slug) && ["held", "worn"].includes(i?.system?.equipped?.carryType));
}

/** `{ dc, bonus }` for a Medicine proficiency rank (1 trained to 4 legendary), or null (untrained, unreadable). */
export function dcForRank(rank) {
  const row = BATTLE_MEDICINE_TABLE.ranks[rank];
  return row ? { dc: row.dc, bonus: row.bonus } : null;
}

/**
 * The dice for a degree (`criticalSuccess`, `success`, `failure`, `criticalFailure`): `{ formula, kind: "heal" | "damage" | null }`. The bonus
 * applies to the healing only (the macro adds it to neither the critical failure nor a failure).
 */
export function healingFor(outcome, bonus, { magicHands = false } = {}) {
  const dice = magicHands ? { ...BATTLE_MEDICINE_TABLE.dice, ...BATTLE_MEDICINE_TABLE.magicHandsDice } : BATTLE_MEDICINE_TABLE.dice;
  if (outcome === "criticalFailure") return { formula: dice.criticalFailure, kind: "damage" };
  if (outcome !== "success" && outcome !== "criticalSuccess") return { formula: null, kind: null };
  return { formula: bonus > 0 ? `${dice[outcome]}+${bonus}` : dice[outcome], kind: "heal" };
}

const flagOf = (item) => item?.flags?.[MODULE_ID]?.[IMMUNITY_FLAG] ?? null;
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? null;

/** True when `targetActor` carries a Battle Medicine immunity flagged with `healerActorId` (another healer's, or Treat Wounds', does not count). */
export function isImmuneToHealer(targetActor, healerActorId) {
  if (healerActorId == null) return false;
  return itemsOfType(targetActor, "effect").some((e) => e?.type === "effect" && slugOf(e) === IMMUNITY_SLUG && flagOf(e)?.healerActorId === healerActorId);
}

/** A hand-built 1-day immunity, used only when the pack effect will not resolve. */
function fallbackImmunity() {
  return {
    name: "Effect: Battle Medicine Immunity", type: "effect", img: "systems/pf2e/icons/features/feats/treat-wounds.webp",
    system: {
      slug: IMMUNITY_SLUG, description: { value: "<p>You are temporarily immune to Battle Medicine from that person.</p>" }, rules: [], level: { value: 1 },
      duration: { value: 1, unit: "days", expiry: "turn-start", sustained: false }, start: { value: 0, initiative: null }, tokenIcon: { show: true },
    },
  };
}

/**
 * Puts the 1-day Battle Medicine immunity on `targetActor`, flagged with `healerActor`'s id (never Treat Wounds immunity). Idempotent for one
 * healer; never throws: `{ applied: true }`, `{ applied: false, reason: "already-immune" | "error" }`.
 */
export async function applyImmunity(targetActor, healerActor, deps = {}) {
  try {
    if (isImmuneToHealer(targetActor, healerActor?.id)) return { applied: false, reason: "already-immune" };
    const resolve = deps.fromUuid ?? globalThis.fromUuid;
    const packEffect = await Promise.resolve(resolve?.(IMMUNITY_EFFECT_UUID)).catch(() => null);
    const source = packEffect?.toObject ? packEffect.toObject() : fallbackImmunity();
    delete source._id;
    source.system = { ...source.system, slug: IMMUNITY_SLUG };
    source.flags = { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], [IMMUNITY_FLAG]: { healerActorId: healerActor?.id ?? null } } };
    await targetActor.createEmbeddedDocuments("Item", [source]);
    return { applied: true };
  } catch (err) {
    console.error(`${TAG} applying the Battle Medicine immunity failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  }
}
