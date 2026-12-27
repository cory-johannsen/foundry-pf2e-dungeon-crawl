/**
 * #992: the per-feature state a few champion/archetype feats' Requirements
 * read, recorded by the module itself (closed world: never guessed, never
 * declared on the AI's behalf).
 *
 *  - Previous action (Hungry Blade): NOT stored here -- the turn state's
 *    `lastAction` (#978) already records the previous Strike's limb/weapon
 *    slug, target, hit and damage types, fresh every turn.
 *  - `harmed` (Oath of the Avenger: "When you see a creature harm an
 *    ally"): which victims a combatant's hits have landed on, so a champion
 *    may invoke its oath against a creature that really harmed one of its
 *    allies.
 *  - `oath`: the creature a combatant invoked an oath against (Enforce
 *    Oath's "a creature you've sworn an oath against"). The chosen-kind
 *    oath feats (Oath of the Slayer/Defender) are read from the feat's own
 *    selection, not recorded.
 *  - `course`: a planned course of action (Nothing Personal). Its only
 *    source (Mercenary Motivation) is a 1-minute exploration activity this
 *    module never performs, so nothing sets it today and the dependent
 *    feats stay hidden.
 *
 *  - `spellstrike` (#1389): whether a magus's Spellstrike is charged. It
 *    starts charged (RAW), so a combatant with no record is charged while
 *    the combat has started; a Spellstrike writes `charged: false` and a
 *    recharge writes `true`.
 *
 * All of it lives on one flag of the Combat document, so it is scoped to
 * that fight and gone when the combat is deleted.
 */

import { firearmFacts } from "./firearm-state.mjs";
import { spellFirstDamageType } from "./spellstrike.mjs"; // #3337

const MODULE_ID = "pf2e-dungeon-crawl";

export const FEATURE_STATE_FLAG = "agentFeatureState";

/** Oath feats whose text lets the champion invoke the oath against a
 * creature it witnessed harm an ally (Oath of the Avenger: "you can invoke
 * your oath against that creature ... this doesn't require an action"). */
export const OATH_INVOCATION_FEATS = new Set(["oath-of-the-avenger"]);

/** Oath feats that swear against a kind of creature chosen at daily
 * preparations (a trait): feat slug -> the key of its rulesSelections. */
export const OATH_KIND_FEATS = {
  "oath-of-the-slayer": "oathOfTheSlayer",
  "oath-of-the-defender": "oathOfTheDefender",
};

export function emptyFeatureState() {
  return { harmed: {}, oath: {}, course: {}, spellstrike: {} };
}

function normalized(state) {
  return {
    harmed: { ...(state?.harmed ?? {}) },
    oath: { ...(state?.oath ?? {}) },
    course: { ...(state?.course ?? {}) },
    spellstrike: { ...(state?.spellstrike ?? {}) },
  };
}

/** `state` with `attackerId`'s hit on `victimId` recorded (once). */
export function withHarm(state, attackerId, victimId) {
  const next = normalized(state);
  if (!attackerId || !victimId) return next;
  const victims = new Set(next.harmed[attackerId] ?? []);
  victims.add(victimId);
  next.harmed[attackerId] = [...victims];
  return next;
}

/** Whether `attackerId` has harmed any of `allyIds` (the ids of the
 * observing combatant's allies). */
export function hasHarmedAnyOf(state, attackerId, allyIds) {
  const harmed = state?.harmed?.[attackerId] ?? [];
  return harmed.some((v) => allyIds.has(v));
}

export function withOathSwornAgainst(state, combatantId, targetTokenUuid) {
  const next = normalized(state);
  if (combatantId && targetTokenUuid) next.oath[combatantId] = targetTokenUuid;
  return next;
}

export function getOathSwornAgainst(state, combatantId) {
  return state?.oath?.[combatantId] ?? null;
}

export function withCourseOfAction(state, combatantId, { active, source = null }) {
  const next = normalized(state);
  if (combatantId) next.course[combatantId] = { active: active === true, source };
  return next;
}

/** Never guessed true: false when nothing was ever recorded. */
export function getCourseOfAction(state, combatantId) {
  return state?.course?.[combatantId]?.active === true;
}

/** #1389: `state` with `combatantId`'s Spellstrike charge set. */
export function withSpellstrike(state, combatantId, { charged }) {
  const next = normalized(state);
  if (combatantId) next.spellstrike[combatantId] = { charged: charged === true };
  return next;
}

