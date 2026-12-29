/**
 * Sound effects for dungeon-crawl actions and outcomes (#95): doors, strikes,
 * a creature's death, and save-based spells -- the same "something happened,
 * play a sound" principle card-sound.mjs already uses for card draws.
 *
 * The sound-selection logic (which key a given outcome/context maps to) is
 * pure and tested; only the play*Sound wrappers touch playSound (audio.mjs).
 *
 * Scope, and what's deliberately left out for a follow-up:
 *   - Sneak attack (#2233) has its own slot, strikeSneakAttack. It is read from
 *     the attack roll's options (npc-own-event.mjs attackIsSneakAttack): the
 *     weapon's `item:tag:sneak-attack` (pf2e's sneak-attack class feature adds
 *     that other-tag to eligible weapons) together with
 *     `target:condition:off-guard`. An NPC ability that adds precision damage
 *     only in prose, or the bestiary glossary Sneak Attack (predicated on
 *     off-guard alone, no weapon tag), carries no tag and stays silent: the
 *     normal weapon hit plays. Priority: blocked, critical sting, sneak
 *     attack, weapon hit.
 *   - Spell *healing* has no sound. castSpellAndApplySave (dungeon-combat.mjs)
 *     is the only automated spellcasting path that exists today, and it's
 *     offensive/save-based only -- there's no automated healing-cast code
 *     path yet for a sound to hook into.
 *   - Trap triggers (#2234) have their own slot, trapTrigger. Traps have been
 *     automatic since #755/#839; the sound is requested from trap-combat.mjs at
 *     both places a live trap fires (a party member stepping on it, a critically
 *     failed disable attempt), right after the trapTriggered flag is set.
 */
import { playSound } from "./audio.mjs";
import { getSoundLayers, playLayers } from "./sound-layers.mjs"; // #3922
import { mappedPool } from "./sound-pack-maps.mjs"; // #4172
import {
  SLOT_DEFAULTS,
  validateOverrides,
  resolveSlot,
  makeExistsCache,
  spellSlotKey,
  fallbackSlotFor,
  CONDITION_SLUGS,
  conditionSlotKey,
} from "./sound-slots.mjs"; // #2120

const MODULE_ID = "pf2e-dungeon-crawl";
const SOUND_DIR = `modules/${MODULE_ID}/assets/sounds`;

export const DUNGEON_SOUND_FILES = {
  doorOpen: "door-open.ogg",
  doorLock: "door-lock.ogg",
  doorUnlock: "door-unlock.ogg",
  strikeHitBludgeoning: "strike-hit-bludgeoning.ogg",
  strikeHitPiercing: "strike-hit-piercing.ogg",
  strikeHitSlashing: "strike-hit-slashing.ogg",
  strikeHitBow: "strike-hit-bow.ogg",
  strikeHitCrossbow: "strike-hit-crossbow.ogg",
  strikeHitThrown: "strike-hit-thrown.ogg",
  strikeMiss: "strike-miss.ogg",
  strikeCriticalMiss: "strike-critical-miss.ogg",
  strikeCriticalHit: "strike-critical-hit.ogg",
  strikeBlocked: "strike-blocked.ogg",
  strikeSneakAttack: "strike-hit-piercing.ogg", // #2233
  creatureDeath: "creature-death.ogg",
};

// Spell hit/miss reuse existing card sounds -- no new asset needed, and both
// are already thematically arcane.
export const SPELL_HIT_SOUND = `${SOUND_DIR}/card-arcane.ogg`;
export const SPELL_MISS_SOUND = `${SOUND_DIR}/card-query.ogg`;

export function soundPath(key) {
  const file = DUNGEON_SOUND_FILES[key];
  return file ? `${SOUND_DIR}/${file}` : null;
}

/** One row per previewable sound (#600) -- every DUNGEON_SOUND_FILES key
 * plus the two spell-outcome sounds that reuse card assets, each resolved
 * to its real playable path and a humanized label derived from its own
 * camelCase key (no per-sound localization entry -- 16 one-off lang keys
 * for an internal GM preview list isn't worth the upkeep). Derived from
 * DUNGEON_SOUND_FILES directly (not a separate hardcoded list) so a sound
 * added to the catalog later is automatically previewable too. */
export function soundPreviewEntries() {
  const base = baseSoundPreviewEntries();
  const seen = new Set(base.map((r) => r.key));
  // #2120: the per-damage-type spell slots and heal, each at its default path.
  const condKeys = new Set(CONDITION_SLUGS.map(conditionSlotKey));
  const added = Object.keys(SLOT_DEFAULTS)
    .filter((key) => !seen.has(key) && !condKeys.has(key))
    .map((key) => ({ key, label: humanizeSoundKey(key), path: SLOT_DEFAULTS[key][0] }));
  // #2235: one row per condition slot, in their own group; an unassigned slot has no default path.
  const conditions = CONDITION_SLUGS.map((slug) => ({
    key: conditionSlotKey(slug),
    label: conditionLabel(slug),
    path: SLOT_DEFAULTS[conditionSlotKey(slug)][0],
    group: "conditions",
  }));
  return [...base, ...added, ...conditions];
}

