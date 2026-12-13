// #2543: the createChatMessage hook that plays a combat sound for a player's sheet roll in a module combat.
// Real pipeline: the real mapper, the real slot builders and tables, the real playSlot (only the audio helper and
// the Foundry globals are faked). Messages carry the live shapes (nested flags.pf2e.context, Array options, a Set of
// roll kinds); see human-combat-sounds.test.mjs for where each shape was read.
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));
const { playSound } = await import("../scripts/audio.mjs");
const { createHumanCombatSoundHandler, registerHumanCombatSounds } = await import("../scripts/human-combat-sound-hook.mjs");
const { markModuleRolledMessage, withModuleRoll } = await import("../scripts/module-roll-marker.mjs");
const { setSoundTestHooks, strikeSlotKey, spellAttackSlotKey, spellSaveSlotKey } = await import("../scripts/dungeon-sound.mjs");
const { SLOT_DEFAULTS } = await import("../scripts/sound-slots.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";
const OWN_DIR = `modules/${MODULE_ID}/assets/sounds`;
const defaultFile = (slot) => SLOT_DEFAULTS[slot][0];
const flush = () => new Promise((r) => setTimeout(r, 0));

let n = 0;
const strikeMsg = (outcome, extra = {}) => ({
  id: `m${++n}`,
  flags: { pf2e: { context: { type: "attack-roll", outcome, options: ["item:type:weapon", "item:melee", "melee", "item:group:sword", "item:damage:type:slashing"] }, origin: { type: "weapon" } } },
  speaker: { scene: "scene1", token: "tok1", actor: "a1" },
  actor: { type: "character" },
  rolls: [],
  ...extra,
});
const spellAttackMsg = (outcome) => ({
  id: `m${++n}`,
  flags: { pf2e: { context: { type: "attack-roll", outcome, options: ["item:type:spell", "item:damage:type:fire", "item:ranged"] }, origin: { type: "spell" } } },
  speaker: { scene: "scene1", token: "tok1" },
  actor: { type: "character" },
  rolls: [],
});
const saveMsg = (outcome) => ({
  id: `m${++n}`,
  flags: { pf2e: { context: { type: "saving-throw", outcome, options: ["item:type:spell", "item:damage:type:cold"] }, origin: { type: "spell", uuid: "Actor.x.Item.y" } } },
  speaker: { scene: "scene1", token: "tok2" },
  actor: { type: "npc" },
  rolls: [],
});
const healMsg = () => ({
  id: `m${++n}`,
  flags: { pf2e: { context: { type: "damage-roll", options: ["healing", "item:type:spell"] }, origin: { type: "spell" } } },
  speaker: { scene: "scene1", token: "tok1" },
  actor: { type: "character" },
  rolls: [{ total: 12, kinds: new Set(["healing"]) }],
});

let overrides;
let activeGm;
let combats;
let handle;
beforeEach(() => {
  n = 0;
  overrides = undefined;
  activeGm = true;
  combats = [{ scene: { id: "scene1" }, module: true }];
  globalThis.fromUuidSync = vi.fn(() => null);
  globalThis.game = {
    settings: { get: () => overrides },
    users: { get activeGM() { return { isSelf: activeGm }; } },
    user: { isGM: true },
    combats: { get contents() { return combats; } },
  };
  playSound.mockReset();
  setSoundTestHooks({ exists: async () => true, rng: () => 0, log: () => {} });
  handle = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true });
});

describe("a player's sheet rolls in a module combat (#2543)", () => {
  it.each([
    ["criticalSuccess", "strikeCriticalHit"],
    ["failure", "strikeMiss"],
    ["success", "strikeHitSlashing"],
  ])("a Strike %s plays %s once", async (outcome, slot) => {
    await handle(strikeMsg(outcome));
    await flush();
    expect(slot).toBe(strikeSlotKey(outcome, { isRanged: false, weaponGroup: "sword", damageType: "slashing" }));
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(defaultFile(slot));
  });

  it("an attack spell plays the per-damage-type slot once", async () => {
    await handle(spellAttackMsg("success"));
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(defaultFile(spellAttackSlotKey("success", { damageType: "fire" })));
  });

  it("a save spell result plays the spell's save slot once", async () => {
    await handle(saveMsg("failure"));
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(defaultFile(spellSaveSlotKey("failure", { damageType: "cold" })));
  });

  it("a heal plays the heal slot once", async () => {
    await handle(healMsg());
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(defaultFile("heal"));
  });

  it("the origin spell's damage type is read (cached item) when a save carries no damage option", async () => {
    globalThis.fromUuidSync = vi.fn(() => ({ system: { damage: { 0: { damageType: "fire" } } } }));
    const m = saveMsg("failure");
    m.flags.pf2e.context.options = ["item:type:spell"];
    await handle(m);
    expect(playSound.mock.calls[0][0]).toBe(defaultFile(spellSaveSlotKey("failure", { damageType: "fire" })));
  });

  it("an unreadable origin spell (fromUuidSync throws) plays the generic slot", async () => {
    globalThis.fromUuidSync = vi.fn(() => {
      throw new Error("bad uuid");
    });
    const m = saveMsg("failure");
    m.flags.pf2e.context.options = ["item:type:spell"];
    await handle(m);
    expect(playSound.mock.calls[0][0]).toBe(defaultFile(spellSaveSlotKey("failure", {})));
  });
});

