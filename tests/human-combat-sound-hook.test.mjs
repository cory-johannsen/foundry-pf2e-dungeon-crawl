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
const { readFileSync: readFile } = await import("node:fs");
const { requirePf2eDataDir } = await import("../tools/lib/pf2e-data-dir.mjs");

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

// #2543 follow-up: Heal-like spells by target outcome, through the real hook. The sheet-roll damage message has no
// target (flags.pf2e.context.target null), so the hook reads the AUTHOR's user targets: game.users.get(id).targets is a
// UserTargets Set of Token objects on every client (live-verified); each token has .actor. context.target ({actor,
// token} uuids, set by pf2e for attack spells) is read first when present.
describe("Heal-like spell sound by target outcome (#2543)", () => {
  const { packsDir } = requirePf2eDataDir();
  const heal = JSON.parse(readFile(`${packsDir}/spells/spells/rank-1/heal.json`, "utf8"));
  const first = Object.values(heal.system.damage)[0];
  const living = { system: { attributes: { hp: { negativeHealing: false } } } };
  const undead = { system: { attributes: { hp: { negativeHealing: true } } } };
  const sourceUndead = { system: { attributes: { hp: { details: "void healing" } } } };
  const token = (actor) => ({ actor });
  const healCast = (extra = {}) => ({
    id: `h${++n}`,
    author: { id: "player1" },
    flags: { pf2e: { context: { type: "damage-roll", target: null, options: ["item:type:spell", `item:damage:type:${first.type}`, "self:mode:living"] }, target: null, origin: { type: "spell", uuid: "Actor.x.Item.heal" } } },
    speaker: { scene: "scene1", token: "tok1" },
    actor: { type: "character" },
    rolls: [{ total: 7, kinds: new Set(first.kinds) }],
    ...extra,
  });
  let userTargets;
  beforeEach(() => {
    userTargets = { player1: new Set() };
    globalThis.game.users = {
      get activeGM() { return { isSelf: activeGm }; },
      get: (id) => (id in userTargets ? { id, targets: userTargets[id] } : undefined),
    };
  });

  it("an undead in the author's targets plays the vitality spell-hit slot; the play seam gets the slot key", async () => {
    userTargets.player1 = new Set([token(undead)]);
    const play = vi.fn();
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play });
    await h(healCast());
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("spellHitVitality");
  });
  it("a living ally in the author's targets plays heal", async () => {
    userTargets.player1 = new Set([token(living)]);
    const play = vi.fn();
    await createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play })(healCast());
    expect(play).toHaveBeenCalledWith("heal");
  });
  it("mixed targets play the damage slot once", async () => {
    userTargets.player1 = new Set([token(living), token(undead)]);
    const play = vi.fn();
    await createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play })(healCast());
    expect(play.mock.calls).toEqual([["spellHitVitality"]]);
  });
  it("no author targets, an unknown author, or a source-shaped actor plays nothing", async () => {
    const play = vi.fn();
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play });
    await h(healCast());
    await h(healCast({ author: { id: "ghost" } }));
    await h(healCast({ author: undefined }));
    userTargets.player1 = new Set([token(sourceUndead)]);
    await h(healCast());
    userTargets.player1 = new Set([{ actor: null }]);
    await h(healCast());
    expect(play).not.toHaveBeenCalled();
  });
  it("the author is read from message.author.id, message.user.id or a message.user id string; targets are the AUTHOR's, not the GM's", async () => {
    userTargets.player1 = new Set([token(undead)]);
    userTargets.gm = new Set([token(living)]);
    const play = vi.fn();
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play });
    await h(healCast({ author: undefined, user: { id: "player1" } }));
    await h(healCast({ author: undefined, user: "player1" }));
    await h(healCast());
    expect(play.mock.calls).toEqual([["spellHitVitality"], ["spellHitVitality"], ["spellHitVitality"]]);
  });
  it("context.target (token uuid, then actor uuid) wins over the author's targets when present", async () => {
    userTargets.player1 = new Set([token(living)]);
    globalThis.fromUuidSync = vi.fn((u) => (u === "Scene.s.Token.t" ? { actor: undead } : u === "Actor.u" ? undead : null));
    const play = vi.fn();
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play });
    const viaToken = healCast();
    viaToken.flags.pf2e.context.target = { actor: "Actor.u", token: "Scene.s.Token.t" };
    await h(viaToken);
    const viaActor = healCast();
    viaActor.flags.pf2e.context.target = { actor: "Actor.u", token: "Scene.s.Token.gone" };
    await h(viaActor);
    expect(play.mock.calls).toEqual([["spellHitVitality"], ["spellHitVitality"]]);
  });
  it("a throwing targets read fails closed", async () => {
    globalThis.game.users = { get activeGM() { return { isSelf: true }; }, get: () => { throw new Error("boom"); } };
    const play = vi.fn();
    await createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play })(healCast());
    expect(play).not.toHaveBeenCalled();
  });
  it("a heal-only roll plays heal with no targets read, and a damage-only roll stays silent (unchanged)", async () => {
    const play = vi.fn();
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true, play });
    await h(healCast({ rolls: [{ total: 7, kinds: new Set(["healing"]) }] }));
    await h(healCast({ rolls: [{ total: 7, kinds: new Set(["damage"]) }] }));
    expect(play.mock.calls).toEqual([["heal"]]);
  });
  it("the real playSlotKey resolves a FAKE soundOverrides entry for both slots (override path unchanged)", async () => {
    const A = `${OWN_DIR}/fake-heal-override.ogg`;
    const B = `${OWN_DIR}/fake-vitality-override.ogg`;
    overrides = { heal: [A], spellHitVitality: [B] };
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true });
    userTargets.player1 = new Set([token(living)]);
    await h(healCast());
    userTargets.player1 = new Set([token(undead)]);
    await h(healCast());
    expect(playSound.mock.calls.map((c) => c[0])).toEqual([A, B]);
  });
  it("without overrides the real default files of the two slots play", async () => {
    const h = createHumanCombatSoundHandler({ isModuleCombat: (c) => c.module === true });
    userTargets.player1 = new Set([token(undead)]);
    await h(healCast());
    expect(playSound.mock.calls[0][0]).toBe(defaultFile("spellHitVitality"));
  });
});