/** #2235: the system's localized condition name (CONFIG.PF2E.conditionTypes[slug] is a lang key), else the humanized slug. */
function conditionLabel(slug) {
  try {
    const key = globalThis.CONFIG?.PF2E?.conditionTypes?.[slug];
    const name = typeof key === "string" ? globalThis.game?.i18n?.localize?.(key) : null;
    if (name && name !== key) return name;
  } catch {
    /* fall back to the slug */
  }
  return slug.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

function baseSoundPreviewEntries() {
  const fromCatalog = Object.keys(DUNGEON_SOUND_FILES).map((key) => ({
    key,
    label: humanizeSoundKey(key),
    path: soundPath(key),
  }));
  return [
    ...fromCatalog,
    { key: "spellHit", label: "Spell Hit", path: SPELL_HIT_SOUND },
    { key: "spellMiss", label: "Spell Miss", path: SPELL_MISS_SOUND },
  ];
}

function humanizeSoundKey(key) {
  return key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
}

/** Ranged weapon groups this generator gives their own sound. Everything
 * else PF2e's ranged weapon groups cover (sling, dart, javelin, firearm --
 * see CONFIG.PF2E.weaponGroups for the full list, mostly sci-fi and
 * irrelevant to a fantasy game) shares one "thrown" bucket rather than one
 * sound per group. */
const RANGED_GROUP_KEY = {
  bow: "strikeHitBow",
  crossbow: "strikeHitCrossbow",
};
const RANGED_FALLBACK_KEY = "strikeHitThrown";

/** PF2e's three physical damage types, which between them cover every
 * mundane weapon and nearly every natural attack. Anything else (energy,
 * mental, poison, etc. -- a rare monster trait) falls to bludgeoning as the
 * least-wrong default: audible rather than silent, same principle
 * card-sound.mjs's own FALLBACK_GROUP already uses. */
const MELEE_DAMAGE_TYPE_KEY = {
  bludgeoning: "strikeHitBludgeoning",
  piercing: "strikeHitPiercing",
  slashing: "strikeHitSlashing",
};
const MELEE_FALLBACK_KEY = "strikeHitBludgeoning";

/**
 * Which hit-sound key a landed strike should play, from the weapon's own
 * group (ranged) or damage type (melee). Pure, so the bucketing is testable
 * without a live Foundry strike object -- dungeon-combat.mjs pulls
 * `isRanged`/`weaponGroup`/`damageType` off the real strike and passes them
 * in as plain values.
 */
export function strikeHitSoundKey({ isRanged, weaponGroup, damageType }) {
  if (isRanged) return RANGED_GROUP_KEY[weaponGroup] ?? RANGED_FALLBACK_KEY;
  return MELEE_DAMAGE_TYPE_KEY[damageType] ?? MELEE_FALLBACK_KEY;
}

/**
 * The sound path for one strike outcome (PF2e's four degrees of success), or
 * `null` for an outcome that gets no sound. `blocked` -- the target's shield
 * was raised at the moment the hit landed (dungeon-combat.mjs's own
 * heuristic for "count this as a blocked hit," not a confirmed Shield Block
 * reaction; PF2e exposes no direct "was Shield Block used" flag this could
 * check instead) -- takes priority over the weapon-specific hit sound, so a
 * blocked hit always sounds like impact-on-shield rather than
 * impact-on-flesh. A critical hit/miss gets one shared dramatic sting
 * regardless of weapon: a critical is a notable moment in its own right,
 * not just a louder version of the normal hit.
 */
export function strikeSoundPath(
  outcome,
  { isRanged, weaponGroup, damageType, blocked, sneakAttack } = {},
) {
  if (outcome === "criticalSuccess") return soundPath("strikeCriticalHit");
  if (outcome === "criticalFailure") return soundPath("strikeCriticalMiss");
  if (outcome === "failure") return soundPath("strikeMiss");
  if (outcome !== "success") return null;
  if (blocked) return soundPath("strikeBlocked");
  if (sneakAttack === true) return soundPath("strikeSneakAttack"); // #2233
  return soundPath(strikeHitSoundKey({ isRanged, weaponGroup, damageType }));
}

/**
 * The sound path for one save-based spell outcome, or `null`. Inverted from
 * a strike's outcome semantics: the *target's save* succeeding means the
 * spell did little or nothing to them (a "miss" from the caster's
 * perspective), and the save failing means the spell landed. For
 * castSpellAndApplySave/castAreaSpellAndApplySaves.
 */
export function spellSaveSoundPath(outcome) {
  if (outcome === "criticalFailure" || outcome === "failure")
    return SPELL_HIT_SOUND;
  if (outcome === "success" || outcome === "criticalSuccess")
    return SPELL_MISS_SOUND;
  return null;
}

/**
 * The sound path for one attack-roll spell outcome, or `null`. NOT inverted
 * -- an attack-roll spell (castAttackSpellAndApplyRoll) resolves exactly
 * like a strike against the target's AC, so success/criticalSuccess is a
 * hit and failure/criticalFailure is a miss, same direction as
 * strikeSoundPath. Kept as its own function rather than a shared one with a
 * boolean flag: the two are different mechanics that happen to want the
 * same two sound files, not one mechanic with a variant.
 */
export function spellAttackSoundPath(outcome) {
  if (outcome === "success" || outcome === "criticalSuccess")
    return SPELL_HIT_SOUND;
  if (outcome === "failure" || outcome === "criticalFailure")
    return SPELL_MISS_SOUND;
  return null;
}

/** #2120: the slot a strike outcome plays (strikeSoundPath's mapping, as a slot key), or null. */
export function strikeSlotKey(outcome, { isRanged, weaponGroup, damageType, blocked, sneakAttack } = {}) {
  if (outcome === "criticalSuccess") return "strikeCriticalHit";
  if (outcome === "criticalFailure") return "strikeCriticalMiss";
  if (outcome === "failure") return "strikeMiss";
  if (outcome !== "success") return null;
  if (blocked) return "strikeBlocked";
  if (sneakAttack === true) return "strikeSneakAttack"; // #2233: after blocked and the critical sting, before the weapon hit
  return strikeHitSoundKey({ isRanged, weaponGroup, damageType });
}

/** #2120: save-spell slot (outcome inverted, as spellSaveSoundPath); `damageType` picks the per-type slot. */
export function spellSaveSlotKey(outcome, { damageType } = {}) {
  if (outcome === "criticalFailure" || outcome === "failure") return spellSlotKey("hit", damageType);
  if (outcome === "success" || outcome === "criticalSuccess") return spellSlotKey("miss", damageType);
  return null;
}

/** #2120: attack-roll spell slot (not inverted, as spellAttackSoundPath). */
export function spellAttackSlotKey(outcome, { damageType } = {}) {
  if (outcome === "success" || outcome === "criticalSuccess") return spellSlotKey("hit", damageType);
  if (outcome === "failure" || outcome === "criticalFailure") return spellSlotKey("miss", damageType);
  return null;
}

const MODULE_LOG = `${MODULE_ID} | sound`;
let existsFn = null;
let rngFn = Math.random;
let logFn = (m) => console.warn(m);
const loggedMissing = new Set();
const loggedProblems = new Set();

/** Test seam: inject `exists`, `rng`, `log`; `null` restores the defaults. */
export function setSoundTestHooks(hooks) {
  existsFn = hooks?.exists ? makeExistsCache(hooks.exists) : null;
  rngFn = hooks?.rng ?? Math.random;
  logFn = hooks?.log ?? ((m) => console.warn(m));
  loggedMissing.clear();
  loggedProblems.clear();
}

function exists(path) {
  existsFn ??= makeExistsCache((p) => foundry.utils.srcExists(p));
  return existsFn(path);
}

/** The GM's validated slot overrides (world setting `soundOverrides`); `{}` on any error. */
export function getSoundOverrides() {
  try {
    const { overrides, problems } = validateOverrides(game.settings.get(MODULE_ID, "soundOverrides"));
    for (const p of problems) {
      if (loggedProblems.has(p)) continue;
      loggedProblems.add(p);
      logFn(`${MODULE_LOG} | #2120: ${p}`);
    }
    return overrides;
  } catch {
    return {};
  }
}

/** #3922: the slot's extra layers, started after the base sound without waiting for them (the base is never delayed); never throws. */
function fireLayers(slotKey, opts) {
  try {
    const layers = getSoundLayers()[slotKey];
    if (layers?.length) playLayers(slotKey, layers, { exists, rng: rngFn, broadcast: opts?.broadcast ?? true }).catch(() => {});
  } catch { /* a layer failure never costs the base sound */ }
}

/** Resolve `slotKey`'s pool and play the pick. Never throws; resolves true when a sound was played (#2236), else false/undefined. The promise is only for tests and the reaction fallback (an all-bundled pool plays synchronously). */
async function playSlot(slotKey, opts) {
  if (!slotKey) return false;
  try {
    // A pool of only the module's own bundled files needs no existence check, so it plays at once (no await).
    // #4172: the shortcut holds only when the slot has no mapped sounds (an override replaces the pool, so the map is moot then).
    const override = getSoundOverrides()[slotKey];
    const pool = override ?? SLOT_DEFAULTS[slotKey];
    if (pool?.length && pool.every((p) => p.startsWith(`${SOUND_DIR}/`)) && (override || !mappedPool(slotKey).length)) {
      playSound(pool[Math.min(pool.length - 1, Math.floor(rngFn() * pool.length))], opts);
      fireLayers(slotKey, opts);
      return true;
    }
    const path = await resolveSlot(slotKey, {
      overrides: getSoundOverrides(),
      exists,
      rng: rngFn,
      loggedMissing,
      log: logFn,
      mapped: mappedPool, // #4172
    });
    if (!path) return false;
    playSound(path, opts);
    fireLayers(slotKey, opts);
    return true;
  } catch (e) {
    console.warn(`${MODULE_LOG} | #2120: playing slot ${slotKey} failed`, e);
    return false;
  }
}

/**
 * #2236: the named reaction slot for a reaction registry row, or undefined (= the generic slot).
 * Twisting Tail and Wing Rebuff share Reactive Strike's executor but keep the generic sound.
 */
export function reactionSoundSlot(def) {
  if (def?.id === "shield-block") return "reactionShieldBlock";
  if (def?.id === "reactive-strike") return "reactionReactiveStrike";
  return undefined;
}

/**
 * #2236: one sound for a recorded reaction. Plays `slotKey`; when that resolves to nothing (a named slot
 * with no pool, or none of its files exist) plays its fallback slot instead, never both. Never throws.
 */
export async function playReactionSound(slotKey = "reactionUsed") {
  try {
    if (await playSlot(slotKey)) return;
    const fallback = fallbackSlotFor(slotKey);
    if (fallback) await playSlot(fallback);
  } catch (e) {
    console.warn(`${MODULE_LOG} | #2236: reaction sound failed`, e);
  }
}

/** #2543: plays a slot a caller already resolved from a chat message (human-combat-sound-hook.mjs); overrides and missing files stay in playSlot. */
export function playSlotKey(slotKey, opts) {
  return playSlot(slotKey, opts);
}

export function playStrikeSound(outcome, context) {
  return playSlot(strikeSlotKey(outcome, context));
}

/** `context.damageType` (spellDamageType(spell)) picks the per-type slot; omitted = the generic one. */
export function playSpellSaveSound(outcome, context) {
  return playSlot(spellSaveSlotKey(outcome, context));
}

export function playAttackSpellSound(outcome, context) {
  return playSlot(spellAttackSlotKey(outcome, context));
}

export function playCreatureDeathSound() {
  return playSlot("creatureDeath");
}

/** #2235: the sound for a condition slot (`condition.<slug>`); an unassigned slot plays nothing. */
export function playConditionSound(slotKey) {
  return playSlot(slotKey);
}

/** #2234: one sound per live trap firing (trap-combat.mjs calls it before the announcement and the damage). */
export function playTrapTriggerSound() {
  return playSlot("trapTrigger");
}

/** #2120: one healing sound per heal event, called only when healing landed. */
export function playHealSound() {
  return playSlot("heal");
}

/** `kind` is `'open' | 'lock' | 'unlock'` -- the three door-state
 * transitions this generator's own doors go through (dungeon-scene.mjs). */
export function playDoorSound(kind, { broadcast = true } = {}) {
  const key =
    kind === "open"
      ? "doorOpen"
      : kind === "lock"
        ? "doorLock"
        : kind === "unlock"
          ? "doorUnlock"
          : null;
  return playSlot(key, { broadcast });
}

/**
 * #868: which door sound (if any) a real Wall document's own `ds`
 * transition represents, from plain extracted flag booleans (kept
 * Foundry-free so this stays unit-testable). Driven reactively from every
 * client's own `updateWall` hook (module.mjs) rather than from inline calls
 * inside GM-only state-mutation code, so no GM session is needed to hear it.
 */
export function doorSoundForWallTransition(ds, { hasRevealFlag, hasStubFlag, hasGateFlag } = {}, prevDs) {
  if (ds === 1 && (hasRevealFlag || hasStubFlag || hasGateFlag)) return "open"; // OPEN
  // Closing an open door plays the same sound as opening it; "unlock" is
  // LOCKED -> CLOSED. Unknown previous state keeps the old gate/stub unlock.
  if (ds === 0 && prevDs === 1 && (hasRevealFlag || hasStubFlag || hasGateFlag)) return "open";
  if (ds === 0 && prevDs !== undefined && prevDs !== 2) return null;
  if (ds === 2 && hasGateFlag) return "lock"; // LOCKED
  if (ds === 0 && (hasGateFlag || hasStubFlag)) return "unlock"; // CLOSED
  return null;
}
