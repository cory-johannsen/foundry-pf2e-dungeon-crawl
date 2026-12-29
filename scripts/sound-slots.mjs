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
import { CAST_SLOTS } from "./spell-cast-sounds.mjs"; // #2974

const MODULE_ID = "pf2e-dungeon-crawl";
const SOUND_DIR = `modules/${MODULE_ID}/assets/sounds`;

/** Candidate files listed per shortlisted folder in the preview picker (#2120). */
export const MAX_CANDIDATES_PER_FOLDER = 60;

/** Sub-folder levels below a shortlisted folder the preview picker searches (the real PSFX nests audio up to 4 deep). */
export const MAX_BROWSE_DEPTH = 4;

/** Longest pool a slot may hold. */
export const MAX_POOL_SIZE = 40;

export const ALLOWED_PREFIXES = [
  "modules/psfx/",
  "modules/gAudioBundle-1/",
  "modules/gAudioBundle-2/",
  "modules/gAudioBundle-3/",
  "modules/gAudioBundle-4/",
  `${SOUND_DIR}/`,
  "modules/pf2e-dungeon-crawl-sounds/", // #4165: the owner's optional sound library module (recommended, never required)
];
export const AUDIO_EXT = /\.(ogg|mp3|wav|flac|webm|m4a)$/i;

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
  strikeSneakAttack: "strike-hit-piercing.ogg", // #2233: reuses the bundled piercing hit; no new asset
  creatureDeath: "creature-death.ogg",
  spellHit: "card-arcane.ogg",
  spellMiss: "card-query.ogg",
  heal: "card-restore.ogg",
  trapTrigger: "door-lock.ogg", // #2234: reuses the bundled mechanical click; no new asset
  reactionUsed: "strike-miss.ogg", // #2236: the generic reaction sound reuses the light whoosh; no new asset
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

/**
 * #2236: named reaction slots start with an EMPTY pool and no bundled file (the owner picks by ear).
 * While a named slot resolves to nothing (no override, or none of its files exist) the generic slot
 * plays instead, never silence; see fallbackSlotFor.
 */
// #2974: the spell cast category slots (spell-cast-sounds.mjs) start empty too and fall back to the spell-hit slot, whose bundled file is card-arcane.ogg.
export const SLOT_FALLBACK = Object.freeze({
  reactionShieldBlock: "reactionUsed",
  reactionReactiveStrike: "reactionUsed",
  ...Object.fromEntries(CAST_SLOTS.map((k) => [k, "spellHit"])),
});
for (const k of Object.keys(SLOT_FALLBACK)) SLOT_DEFAULTS[k] = [];

/**
 * #2235: every pf2e 8.7.2 `conditions` pack condition (slug = sluggify(name), the pack file name; the pack's
 * own `system.slug` is null). tests/condition-slot-audit.test.mjs compares this list with the pack.
 */
export const CONDITION_SLUGS = Object.freeze(
  [
    "blinded", "broken", "clumsy", "concealed", "confused", "controlled", "cursebound", "dazzled", "deafened", "doomed",
    "drained", "dying", "encumbered", "enfeebled", "fascinated", "fatigued", "fleeing", "friendly", "frightened", "grabbed",
    "helpful", "hidden", "hostile", "immobilized", "indifferent", "invisible", "observed", "off-guard", "paralyzed",
    "persistent-damage", "petrified", "prone", "quickened", "restrained", "sickened", "slowed", "stunned", "stupefied",
    "unconscious", "undetected", "unfriendly", "unnoticed", "wounded",
  ].sort(),
);
/** The slot key for a condition slug. */
export const conditionSlotKey = (slug) => `condition.${slug}`;
for (const slug of CONDITION_SLUGS) SLOT_DEFAULTS[conditionSlotKey(slug)] = []; // unassigned = silent

/** #2236/#2235: slots with an empty default pool and no bundled file: the named reaction slots and every condition slot. */
export const SLOTS_WITHOUT_BUNDLED = new Set([...Object.keys(SLOT_FALLBACK), ...CONDITION_SLUGS.map(conditionSlotKey)]);

/** The slot to play when `slotKey` resolves to nothing, or null. */
export function fallbackSlotFor(slotKey) {
  return SLOT_FALLBACK[slotKey] ?? null;
}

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

/** #2456: hit slots never offer the whoosh-family weapon-swoosh PSFX folders (those are miss sounds); the miss slots keep them. */
const hitSpellFolders = (t) => spellFolders[t].filter((n) => !n.startsWith("weapon-swooshes/"));