describe("spell cast cards (#2974)", () => {
  const OWN_ARCANE = `${OWN_DIR}/card-arcane.ogg`;
  const castMsg = (item, { actorType = "character", options = [] } = {}) => ({
    id: `m${++n}`,
    flags: { pf2e: { origin: { actor: "Actor.a", uuid: "Actor.a.Item.s", type: "spell", rollOptions: options, castRank: 1 }, casting: {} } },
    speaker: { scene: "scene1", token: "tok1" },
    actor: { type: actorType },
    item,
    rolls: [],
  });
  const shield = { name: "Shield", slug: "shield", system: { slug: "shield", traits: { value: ["cantrip"] }, damage: {}, defense: null } };
  const fireball = { name: "Fireball", slug: "fireball", system: { slug: "fireball", traits: { value: ["fire"] }, damage: { a: { formula: "6d6" } }, defense: { save: { statistic: "reflex" } } } };

  it("a Shield cast plays the bundled arcane file (empty pool falls back to spellHit), once per message", async () => {
    const m = castMsg(shield);
    await handle(m);
    await handle(m);
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(OWN_ARCANE);
  });
  it("a configured pool for the cast slot plays its file instead", async () => {
    overrides = { castWard: [`${OWN_DIR}/made-up-ward.ogg`] };
    await handle(castMsg(shield));
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound.mock.calls[0][0]).toBe(`${OWN_DIR}/made-up-ward.ogg`);
  });
  it("an NPC's unmarked cast card (the module's own no-roll cast) plays too", async () => {
    await handle(castMsg(shield, { actorType: "npc" }));
    expect(playSound).toHaveBeenCalledTimes(1);
  });
  it("a cast card whose item is unresolved plays from the rollOptions", async () => {
    await handle(castMsg(null, { options: ["origin:item:slug:shield"] }));
    expect(playSound).toHaveBeenCalledTimes(1);
  });
  it("a cast card for a rolling spell, a module-marked card, a non-module combat and a non-GM client play nothing", async () => {
    await handle(castMsg(fireball));
    const marked = castMsg(shield);
    marked.flags[MODULE_ID] = { moduleRolled: true };
    await handle(marked);
    combats = [{ scene: { id: "scene1" }, module: false }];
    await handle(castMsg(shield));
    combats = [{ scene: { id: "scene1" }, module: true }];
    activeGm = false;
    await handle(castMsg(shield));
    expect(playSound).not.toHaveBeenCalled();
  });
});
