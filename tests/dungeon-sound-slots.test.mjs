// #2120: the play*Sound wrappers resolve a slot pool (pack path or bundled fallback) before playing.
import { describe, it, expect, vi, beforeEach, afterAll, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { setSoundPackMapsForTests } from "../scripts/sound-pack-maps.mjs";
import { ALLOWED_PREFIXES } from "../scripts/sound-slots.mjs";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));

const { playSound } = await import("../scripts/audio.mjs");
const {
  playStrikeSound,
  playSpellSaveSound,
  playAttackSpellSound,
  playCreatureDeathSound,
  playDoorSound,
  playHealSound,
  getSoundOverrides,
  strikeSlotKey,
  spellSaveSlotKey,
  spellAttackSlotKey,
  setSoundTestHooks,
  soundPath,
} = await import("../scripts/dungeon-sound.mjs");

const OWN = "modules/pf2e-dungeon-crawl/assets/sounds";
const priorGame = globalThis.game;
let overrides;
function setOverrides(v) {
  overrides = v;
}
beforeEach(() => {
  playSound.mockReset();
  overrides = undefined;
  globalThis.game = { settings: { get: vi.fn(() => overrides) } };
  setSoundTestHooks({ exists: async () => true, rng: () => 0, log: () => {} });
});
afterAll(() => {
  globalThis.game = priorGame;
  setSoundTestHooks(null);
});

describe("slot keys", () => {
  it("strike outcomes map to the slot keys", () => {
    expect(strikeSlotKey("success", { damageType: "slashing" })).toBe("strikeHitSlashing");
    expect(strikeSlotKey("success", { isRanged: true, weaponGroup: "bow" })).toBe("strikeHitBow");
    expect(strikeSlotKey("success", { blocked: true })).toBe("strikeBlocked");
    expect(strikeSlotKey("criticalSuccess")).toBe("strikeCriticalHit");
    expect(strikeSlotKey("criticalFailure")).toBe("strikeCriticalMiss");
    expect(strikeSlotKey("failure")).toBe("strikeMiss");
    expect(strikeSlotKey("bogus")).toBeNull();
  });
  it("#2233: a landed sneak attack plays strikeSneakAttack, behind blocked and the critical sting", () => {
    expect(strikeSlotKey("success", { sneakAttack: true, damageType: "slashing" })).toBe("strikeSneakAttack");
    expect(strikeSlotKey("success", { sneakAttack: true, blocked: true })).toBe("strikeBlocked");
    expect(strikeSlotKey("criticalSuccess", { sneakAttack: true })).toBe("strikeCriticalHit");
    expect(strikeSlotKey("failure", { sneakAttack: true })).toBe("strikeMiss");
    expect(strikeSlotKey("criticalFailure", { sneakAttack: true })).toBe("strikeCriticalMiss");
    expect(strikeSlotKey("success", { sneakAttack: false, damageType: "slashing" })).toBe("strikeHitSlashing");
    expect(strikeSlotKey("success", { damageType: "slashing" })).toBe("strikeHitSlashing");
    expect(strikeSlotKey("success", { sneakAttack: "yes" })).not.toBe("strikeSneakAttack"); // strictly true
  });
  it("save spells invert the outcome and pick the damage-type slot", () => {
    expect(spellSaveSlotKey("failure", { damageType: "fire" })).toBe("spellHitFire");
    expect(spellSaveSlotKey("criticalSuccess", { damageType: "cold" })).toBe("spellMissCold");
    expect(spellSaveSlotKey("failure", { damageType: "bogus" })).toBe("spellHit");
    expect(spellSaveSlotKey("failure")).toBe("spellHit");
    expect(spellSaveSlotKey("nope")).toBeNull();
  });
  it("attack spells keep the strike direction", () => {
    expect(spellAttackSlotKey("success", { damageType: "acid" })).toBe("spellHitAcid");
    expect(spellAttackSlotKey("failure", { damageType: "acid" })).toBe("spellMissAcid");
    expect(spellAttackSlotKey(null)).toBeNull();
  });
});