/** Candidate FOLDERS per slot, from the design spec's names, checked against the installed PSFX layout (#2200). */
export const SHORTLIST = (() => {
  const psfx = (...names) => names.map((n) => `${PSFX}${n}`);
  const out = {
    strikeHitSlashing: psfx("impacts/slashing", "weapon-attacks/sword"),
    strikeHitPiercing: psfx("weapon-attacks/spear"),
    strikeHitThrown: psfx("weapon-attacks/spear"), // #2469: thrown weapons are spears and javelins; the other PSFX weapon folders are swords (slashing) and swooshes (miss sounds)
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
      "modules/gAudioBundle-4/src/Scream",
    ],
    heal: psfx("1st-level-spells/cure-wounds"),
    // #2236: reaction sounds (folder names only; the owner picks by ear in the preview).
    reactionUsed: psfx("weapon-swooshes/light"),
    // #2233: sneak attack (folder names only; the owner picks by ear in the preview).
    // #2456: a sneak attack is a hit, so no whoosh-family folder.
    strikeSneakAttack: psfx("weapon-attacks/sword", "impacts/slashing"),
    reactionShieldBlock: psfx("impacts/bludgeoning"),
    reactionReactiveStrike: psfx("weapon-attacks/sword"),
  };
  for (const t of SPELL_DAMAGE_TYPES) {
    out[`spellHit${cap(t)}`] = psfx(...hitSpellFolders(t));
    out[`spellMiss${cap(t)}`] = psfx(...spellFolders[t]);
  }
  // #2235: PSFX conditions/ holds only boon and generic-layers; offered where they plausibly fit (folder names only).
  for (const slug of ["quickened", "invisible", "helpful", "friendly", "concealed"]) out[conditionSlotKey(slug)] = psfx("conditions/boon");
  for (const slug of ["blinded", "deafened", "dazzled", "confused", "slowed", "stunned", "stupefied", "sickened", "fatigued", "enfeebled", "clumsy", "drained", "frightened"]) {
    out[conditionSlotKey(slug)] = psfx("conditions/generic-layers");
  }
  return out;
})();

/**
 * #2326/#2238: bundle FILE names carry the meaning (Troll_Monster_Death_01), so a bundle folder
 * contributes only the files whose name matches the slot's pattern. Matched against the decoded
 * base name without extension, with `_`, `-`, `.` and spaces all folded to one space, case-insensitive.
 * A bundle file under a slot with no pattern never matches (closed world); PSFX candidates are unfiltered.
 */
export const SHORTLIST_NAME_PATTERNS = {
  creatureDeath: /\b(death|die|dies|dying|dead|kill|killed|slain)\b/i,
  strikeCriticalHit: /\b(wounds?|stabs?|slash|chops?|smash|rip|crush|attack|disembowel|shovel|heavy huge)\b/i,
  strikeHitBludgeoning: /\b(punch(?! blocked)|slap|slam|smack|headbutt|thud|bat)\b/i,
  strikeHitPiercing: /\bstabs?\b/i,
  strikeHitSlashing: /\b(chops?|slash\w*)\b/i,
  strikeHitCrossbow: /crossbow/i,
  strikeHitThrown: /\b(impacts?|thud|smack)\b/i, // #2456: hit/impact words; whoosh-family names are miss sounds
  strikeMiss: /\b(swipes?|swings?|swoosh|whip|rope|cloth|fabric|knife|airy)\b/i,
  strikeBlocked: /\b(parry|blocked|plate|chainmail|metal impact|bang)\b/i,
  spellHit: /\b(spell|sorcery|cast|surge|blast|arcane|barrier|force field)\b/i,
  spellMiss: /\bwhoosh\b/i,
  trapTrigger: /\b(mechanism|mechanical|gears?|machine|alarms?)\b/i, // #2234: generic words of the five mechanism/gear/alarm folders
  reactionUsed: /\bwhoosh\b/i, // #2236: the Airy Whooshes folder names its files "Whoosh ..."
  doorOpen: /^(?!.*\b(close|lock|knob|microwave|fridge|impact|trailer)\b).*\b(doors?)\b.*\b(open|creaks?|creaking|squeaks?)\b/i,
  doorLock: /\b(lock\w*|latch\w*|bolt|keys?)\b/i,
  doorUnlock: /\b(unlock\w*|opening|release|knob|scratch|click)\b/i,
};
const FIRE = /\b(fire (spell|impacts|swooshes|winds)|ignition|burst|explosion)\b/i;
const COLD = /\b(ice (spell|whoosh|hit|impact|smash)\w*|freeze|shatter|iceberg|icicle)\b/i;
const ELECTRICITY = /\b(electric\w*|arcs?|shock|sparks?)\b/i;
const ACID = /\b(acid|sizzle|splat|bubbles?)\b/i;
const FORCE = /\b(force field|barrier|impact boom|arcane|blast (energy|tonal))\b/i;
const SONIC = /\b(impact boom|blast tonal|dramatic|ruin|angry)\b/i;
const MENTAL = /\b(distortion|interference|drone|whisper|ethereal|ghosts (spell|tremor)|aura)\b/i;
const VOID = /\b(dark|necromancer|hell|corpse\w*|ghosts (atmosphere|pass by|tremor))\b/i;
const VITALITY = /\b(buff|organic)\b/i;
for (const [t, re] of Object.entries({ fire: FIRE, cold: COLD, electricity: ELECTRICITY, acid: ACID, force: FORCE, sonic: SONIC, mental: MENTAL, void: VOID, vitality: VITALITY })) {
  SHORTLIST_NAME_PATTERNS[`spellHit${cap(t)}`] = re;
  SHORTLIST_NAME_PATTERNS[`spellMiss${cap(t)}`] = re;
}

