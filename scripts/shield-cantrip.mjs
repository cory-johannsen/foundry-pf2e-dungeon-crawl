/**
 * #4026: the AI casts the Shield cantrip on itself (a 1-action self spell: "A shield of magical force appears and hovers in front of you. You gain its circumstance
 * bonus to AC. ... Shield Block ... After you use Shield Block, the spell ends and you can't cast it again for 10 minutes", pf2e 8.7.2). Casting makes no effect (live: the
 * card carries only content links, the effect appears on Apply), so the module creates the "Spell Effect: Shield" copy itself, its level set to the CAST rank (hardness
 * `5*ceil(@item.level/2)`: copy levels 1, 3, 5 read hardness 5, 10, 15 live). The effect's override replaces whatever `attributes.shield` held (an NPC's own shield data
 * included) while it lasts, so the AI's Shield Block collector sees a raised shield with that hardness.
 *
 * Offer policy (the specifier's named reading, not a rule from the text): a LAST-ACTION FILLER (inserted before End turn, only when no Strike, attack, debuff or heal
 * candidate is on the list), and only when no shield is raised, Spell Effect: Shield and Effect: Shield Immunity are absent and the caster has no real shield it could
 * raise (Raise a Shield costs the same action and is not consumed by a block). The spell is pinned by name and description hash (data/shield-cantrip-pin.json, written by
 * tools/gen-shield-cantrip-pin.mjs); a drifted text is ignored.
 *
 * Barrier Shield (#3984): a holder without the Shield Block reaction sets the feat's `spell-trickster:barrier-shield` toggle BEFORE the effect copy is created (the option is
 * read at creation) and clears it right after, once the active GM client has made the Barrier Shield effect (or after a short wait: named limit, GM note).
 *
 * `afterShieldBlock` ends the spell after a block that used its shield: it runs from the damage funnel (applyDamageWithProtection) AFTER the damage is applied, because pf2e
 * reads `attributes.shield` (hardness) while applying it. Never imports dungeon-combat.mjs or a combat leaf (#2388).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { hasSpellUsesRemaining, hasSpellSlotRemaining } from "./agent-candidates.mjs";
import { barrierShieldEffectsOf, hasBarrierShieldFeat, isShieldEffect } from "./barrier-shield.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #4026:`;
const PIN_URL = `modules/${MODULE_ID}/data/shield-cantrip-pin.json`;

export const SHIELD_CANDIDATE_TYPE = "castShield";
export const SHIELD_EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73"; // Spell Effect: Shield (8.7.2)
export const SHIELD_IMMUNITY_UUID = "Compendium.pf2e.spell-effects.Item.QF6RDlCoTvkVHRo4"; // Effect: Shield Immunity (10 minutes)
const IMMUNITY_ID = "QF6RDlCoTvkVHRo4";
const BARRIER_WAIT_POLLS = 5;
const BARRIER_WAIT_MS = 200;

/** The candidate types a Strike, an attack, a damaging area, a debuff or a heal: Shield is a filler only when none is on the list. */
export const FILLER_BLOCKERS = Object.freeze([
  "strike", "multiStrike", "npcStrike", "breathWeapon", "cast", "castArea", "castAreaTier", "castAttack", "castAutoHitAreaTier", "castChain", "castDebuff",
  "castDualArea", "castDualHarm", "castDualHeal", "castHeal", "castTargetCount",
]);

const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const effectsOf = (actor) => listOf(actor?.items).filter((i) => i?.type === "effect");

// --- the pinned spell ----------------------------------------------------------------------------------------------------------------------

let PIN_CACHE = null;