/** #1389: whether the Spellstrike is charged. Never recorded means charged
 * only while the combat has started (it starts charged); closed-world false
 * otherwise. */
export function getSpellstrikeCharged(state, combatantId, combatStarted = false) {
  const record = state?.spellstrike?.[combatantId];
  if (record) return record.charged === true;
  return combatStarted === true;
}

/** #1389: `getSpellstrikeCharged` read off the Combat document. */
export function isSpellstrikeCharged(combat, combatantId) {
  if (!combat) return false;
  return getSpellstrikeCharged(readFeatureState(combat), combatantId, combat.started === true);
}

function featItems(actor) {
  return [...(actor?.itemTypes?.feat ?? []), ...(actor?.itemTypes?.action ?? [])];
}

/** The creature trait the actor chose for an Oath of the Slayer/Defender
 * (the feat's own ChoiceSet-like RollOption selection), or null. */
export function chosenOathTraits(actor) {
  const traits = [];
  for (const item of featItems(actor)) {
    const key = OATH_KIND_FEATS[item?.slug];
    if (!key) continue;
    const fromFlag = item.flags?.system?.rulesSelections?.[key];
    const fromRule = (item.system?.rules ?? []).find((r) => r?.key === "RollOption" && r.option === item.slug)?.selection;
    const trait = [fromFlag, fromRule].find((t) => typeof t === "string" && t);
    if (trait) traits.push(trait);
  }
  return traits;
}

/** Damage types the actor's own rules add to a weapon's damage via the
 * `<weaponSlug>-damage` selector (the spectral dagger's spirit damage). */
export function bonusDamageTypesFor(actor, weaponSlug) {
  if (!weaponSlug) return [];
  const selector = `${weaponSlug}-damage`;
  const types = new Set();
  for (const item of Array.from(actor?.items ?? featItems(actor))) {
    for (const rule of item?.system?.rules ?? []) {
      if (!["FlatModifier", "DamageDice"].includes(rule?.key) || typeof rule.damageType !== "string") continue;
      const selectors = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
      if (selectors.includes(selector)) types.add(rule.damageType);
    }
  }
  return [...types];
}

/**
 * The context feat-requirement-predicates.mjs evaluates against, for
 * `combatant` (its `id`, `actor`) with the turn state's `lastAction`.
 * `allyIds` is the set of the combatant's ally combatant ids. An opponent
 * is sworn against when: it is the creature the combatant invoked its oath
 * against; or the actor's Oath of the Slayer/Defender names a trait it has;
 * or the actor has an invocation oath (Avenger) and the opponent has
 * harmed one of its allies this fight -- using Enforce Oath against it is
 * the invocation (see executeTargetedSelfEffectFeat).
 */
export function buildFeatureContext({ state, combatant, lastAction, allyIds = new Set(), combatStarted = false }) {
  const actor = combatant?.actor;
  const kinds = chosenOathTraits(actor);
  const invokes = featItems(actor).some((i) => OATH_INVOCATION_FEATS.has(i?.slug));
  return {
    lastAction: lastAction ?? null,
    bonusDamageTypes: (slug) => bonusDamageTypesFor(actor, slug),
    courseOfActionActive: getCourseOfAction(state, combatant?.id),
    // #1389: the Spellstrike charge and the last action's Spellstrike record.
    spellstrikeCharged: getSpellstrikeCharged(state, combatant?.id, combatStarted),
    lastSpellstrike: lastAction?.spellstrike ?? null,
    // #1390: the wielded firearms/crossbows (loaded, hands) the firearm Requirements read.
    firearms: firearmFacts(actor),
    isSwornAgainst: (opponent) => {
      if (!opponent) return false;
      if (opponent.tokenUuid && getOathSwornAgainst(state, combatant?.id) === opponent.tokenUuid) return true;
      const opponentTraits = new Set(opponent.actor?.system?.traits?.value ?? []);
      if (kinds.some((t) => opponentTraits.has(t))) return true;
      return invokes && opponent.id != null && hasHarmedAnyOf(state, opponent.id, allyIds);
    },
  };
}

export function readFeatureState(combat) {
  try {
    return normalized(combat?.getFlag?.(MODULE_ID, FEATURE_STATE_FLAG));
  } catch {
    return emptyFeatureState();
  }
}

/** Never throws: a recording failure must not block the action executing. */
async function writeFeatureState(combat, state) {
  try {
    await combat.setFlag(MODULE_ID, FEATURE_STATE_FLAG, state);
  } catch (err) {
    console.warn("#992: could not record feature state:", err?.message ?? err);
  }
}