/** #2456: bundle folders whose pattern-matching files are all whoosh-family names (miss sounds); the miss slots keep them. */
const WHOOSH_ONLY_BUNDLE_FOLDERS = ["3/src/Power Accents"];
const MAGIC = "3/src/Magic Spells, Buffs And Attacks";
/** Bundle folders per slot as `<N>/src/<Library>`; every folder here contributes at least one file under its slot's pattern (tested against the install). */
const BUNDLE_FOLDERS = (() => {
  const elem = {
    spellHitFire: ["2/src/Fire", "2/src/Explosion Sound Pack", MAGIC],
    spellHitCold: ["2/src/Ice", "2/src/Elements Ice", "2/src/Elements Glacier Ice", "2/src/Elements Ice And Snow", MAGIC],
    spellHitElectricity: ["2/src/Electricity High Voltage", "2/src/Electric Magnetic", "4/src/Sorcery", MAGIC],
    spellHitAcid: ["2/src/Elemental", "2/src/Hydrology Bubbles And Splashes", "4/src/Sorcery"],
    spellHitForce: ["2/src/Energy", "3/src/Power Accents", "2/src/Impacts", MAGIC],
    spellHitSonic: ["2/src/Impacts", "3/src/Power Accents", "4/src/Trailer Hits And Impacts"],
    spellHitMental: ["3/src/Mental Strain", "2/src/Ghosts", "2/src/Ethereal Breaths"],
    spellHitVoid: [MAGIC, "4/src/Sorcery", "1/src/Breathing In Hell", "2/src/Ghosts", "2/src/Dark Materials"],
    spellHitVitality: [MAGIC, "3/src/Organic Lifeform Textures"],
  };
  const out = {
    strikeCriticalHit: ["2/src/Gore", "1/src/Bloodbath", "4/src/Trailer Hits And Impacts", "3/src/Punch Sound Pack"],
    strikeHitBludgeoning: ["3/src/Punch Sound Pack", "2/src/Hand To Hand Combat Body Hits and Vocal Excursions", "3/src/Melee", "2/src/Impacts"],
    strikeHitPiercing: ["1/src/Bloodbath", "2/src/Dark Materials"],
    strikeHitSlashing: ["1/src/Bloodbath"],
    strikeHitCrossbow: ["3/src/Nocked"],
    strikeHitThrown: ["2/src/Impacts", "3/src/Melee"], // #2456: impact/thud/smack names, no whoosh-family folders
    strikeMiss: ["4/src/Whooshes", "1/src/Airy Whooshes", "3/src/Melee"],
    strikeBlocked: ["3/src/Medieval Armor And Impacts", "3/src/Punch Sound Pack", "2/src/Heavy Metal Impact Sound Effects"],
    spellHit: [MAGIC, "4/src/Sorcery", "2/src/Elemental", "2/src/Energy"],
    spellMiss: ["3/src/Power Accents", "1/src/Airy Whooshes"],
    reactionUsed: ["1/src/Airy Whooshes"], // #2236
    trapTrigger: ["3/src/Mechanism", "4/src/Ui Mechanical", "2/src/Electro Mechanics Toolkit", "2/src/Elements Gears", "1/src/Alarms"], // #2234
    doorOpen: ["2/src/Doors", "2/src/Creepy Door", "4/src/Squeaks And Creaks"],
    doorLock: ["2/src/Doors", "3/src/Locks And Keys", "3/src/Latchlocker", "4/src/Tools And Wood"],
    doorUnlock: ["3/src/Locks And Keys", "3/src/Latchlocker", "2/src/Doors"],
  };
  for (const [k, v] of Object.entries(elem)) {
    out[k] = v.filter((f) => !WHOOSH_ONLY_BUNDLE_FOLDERS.includes(f)); // #2456: hit slots drop folders whose matching files are all whoosh-family
    out[k.replace("spellHit", "spellMiss")] = v;
  }
  return out;
})();

