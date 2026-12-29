// #2120: slot table, pool resolution and override validation (pure; no Foundry, no audio).
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import {
  SLOT_DEFAULTS,
  BUNDLED_FALLBACK,
  SHORTLIST,
  SHORTLIST_NAME_PATTERNS,
  shortlistFileMatches,
  MAX_POOL_SIZE,
  isAllowedSoundPath,
  isAllowedSoundFolder,
  validateOverrides,
  resolveSlot,
  fallbackSlotFor,
  SLOT_FALLBACK,
  SLOTS_WITHOUT_BUNDLED,
  CONDITION_SLUGS,
  conditionSlotKey,
  makeExistsCache,
  spellDamageType,
  spellSlotKey,
  SPELL_DAMAGE_TYPES,
  ALLOWED_PREFIXES,
} from "../scripts/sound-slots.mjs";
import { soundPath, DUNGEON_SOUND_FILES } from "../scripts/dungeon-sound.mjs";
import { CAST_SLOTS } from "../scripts/spell-cast-sounds.mjs";

const OWN = "modules/pf2e-dungeon-crawl/assets/sounds";
const NAMED_REACTION_SLOTS = ["reactionShieldBlock", "reactionReactiveStrike"]; // #2236: no bundled file
const TYPES = ["Fire", "Cold", "Electricity", "Acid", "Force", "Sonic", "Mental", "Poison", "Void", "Vitality"];

// #4165: the library module's folders are appended last (pinned in the #4165 block at the end); the older pins below compare what was listed before it.
const noLib = (list) => list.filter((f) => !f.startsWith("modules/pf2e-dungeon-crawl-sounds/"));

describe("slot table", () => {
  it("has the 14 existing slots, generic and per-type spell slots, and heal", () => {
    const keys = Object.keys(SLOT_DEFAULTS);
    for (const k of Object.keys(DUNGEON_SOUND_FILES)) expect(keys).toContain(k);
    for (const k of ["spellHit", "spellMiss", "heal"]) expect(keys).toContain(k);
    for (const t of TYPES) {
      expect(keys).toContain(`spellHit${t}`);
      expect(keys).toContain(`spellMiss${t}`);
    }
    // #2236/#2235: computed from the tables (other tickets add slots); every slot has a bundled fallback except SLOTS_WITHOUT_BUNDLED.
    expect(keys).toHaveLength(Object.keys(BUNDLED_FALLBACK).length + SLOTS_WITHOUT_BUNDLED.size);
    expect(Object.keys(BUNDLED_FALLBACK).sort()).toEqual(keys.filter((k) => !SLOTS_WITHOUT_BUNDLED.has(k)).sort());
    for (const k of SLOTS_WITHOUT_BUNDLED) expect(keys).toContain(k);
  });

  it("every default path is an allowed string; pre-existing slots equal today's soundPath", () => {
    for (const [slot, pool] of Object.entries(SLOT_DEFAULTS)) {
      if (SLOTS_WITHOUT_BUNDLED.has(slot)) continue; // empty pool, covered below and in the condition audit
      expect(pool.length).toBeGreaterThan(0);
      for (const p of pool) {
        expect(typeof p).toBe("string");
        expect(isAllowedSoundPath(p)).toBe(true);
      }
      expect(isAllowedSoundPath(BUNDLED_FALLBACK[slot])).toBe(true);
    }
    for (const k of Object.keys(DUNGEON_SOUND_FILES)) {
      expect(SLOT_DEFAULTS[k]).toEqual([soundPath(k)]);
      expect(BUNDLED_FALLBACK[k]).toBe(soundPath(k));
    }
  });

  it("spell and heal slots default to the card sounds", () => {
    expect(SLOT_DEFAULTS.spellHit).toEqual([`${OWN}/card-arcane.ogg`]);
    expect(SLOT_DEFAULTS.spellMissCold).toEqual([`${OWN}/card-query.ogg`]);
    expect(SLOT_DEFAULTS.spellHitFire).toEqual([`${OWN}/card-arcane.ogg`]);
    expect(SLOT_DEFAULTS.heal).toEqual([`${OWN}/card-restore.ogg`]);
  });

  it("every shortlist entry is a known slot with allowed folders", () => {
    for (const [slot, folders] of Object.entries(SHORTLIST)) {
      expect(Object.keys(SLOT_DEFAULTS)).toContain(slot);
      for (const f of folders) {
        expect(typeof f).toBe("string");
        expect(isAllowedSoundFolder(f)).toBe(true);
      }
    }
    // PSFX entries come first and are unchanged; bundle folders (#2238) follow.
    expect(SHORTLIST.strikeHitSlashing.filter((f) => f.startsWith("modules/psfx/"))).toEqual([
      "modules/psfx/library/impacts/slashing",
      "modules/psfx/library/weapon-attacks/sword",
    ]);
    expect(SHORTLIST.spellHitFire).toContain("modules/psfx/library/cantrips/fire-bolt");
    expect(noLib(SHORTLIST.heal)).toEqual(["modules/psfx/library/1st-level-spells/cure-wounds"]);
  });
});