/** #1389: `combatantId` spent (`false`) or recharged (`true`) its Spellstrike. */
export async function recordSpellstrikeCharge(combat, combatantId, charged) {
  await writeFeatureState(combat, withSpellstrike(readFeatureState(combat), combatantId, { charged }));
}

const HIT_OUTCOMES = new Set(["success", "criticalSuccess"]);

/** Records each Strike hit in `strikeRecords` (`{targetId, outcome}`) as
 * `attackerId`'s harm to that target. */
export async function recordStrikeHarm(combat, attackerId, strikeRecords) {
  const hits = (strikeRecords ?? []).filter((r) => r?.targetId && HIT_OUTCOMES.has(r.outcome));
  if (!hits.length) return;
  let state = readFeatureState(combat);
  for (const hit of hits) state = withHarm(state, attackerId, hit.targetId);
  await writeFeatureState(combat, state);
}

/** `combatantId` invoked its oath against `targetTokenUuid`. */
export async function recordOathInvoked(combat, combatantId, targetTokenUuid) {
  await writeFeatureState(combat, withOathSwornAgainst(readFeatureState(combat), combatantId, targetTokenUuid));
}

/** #1343: true when casting `spell` from spellcasting `entry` spends one of a
 * divine spell slot -- the Divine Weapon trigger ("You finish Casting a Spell
 * using one of your divine spell slots"). Only a prepared or spontaneous divine
 * entry has slots; focus, innate, charges (staff) and ritual casts spend none,
 * and a cantrip uses no slot. Missing or unknown data is never counted. */
export function isDivineSlotCast(entry, spell) {
  if (!entry || !spell) return false;
  if (entry.system?.tradition?.value !== "divine") return false;
  const type = entry.system?.prepared?.value;
  if (type !== "prepared" && type !== "spontaneous") return false;
  if (spell.isCantrip === true || (spell.system?.traits?.value ?? []).includes("cantrip")) return false;
  return true;
}

/** #1343, #3213: whether `candidate` is a cast (type `cast*`) that resolved (`executionResult` is not undefined, `{performed:false}` or
 * `{skipped}`) and spent a divine spell slot (`isDivineSlotCast`) for the entry and spell it names on `actor`. */
function isResolvedDivineSlotCast({ candidate, executionResult, actor }) {
  const isCast = String(candidate?.type ?? "").startsWith("cast");
  const resolved =
    executionResult !== undefined && !(executionResult && (executionResult.performed === false || executionResult.skipped));
  if (!isCast || !resolved) return false;
  const entry = actor?.spellcasting?.get?.(candidate.entryId) ?? actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
  const spell = entry?.spells?.get?.(candidate.spellId) ?? entry?.spells?.contents?.find((s) => s.id === candidate.spellId);
  return isDivineSlotCast(entry, spell);
}

/** #3334: the traits of an item or spell, the stored `system.traits.value` Array and the derived `traits` Set both read. */
function traitsOfItem(item) {
  return [...(Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : []), ...Array.from(item?.traits ?? [])].map((t) => String(t?.name ?? t));
}

/** #3334: whether `candidate` was a resolved Cast a Spell of a spell with the `water` trait, or a resolved feat or action (by `itemId`) with the
 * `water` trait: what Shielding Wave's "already Cast a Spell with the water trait, or used another ability with the water trait this turn" reads. */
export function isResolvedWaterTraitAction({ candidate, executionResult, actor }) {
  const resolved = executionResult !== undefined && !(executionResult && (executionResult.performed === false || executionResult.skipped));
  if (!resolved) return false;
  if (String(candidate?.type ?? "").startsWith("cast")) {
    const entry = actor?.spellcasting?.get?.(candidate.entryId) ?? actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
    const spell = entry?.spells?.get?.(candidate.spellId) ?? entry?.spells?.contents?.find((sp) => sp.id === candidate.spellId);
    return traitsOfItem(spell).includes("water");
  }
  if (candidate?.type === "feat" && candidate.itemId) {
    const item = Array.from(actor?.items ?? []).find((i) => i?.id === candidate.itemId) ?? [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? [])].find((i) => i?.id === candidate.itemId);
    return traitsOfItem(item).includes("water");
  }
  return false;
}