describe("no double play and gating (#2543)", () => {
  it("the same message handled twice plays once; a reroll (new message id) plays again", async () => {
    const m = strikeMsg("success");
    await handle(m);
    await handle(m);
    expect(playSound).toHaveBeenCalledTimes(1);
    await handle(strikeMsg("success"));
    expect(playSound).toHaveBeenCalledTimes(2);
  });

  it("the handled-id memory is capped (200) so it cannot grow without bound", async () => {
    for (let i = 0; i < 250; i++) await handle(strikeMsg("success"));
    expect(playSound).toHaveBeenCalledTimes(250);
    const first = { ...strikeMsg("success"), id: "m-first" };
    await handle(first);
    await handle(first);
    expect(playSound).toHaveBeenCalledTimes(251);
  });

  it("a message the module rolled (marker flag) plays nothing", async () => {
    const m = strikeMsg("success");
    m.flags[MODULE_ID] = { moduleRolled: true };
    await handle(m);
    expect(playSound).not.toHaveBeenCalled();
  });

  it("a message marked by the real preCreate handler inside withModuleRoll is skipped end to end", async () => {
    const m = strikeMsg("success");
    m.updateSource = (d) => Object.assign(m.flags, { [MODULE_ID]: { ...(m.flags[MODULE_ID] ?? {}), ...d.flags[MODULE_ID] } });
    await withModuleRoll(async () => markModuleRolledMessage(m));
    await handle(m);
    expect(playSound).not.toHaveBeenCalled();
  });

  it("a scene with no module combat is silent", async () => {
    combats = [{ scene: { id: "scene1" }, module: false }, { scene: { id: "other" }, module: true }];
    await handle(strikeMsg("success"));
    expect(playSound).not.toHaveBeenCalled();
  });

  it("only the active GM plays", async () => {
    activeGm = false;
    await handle(strikeMsg("success"));
    expect(playSound).not.toHaveBeenCalled();
  });

  it("with no activeGM known, a GM client plays and a non-GM does not", async () => {
    globalThis.game.users = {};
    await handle(strikeMsg("success"));
    expect(playSound).toHaveBeenCalledTimes(1);
    globalThis.game.user = { isGM: false };
    await handle(strikeMsg("success"));
    expect(playSound).toHaveBeenCalledTimes(1);
  });

  it("soundOverrides for the slot are honoured (the resolved path is the override)", async () => {
    const OVERRIDE = `${OWN_DIR}/made-up-override.ogg`;
    overrides = { strikeMiss: [OVERRIDE] };
    await handle(strikeMsg("failure"));
    expect(playSound.mock.calls[0][0]).toBe(OVERRIDE);
  });

  it("a defeated or missing combatant does not matter (no combatant is read)", async () => {
    const m = strikeMsg("success");
    m.speaker = { scene: "scene1" };
    await handle(m);
    expect(playSound).toHaveBeenCalledTimes(1);
  });

  it("a non-roll message, a skill check and an unrolled card play nothing; the handler never throws", async () => {
    await handle({ id: "x1", flags: {}, speaker: { scene: "scene1" } });
    await handle({ id: "x2", flags: { pf2e: { context: { type: "skill-check", outcome: "success", options: [] } } }, speaker: { scene: "scene1" } });
    await handle(strikeMsg(undefined));
    await expect(handle(null)).resolves.toBeUndefined();
    await expect(handle({ id: "x3", get flags() { throw new Error("boom"); } })).resolves.toBeUndefined();
    expect(playSound).not.toHaveBeenCalled();
  });

  it("a missing sound file or a throwing playSound never throws out of the hook", async () => {
    playSound.mockImplementation(() => {
      throw new Error("audio down");
    });
    await expect(handle(strikeMsg("success"))).resolves.toBeUndefined();
  });
});

describe("registration (#2543)", () => {
  it("registers preCreateChatMessage (the marker) and createChatMessage (the sound)", () => {
    const on = vi.fn();
    registerHumanCombatSounds({ on }, { isModuleCombat: () => true });
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["createChatMessage", "preCreateChatMessage"]);
    expect(on.mock.calls.every((c) => typeof c[1] === "function")).toBe(true);
  });
  it("the registered preCreate handler marks while the module rolls, using the document first argument", async () => {
    const on = vi.fn();
    registerHumanCombatSounds({ on }, { isModuleCombat: () => true });
    const pre = on.mock.calls.find((c) => c[0] === "preCreateChatMessage")[1];
    const doc = { updateSource: vi.fn() };
    pre(doc, { content: "x" }, {}, "user1");
    expect(doc.updateSource).not.toHaveBeenCalled();
    await withModuleRoll(async () => pre(doc, { content: "x" }, {}, "user1"));
    expect(doc.updateSource).toHaveBeenCalledWith({ flags: { [MODULE_ID]: { moduleRolled: true } } });
  });
});

describe("module.mjs wiring (#2543)", () => {
  it("registers the hooks through safeRegister with the real isModuleCombat", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/safeRegister\("registerHumanCombatSounds", \(\) => registerHumanCombatSounds\(Hooks, \{ isModuleCombat \}\)\)/);
    expect(src).toMatch(/import \{ registerHumanCombatSounds \} from "\.\/human-combat-sound-hook\.mjs"/);
  });
});