describe("shortlist layout (#2200)", () => {
  it("every shortlist folder sits under PSFX's library/ folder or a Game Audio Bundle's src/ folder", () => {
    for (const folders of Object.values(SHORTLIST)) {
      for (const f of folders) expect(/^modules\/(psfx\/library|gAudioBundle-[1-4]\/src|pf2e-dungeon-crawl-sounds\/assets\/sounds)\//.test(f)).toBe(true);
    }
  });
  it("bundle-style names with spaces or %20 are allowed; .. and // are still rejected", () => {
    expect(isAllowedSoundPath("modules/gAudioBundle-1/src/365 Sfx/Cable_Whoosh.ogg")).toBe(true);
    expect(isAllowedSoundPath("modules/gAudioBundle-1/src/365%20Sfx/Cable_Whoosh.ogg")).toBe(true);
    expect(isAllowedSoundFolder("modules/gAudioBundle-1/src/365 Sfx")).toBe(true);
    expect(isAllowedSoundPath("modules/gAudioBundle-1/src/../x.ogg")).toBe(false);
    expect(isAllowedSoundPath("modules/gAudioBundle-1/src//x.ogg")).toBe(false);
  });
  it("the no-sounds log does not claim the pack is missing", async () => {
    const log = vi.fn();
    const r = await resolveSlot("heal", {
      overrides: { heal: ["modules/psfx/library/a.ogg"] },
      exists: async () => false,
      rng: () => 0,
      log,
    });
    expect(r).toBe(BUNDLED_FALLBACK.heal);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain("no sounds found at the shortlisted folders");
    expect(log.mock.calls[0][0]).not.toMatch(/not installed/i);
  });
});

describe("isAllowedSoundPath", () => {
  it("accepts pack and own paths with audio extensions", () => {
    expect(isAllowedSoundPath("modules/psfx/impacts/slashing/a.ogg")).toBe(true);
    expect(isAllowedSoundPath("modules/gAudioBundle-3/x/y.wav")).toBe(true);
    expect(isAllowedSoundPath(`${OWN}/door-open.ogg`)).toBe(true);
  });
  it("rejects traversal, urls, other modules, non-audio and non-strings", () => {
    expect(isAllowedSoundPath("modules/psfx/../secret.ogg")).toBe(false);
    expect(isAllowedSoundPath("http://example.com/x.ogg")).toBe(false);
    expect(isAllowedSoundPath("modules/other/x.ogg")).toBe(false);
    expect(isAllowedSoundPath("modules/psfx/x.txt")).toBe(false);
    expect(isAllowedSoundPath("modules/psfx//x.ogg")).toBe(false);
    expect(isAllowedSoundPath("modules/gAudioBundle-5/x.ogg")).toBe(false);
    expect(isAllowedSoundPath(null)).toBe(false);
    expect(isAllowedSoundPath(7)).toBe(false);
  });
});

describe("validateOverrides", () => {
  const A = "modules/psfx/a.ogg";
  const B = "modules/psfx/b.ogg";
  it("accepts a path and a pool", () => {
    const { overrides, problems } = validateOverrides({ heal: A, doorOpen: [A, B] });
    expect(overrides).toEqual({ heal: [A], doorOpen: [A, B] });
    expect(problems).toEqual([]);
  });
  it("drops unknown slots and bad paths, one problem each", () => {
    const { overrides, problems } = validateOverrides({ nope: A, heal: [A, "../x.ogg"], doorLock: "modules/other/x.ogg" });
    expect(overrides).toEqual({ heal: [A] });
    expect(problems).toHaveLength(3);
  });
  it("rejects a pool over the cap", () => {
    const big = Array.from({ length: MAX_POOL_SIZE + 1 }, (_, i) => `modules/psfx/s${i}.ogg`);
    const { overrides, problems } = validateOverrides({ heal: big });
    expect(overrides).toEqual({});
    expect(problems).toHaveLength(1);
    expect(MAX_POOL_SIZE).toBe(40);
  });
  it("handles null, a string and an array", () => {
    expect(validateOverrides(null).overrides).toEqual({});
    expect(validateOverrides(null).problems).toEqual([]);
    expect(validateOverrides("x").overrides).toEqual({});
    expect(validateOverrides("x").problems).toHaveLength(1);
    expect(validateOverrides([A]).overrides).toEqual({});
    expect(validateOverrides([A]).problems).toHaveLength(1);
  });
  it("de-duplicates a pool", () => {
    expect(validateOverrides({ heal: [A, A, B] }).overrides.heal).toEqual([A, B]);
  });
});

describe("resolveSlot", () => {
  const A = "modules/psfx/a.ogg";
  const B = "modules/psfx/b.ogg";
  const yes = async () => true;

  it("returns a member of the pool (seeded rng)", async () => {
    const opts = { overrides: { heal: [A, B] }, exists: yes };
    expect(await resolveSlot("heal", { ...opts, rng: () => 0 })).toBe(A);
    expect(await resolveSlot("heal", { ...opts, rng: () => 0.99 })).toBe(B);
  });
  it("skips a missing member", async () => {
    const exists = async (p) => p !== A;
    expect(await resolveSlot("heal", { overrides: { heal: [A, B] }, exists, rng: () => 0 })).toBe(B);
  });
  it("falls back to the bundled file when all are missing and logs once across three calls", async () => {
    const log = vi.fn();
    const loggedMissing = new Set();
    const opts = { overrides: { heal: [A, B] }, exists: async () => false, loggedMissing, log };
    for (let i = 0; i < 3; i++) expect(await resolveSlot("heal", opts)).toBe(BUNDLED_FALLBACK.heal);
    expect(log).toHaveBeenCalledTimes(1);
  });
  it("plays the default pool when no override and never checks the module's own files", async () => {
    const exists = vi.fn(async () => false);
    expect(await resolveSlot("doorOpen", { overrides: {}, exists })).toBe(soundPath("doorOpen"));
    expect(exists).not.toHaveBeenCalled();
  });
  it("uses an override over the default", async () => {
    expect(await resolveSlot("doorOpen", { overrides: { doorOpen: [A] }, exists: yes })).toBe(A);
  });
  it("ignores an invalid override entry", async () => {
    const r = await resolveSlot("doorOpen", { overrides: { doorOpen: ["../evil.ogg", "http://x/y.ogg"] }, exists: yes });
    expect(r).toBe(soundPath("doorOpen"));
  });
  it("treats a throwing or rejecting exists as missing", async () => {
    const log = vi.fn();
    const throwing = () => {
      throw new Error("boom");
    };
    expect(await resolveSlot("heal", { overrides: { heal: [A] }, exists: throwing, log })).toBe(BUNDLED_FALLBACK.heal);
    const rejecting = () => Promise.reject(new Error("boom"));
    expect(await resolveSlot("heal", { overrides: { heal: [A] }, exists: rejecting, log })).toBe(BUNDLED_FALLBACK.heal);
  });
  it("returns null for an unknown slot", async () => {
    expect(await resolveSlot("nope", { overrides: {}, exists: yes })).toBeNull();
  });
});

describe("makeExistsCache", () => {
  it("asks srcExists once per path for definite answers", async () => {
    const src = vi.fn(async (p) => p === "a");
    const ex = makeExistsCache(src);
    expect(await ex("a")).toBe(true);
    expect(await ex("a")).toBe(true);
    expect(await ex("b")).toBe(false);
    expect(await ex("b")).toBe(false);
    expect(src).toHaveBeenCalledTimes(2);
  });
  it("retries after a throw and after a rejection", async () => {
    const src = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(true);
    const ex = makeExistsCache(src);
    expect(await ex("a")).toBe(false);
    expect(await ex("a")).toBe(true);
    expect(src).toHaveBeenCalledTimes(2);
    const sync = vi.fn(() => {
      throw new Error("y");
    });
    const ex2 = makeExistsCache(sync);
    expect(await ex2("a")).toBe(false);
    expect(await ex2("a")).toBe(false);
    expect(sync).toHaveBeenCalledTimes(2);
  });
});

describe("spell slot keys", () => {
  it("maps outcome kind and type", () => {
    expect(spellSlotKey("hit", "fire")).toBe("spellHitFire");
    expect(spellSlotKey("miss", "void")).toBe("spellMissVoid");
    expect(spellSlotKey("miss", "bogus")).toBe("spellMiss");
    expect(spellSlotKey("hit", null)).toBe("spellHit");
    expect(spellSlotKey("hit", undefined)).toBe("spellHit");
  });
  it("spellDamageType reads the first damage entry (keyed or array form)", () => {
    expect(spellDamageType({ system: { damage: { a: { damageType: "cold" }, b: { damageType: "fire" } } } })).toBe("cold");
    expect(spellDamageType({ system: { damage: [{ damageType: "acid" }] } })).toBe("acid");
    expect(spellDamageType({ system: { damage: {} } })).toBeNull();
    expect(spellDamageType({ system: {} })).toBeNull();
    expect(spellDamageType(null)).toBeNull();
  });
});

describe("creature death candidates (#2326)", () => {
  const BUNDLE_FOLDERS = [
    "modules/gAudioBundle-3/src/Monsters",
    "modules/gAudioBundle-2/src/Creatures Zone",
    "modules/gAudioBundle-1/src/6monsters",
    "modules/gAudioBundle-4/src/Scream",
  ];
  it("creatureDeath's shortlist is the Game Audio Bundle folders", () => {
    expect(noLib(SHORTLIST.creatureDeath)).toEqual(BUNDLE_FOLDERS);
  });
  it("no shortlist folder anywhere is under PSFX's creature folder (dragon breath, burrowing, snoring)", () => {
    for (const folders of Object.values(SHORTLIST)) {
      for (const f of folders) expect(f.startsWith("modules/psfx/library/creature")).toBe(false);
    }
  });
  it("the bundle folder paths, with spaces, pass isAllowedSoundFolder", () => {
    for (const f of BUNDLE_FOLDERS) expect(isAllowedSoundFolder(f)).toBe(true);
  });
  it("strikeCriticalHit offers the Gore bundle folder, not creatureDeath (#2326)", () => {
    expect(SHORTLIST.strikeCriticalHit).toContain("modules/gAudioBundle-2/src/Gore");
    expect(SHORTLIST.creatureDeath).not.toContain("modules/gAudioBundle-2/src/Gore");
  });
  it("the bundled creature-death.ogg stays the default and the fallback", () => {
    expect(SLOT_DEFAULTS.creatureDeath).toEqual(["modules/pf2e-dungeon-crawl/assets/sounds/creature-death.ogg"]);
    expect(BUNDLED_FALLBACK.creatureDeath).toBe("modules/pf2e-dungeon-crawl/assets/sounds/creature-death.ogg");
  });
});

describe("name filter for bundle candidates (#2326, #2238)", () => {
  const MON = "modules/gAudioBundle-3/src/Monsters";
  it("the three owner-cited death names match creatureDeath", () => {
    expect(shortlistFileMatches("creatureDeath", `${MON}/Troll_Monster_Death_01.ogg`)).toBe(true);
    expect(shortlistFileMatches("creatureDeath", "modules/gAudioBundle-2/src/Creatures Zone/Creature_Alien_Death_01.ogg")).toBe(true);
    expect(shortlistFileMatches("creatureDeath", "modules/gAudioBundle-1/src/6monsters/6monsters_Twinhead_Death_03.ogg")).toBe(true);
  });
  it("growls, groans and breathing do not", () => {
    for (const n of ["Troll_Monster_Growl_Long_05", "Zombie_Groan_Pitched_Down_6", "Monster_Yeti_Breathe_05"]) {
      expect(shortlistFileMatches("creatureDeath", `${MON}/${n}.ogg`), n).toBe(false);
    }
  });
  it("matches whole words only (a name that merely contains dead/die is not a death)", () => {
    for (const n of ["Deadbaby_Talk_01", "Diesel_Engine_01", "Deadly_Poison_02", "Soldier_Hum"]) {
      expect(shortlistFileMatches("creatureDeath", `${MON}/${n}.ogg`), n).toBe(false);
    }
    expect(shortlistFileMatches("creatureDeath", `${MON}/Orc_Dying_02.ogg`)).toBe(true);
  });
  it("works on the live browse shape: URL-encoded paths, hyphens and dots as separators", () => {
    expect(shortlistFileMatches("creatureDeath", "modules/gAudioBundle-2/src/Creatures%20Zone/Creature_Alien_Death_01.ogg")).toBe(true);
    expect(shortlistFileMatches("creatureDeath", `${MON}/Monster-Pain-Death.121.ogg`)).toBe(true);
    expect(shortlistFileMatches("creatureDeath", `${MON}/Troll%20Monster%20Death%2001.ogg`)).toBe(true);
    expect(shortlistFileMatches("creatureDeath", `${MON}/%E0%A4%A_Death.ogg`)).toBe(true);
  });
  it("is case-insensitive", () => {
    expect(shortlistFileMatches("creatureDeath", `${MON}/TROLL_DEATH.OGG`)).toBe(true);
  });
  it("PSFX and own-asset paths always pass, whatever the slot", () => {
    expect(shortlistFileMatches("creatureDeath", "modules/psfx/library/creature/dragons/x-001.ogg")).toBe(true);
    expect(shortlistFileMatches("heal", "modules/psfx/library/1st-level-spells/cure-wounds/a.ogg")).toBe(true);
    expect(shortlistFileMatches("nope", "modules/pf2e-dungeon-crawl/assets/sounds/a.ogg")).toBe(true);
  });
  it("a bundle file under a slot with no pattern does not pass (closed world)", () => {
    expect(SHORTLIST_NAME_PATTERNS.heal).toBeUndefined();
    expect(shortlistFileMatches("heal", `${MON}/Troll_Monster_Death_01.ogg`)).toBe(false);
    expect(shortlistFileMatches("unknownSlot", `${MON}/Troll_Monster_Death_01.ogg`)).toBe(false);
  });
  it("every pattern is a case-insensitive RegExp on a known slot, and every slot with a bundle folder has one", () => {
    for (const [slot, re] of Object.entries(SHORTLIST_NAME_PATTERNS)) {
      expect(re).toBeInstanceOf(RegExp);
      expect(re.flags).toContain("i");
      expect(Object.keys(SLOT_DEFAULTS)).toContain(slot);
    }
    for (const [slot, folders] of Object.entries(SHORTLIST)) {
      if (folders.some((f) => f.startsWith("modules/gAudioBundle-"))) expect(SHORTLIST_NAME_PATTERNS[slot], slot).toBeInstanceOf(RegExp);
    }
  });
  it("slots with no good bundle candidates get no bundle folders", () => {
    for (const slot of ["strikeHitBow", "strikeCriticalMiss", "heal", "spellHitPoison", "spellMissPoison"]) {
      expect((SHORTLIST[slot] ?? []).some((f) => f.startsWith("modules/gAudioBundle-")), slot).toBe(false);
    }
  });
  it("bundle folder names with spaces and commas are allowed (decoded or encoded)", () => {
    expect(isAllowedSoundFolder("modules/gAudioBundle-3/src/Magic Spells, Buffs And Attacks")).toBe(true);
    expect(isAllowedSoundFolder("modules/gAudioBundle-3/src/Magic%20Spells%2C%20Buffs%20And%20Attacks")).toBe(true);
    expect(isAllowedSoundPath("modules/gAudioBundle-3/src/Magic Spells, Buffs And Attacks/Ice_Spell_01.ogg")).toBe(true);
    expect(SHORTLIST.spellHit).toContain("modules/gAudioBundle-3/src/Magic Spells, Buffs And Attacks");
  });
  it("sample names fit or miss their slots", () => {
    const B = "modules/gAudioBundle-3/src";
    expect(shortlistFileMatches("doorLock", "modules/gAudioBundle-2/src/Doors/Door_Lock_007.ogg")).toBe(true);
    expect(shortlistFileMatches("doorLock", "modules/gAudioBundle-2/src/Doors/Door_Open_004.ogg")).toBe(false);
    expect(shortlistFileMatches("doorOpen", "modules/gAudioBundle-2/src/Doors/Door_Open_004.ogg")).toBe(true);
    expect(shortlistFileMatches("doorOpen", "modules/gAudioBundle-2/src/Doors/Microwave_Door_Open_001.ogg")).toBe(false);
    expect(shortlistFileMatches("strikeBlocked", `${B}/Medieval Armor And Impacts/Weapon_Impact_Parry_01.ogg`)).toBe(true);
    expect(shortlistFileMatches("strikeHitBludgeoning", `${B}/Punch Sound Pack/Punch_Blocked_02.ogg`)).toBe(false);
    expect(shortlistFileMatches("strikeCriticalHit", "modules/gAudioBundle-2/src/Gore/Gore_Head_Explode_6.ogg")).toBe(false);
    expect(shortlistFileMatches("strikeCriticalHit", "modules/gAudioBundle-2/src/Gore/Gore_Impact_Stab_Dagger_In_Bodyparts_Flesh.ogg")).toBe(true);
  });
});

describe("crossbow and thrown shortlists (#2237)", () => {
  const NOCKED = "modules/gAudioBundle-3/src/Nocked";
  it("strikeHitCrossbow offers the Nocked crossbow files and the PSFX longbow", () => {
    expect(noLib(SHORTLIST.strikeHitCrossbow)).toEqual([NOCKED, "modules/psfx/library/ranged-weapons/longbow"]);
  });
  it("#2456: strikeHitThrown offers hit/impact folders, no whoosh-family folder (those are miss sounds)", () => {
    expect(SHORTLIST.strikeHitThrown.length).toBeGreaterThan(0);
    for (const f of SHORTLIST.strikeHitThrown) expect(f, f).not.toMatch(MISS_FAMILY_FOLDER);
    expect(SHORTLIST.strikeHitThrown).toContain("modules/gAudioBundle-2/src/Impacts");
    for (const f of ["modules/gAudioBundle-4/src/Whooshes", "modules/gAudioBundle-1/src/Airy Whooshes"]) expect(SHORTLIST.strikeMiss, f).toContain(f);
  });
  it("#2469: strikeHitThrown also offers the PSFX spear folder (thrown weapons are spears and javelins), unfiltered, before the bundle folders", () => {
    const spear = "modules/psfx/library/weapon-attacks/spear";
    expect(SHORTLIST.strikeHitThrown).toContain(spear);
    expect(SHORTLIST.strikeHitThrown[0]).toBe(spear);
    expect(SHORTLIST.strikeHitThrown).toContain("modules/gAudioBundle-3/src/Melee");
    expect(shortlistFileMatches("strikeHitThrown", `${spear}/v1/anything.ogg`)).toBe(true);
  });
  it("#2469: the thrown slot adds no other PSFX folder (the swords are slashing, the swooshes are miss sounds)", () => {
    const psfxFolders = SHORTLIST.strikeHitThrown.filter((f) => f.startsWith("modules/psfx/"));
    expect(psfxFolders).toEqual(["modules/psfx/library/weapon-attacks/spear"]);
  });
  it("#2469: a javelin-named bundle recording is still not offered, and a whoosh-family spear-folder name never is", () => {
    expect(SHORTLIST.strikeHitThrown.some((f) => /javelin/i.test(f))).toBe(false);
    expect(shortlistFileMatches("strikeHitThrown", "modules/gAudioBundle-1/src/Amc Javelin 1968/example.ogg")).toBe(false);
    expect(shortlistFileMatches("strikeHitThrown", "modules/psfx/library/weapon-attacks/spear/v1/Spear Whoosh 1.ogg")).toBe(false);
  });
  it("#2469: the spear folder is the same one the piercing slot already serves", () => {
    for (const f of SHORTLIST.strikeHitPiercing.filter((x) => x.endsWith("weapon-attacks/spear"))) expect(SHORTLIST.strikeHitThrown).toContain(f);
  });
  it("the Nocked folder is filtered to crossbow names, not the mythic bows", () => {
    expect(shortlistFileMatches("strikeHitCrossbow", `${NOCKED}/Nocked_Archery_Crossbow1_Composite_String_Functions_Bolt_Alt.ogg`)).toBe(true);
    expect(shortlistFileMatches("strikeHitCrossbow", `${NOCKED}/Nocked_Archery_Firing_Loose_Pinakabow_Mythic_Alt8.ogg`)).toBe(false);
    expect(shortlistFileMatches("strikeHitCrossbow", `${NOCKED}/Nocked_Archery_Firing_Loose_Crossbow1_Carbonbolt_Alt.ogg`)).toBe(true);
  });
  it("every entry is an allowed folder, and the car recording is in no slot", () => {
    for (const folders of Object.values(SHORTLIST)) {
      for (const f of folders) {
        expect(isAllowedSoundFolder(f), f).toBe(true);
        expect(f).not.toContain("Amc Javelin");
      }
    }
  });
});

describe("slots without a bundled file (#2235)", () => {
  it("SLOTS_WITHOUT_BUNDLED is the two named reaction slots, the cast slots (#2974) and every condition slot", () => {
    expect(SLOTS_WITHOUT_BUNDLED instanceof Set).toBe(true);
    const expected = [...NAMED_REACTION_SLOTS, ...CAST_SLOTS, ...CONDITION_SLUGS.map(conditionSlotKey)].sort();
    expect([...SLOTS_WITHOUT_BUNDLED].sort()).toEqual(expected);
  });
  it("an override of missing pack paths on a no-bundled slot logs nothing about a bundled fallback and plays nothing", async () => {
    const log = vi.fn();
    const r = await resolveSlot("condition.prone", { overrides: { "condition.prone": [`modules/psfx/library/conditions/boon/x.ogg`] }, exists: async () => false, log });
    expect(r).toBeFalsy();
    for (const [m] of log.mock.calls) expect(m).not.toMatch(/bundled fallback/);
  });
});

describe("sneak attack slot (#2233)", () => {
  it("has the bundled piercing hit as default and fallback, so it is not in SLOTS_WITHOUT_BUNDLED", () => {
    expect(SLOT_DEFAULTS.strikeSneakAttack).toEqual([`${OWN}/strike-hit-piercing.ogg`]);
    expect(BUNDLED_FALLBACK.strikeSneakAttack).toBe(`${OWN}/strike-hit-piercing.ogg`);
    expect(SLOTS_WITHOUT_BUNDLED.has("strikeSneakAttack")).toBe(false);
  });
  it("the shortlist is the two hit folders (#2456: no whoosh-family folder), none under PSFX creature/", () => {
    expect(noLib(SHORTLIST.strikeSneakAttack)).toEqual(["modules/psfx/library/weapon-attacks/sword", "modules/psfx/library/impacts/slashing"]);
    for (const f of SHORTLIST.strikeSneakAttack) {
      expect(isAllowedSoundFolder(f)).toBe(true);
      expect(f.startsWith("modules/psfx/library/creature/")).toBe(false);
    }
  });
  it("#2456: PSFX hit names pass, miss-family names do not, and a bundle file never passes (no bundle folder, no pattern)", () => {
    expect(shortlistFileMatches("strikeSneakAttack", "modules/psfx/library/weapon-attacks/sword/x.ogg")).toBe(true);
    expect(shortlistFileMatches("strikeSneakAttack", "modules/psfx/library/weapon-swooshes/light/Foo_Swoosh.ogg")).toBe(false);
    expect(shortlistFileMatches("strikeSneakAttack", "modules/gAudioBundle-4/src/Whooshes/Swipes_And_Whooshes_Thing.ogg")).toBe(false);
    expect(shortlistFileMatches("strikeSneakAttack", "modules/gAudioBundle-4/src/Whooshes/Impact_Boom.ogg")).toBe(false);
    expect(SHORTLIST_NAME_PATTERNS.strikeSneakAttack).toBeUndefined();
  });
  it("an override validates; an absent pack falls back to the bundled path", async () => {
    const ov = { strikeSneakAttack: ["modules/psfx/library/weapon-swooshes/light/a.ogg"] };
    expect(validateOverrides(ov).overrides).toEqual(ov);
    expect(await resolveSlot("strikeSneakAttack", { overrides: ov, exists: async () => true, rng: () => 0 })).toBe(ov.strikeSneakAttack[0]);
    expect(await resolveSlot("strikeSneakAttack", { overrides: ov, exists: async () => false, log: () => {} })).toBe(`${OWN}/strike-hit-piercing.ogg`);
  });
});

describe("reaction sound slots (#2236)", () => {
  const exists = async () => true;
  it("reactionUsed has the bundled light whoosh as default and fallback", () => {
    expect(SLOT_DEFAULTS.reactionUsed).toEqual([`${OWN}/strike-miss.ogg`]);
    expect(BUNDLED_FALLBACK.reactionUsed).toBe(`${OWN}/strike-miss.ogg`);
  });
  it("the two named slots exist with an empty default pool and no bundled fallback", () => {
    for (const k of NAMED_REACTION_SLOTS) {
      expect(SLOT_DEFAULTS[k]).toEqual([]);
      expect(k in BUNDLED_FALLBACK).toBe(false);
    }
  });
  it("fallbackSlotFor maps the named slots to reactionUsed and everything else to null", () => {
    expect(fallbackSlotFor("reactionShieldBlock")).toBe("reactionUsed");
    expect(fallbackSlotFor("reactionReactiveStrike")).toBe("reactionUsed");
    expect(fallbackSlotFor("reactionUsed")).toBeNull();
    expect(fallbackSlotFor("heal")).toBeNull();
    expect(Object.isFrozen(SLOT_FALLBACK)).toBe(true);
  });
  it("shortlists are exactly the planned folders, all allowed, none under PSFX creature/", () => {
    expect(noLib(SHORTLIST.reactionUsed)).toEqual([
      "modules/psfx/library/weapon-swooshes/light",
      "modules/gAudioBundle-1/src/Airy Whooshes",
    ]);
    expect(noLib(SHORTLIST.reactionShieldBlock)).toEqual(["modules/psfx/library/impacts/bludgeoning"]);
    expect(noLib(SHORTLIST.reactionReactiveStrike)).toEqual(["modules/psfx/library/weapon-attacks/sword"]);
    for (const k of ["reactionUsed", ...NAMED_REACTION_SLOTS]) {
      for (const f of SHORTLIST[k]) {
        expect(isAllowedSoundFolder(f)).toBe(true);
        expect(f.startsWith("modules/psfx/library/creature/")).toBe(false);
      }
    }
  });
  it("the bundle folder of reactionUsed has a name pattern that admits whoosh files and rejects others", () => {
    const F = "modules/gAudioBundle-1/src/Airy Whooshes";
    expect(shortlistFileMatches("reactionUsed", `${F}/Whoosh_Sound_Design_Airy_Soft.ogg`)).toBe(true);
    expect(shortlistFileMatches("reactionUsed", `${F}/Door_Slam_01.ogg`)).toBe(false);
    expect(shortlistFileMatches("reactionUsed", "modules/psfx/library/weapon-swooshes/light/v1/a.ogg")).toBe(true);
  });
  it("validateOverrides accepts the new slot keys", () => {
    const p = "modules/psfx/library/impacts/bludgeoning/v1/a.ogg";
    expect(validateOverrides({ reactionShieldBlock: [p] }).overrides).toEqual({ reactionShieldBlock: [p] });
  });
  it("resolveSlot: named slot with no pool resolves to nothing; the generic slot to its bundled file", async () => {
    expect(await resolveSlot("reactionShieldBlock", { overrides: {}, exists })).toBeFalsy();
    expect(await resolveSlot("reactionReactiveStrike", { overrides: {}, exists })).toBeFalsy();
    expect(await resolveSlot("reactionUsed", { overrides: {}, exists })).toBe(`${OWN}/strike-miss.ogg`);
  });
});

describe("trap trigger slot (#2234)", () => {
  it("has the bundled door-lock click as default and fallback, so it is not in SLOTS_WITHOUT_BUNDLED", () => {
    expect(SLOT_DEFAULTS.trapTrigger).toEqual([`${OWN}/door-lock.ogg`]);
    expect(BUNDLED_FALLBACK.trapTrigger).toBe(`${OWN}/door-lock.ogg`);
    expect(SLOTS_WITHOUT_BUNDLED.has("trapTrigger")).toBe(false);
  });
  it("the shortlist is the five bundle folder names (spaces accepted); PSFX has no trap folder", () => {
    expect(SHORTLIST.trapTrigger).toEqual([
      "modules/gAudioBundle-3/src/Mechanism",
      "modules/gAudioBundle-4/src/Ui Mechanical",
      "modules/gAudioBundle-2/src/Electro Mechanics Toolkit",
      "modules/gAudioBundle-2/src/Elements Gears",
      "modules/gAudioBundle-1/src/Alarms",
    ]);
    for (const f of SHORTLIST.trapTrigger) {
      expect(isAllowedSoundFolder(f)).toBe(true);
      expect(f.startsWith("modules/psfx/library/creature/")).toBe(false);
    }
  });
  it("bundle candidates pass only through the slot's name pattern", () => {
    expect(SHORTLIST_NAME_PATTERNS.trapTrigger).toBeInstanceOf(RegExp);
    expect(shortlistFileMatches("trapTrigger", "modules/gAudioBundle-3/src/Mechanism/Mechanism-Windup_003.ogg")).toBe(true);
    expect(shortlistFileMatches("trapTrigger", "modules/gAudioBundle-4/src/Ui Mechanical/Ui_Mechanical_Move_40.ogg")).toBe(true);
    expect(shortlistFileMatches("trapTrigger", "modules/gAudioBundle-2/src/Elements Gears/Large_Gear_03_Metal_Slow_8040.ogg")).toBe(true);
    expect(shortlistFileMatches("trapTrigger", "modules/gAudioBundle-1/src/Alarms/Sw011_Alarms_Siren.ogg")).toBe(true);
    expect(shortlistFileMatches("trapTrigger", "modules/gAudioBundle-2/src/Elements Gears/Whoosh_Thing.ogg")).toBe(false);
  });
  it("an override validates; an absent pack falls back to the bundled path", async () => {
    const ov = { trapTrigger: ["modules/gAudioBundle-3/src/Mechanism/a.ogg"] };
    expect(validateOverrides(ov).overrides).toEqual(ov);
    expect(await resolveSlot("trapTrigger", { overrides: ov, exists: async () => true, rng: () => 0 })).toBe(ov.trapTrigger[0]);
    expect(await resolveSlot("trapTrigger", { overrides: ov, exists: async () => false, log: () => {} })).toBe(`${OWN}/door-lock.ogg`);
  });
});

// #2456: whoosh, swoosh and swipe names are MISS sounds; hit slots never offer them.
const MISS_FAMILY_FOLDER = /whoosh|swoosh|swipe/i;
const HIT_SLOTS = [
  ...Object.keys(SLOT_DEFAULTS).filter((k) => /^(strikeHit|spellHit)/.test(k)),
  "strikeCriticalHit",
  "strikeSneakAttack",
  "strikeBlocked",
  "reactionShieldBlock",
  "reactionReactiveStrike",
];
const MISS_SLOTS = ["strikeMiss", "spellMiss", ...SPELL_DAMAGE_TYPES.map((t) => `spellMiss${t[0].toUpperCase()}${t.slice(1)}`)];
const MISS_NAMES = ["Foo_Whoosh_01", "Big-Swoosh.2", "Quick Swipe 3", "Many_Whooshes_04", "A_Swooshes_B", "Blade_Swipes_09", "WHOOSH_LOUD"];

describe("hit slots never offer miss-family names (#2456)", () => {
  it("the hit-slot list covers every strike hit, critical, sneak, blocked, reaction and spell hit slot", () => {
    expect(HIT_SLOTS).toContain("strikeHitThrown");
    expect(HIT_SLOTS).toContain("spellHitVoid");
    expect(HIT_SLOTS).toContain("spellHitPoison");
    expect(HIT_SLOTS.length).toBeGreaterThanOrEqual(22);
  });
  it.each(HIT_SLOTS)("%s lists no whoosh/swoosh/swipe folder", (slot) => {
    for (const f of SHORTLIST[slot] ?? []) expect(f, f).not.toMatch(MISS_FAMILY_FOLDER);
  });
  it.each(HIT_SLOTS)("%s rejects miss-family file names, bundle and PSFX alike", (slot) => {
    for (const n of MISS_NAMES) {
      expect(shortlistFileMatches(slot, `modules/gAudioBundle-3/src/Any/${n}.ogg`), n).toBe(false);
      expect(shortlistFileMatches(slot, `modules/psfx/library/any/${n}.ogg`), n).toBe(false);
      expect(shortlistFileMatches(slot, `modules/psfx/library/any/${encodeURIComponent(n)}.ogg`), n).toBe(false);
    }
  });
  it("a PSFX file with no miss-family word still passes a hit slot", () => {
    expect(shortlistFileMatches("strikeHitSlashing", "modules/psfx/library/impacts/slashing/any-slash-01.ogg")).toBe(true);
    expect(shortlistFileMatches("strikeHitSlashing", "modules/psfx/library/impacts/slashing/whooshing-not-a-word.ogg")).toBe(true);
  });
  it.each(MISS_SLOTS)("%s still accepts miss-family PSFX names", (slot) => {
    for (const n of MISS_NAMES) expect(shortlistFileMatches(slot, `modules/psfx/library/any/${n}.ogg`), n).toBe(true);
  });
  it("strikeMiss and spellMiss keep their whoosh folders and bundle names", () => {
    expect(SHORTLIST.strikeMiss).toEqual(expect.arrayContaining(["modules/gAudioBundle-4/src/Whooshes", "modules/gAudioBundle-1/src/Airy Whooshes"]));
    expect(SHORTLIST.spellMiss).toContain("modules/gAudioBundle-1/src/Airy Whooshes");
    expect(SHORTLIST.spellMissVoid).toContain("modules/psfx/library/weapon-swooshes/necrotic");
    expect(SHORTLIST.spellMissElectricity).toContain("modules/psfx/library/weapon-swooshes/lightning");
    expect(shortlistFileMatches("strikeMiss", "modules/gAudioBundle-4/src/Whooshes/Foo_Swipe_01.ogg")).toBe(true);
    expect(shortlistFileMatches("spellMiss", "modules/gAudioBundle-1/src/Airy Whooshes/Whoosh_Airy_01.ogg")).toBe(true);
  });
  it("Power Accents (whoosh-only names) stays on the spell miss slots and leaves the force and sonic hit slots", () => {
    const PA = "modules/gAudioBundle-3/src/Power Accents";
    for (const t of ["spellMiss", "spellMissForce", "spellMissSonic"]) expect(SHORTLIST[t], t).toContain(PA);
    for (const t of ["spellHit", "spellHitForce", "spellHitSonic"]) expect(SHORTLIST[t], t).not.toContain(PA);
  });
  it("strikeSneakAttack offers no whoosh-family folder and has no whoosh name pattern", () => {
    expect(SHORTLIST.strikeSneakAttack.length).toBeGreaterThan(0);
    expect(SHORTLIST_NAME_PATTERNS.strikeSneakAttack?.test("Whoosh 01") ?? false).toBe(false);
  });
  it("reactionUsed is pinned unchanged (owner-approved: neither hit nor miss)", () => {
    expect(noLib(SHORTLIST.reactionUsed)).toEqual(["modules/psfx/library/weapon-swooshes/light", "modules/gAudioBundle-1/src/Airy Whooshes"]);
    expect(SHORTLIST_NAME_PATTERNS.reactionUsed.source).toBe("\\bwhoosh\\b");
    expect(SHORTLIST_NAME_PATTERNS.reactionUsed.flags).toBe("i");
    expect(shortlistFileMatches("reactionUsed", "modules/gAudioBundle-1/src/Airy Whooshes/Whoosh_Airy_01.ogg")).toBe(true);
    expect(shortlistFileMatches("reactionUsed", "modules/psfx/library/weapon-swooshes/light/Foo_Swoosh_01.ogg")).toBe(true);
  });
  it("saved overrides never depend on the shortlist: a selection no longer offered still validates and resolves", async () => {
    const gone = "modules/gAudioBundle-4/src/Whooshes/Synthetic_Whoosh_01.ogg";
    const psfxGone = "modules/psfx/library/weapon-swooshes/light/synthetic-swoosh-01.ogg";
    for (const slot of ["strikeHitThrown", "strikeSneakAttack", "spellHitFire"]) {
      expect(Object.values(SHORTLIST[slot]).some((f) => gone.startsWith(`${f}/`) || psfxGone.startsWith(`${f}/`))).toBe(false);
      const { overrides, problems } = validateOverrides({ [slot]: [gone, psfxGone] });
      expect(problems).toEqual([]);
      expect(overrides[slot]).toEqual([gone, psfxGone]);
      expect(await resolveSlot(slot, { overrides, exists: async () => true, rng: () => 0 })).toBe(gone);
    }
  });
});

describe("spell cast slots (#2974)", () => {
  it.each(CAST_SLOTS)("%s: empty default pool, no bundled file, falls back to spellHit", (k) => {
    expect(SLOT_DEFAULTS[k]).toEqual([]);
    expect(k in BUNDLED_FALLBACK).toBe(false);
    expect(SLOTS_WITHOUT_BUNDLED.has(k)).toBe(true);
    expect(fallbackSlotFor(k)).toBe("spellHit");
    expect(SLOT_FALLBACK[k]).toBe("spellHit");
  });
  it("the fallback slot spellHit is itself a bundled slot with no fallback of its own", () => {
    expect(fallbackSlotFor("spellHit")).toBeNull();
    expect(BUNDLED_FALLBACK.spellHit).toBe(`${OWN}/card-arcane.ogg`);
    expect(Object.isFrozen(SLOT_FALLBACK)).toBe(true);
  });
  it("an empty pool resolves to nothing (the player plays the fallback), a configured pool resolves to its file", async () => {
    const exists = async () => true;
    const p = `${OWN}/made-up-ward.ogg`;
    expect(await resolveSlot("castWard", { overrides: {}, exists })).toBeFalsy();
    expect(await resolveSlot("castWard", { overrides: { castWard: [p] }, exists })).toBe(p);
    expect(validateOverrides({ castWard: [p] }).overrides).toEqual({ castWard: [p] });
  });
});

// #4165: the optional sound library module (folders only; every file name below is made up, the library's audio is third-party).
describe("the sound library module (#4165)", () => {
  const LIB = "modules/pf2e-dungeon-crawl-sounds/assets/sounds/";
  const L = (...folders) => folders.map((f) => `${LIB}${f}`);
  const EXPECTED = {
    strikeHitSlashing: L("combat/melee"), strikeHitPiercing: L("combat/melee"), strikeSneakAttack: L("combat/melee"),
    reactionReactiveStrike: L("combat/melee"), strikeMiss: L("combat/melee"), strikeCriticalMiss: L("combat/melee"), reactionUsed: L("combat/melee"),
    strikeHitBludgeoning: L("combat/impacts"), strikeCriticalHit: L("combat/impacts"), strikeBlocked: L("combat/impacts"), reactionShieldBlock: L("combat/impacts"),
    strikeHitBow: L("combat/ranged"), strikeHitCrossbow: L("combat/ranged"), strikeHitThrown: L("combat/ranged"),
    doorOpen: L("foley/doors"), doorLock: L("foley/doors"), doorUnlock: L("foley/doors"),
    creatureDeath: L("creatures/monsters"), heal: L("magic/healing"),
    spellHit: L("magic/arcane"), spellMiss: L("magic/arcane"), spellHitForce: L("magic/arcane"), spellMissForce: L("magic/arcane"),
    spellHitFire: L("magic/fire"), spellMissFire: L("magic/fire"), spellHitCold: L("magic/ice"), spellMissCold: L("magic/ice"),
    spellHitElectricity: L("magic/electricity"), spellMissElectricity: L("magic/electricity"), spellHitSonic: L("magic/sonic"), spellMissSonic: L("magic/sonic"),
    spellHitPoison: L("magic/poison"), spellMissPoison: L("magic/poison"),
    spellHitVoid: L("magic/void", "magic/darkness"), spellMissVoid: L("magic/void", "magic/darkness"),
    spellHitMental: L("magic/debuffs"), spellMissMental: L("magic/debuffs"),
    spellHitVitality: L("magic/healing", "magic/buffs"), spellMissVitality: L("magic/healing", "magic/buffs"),
  };
  const libOf = (slot) => (SHORTLIST[slot] ?? []).filter((f) => f.startsWith("modules/pf2e-dungeon-crawl-sounds/"));

  it("accepts a path under the library prefix and rejects its siblings, the traversal forms and the bare module", () => {
    expect(isAllowedSoundPath(`${LIB}fake-group/fake-folder/fake-file.wav`)).toBe(true);
    expect(isAllowedSoundFolder(`${LIB}fake-group/fake-folder`)).toBe(true);
    expect(isAllowedSoundPath(`modules/pf2e-dungeon-crawl-sounds-extra/assets/sounds/fake-group/fake-file.wav`)).toBe(false);
    expect(isAllowedSoundFolder(`modules/pf2e-dungeon-crawl-sounds-extra/assets/sounds/fake-group`)).toBe(false);
    expect(isAllowedSoundPath("modules/pf2e-dungeon-crawl-sounds/../x.wav")).toBe(false);
    expect(isAllowedSoundFolder(`${LIB}../fake-folder`)).toBe(false);
    expect(isAllowedSoundPath(`${LIB}fake-group//fake-file.wav`)).toBe(false);
    expect(isAllowedSoundPath(`${LIB}fake-group\\fake-file.wav`)).toBe(false);
    expect(isAllowedSoundPath("modules/pf2e-dungeon-crawl/assets/sounds/door-open.ogg")).toBe(true); // the own prefix still works
    expect(isAllowedSoundPath("modules/pf2e-dungeon-crawl-sounds")).toBe(false); // no trailing slash, no file
  });

  it("each listed slot ends with exactly its library folders, in the table's order, and every one is an allowed folder", () => {
    for (const [slot, folders] of Object.entries(EXPECTED)) {
      expect(libOf(slot), slot).toEqual(folders);
      expect((SHORTLIST[slot] ?? []).slice(-folders.length), slot).toEqual(folders); // appended last
      for (const f of folders) expect(isAllowedSoundFolder(f), f).toBe(true);
    }
  });

  it("slots with no library entry keep their shortlist: no other slot holds a library path", () => {
    const listed = new Set(Object.keys(EXPECTED));
    for (const [slot, folders] of Object.entries(SHORTLIST)) {
      if (!listed.has(slot)) expect(libOf(slot), slot).toEqual([]);
    }
    for (const slot of ["spellHitAcid", "spellMissAcid", "trapTrigger"]) expect(libOf(slot), slot).toEqual([]);
  });

  it("the existing PSFX and bundle entries of a mixed slot stay and come before the library entry", () => {
    for (const slot of ["strikeHitSlashing", "strikeSneakAttack", "creatureDeath", "doorOpen"]) {
      const list = SHORTLIST[slot];
      const first = list.findIndex((f) => f.startsWith("modules/pf2e-dungeon-crawl-sounds/"));
      expect(first, slot).toBeGreaterThan(0);
      expect(list.slice(0, first).every((f) => !f.startsWith("modules/pf2e-dungeon-crawl-sounds/")), slot).toBe(true);
    }
    expect(SHORTLIST.strikeHitSlashing.slice(0, 2)).toEqual(["modules/psfx/library/impacts/slashing", "modules/psfx/library/weapon-attacks/sword"]);
    expect(SHORTLIST.strikeHitCrossbow.some((f) => f === "modules/psfx/library/ranged-weapons/longbow")).toBe(true);
  });

  it("moves no default: SLOT_DEFAULTS stays its bundled fallbacks and no name pattern or fallback table names the library", () => {
    for (const [slot, pool] of Object.entries(SLOT_DEFAULTS)) {
      expect(pool, slot).toEqual(BUNDLED_FALLBACK[slot] ? [BUNDLED_FALLBACK[slot]] : []);
      expect(JSON.stringify(pool), slot).not.toContain("pf2e-dungeon-crawl-sounds");
    }
    expect(JSON.stringify(BUNDLED_FALLBACK)).not.toContain("pf2e-dungeon-crawl-sounds");
    expect(JSON.stringify(SLOT_FALLBACK)).not.toContain("pf2e-dungeon-crawl-sounds");
    for (const [slot, re] of Object.entries(SHORTLIST_NAME_PATTERNS)) expect(String(re), slot).not.toContain("pf2e-dungeon-crawl-sounds");
  });

  it("a hit slot drops a miss-family name from a library folder, a miss slot keeps it, and a library name is otherwise unfiltered", () => {
    const miss = `${LIB}fake-group/fake-folder/fake-swoosh-01.wav`;
    const plain = `${LIB}fake-group/fake-folder/fake-thud-01.wav`;
    expect(shortlistFileMatches("strikeHitSlashing", miss)).toBe(false);
    expect(shortlistFileMatches("spellHitFire", miss)).toBe(false);
    expect(shortlistFileMatches("strikeMiss", miss)).toBe(true);
    expect(shortlistFileMatches("spellMissFire", miss)).toBe(true);
    expect(shortlistFileMatches("strikeHitSlashing", plain)).toBe(true);
    expect(shortlistFileMatches("creatureDeath", plain)).toBe(true); // no bundle name pattern applies to a library path
  });

  it("resolves exactly as before with the library absent: a library path override validates, and an empty install pool falls back", () => {
    const { overrides } = validateOverrides({ doorOpen: [`${LIB}fake-group/fake-folder/fake-file.wav`] });
    expect(overrides.doorOpen).toEqual([`${LIB}fake-group/fake-folder/fake-file.wav`]);
    expect(libOf("doorOpen").length).toBeGreaterThan(0);
    expect(SLOT_DEFAULTS.doorOpen).toEqual([BUNDLED_FALLBACK.doorOpen]);
  });
});

// #4172: resolveSlot's default tier is the slot's defaults plus the mapped sounds of a supported module (all paths made up).
describe("resolveSlot with mapped sounds (#4172)", () => {
  const FP = "modules/fake-pack/";
  const M1 = `${FP}one.wav`;
  const M2 = `${FP}two.wav`;
  const yes = async () => true;
  beforeAll(() => { if (!ALLOWED_PREFIXES.includes(FP)) ALLOWED_PREFIXES.push(FP); });
  afterAll(() => { const i = ALLOWED_PREFIXES.indexOf(FP); if (i >= 0) ALLOWED_PREFIXES.splice(i, 1); });
  const picks = async (slot, opts, n = 40) => {
    const seen = new Set();
    for (let i = 0; i < n; i++) seen.add(await resolveSlot(slot, { exists: yes, rng: () => i / n, ...opts }));
    return seen;
  };

  it("with no mapped option the result is unchanged (the default stays the only tier)", async () => {
    expect(await picks("doorOpen", { overrides: {} })).toEqual(new Set([soundPath("doorOpen")]));
    expect(await picks("doorOpen", { overrides: {}, mapped: () => [] })).toEqual(new Set([soundPath("doorOpen")]));
  });
  it("a bundled-default slot picks both the bundled file and the mapped ones (the bundled file stays in the pool)", async () => {
    const seen = await picks("doorOpen", { overrides: {}, mapped: () => [M1, M2] });
    expect(seen).toEqual(new Set([soundPath("doorOpen"), M1, M2]));
  });
  it("a saved override replaces the pool: no mapped path is ever picked", async () => {
    const A = "modules/psfx/a.ogg";
    expect(await picks("doorOpen", { overrides: { doorOpen: [A] }, mapped: () => [M1, M2] })).toEqual(new Set([A]));
  });
  it("a mapped path that does not exist falls to the next member, then the bundled fallback, logging once per slot", async () => {
    const log = vi.fn();
    const loggedMissing = new Set();
    const exists = async (p) => p !== M1 && p !== M2;
    for (let i = 0; i < 3; i++) expect(await resolveSlot("heal", { overrides: {}, exists, mapped: () => [M1, M2], rng: () => 0.99, loggedMissing, log })).toBe(BUNDLED_FALLBACK.heal);
    expect(log).toHaveBeenCalledTimes(1);
    expect(await resolveSlot("doorOpen", { overrides: {}, exists: async (p) => p === M2, mapped: () => [M1, M2], rng: () => 0.99 })).toBe(M2);
  });
  it("an empty-default slot (a condition slot) returns a mapped sound; with none mapped and nothing existing it is what it was", async () => {
    const slot = conditionSlotKey("blinded");
    expect(SLOT_DEFAULTS[slot]).toEqual([]);
    expect(await resolveSlot(slot, { overrides: {}, exists: yes, mapped: () => [M1] })).toBe(M1);
    expect(await resolveSlot(slot, { overrides: {}, exists: yes })).toBe(BUNDLED_FALLBACK[slot]);
  });
  it("a mapped path outside the allowed prefixes or with .. is never picked", async () => {
    expect(await picks("doorOpen", { overrides: {}, mapped: () => ["modules/evil/x.wav", `${FP}../y.wav`] })).toEqual(new Set([soundPath("doorOpen")]));
  });
  it("a throwing mapped function is treated as no mapped sounds", async () => {
    expect(await resolveSlot("doorOpen", { overrides: {}, exists: yes, mapped: () => { throw new Error("boom"); } })).toBe(soundPath("doorOpen"));
  });
});