describe("play wrappers", () => {
  it("a hit plays the pack path from an override when it exists", async () => {
    setOverrides({ strikeHitSlashing: ["modules/psfx/library/impacts/slashing/a.ogg"] });
    await playStrikeSound("success", { damageType: "slashing" });
    expect(playSound).toHaveBeenCalledWith("modules/psfx/library/impacts/slashing/a.ogg", undefined);
  });
  it("falls back to the bundled path when the pack path does not exist", async () => {
    setOverrides({ strikeHitSlashing: ["modules/psfx/library/impacts/slashing/a.ogg"] });
    setSoundTestHooks({ exists: async () => false, rng: () => 0, log: () => {} });
    await playStrikeSound("success", { damageType: "slashing" });
    expect(playSound).toHaveBeenCalledWith(soundPath("strikeHitSlashing"), undefined);
  });
  it("#2233: a sneak attack plays its slot's override; an absent pack falls back to the bundled path", async () => {
    setOverrides({ strikeSneakAttack: ["modules/psfx/library/weapon-swooshes/light/a.ogg"] });
    await playStrikeSound("success", { sneakAttack: true, damageType: "slashing" });
    expect(playSound).toHaveBeenLastCalledWith("modules/psfx/library/weapon-swooshes/light/a.ogg", undefined);
    setSoundTestHooks({ exists: async () => false, rng: () => 0, log: () => {} });
    await playStrikeSound("success", { sneakAttack: true, damageType: "slashing" });
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/strike-hit-piercing.ogg`, undefined);
  });
  it("#2233: a blocked or critical sneak attack plays the block / critical sound, a plain hit the weapon sound", async () => {
    await playStrikeSound("success", { sneakAttack: true, blocked: true });
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/strike-blocked.ogg`, undefined);
    await playStrikeSound("criticalSuccess", { sneakAttack: true });
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/strike-critical-hit.ogg`, undefined);
    await playStrikeSound("success", { sneakAttack: false, damageType: "slashing" });
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/strike-hit-slashing.ogg`, undefined);
  });
  it("a slashing strike plays the slashing slot by default", async () => {
    await playStrikeSound("success", { damageType: "slashing" });
    expect(playSound).toHaveBeenCalledWith(`${OWN}/strike-hit-slashing.ogg`, undefined);
  });
  it("a fire save spell failure plays spellHitFire's override; an unmapped type plays spellHit", async () => {
    setOverrides({ spellHitFire: ["modules/psfx/library/cantrips/fire-bolt/x.ogg"] });
    await playSpellSaveSound("failure", { damageType: "fire" });
    expect(playSound).toHaveBeenLastCalledWith("modules/psfx/library/cantrips/fire-bolt/x.ogg", undefined);
    await playSpellSaveSound("failure", { damageType: "bogus" });
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/card-arcane.ogg`, undefined);
  });
  it("the old one-argument spell calls still work", async () => {
    await playSpellSaveSound("success");
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/card-query.ogg`, undefined);
    await playAttackSpellSound("success");
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/card-arcane.ogg`, undefined);
  });
  it("an outcome with no sound plays nothing", async () => {
    await playSpellSaveSound(null);
    await playStrikeSound("bogus");
    expect(playSound).not.toHaveBeenCalled();
  });
  it("playHealSound plays the heal slot once", async () => {
    await playHealSound();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound).toHaveBeenCalledWith(`${OWN}/card-restore.ogg`, undefined);
  });
  it("death plays its slot", async () => {
    await playCreatureDeathSound();
    expect(playSound).toHaveBeenCalledWith(`${OWN}/creature-death.ogg`, undefined);
  });
  it("a door sound broadcasts by default and honors broadcast:false", async () => {
    await playDoorSound("open");
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/door-open.ogg`, { broadcast: true });
    await playDoorSound("lock", { broadcast: false });
    expect(playSound).toHaveBeenLastCalledWith(`${OWN}/door-lock.ogg`, { broadcast: false });
    playSound.mockClear();
    await playDoorSound("bogus");
    expect(playSound).not.toHaveBeenCalled();
  });
  it("a throwing playSound or exists never throws out of a play function", async () => {
    playSound.mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(playHealSound()).resolves.not.toThrow();
    setSoundTestHooks({ exists: () => { throw new Error("x"); }, rng: () => 0, log: () => {} });
    setOverrides({ heal: ["modules/psfx/a.ogg"] });
    await expect(playHealSound()).resolves.not.toThrow();
  });
});