// #2238: append the Game Audio Bundle folders (on-disk names, spaces and commas as is) to each slot's
// PSFX folders; SHORTLIST_NAME_PATTERNS filters their files. PSFX entries are unchanged. Slots with no
// good bundle candidates (bow, critical miss, poison, heal) get none; creatureDeath's folders are above.
for (const [slot, folders] of Object.entries(BUNDLE_FOLDERS)) {
  SHORTLIST[slot] = [...(SHORTLIST[slot] ?? []), ...folders.map((f) => `modules/gAudioBundle-${f}`)];
}

// #2237: the crossbow slot also offers the PSFX longbow. PSFX has no crossbow folder and its only thrown-weapon one is the
// spear folder (#2469), and #2456 removed the whoosh-family folders from the thrown slot (hit slots offer impact names only);
// a bundle car recording ("Amc Javelin") is never offered.
SHORTLIST.strikeHitCrossbow = [...SHORTLIST.strikeHitCrossbow, `${PSFX}ranged-weapons/longbow`];

// #4165: the optional sound library module (FOLDERS only; its audio is third-party and referenced in place, never copied).
// The folders are curated by purpose, so a library file is listed unfiltered (no name pattern); hit slots still drop a
// miss-family name through shortlistFileMatches (#2456). Appended after the PSFX and bundle folders so nothing already
// auditioned moves. Acid and the trap trigger have no fitting folder and get none. No default or fallback names the library.
const SOUNDS_LIB = "modules/pf2e-dungeon-crawl-sounds/assets/sounds/";
const LIBRARY_FOLDERS = (() => {
  const t = {};
  const set = (slots, ...folders) => { for (const slot of slots) t[slot] = folders; };
  set(["strikeHitSlashing", "strikeHitPiercing", "strikeSneakAttack", "reactionReactiveStrike", "strikeMiss", "strikeCriticalMiss", "reactionUsed"], "combat/melee");
  set(["strikeHitBludgeoning", "strikeCriticalHit", "strikeBlocked", "reactionShieldBlock"], "combat/impacts");
  set(["strikeHitBow", "strikeHitCrossbow", "strikeHitThrown"], "combat/ranged");
  set(["doorOpen", "doorLock", "doorUnlock"], "foley/doors");
  set(["creatureDeath"], "creatures/monsters");
  set(["heal"], "magic/healing");
  const byType = {
    force: ["magic/arcane"], fire: ["magic/fire"], cold: ["magic/ice"], electricity: ["magic/electricity"], sonic: ["magic/sonic"],
    poison: ["magic/poison"], void: ["magic/void", "magic/darkness"], mental: ["magic/debuffs"], vitality: ["magic/healing", "magic/buffs"],
  };
  set(["spellHit", "spellMiss"], "magic/arcane");
  for (const type of SPELL_DAMAGE_TYPES) {
    if (!byType[type]) continue; // acid
    set([`spellHit${cap(type)}`, `spellMiss${cap(type)}`], ...byType[type]);
  }
  return t;
})();
for (const [slot, folders] of Object.entries(LIBRARY_FOLDERS)) {
  SHORTLIST[slot] = [...(SHORTLIST[slot] ?? []), ...folders.map((f) => `${SOUNDS_LIB}${f}`)];
}

const BUNDLE_SEP = /[\s_.-]+/g;
const BUNDLE_PREFIX = "modules/gAudioBundle-";
/** #2456: whoosh, swoosh and swipe names (plurals too) are MISS sounds. */
export const MISS_FAMILY_NAME = /\b(whooshe?s?|swooshe?s?|swipes?)\b/i;
/** #2456: the hit slots; they never offer a miss-family file, bundle or PSFX. reactionUsed is neither hit nor miss and is not listed. */
export const isHitSlot = (slotKey) =>
  /^(strikeHit|spellHit)/.test(slotKey) || ["strikeCriticalHit", "strikeSneakAttack", "strikeBlocked", "reactionShieldBlock", "reactionReactiveStrike"].includes(slotKey);
