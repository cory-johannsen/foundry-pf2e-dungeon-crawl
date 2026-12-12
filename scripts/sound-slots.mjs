/**
 * #2120: sound slots. Every combat sound is a named slot with a default pool of
 * paths and one bundled fallback file; a GM override (world setting
 * `soundOverrides`, edited in the sound preview window) replaces a slot's pool.
 * Packs (PSFX, Game Audio Bundles 1-4) are referenced in place by path, never
 * copied into this repository, and the SHORTLIST holds folder NAMES only
 * (the owner auditions them by ear in the preview window).
 *
 * Pure: `exists` (foundry.utils.srcExists) and `rng` are injected.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const SOUND_DIR = `modules/${MODULE_ID}/assets/sounds`;

/** Longest pool a slot may hold. */
export const MAX_POOL_SIZE = 40;

const ALLOWED_PREFIXES = [
  "modules/psfx/",
  "modules/gAudioBundle-1/",
  "modules/gAudioBundle-2/",
  "modules/gAudioBundle-3/",
  "modules/gAudioBundle-4/",
  `${SOUND_DIR}/`,
];
const AUDIO_EXT = /\.(ogg|mp3|wav|flac|webm|m4a)$/i;

function hasSafeShape(p) {
  return (
    typeof p === "string" &&
    ALLOWED_PREFIXES.some((pre) => p.startsWith(pre)) &&
    !p.includes("//") &&
    !p.includes("\\") &&
    !p.split("/").includes("..")
  );
}

/** An allowed pack or own-asset audio FILE path. */
export function isAllowedSoundPath(p) {
  return hasSafeShape(p) && AUDIO_EXT.test(p);
}

/** An allowed pack or own-asset FOLDER path (shortlist entries; no extension needed). */
export function isAllowedSoundFolder(p) {
  return hasSafeShape(p) && !p.endsWith("/") && p.split("/").length > 2;
}

const BUNDLED_FILES = {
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
  creatureDeath: "creature-death.ogg",
  spellHit: "card-arcane.ogg",
  spellMiss: "card-query.ogg",
  heal: "card-restore.ogg",
};

/** The ten damage types that get their own spell slots. */
export const SPELL_DAMAGE_TYPES = ["fire", "cold", "electricity", "acid", "force", "sonic", "mental", "poison", "void", "vitality"];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Every slot's single bundled file (the last-resort fallback). */
export const BUNDLED_FALLBACK = (() => {
  const out = {};
  for (const [k, f] of Object.entries(BUNDLED_FILES)) out[k] = `${SOUND_DIR}/${f}`;
  for (const t of SPELL_DAMAGE_TYPES) {
    out[`spellHit${cap(t)}`] = out.spellHit;
    out[`spellMiss${cap(t)}`] = out.spellMiss;
  }
  return out;
})();

/** Default pools. Until the owner chooses by ear these are today's bundled sounds. */
export const SLOT_DEFAULTS = Object.fromEntries(Object.entries(BUNDLED_FALLBACK).map(([k, v]) => [k, [v]]));

// The pack keeps every sound under library/ (verified against the installed layout, #2200).
const PSFX = "modules/psfx/library/";
const spellFolders = {
  fire: ["cantrips/fire-bolt", "1st-level-spells/burning-hands", "3rd-level-spells/fireball", "casting/fire"],
  cold: ["cantrips/ray-of-frost", "cantrips/chill-touch", "5th-level-spells/cone-of-cold"],
  electricity: ["cantrips/shocking-grasp", "3rd-level-spells/call-lightning", "weapon-swooshes/lightning"],
  acid: ["cantrips/acid-splash"],
  force: ["1st-level-spells/magic-missile", "cantrips/eldritch-blast"],
  sonic: ["cantrips/thunderclap"],
  mental: ["cantrips/mind-sliver", "1st-level-spells/dissonant-whispers"],
  poison: ["cantrips/poison-spray"],
  void: ["cantrips/toll-the-dead", "1st-level-spells/arms-of-hadar", "weapon-swooshes/necrotic"],
  vitality: ["cantrips/sacred-flame", "class-features/divine-smite"],
};