/** The pinned Shield data (`{ name, itemId, descriptionHash }`), or null. Never rejects; a failure is not cached. */
export async function loadShieldCantripPin() {
  if (PIN_CACHE) return PIN_CACHE;
  try {
    const res = await fetch(PIN_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (typeof raw?.descriptionHash !== "string" || typeof raw?.name !== "string") throw new Error("malformed pin");
    PIN_CACHE = raw;
    return raw;
  } catch (err) {
    console.error(`${TAG} the Shield pin is unavailable:`, err?.message ?? err);
    return null;
  }
}
/** Test seam: replaces (or clears, with null) the cached pin. */
export function setShieldCantripPin(pin) {
  PIN_CACHE = pin;
}

/** True for the real Shield cantrip (type, name and description hash against the pin); a drifted text, or no pin, is false. */
export function isShieldCantrip(spell) {
  if (!PIN_CACHE || spell?.type !== "spell" || spell.name !== PIN_CACHE.name) return false;
  return descriptionHash(spell.system?.description?.value) === PIN_CACHE.descriptionHash;
}

// --- the offer -----------------------------------------------------------------------------------------------------------------------------

const isImmunityEffect = (item) => item?.type === "effect" && (item.name === "Effect: Shield Immunity" || String(item.sourceId ?? item._stats?.compendiumSource ?? "").endsWith(IMMUNITY_ID));

/** Why Shield is not offered to `actor` (the cast candidates already built, the actions left); null when the policy allows it. */
export function shieldOfferRefusal(actor, spellCandidates, actionsRemaining) {
  if (!actor || (actor.type !== "character" && actor.type !== "npc")) return "not a character or NPC";
  if (!(actionsRemaining >= 1)) return "no action left";
  if ((spellCandidates ?? []).some((c) => FILLER_BLOCKERS.includes(c?.type))) return "a Strike, attack, debuff or heal candidate is ready";
  if (actor.attributes?.shield?.raised) return "a shield is already raised";
  const effects = effectsOf(actor);
  if (effects.some(isShieldEffect)) return "Spell Effect: Shield is already up";
  if (effects.some(isImmunityEffect)) return "Shield Immunity is in force";
  const held = actor.heldShield;
  if (held && !held.isBroken && !held.isDestroyed) return "the caster has a real shield to raise";
  return null;
}

/** The `castShield` candidates for `actor` (at most one): ctx is { spellCandidates, actionsRemaining }. */
export function shieldCandidates(actor, ctx) {
  if (shieldOfferRefusal(actor, ctx?.spellCandidates, ctx?.actionsRemaining) !== null) return [];
  for (const entry of listOf(actor.spellcasting)) {
    const kind = entry?.system?.prepared?.value;
    if (kind !== "prepared" && kind !== "spontaneous" && kind !== "innate") continue;
    for (const spell of listOf(entry.spells)) {
      if (!isShieldCantrip(spell) || !hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) continue;
      const castRank = Number(spell.rank ?? spell.system?.location?.heightenedLevel ?? spell.system?.level?.value);
      if (!Number.isInteger(castRank) || castRank < 1) continue;
      return [{
        id: `${SHIELD_CANDIDATE_TYPE}:${spell.id}`, type: SHIELD_CANDIDATE_TYPE, cost: 1, label: "Shield", spellId: spell.id, entryId: entry.id, castRank,
        summary: `Shield: a shield of force (hardness ${5 * Math.ceil(castRank / 2)}) until the start of your next turn; a Shield Block ends it`,
      }];
    }
  }
  return [];
}

/** The closure buildCandidateList calls with its built candidates and the actions left: the Shield candidates for `combatant`, [] on any error (an offer never breaks a turn). */
export function shieldOfferFor(combatant) {
  return (spellCandidates, actionsRemaining) => {
    try {
      return shieldCandidates(combatant?.actor, { spellCandidates, actionsRemaining });
    } catch (err) {
      console.error(`${TAG} offering Shield failed:`, err?.message ?? err);
      return [];
    }
  };
}

// --- casting it ----------------------------------------------------------------------------------------------------------------------------

const hasShieldBlock = (actor) => listOf(actor?.items).some((i) => i?.type === "feat" && (i.slug === "shield-block" || i.name === "Shield Block"));

/**
 * Casts the picked Shield on its caster and gives the caster the effect: the cast through `core.castSpellEntry` with the check dialogs off (restored after), then a copy of
 * `core.fromUuid(SHIELD_EFFECT_UUID)` with `system.level.value` the CAST rank, created on the caster's own actor. `core`: { castSpellEntry, fromUuid, user, loadBarrierPin, sleep }.
 * Returns `{ performed, attacks: 0, text, tone, gmNote? }`; `performed: false` only when nothing was cast. Never throws: a failure after the cast is a GM note.
 */
export async function executeShieldCantrip(combat, combatant, candidate, core) {
  const noop = { performed: false };
  let cast = false;
  let toggled = null;
  try {
    const actor = combatant?.actor;
    if (!actor) return noop;
    const entry = listOf(actor.spellcasting).find((e) => e.id === candidate.entryId);
    const spell = listOf(entry?.spells).find((s) => s.id === candidate.spellId);
    if (!entry || !spell || !isShieldCantrip(spell)) return noop;
    if (shieldOfferRefusal(actor, [], 1) !== null) return noop;
    const castRank = Number(candidate.castRank);
    if (!Number.isInteger(castRank) || castRank < 1) return noop;

    const user = core.user?.();
    const prev = user?.flags?.pf2e?.settings?.showCheckDialogs;
    await user?.update?.({ "flags.pf2e.settings.showCheckDialogs": false });
    try {
      await core.castSpellEntry(combatant, entry, spell, { createMessage: true, rank: castRank });
      cast = true;
      const done = (extra = {}) => ({ performed: true, attacks: 0, text: `Shield: a shield of force (rank ${castRank})`, tone: "success", ...extra });
      const hand = (why) => done({ text: `Shield cast, but ${why}`, tone: "failure", gmNote: `Shield: cast but the effect was not applied (${why}) -- create Spell Effect: Shield on ${actor.name} by hand at level ${castRank}.` });
      const effectDoc = await core.fromUuid(SHIELD_EFFECT_UUID);
      if (typeof effectDoc?.toObject !== "function") return hand("the effect could not be found");
      const source = effectDoc.toObject();
      delete source._id;
      source.system = { ...source.system, level: { ...source.system?.level, value: castRank } };

      // #3984: a Barrier Shield holder with no Shield Block reaction gives up a block it could not make anyway for the cover; the toggle spans the effect's creation.
      const pin = hasShieldBlock(actor) ? null : await core.loadBarrierPin?.();
      const feat = pin && hasBarrierShieldFeat(actor, pin) ? listOf(actor.items).find((i) => i?.type === "feat" && i.name === pin.name) : null;
      if (feat && typeof actor.toggleRollOption === "function") {
        await actor.toggleRollOption("all", "spell-trickster", feat.id, true, "barrier-shield");
        toggled = feat.id;
      }
      let made;
      try {
        made = await actor.createEmbeddedDocuments("Item", [source]);
        if (!Array.isArray(made) || !made.length) return hand("the actor did not take the effect");
        if (toggled) {
          const shieldId = made[0]?.id ?? null;
          let seen = false;
          for (let i = 0; i < BARRIER_WAIT_POLLS && !seen; i += 1) {
            seen = barrierShieldEffectsOf(actor).some((b) => (b.flags?.[MODULE_ID]?.shieldEffectId ?? b.getFlag?.(MODULE_ID, "shieldEffectId")) === shieldId);
            if (!seen) await core.sleep?.(BARRIER_WAIT_MS);
          }
          if (!seen) return done({ gmNote: `Shield: the Barrier Shield effect did not appear for ${actor.name} (the GM client makes it); create it by hand if it is wanted.` });
        }
      } finally {
        if (toggled) {
          try {
            await actor.toggleRollOption("all", "spell-trickster", toggled, false, "barrier-shield");
          } catch (err) {
            console.error(`${TAG} clearing the Barrier Shield toggle failed:`, err?.message ?? err);
          }
        }
      }
      return done();
    } finally {
      await user?.update?.({ "flags.pf2e.settings.showCheckDialogs": prev });
    }
  } catch (err) {
    console.error(`${TAG} casting Shield failed:`, err?.message ?? err);
    if (!cast) return noop;
    return { performed: true, attacks: 0, text: "Shield: cast, but the effect was not applied", tone: "failure", gmNote: "Shield: cast but the effect was not applied -- create Spell Effect: Shield by hand." };
  }
}

// --- the end of the spell ------------------------------------------------------------------------------------------------------------------

/** `{ itemId }` when `actor`'s raised shield is the Spell Effect: Shield's (itemId equal to that effect's id), else null: a real shield's block ends nothing. */
export function shieldBlockStateOf(actor) {
  const shield = actor?.attributes?.shield;
  if (!shield?.raised || !shield.itemId) return null;
  const effect = effectsOf(actor).find((i) => i.id === shield.itemId && isShieldEffect(i));
  return effect ? { itemId: effect.id } : null;
}

/**
 * After a Shield Block that used the spell's shield (`state` from shieldBlockStateOf, read BEFORE the damage): deletes the Spell Effect: Shield and gives the actor Effect: Shield
 * Immunity (10 minutes). Returns whether the spell was ended. Never throws (logged).
 */
export async function afterShieldBlock(actor, state) {
  try {
    const effect = state?.itemId ? effectsOf(actor).find((i) => i.id === state.itemId && isShieldEffect(i)) : null;
    if (!effect) return false;
    await actor.deleteEmbeddedDocuments("Item", [effect.id]);
    const doc = await globalThis.fromUuid?.(SHIELD_IMMUNITY_UUID);
    if (typeof doc?.toObject !== "function") {
      console.error(`${TAG} Effect: Shield Immunity could not be found; the spell ended without it.`);
      return true;
    }
    const source = doc.toObject();
    delete source._id;
    await actor.createEmbeddedDocuments("Item", [source]);
    return true;
  } catch (err) {
    console.error(`${TAG} ending Shield after a block failed:`, err?.message ?? err);
    return false;
  }
}