describe("getSoundOverrides", () => {
  it("returns validated overrides", () => {
    setOverrides({ heal: "modules/psfx/a.ogg", bogus: "modules/psfx/b.ogg" });
    expect(getSoundOverrides()).toEqual({ heal: ["modules/psfx/a.ogg"] });
  });
  it("a corrupt value yields no overrides and no throw", () => {
    for (const bad of ["junk", 7, [1, 2], null]) {
      setOverrides(bad);
      expect(getSoundOverrides()).toEqual({});
    }
    globalThis.game = { settings: { get: () => { throw new Error("unregistered"); } } };
    expect(getSoundOverrides()).toEqual({});
  });
});

// #2236: reaction sounds. playReactionSound plays the named slot, else its fallback slot (never silence).
describe("playReactionSound and reactionSoundSlot (#2236)", () => {
  const PACK_SHIELD = "modules/psfx/library/impacts/bludgeoning/v1/a.ogg";
  it("the default plays the generic reactionUsed bundled file", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    await playReactionSound();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN}/strike-miss.ogg`);
  });
  it("a named slot with no pool plays the generic sound, once", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    await playReactionSound("reactionShieldBlock");
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN}/strike-miss.ogg`);
  });
  it("a named slot whose pool files are all missing plays the generic sound", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    setSoundTestHooks({ exists: async () => false, rng: () => 0, log: () => {} });
    setOverrides({ reactionReactiveStrike: [PACK_SHIELD] });
    await playReactionSound("reactionReactiveStrike");
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN}/strike-miss.ogg`);
  });
  it("a GM override for the named slot plays the override and not the generic sound", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    setOverrides({ reactionShieldBlock: [PACK_SHIELD] });
    await playReactionSound("reactionShieldBlock");
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(PACK_SHIELD);
  });
  it("an unknown slot key plays nothing and never throws", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    await expect(playReactionSound("nope")).resolves.toBeUndefined();
    expect(playSound).not.toHaveBeenCalled();
  });
  it("reactionSoundSlot maps by def id, with the LIVE registry rows (module constants, same live and in tests)", async () => {
    const { reactionSoundSlot } = await import("../scripts/dungeon-sound.mjs");
    const { reactionDefById } = await import("../scripts/npc-reactions.mjs");
    expect(reactionSoundSlot(reactionDefById("reactive-strike"))).toBe("reactionReactiveStrike");
    expect(reactionSoundSlot(reactionDefById("shield-block"))).toBe("reactionShieldBlock");
    for (const id of ["twisting-tail", "wing-rebuff", "nimble-dodge"]) expect(reactionSoundSlot(reactionDefById(id))).toBeUndefined();
    expect(reactionSoundSlot(undefined)).toBeUndefined();
    expect(reactionSoundSlot({})).toBeUndefined();
  });
});

// #2974: a cast slot with an empty pool plays the bundled spell-hit file (never silence); a configured pool plays its file.
describe("playReactionSound for a cast slot (#2974)", () => {
  const PACK = `${OWN}/made-up-ward.ogg`;
  it("an empty pool plays the bundled card-arcane.ogg once", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    await playReactionSound("castWard");
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN}/card-arcane.ogg`);
  });
  it("a configured pool plays its file and not the fallback", async () => {
    const { playReactionSound } = await import("../scripts/dungeon-sound.mjs");
    setOverrides({ castWard: [PACK] });
    await playReactionSound("castWard");
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(PACK);
  });
});