/** #1343: the turn's `divineSlotCastThisTurn` after `candidate` ran. A cast
 * candidate counts when it resolved and `isDivineSlotCast` holds for the entry
 * and spell it names on `actor`. Never cleared within the turn.
 * `offerChanged` is true only when the field flips false -> true.
 * #3334: `waterActionThisTurn: true` is present (only then) when `candidate` was a water-trait action this call; the caller records it in the turn state. */
export function divineSlotCastRecorded({ candidate, executionResult, actor, turnState }) {
  const water = isResolvedWaterTraitAction({ candidate, executionResult, actor }) ? { waterActionThisTurn: true } : {};
  const already = turnState?.divineSlotCastThisTurn === true;
  if (already) return { divineSlotCastThisTurn: true, offerChanged: false, ...water };
  const hit = isResolvedDivineSlotCast({ candidate, executionResult, actor });
  return { divineSlotCastThisTurn: hit, offerChanged: hit, ...water };
}

/** #3335: the spell a resolved cast `candidate` (type `cast*`) cast, `{spell}` (null when `entry` or `spell` cannot be read), or null when the
 * candidate is no cast or did not resolve (`executionResult` undefined, `{performed:false}` or `{skipped}`). */
function resolvedCastSpell({ candidate, executionResult, actor }) {
  const isCast = String(candidate?.type ?? "").startsWith("cast");
  const resolved = executionResult !== undefined && !(executionResult && (executionResult.performed === false || executionResult.skipped));
  if (!isCast || !resolved) return null;
  const entry = actor?.spellcasting?.get?.(candidate.entryId) ?? actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
  const spell = entry?.spells?.get?.(candidate.spellId) ?? entry?.spells?.contents?.find((s) => s.id === candidate.spellId);
  return { spell: spell ?? null };
}

/**
 * #3335: `lastAction` with `spellCast: {cantrip, rank}` when that action was a resolved Cast a Spell, else unchanged. THE STAMP API (read by
 * agent-candidates.mjs `requiresLastActionCast`, and by #3337's cast-spell derived choices):
 *  - `lastAction.spellCast` is present only on the record of a resolved cast; every later action writes a new record without it (a fresh turn has
 *    `lastAction: null`), so it always means "the most recent action was to Cast a Spell".
 *  - `cantrip`: true / false from the spell (`isCantrip` or the `cantrip` trait), or null when the spell cannot be read (never counted as a non-cantrip).
 *  - `rank`: the spell's rank (`spell.rank`, else `system.level.value`) as a number, or null when unreadable. For a cantrip it is the heightened rank.
 *  - `types` (#3337): the damage types the spell could deal (`spellFirstDamageType(spell).all`), present only when there is at least one, so a spell that
 *    deals no damage, or an unreadable one, keeps the plain {cantrip, rank} record. Energy Ward and Bespell Strikes read it (cast-derived-choices.mjs).
 * Never mutates; null stays null.
 */
export function markLastActionSpellCast({ lastAction, candidate, executionResult, actor }) {
  if (!lastAction) return lastAction ?? null;
  const cast = resolvedCastSpell({ candidate, executionResult, actor });
  if (!cast) return lastAction;
  const { spell } = cast;
  const rankValue = Number(spell?.rank ?? spell?.system?.level?.value);
  const cantrip = spell ? spell.isCantrip === true || (spell.system?.traits?.value ?? []).includes("cantrip") : null;
  const types = spell ? spellFirstDamageType(spell).all : [];
  return { ...lastAction, spellCast: { cantrip, rank: Number.isFinite(rankValue) ? rankValue : null, ...(types.length ? { types } : {}) } };
}

/** #3213: `lastAction` (the record `recordLastAction` just wrote for `candidate`) with `divineSlotCast: true` when that action was a
 * resolved non-cantrip divine slot cast, else unchanged. The latest action always replaces the record, so a later Strike or cast
 * drops the flag: Prayer-Touched Weapon's "most recent action was to cast a non-cantrip divine spell". Never mutates; null stays null.
 * #3335: also stamps `spellCast` for any resolved cast (`markLastActionSpellCast`), so dungeon-combat.mjs's one call here covers both. */
export function markLastActionDivineCast({ lastAction, candidate, executionResult, actor }) {
  if (!lastAction) return lastAction ?? null;
  const stamped = markLastActionSpellCast({ lastAction, candidate, executionResult, actor });
  return isResolvedDivineSlotCast({ candidate, executionResult, actor }) ? { ...stamped, divineSlotCast: true } : stamped;
}