/** Candidate FOLDERS per slot, from the design spec's names, checked against the installed PSFX layout (#2200). */
export const SHORTLIST = (() => {
  const psfx = (...names) => names.map((n) => `${PSFX}${n}`);
  const out = {
    strikeHitSlashing: psfx("impacts/slashing", "weapon-attacks/sword"),
    strikeHitPiercing: psfx("weapon-attacks/spear"),
    strikeHitBludgeoning: psfx("impacts/bludgeoning"),
    strikeHitBow: psfx("ranged-weapons/longbow"),
    doorOpen: psfx("doors/clean"),
    doorLock: psfx("doors/clean"),
    doorUnlock: psfx("doors/clean"),
    // #2326: PSFX has no creature-death sounds (its creature/ folder is dragon breath, burrowing, snoring);
    // these are Game Audio Bundle folders (names with spaces), for the owner to audition by ear.
    creatureDeath: [
      "modules/gAudioBundle-3/src/Monsters",
      "modules/gAudioBundle-2/src/Creatures Zone",
      "modules/gAudioBundle-1/src/6monsters",
      "modules/gAudioBundle-1/src/Bodyfall",
      "modules/gAudioBundle-4/src/Scream",
    ],
    strikeCriticalHit: ["modules/gAudioBundle-2/src/Gore"],
    heal: psfx("1st-level-spells/cure-wounds"),
  };
  for (const t of SPELL_DAMAGE_TYPES) {
    out[`spellHit${cap(t)}`] = psfx(...spellFolders[t]);
    out[`spellMiss${cap(t)}`] = psfx(...spellFolders[t]);
  }
  return out;
})();

/**
 * Raw setting value -> { overrides: { slot: [path, ...] }, problems }. Unknown
 * slots, disallowed paths, an empty result and over-long pools are dropped,
 * each with a problem line; null/undefined is just "no overrides".
 */
export function validateOverrides(raw) {
  const overrides = {};
  const problems = [];
  if (raw == null) return { overrides, problems };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    problems.push("soundOverrides is not an object; ignored");
    return { overrides, problems };
  }
  for (const [slot, value] of Object.entries(raw)) {
    if (!(slot in SLOT_DEFAULTS)) {
      problems.push(`unknown sound slot "${slot}"; ignored`);
      continue;
    }
    const list = Array.isArray(value) ? value : [value];
    if (list.length > MAX_POOL_SIZE) {
      problems.push(`slot "${slot}" pool has ${list.length} paths (max ${MAX_POOL_SIZE}); ignored`);
      continue;
    }
    const good = [];
    for (const p of list) {
      if (isAllowedSoundPath(p)) {
        if (!good.includes(p)) good.push(p);
      } else problems.push(`slot "${slot}": path ${JSON.stringify(p)} is not allowed; ignored`);
    }
    if (good.length) overrides[slot] = good;
  }
  return { overrides, problems };
}

/** Wraps `srcExists` so only definite true/false answers are cached; a throw or rejection counts as missing for that call. */
export function makeExistsCache(srcExists) {
  const cache = new Map();
  return async (path) => {
    if (cache.has(path)) return cache.get(path);
    try {
      const r = await srcExists(path);
      if (r === true || r === false) {
        cache.set(path, r);
        return r;
      }
      return false;
    } catch {
      return false;
    }
  };
}

/**
 * The path to play for `slotKey`, or null for an unknown slot. Picks randomly
 * among the override pool's existing members, then the default pool's, then
 * the bundled fallback (logged once per slot when nothing exists). The
 * module's own bundled files are never existence-checked.
 */
export async function resolveSlot(slotKey, { overrides = {}, exists, rng = Math.random, loggedMissing = new Set(), log = console.warn } = {}) {
  const defaults = SLOT_DEFAULTS[slotKey];
  if (!defaults) return null;
  const override = (Array.isArray(overrides?.[slotKey]) ? overrides[slotKey] : []).filter(isAllowedSoundPath);
  const check = async (p) => {
    if (p.startsWith(`${SOUND_DIR}/`)) return true;
    try {
      return (await exists?.(p)) === true;
    } catch {
      return false;
    }
  };
  for (const tier of [override, defaults]) {
    const pool = [...tier];
    const hadPackPath = pool.some((p) => !p.startsWith(`${SOUND_DIR}/`));
    while (pool.length) {
      const i = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
      const [p] = pool.splice(i, 1);
      if (await check(p)) return p;
    }
    // A pool of pack paths that all failed: say so once per slot, then try the next tier.
    if (hadPackPath && !loggedMissing.has(slotKey)) {
      loggedMissing.add(slotKey);
      log(`#2120: no sound in the pool for slot "${slotKey}" exists; playing the bundled fallback (no sounds found at the shortlisted folders)`);
    }
  }
  return BUNDLED_FALLBACK[slotKey];
}

/** The first damage entry's type of a spell (keyed-object or array form), lowercase, or null. */
export function spellDamageType(spell) {
  const dmg = spell?.system?.damage;
  if (!dmg || typeof dmg !== "object") return null;
  const first = Array.isArray(dmg) ? dmg[0] : Object.values(dmg)[0];
  const t = first?.damageType ?? first?.type;
  return typeof t === "string" && t ? t.toLowerCase() : null;
}

/** `kind` is "hit" | "miss"; an unknown or missing type gives the generic slot. */
export function spellSlotKey(kind, damageType) {
  const base = kind === "miss" ? "spellMiss" : "spellHit";
  return SPELL_DAMAGE_TYPES.includes(damageType) ? `${base}${cap(damageType)}` : base;
}