// #2234: the trap trigger sound.
describe("playTrapTriggerSound (#2234)", () => {
  it("plays the trapTrigger slot once, the bundled fallback by default", async () => {
    const { playTrapTriggerSound } = await import("../scripts/dungeon-sound.mjs");
    await playTrapTriggerSound();
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN}/door-lock.ogg`);
  });
  it("a GM override plays the override", async () => {
    const { playTrapTriggerSound } = await import("../scripts/dungeon-sound.mjs");
    setOverrides({ trapTrigger: ["modules/gAudioBundle-3/src/Mechanism/a.ogg"] });
    await playTrapTriggerSound();
    expect(playSound.mock.calls[0][0]).toBe("modules/gAudioBundle-3/src/Mechanism/a.ogg");
  });
});

// #4172: playSlot uses the default pool plus a supported module's mapped sounds (made-up paths).
describe("playSlot with mapped sounds (#4172)", () => {
  const FP = "modules/fake-pack/";
  const M1 = `${FP}one.wav`;
  beforeAll(() => { if (!ALLOWED_PREFIXES.includes(FP)) ALLOWED_PREFIXES.push(FP); });
  afterAll(() => {
    const i = ALLOWED_PREFIXES.indexOf(FP);
    if (i >= 0) ALLOWED_PREFIXES.splice(i, 1);
    setSoundPackMapsForTests(null);
  });
  beforeEach(() => setSoundPackMapsForTests(null));

  it("a bundled-only slot with no mapped sounds still plays at once, before any await (the shortcut)", () => {
    playDoorSound("open");
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN}/${soundPath("doorOpen").split("/").pop()}`);
  });
  it("the same slot with a mapped sound goes through resolveSlot: the mapped file can play, and so can the bundled one", async () => {
    setSoundPackMapsForTests({ "fake-pack": { doorOpen: [M1] } });
    setSoundTestHooks({ exists: async () => true, rng: () => 0.99, log: () => {} });
    const p = playDoorSound("open");
    expect(playSound).not.toHaveBeenCalled(); // not the synchronous shortcut
    await p;
    expect(playSound.mock.calls[0][0]).toBe(M1);
    playSound.mockReset();
    setSoundTestHooks({ exists: async () => true, rng: () => 0, log: () => {} });
    await playDoorSound("open");
    expect(playSound.mock.calls[0][0]).toBe(soundPath("doorOpen"));
  });
  it("a saved override wins over the map", async () => {
    overrides = { doorOpen: ["modules/psfx/a.ogg"] };
    setSoundPackMapsForTests({ "fake-pack": { doorOpen: [M1] } });
    setSoundTestHooks({ exists: async () => true, rng: () => 0.99, log: () => {} });
    await playDoorSound("open");
    expect(playSound.mock.calls[0][0]).toBe("modules/psfx/a.ogg");
  });
  it("a mapped file that no longer exists falls back to the bundled sound", async () => {
    setSoundPackMapsForTests({ "fake-pack": { doorOpen: [M1] } });
    setSoundTestHooks({ exists: async (p) => p !== M1, rng: () => 0.99, log: () => {} });
    await playDoorSound("open");
    expect(playSound.mock.calls[0][0]).toBe(soundPath("doorOpen"));
  });
});

describe("the ready line (#4172)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("loads the maps inside a ready hook and never at module load", () => {
    expect(src).toMatch(/^import \{ loadSoundPackMaps \} from "\.\/sound-pack-maps\.mjs";/m);
    expect(src).toMatch(/^Hooks\.once\("ready", \(\) => loadSoundPackMaps\(\)\);/m);
    expect(src.match(/loadSoundPackMaps\(/g)).toHaveLength(1);
  });
});