/** #4195: the miss slots (a swing that misses, a spell that misses). reactionUsed is neither hit nor miss. */
export const isMissSlot = (slotKey) => /^(strikeMiss|strikeCriticalMiss|spellMiss)/.test(slotKey);
let hitFolderCache = null;
/** #4195: the folders any hit slot shortlists, computed once (SHORTLIST is complete by the time a file is first matched). */
function hitFolders() {
  if (!hitFolderCache) {
    const set = new Set();
    for (const [slot, folders] of Object.entries(SHORTLIST)) if (isHitSlot(slot)) for (const f of folders) set.add(f.replace(/\/+$/, ""));
    hitFolderCache = [...set];
  }
  return hitFolderCache;
}
function decodedPath(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
function foldedName(path) {
  let name = path.split("/").pop() ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep the raw name when it is not valid percent-encoding */
  }
  return name.replace(AUDIO_EXT, "").replace(BUNDLE_SEP, " ").trim();
}
/**
 * Whether a candidate file path should be listed for `slotKey`: hit slots never list a whoosh/swoosh/swipe name (#2456, any pack); miss slots list a file of a hit-shared folder only under such a name (#4195);
 * otherwise non-bundle paths always; bundle files only when their name matches the slot's pattern.
 * Display filter only: saved overrides (validateOverrides, resolveSlot) never consult it.
 */
export function shortlistFileMatches(slotKey, path) {
  if (typeof path !== "string") return true;
  if (isHitSlot(slotKey) && MISS_FAMILY_NAME.test(foldedName(path))) return false;
  // #4195: a miss slot lists a file from a folder any hit slot shortlists only when its name is in the miss family, so no file is on both lists.
  if (isMissSlot(slotKey) && !MISS_FAMILY_NAME.test(foldedName(path))) {
    const decoded = decodedPath(path);
    if (hitFolders().some((f) => decoded.startsWith(`${f}/`))) return false;
  }
  if (!path.startsWith(BUNDLE_PREFIX)) return true;
  const re = SHORTLIST_NAME_PATTERNS[slotKey];
  if (!re) return false;
  return re.test(foldedName(path));
}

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
 * module's own bundled files are never existence-checked. `mapped(slotKey)` (#4172) adds a supported module's sounds to the default tier.
 */
export async function resolveSlot(slotKey, { overrides = {}, exists, rng = Math.random, loggedMissing = new Set(), log = console.warn, mapped = () => [] } = {}) {
  const slotDefaults = SLOT_DEFAULTS[slotKey];
  if (!slotDefaults) return null;
  // #4172: a supported sound module's mapped sounds join the DEFAULT tier (defaults first, each file once); the bundled file stays
  // in the pool, and a saved override still replaces the whole pool (it is the first tier). A failing `mapped` adds nothing.
  let extra = [];
  try {
    extra = (mapped(slotKey) ?? []).filter(isAllowedSoundPath);
  } catch {
    extra = [];
  }
  const seenDefault = new Set(slotDefaults);
  const defaults = [...slotDefaults, ...extra.filter((p) => !seenDefault.has(p) && seenDefault.add(p))];
  const override = (Array.isArray(overrides?.[slotKey]) ? overrides[slotKey] : []).filter(isAllowedSoundPath);
  const check = async (p) => {
    if (p.startsWith(`${SOUND_DIR}/`)) return true;
    try {
      return (await exists?.(p)) === true;
    } catch {
      return false;
    }
  };
  const extraSet = new Set(extra);
  for (const tier of [override, defaults]) {
    const pool = [...tier];
    const hadPackPath = pool.some((p) => !p.startsWith(`${SOUND_DIR}/`));
    while (pool.length) {
      const i = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
      const [p] = pool.splice(i, 1);
      if (await check(p)) return p;
      // #4172: a mapped file that is gone is skipped and said once per slot (the bundled file is still in the pool, so the tier-wide line below may never fire).
      if (tier === defaults && extraSet.has(p) && !loggedMissing.has(`${slotKey}#mapped`)) {
        loggedMissing.add(`${slotKey}#mapped`);
        log(`#4172: a mapped sound for slot "${slotKey}" does not exist and is skipped`);
      }
    }
    // A pool of pack paths that all failed: say so once per slot, then try the next tier.
    if (hadPackPath && !loggedMissing.has(slotKey)) {
      loggedMissing.add(slotKey);
      log(
        SLOTS_WITHOUT_BUNDLED.has(slotKey)
          ? `#2120: no sound in the pool for slot "${slotKey}" exists; nothing plays (no sounds found at the shortlisted folders)`
          : `#2120: no sound in the pool for slot "${slotKey}" exists; playing the bundled fallback (no sounds found at the shortlisted folders)`,
      );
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
