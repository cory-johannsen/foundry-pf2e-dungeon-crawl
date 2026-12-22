import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const { handleTrapTokenMove, classifyTrap, setHazardReactionHooks } = await import("../scripts/trap-combat.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { setHazardReactionTable, validateHazardReactionTable, resetHazardDriftWarnings } = await import("../scripts/hazard-reactions.mjs");
const { buildZoneRegionData } = await import("../scripts/prose-zones.mjs");
const { liveHazard, packHazard, FakeCollection } = await import("./helpers/hazard-pack.mjs");
const env = await import("./helpers/hazard-runtime-env.mjs");
const { installGlobals, whispers, creature, tokenDoc, makeScene, hazardToken, card, MODULE_ID } = env;
import { readFileSync } from "node:fs";

const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;

let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
});

const keysOf = (created) => whispers(created).map((w) => w.key);
const REACTION = "PF2EDC.Dungeon.Trap.Reaction.";

describe("#2311 Steam Jet: a failed skill check by a creature inside the field", () => {
  function setup(key = "steam-jet-5-6", { hazardFlags = {}, at = [5, 5] } = {}) {
    const hz = liveHazard(key, { flags: hazardFlags });
    const hzTok = hazardToken(hz, 5, 5);
    const pc = creature("pc1", "Valeros");
    const pcTok = tokenDoc(pc, ...at);
    const bystander = creature("pc2", "Seoni");
    const bystanderTok = tokenDoc(bystander, 8, 5); // 15 ft away: inside 30 ft
    const farAway = creature("pc3", "Kyra");
    const farTok = tokenDoc(farAway, 20, 5); // 75 ft: outside
    const scene = makeScene([hzTok, pcTok, bystanderTok, farTok]);
    return { hz, hzTok, pc, pcTok, bystander, farAway, scene };
  }

  it("fires on a failed skill check inside the footprint: basic Reflex DC 24, both damage types, 30 ft area", async () => {
    const { pc, bystander, farAway, pcTok } = setup();
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
    expect(pc.saves.reflex.roll.mock.calls[0][0].dc).toEqual({ value: 24 });
    expect(bystander.saves.reflex.roll).toHaveBeenCalledOnce();
    expect(farAway.saves.reflex.roll).not.toHaveBeenCalled();
    expect(g.damageRolls[0].formula).toBe("(2d6+6)[bludgeoning],(2d6+6)[fire]");
    expect(pc.applyDamage).toHaveBeenCalledOnce(); // failure: full damage
    expect(pc.increaseCondition).not.toHaveBeenCalled(); // Steam Jet has no Prone rider
    expect(keysOf(g.created)).toContain(`${REACTION}SteamJetNote`);
  });

  it("the 7-8 field is DC 27 with the higher damage", async () => {
    const { pc, pcTok } = setup("steam-jet-7-8");
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id, outcome: "criticalFailure" }));
    expect(pc.saves.reflex.roll.mock.calls[0][0].dc).toEqual({ value: 27 });
    expect(g.damageRolls[0].formula).toBe("(3d6+10)[bludgeoning],(3d6+10)[fire]");
  });

  it.each(["success", "criticalSuccess"])("does not fire on a %s", async (outcome) => {
    const { pc, pcTok } = setup();
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id, outcome }));
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("does not fire for a check by a creature outside the footprint", async () => {
    const { pc } = setup("steam-jet-5-6", { at: [9, 5] });
    await runtime.handleHazardSkillCheck(card({ tokenId: "tok-pc1" }));
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("does not fire on a secret check, a non-skill-check card, or a card with no token", async () => {
    const { pc, pcTok } = setup();
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id, options: ["secret"] }));
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id, type: "attack-roll" }));
    await runtime.handleHazardSkillCheck(card({ tokenId: undefined }));
    await runtime.handleHazardSkillCheck({ flags: {}, speaker: {} });
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("does not fire for a disabled hazard", async () => {
    const { pc, pcTok } = setup("steam-jet-5-6", { hazardFlags: { trapDisabled: true } });
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
    expect(g.created).toEqual([]); // not even an announcement or a note
  });

  it("fires once per creature per round, and again next round; the field is not marked spent", async () => {
    const { pc, pcTok, hz, hzTok } = setup();
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
    globalThis.game.time.worldTime = 6;
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    expect(pc.saves.reflex.roll).toHaveBeenCalledTimes(2);
    expect(hz.getFlag(MODULE_ID, "trapTriggered")).toBeUndefined();
    expect(hzTok.getFlag(MODULE_ID, "trapSpent")).toBeUndefined();
  });

  it("a second creature in the same round still fires", async () => {
    const { pc, bystander, pcTok, scene } = setup();
    bystander.saves.reflex.roll.mockClear();
    const otherTok = scene.tokens.get("tok-pc2");
    otherTok.x = 500; otherTok.y = 500; // steps into the footprint
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    await runtime.handleHazardSkillCheck(card({ tokenId: "tok-pc2" }));
    expect(pc.saves.reflex.roll).toHaveBeenCalledTimes(2); // the first jet and the second creature's jet each save for pc
  });

  it("only the active GM resolves", async () => {
    const { pc, pcTok } = setup();
    globalThis.game.users.activeGM.isSelf = false;
    globalThis.game.user.isGM = false;
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("never throws into the chat pipeline", async () => {
    const { pcTok } = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }), { triggerTrap: async () => { throw new Error("boom"); } })).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("a drifted reaction text fires nothing and whispers the GM once", async () => {
    const { hz, pc, pcTok } = setup();
    for (const i of hz.items) if (i.name === "Steam Jet") i.system = { ...i.system, description: { value: `${i.system.description.value} changed` } };
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id }));
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
    expect(keysOf(g.created).filter((k) => k === `${REACTION}DriftChat`)).toHaveLength(1);
  });
});

describe("#2311 Apple Turnover Topple: a failed detection check", () => {
  function setup({ outcome = "failure", mods = { reflex: 4, fortitude: 9 }, conditions = [] } = {}) {
    const hz = liveHazard("topple-apple-turnover");
    const hzTok = hazardToken(hz, 5, 5);
    const pc = creature("pc1", "Valeros", { outcome, mods, conditions });
    pc.system.exploration = ["ex1"];
    pc.items = [{ id: "ex1", slug: "search" }];
    pc.perception = { rank: 1 };
    const pcTok = tokenDoc(pc, 7, 5);
    const other = creature("pc2", "Seoni", { outcome: "failure" });
    const scene = makeScene([hzTok, pcTok, tokenDoc(other, 6, 5)]);
    const detect = vi.fn(async () => ({ detected: false, dc: 20, outcome: "failure", total: 12 }));
    const deps = { isGM: () => true, isPartyActor: () => true, rollTrapDetection: detect, playTrapSound: vi.fn(), announce: vi.fn(async () => {}), whisperGM: vi.fn(async () => {}), isCombatActive: () => false };
    return { hz, hzTok, pc, pcTok, other, scene, detect, deps };
  }
  const move = (pcTok) => ({ x: pcTok.x });

  it("rolls the better save (Fortitude here) at the item's DC 19 and a failure leaves Clumsy 1", async () => {
    const { pc, pcTok, deps } = setup();
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.saves.fortitude.roll).toHaveBeenCalledOnce();
    expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
    expect(pc.saves.fortitude.roll.mock.calls[0][0].dc).toEqual({ value: 19 });
    expect(pc.increaseCondition).toHaveBeenCalledTimes(1);
    expect(pc.increaseCondition).toHaveBeenCalledWith("clumsy");
    expect(keysOf(g.created)).toContain(`${REACTION}AppleTurnoverNote`);
  });

  it("picks Reflex when its modifier is higher", async () => {
    const { pc, pcTok, deps } = setup({ mods: { reflex: 9, fortitude: 4 } });
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
    expect(pc.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("a critical failure is Clumsy 1 as well (not Clumsy 2)", async () => {
    const { pc, pcTok, deps } = setup({ outcome: "criticalFailure" });
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.increaseCondition).toHaveBeenCalledOnce();
  });

  it.each(["success", "criticalSuccess"])("a %s save leaves nothing", async (outcome) => {
    const { pc, pcTok, deps } = setup({ outcome });
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.saves.fortitude.roll).toHaveBeenCalledOnce();
    expect(pc.increaseCondition).not.toHaveBeenCalled();
  });

  it("a creature that already has Clumsy 1 or more is left alone (same-named conditions do not stack)", async () => {
    const { pc, pcTok, deps } = setup({ conditions: [{ slug: "clumsy", active: true, value: 2 }] });
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.increaseCondition).not.toHaveBeenCalled();
  });

  it("a passed detection check fires nothing", async () => {
    const { pc, pcTok, deps, detect } = setup();
    detect.mockResolvedValueOnce({ detected: true, dc: 20, outcome: "success", total: 25 });
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(pc.increaseCondition).not.toHaveBeenCalled();
  });

  it("only the creature that failed is caught, and a second move does not roll again", async () => {
    const { pc, other, pcTok, deps, detect } = setup();
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(detect).toHaveBeenCalledOnce();
    expect(pc.saves.fortitude.roll).toHaveBeenCalledOnce();
    expect(other.saves.reflex.roll).not.toHaveBeenCalled();
    expect(other.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("walking onto the cart's square is a detection check, never a walk-over trigger", async () => {
    const { hzTok, pc, pcTok, deps, detect } = setup();
    pcTok.x = hzTok.x; pcTok.y = hzTok.y;
    const trigger = vi.fn();
    await handleTrapTokenMove(pcTok, move(pcTok), { ...deps, triggerTrap: trigger });
    expect(trigger).not.toHaveBeenCalled();
    expect(detect).toHaveBeenCalledOnce();
    expect(pc.saves.fortitude.roll).toHaveBeenCalledOnce();
  });

  it("a disabled hazard fires nothing", async () => {
    const { hz, pc, pcTok, deps } = setup();
    await hz.setFlag(MODULE_ID, "trapDisabled", true);
    await handleTrapTokenMove(pcTok, move(pcTok), deps);
    expect(pc.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("a hook that throws never breaks the move", async () => {
    const { pcTok, deps } = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    setHazardReactionHooks({ kindsFor: () => ["detectionFailed"], onDetectionFailed: async () => { throw new Error("boom"); } });
    await expect(handleTrapTokenMove(pcTok, move(pcTok), deps)).resolves.toBeUndefined();
    err.mockRestore();
  });
});

describe("#2311 walk-over: only a trip wire is a walk-over trigger", () => {
  function walk(key, { strike = false } = {}) {
    const hz = liveHazard(key);
    if (strike) hz.system.actions = [{ type: "strike", ready: true, variants: [{ roll: vi.fn() }] }];
    const hzTok = hazardToken(hz, 5, 5);
    const pc = creature("pc1", "Valeros");
    const pcTok = tokenDoc(pc, 5, 5);
    makeScene([hzTok, pcTok]);
    const trigger = vi.fn(async () => "success");
    const deps = { isGM: () => true, isPartyActor: () => true, rollTrapDetection: vi.fn(async () => ({ detected: false })), announce: vi.fn(async () => {}), whisperGM: vi.fn(async () => {}), playTrapSound: vi.fn(), isCombatActive: () => true, triggerTrap: trigger };
    return { hz, hzTok, pcTok, trigger, deps };
  }

  it("the Viper Urn's trip wire still fires the Strike and adds the Viper note", async () => {
    const { pcTok, trigger, deps, hz } = walk("topple-viper-urn", { strike: true });
    await handleTrapTokenMove(pcTok, { x: pcTok.x }, deps);
    expect(trigger).toHaveBeenCalledOnce();
    expect(hz.getFlag(MODULE_ID, "trapTriggered")).toBe(true);
    expect(keysOf(g.created)).toContain(`${REACTION}ViperUrnNote`);
  });

  it.each(["topple-toppling-shelves", "steam-jet-5-6", "spew-toxins", "toss-by-the-horns", "aethusas-prison"])("%s is not set off by walking onto it", async (key) => {
    const { pcTok, trigger, deps, hz } = walk(key);
    await handleTrapTokenMove(pcTok, { x: pcTok.x }, deps);
    expect(trigger).not.toHaveBeenCalled();
    expect(hz.getFlag(MODULE_ID, "trapTriggered")).toBeUndefined();
  });

  it("an ordinary hazard with no entry is still a walk-over trigger", async () => {
    const { pcTok, trigger, deps, hz } = walk("topple-viper-urn", { strike: true });
    hz.name = "Hidden Pit"; // no entry for this name
    await handleTrapTokenMove(pcTok, { x: pcTok.x }, deps);
    expect(trigger).toHaveBeenCalledOnce();
    expect(keysOf(g.created)).not.toContain(`${REACTION}ViperUrnNote`);
  });
});

describe("#2311 classifyTrap: a reaction hazard is not offered as a walk-over trap", () => {
  it("Toppling Shelves and the Steaming Fields are not automatable now that their text parses; the Viper Urn still is", () => {
    const strikeActions = [{ type: "strike", ready: true }];
    const shelves = liveHazard("topple-toppling-shelves");
    expect(classifyTrap(shelves).basicSaveActionCount).toBe(1); // the text parses...
    expect(classifyTrap(shelves).automatable).toBe(false); // ...but it is not a walk-over trap
    expect(classifyTrap(liveHazard("steam-jet-5-6")).automatable).toBe(false);
    const urn = liveHazard("topple-viper-urn");
    urn.system.actions = strikeActions;
    expect(classifyTrap(urn).automatable).toBe(true);
  });
});

describe("#2311 Toppling Shelves Topple: an attack that does not destroy the shelf", () => {
  const SHELF_UUID = (id) => `Scene.scene1.Token.${id}`;
  function setup({ shelfHp = 30, extraShelf = false, shelfFlags = {} } = {}) {
    const shelf = liveHazard("topple-toppling-shelves", { flags: shelfFlags });
    shelf.system.attributes = { hp: { value: shelfHp, max: 30 } };
    const shelfTok = hazardToken(shelf, 5, 5, { id: "shelf1" });
    const attacker = creature("pc1", "Valeros");
    const attackerTok = tokenDoc(attacker, 3, 5); // west of the shelf: it falls east
    const inside1 = creature("pc2", "Seoni");
    const inside1Tok = tokenDoc(inside1, 6, 5);
    const inside2 = creature("pc3", "Kyra", { outcome: "criticalFailure" });
    const inside2Tok = tokenDoc(inside2, 7, 6);
    const outside = creature("pc4", "Merisiel");
    const outsideTok = tokenDoc(outside, 8, 5);
    const toks = [shelfTok, attackerTok, inside1Tok, inside2Tok, outsideTok];
    let shelf2 = null;
    let shelf2Tok = null;
    if (extraShelf) {
      shelf2 = liveHazard("topple-toppling-shelves");
      shelf2.id = "act-shelf2";
      shelf2.system.attributes = { hp: { value: 30, max: 30 } };
      shelf2Tok = hazardToken(shelf2, 7, 5, { id: "shelf2" }); // inside shelf1's crash area
      toks.push(shelf2Tok);
    }
    const scene = makeScene(toks);
    return { shelf, shelfTok, attacker, attackerTok, inside1, inside2, outside, shelf2, shelf2Tok, scene };
  }
  const attack = (attackerTok, outcome, tokenId = "shelf1") => card({ type: "attack-roll", outcome, tokenId: attackerTok.id, targetTokenUuid: SHELF_UUID(tokenId) });

  it("a miss topples it at once: basic Reflex DC 25 over the crash area only, Prone on a critical failure", async () => {
    const { attackerTok, inside1, inside2, outside, attacker } = setup();
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    expect(inside1.saves.reflex.roll).toHaveBeenCalledOnce();
    expect(inside1.saves.reflex.roll.mock.calls[0][0].dc).toEqual({ value: 25 });
    expect(inside2.saves.reflex.roll).toHaveBeenCalledOnce();
    expect(outside.saves.reflex.roll).not.toHaveBeenCalled();
    expect(attacker.saves.reflex.roll).not.toHaveBeenCalled();
    expect(g.damageRolls[0].formula).toBe("(4d8+10)[bludgeoning]");
    expect(inside2.increaseCondition).toHaveBeenCalledTimes(1); // critical failure
    expect(inside2.increaseCondition).toHaveBeenCalledWith("prone");
    expect(inside1.increaseCondition).not.toHaveBeenCalled(); // plain failure
    expect(keysOf(g.created)).not.toContain("PF2EDC.Dungeon.Trap.RiderChat"); // the terrain and the chain are handled, not whispered
    expect(keysOf(g.created)).toContain(`${REACTION}ShelvesNote`);
  });

  it("the crash area becomes difficult terrain over the 10 by 10 ft block", async () => {
    const { attackerTok, scene } = setup();
    await runtime.handleHazardAttack(attack(attackerTok, "criticalFailure"));
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledOnce();
    const [type, [data]] = scene.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Region");
    expect(data.shapes).toEqual([{ type: "rectangle", x: 600, y: 500, width: 200, height: 200, rotation: 0, hole: false }]);
    expect(data.behaviors[0].system).toEqual({ kind: "rubble", appliesToModes: ["land", "fly", "swim", "burrow", "climb"] });
  });

  it("the shelf is spent after it topples and does not fire twice", async () => {
    const { attackerTok, shelf, shelfTok, inside1 } = setup();
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    expect(shelf.getFlag(MODULE_ID, "trapTriggered")).toBe(true);
    expect(shelfTok.getFlag(MODULE_ID, "trapSpent")).toBe(true);
    expect(inside1.saves.reflex.roll).toHaveBeenCalledOnce();
  });

  it("a hit waits for its damage: HP still above 0 after the damage fires it", async () => {
    const { attackerTok, shelf, inside1 } = setup();
    await runtime.handleHazardAttack(attack(attackerTok, "success"));
    expect(inside1.saves.reflex.roll).not.toHaveBeenCalled(); // not yet: the damage has not landed
    shelf.system.attributes.hp.value = 12;
    await runtime.handleHazardHpChange(shelf, { system: { attributes: { hp: { value: 12 } } } });
    expect(inside1.saves.reflex.roll).toHaveBeenCalledOnce();
  });

  it("a hit that destroys the shelf (HP to 0) does not fire it, and clears the wait", async () => {
    const { attackerTok, shelf, inside1 } = setup();
    await runtime.handleHazardAttack(attack(attackerTok, "criticalSuccess"));
    shelf.system.attributes.hp.value = 0;
    await runtime.handleHazardHpChange(shelf, { system: { attributes: { hp: { value: 0 } } } });
    shelf.system.attributes.hp.value = 5;
    await runtime.handleHazardHpChange(shelf, { system: { attributes: { hp: { value: 5 } } } });
    expect(inside1.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("an HP change with no attack waiting, a heal, or no HP change at all fires nothing", async () => {
    const { shelf, attackerTok, inside1 } = setup();
    await runtime.handleHazardHpChange(shelf, { system: { attributes: { hp: { value: 10 } } } });
    await runtime.handleHazardAttack(attack(attackerTok, "success"));
    await runtime.handleHazardHpChange(shelf, { system: { attributes: { hp: { value: 30 } } } }); // not lower than before
    await runtime.handleHazardHpChange(shelf, { name: "renamed" });
    expect(inside1.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("an attack on another token, a non-attack card or a disabled shelf fires nothing", async () => {
    const { attackerTok, inside1 } = setup({ shelfFlags: { trapDisabled: true } });
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    await runtime.handleHazardAttack(attack(attackerTok, "failure", "tok-pc2"));
    await runtime.handleHazardAttack(card({ type: "skill-check", outcome: "failure", tokenId: attackerTok.id, targetTokenUuid: SHELF_UUID("shelf1") }));
    expect(inside1.saves.reflex.roll).not.toHaveBeenCalled();
  });

  it("chains once into a shelf the crash lands on, and its own crash falls away from the first shelf", async () => {
    const { attackerTok, shelf2, scene } = setup({ extraShelf: true });
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    expect(shelf2.getFlag(MODULE_ID, "trapTriggered")).toBe(true);
    // Two crashes -> two terrain regions; the second block starts at the second shelf's far (east) edge.
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(2);
    const second = scene.createEmbeddedDocuments.mock.calls[1][1][0].shapes[0];
    expect(second.x).toBe(800);
  });

  it("two shelves crashing onto each other topple each once (the visited set stops a loop)", async () => {
    const { attackerTok, shelf, shelf2, scene } = setup({ extraShelf: true });
    // Put shelf2 so that its crash (away from shelf1, to the east... then back) never revisits shelf1.
    const guard = scene.createEmbeddedDocuments;
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    expect(guard).toHaveBeenCalledTimes(2);
    expect(shelf.getFlag(MODULE_ID, "trapTriggered")).toBe(true);
    expect(shelf2.getFlag(MODULE_ID, "trapTriggered")).toBe(true);
  });

  it("a disabled or already-toppled neighbour does not chain", async () => {
    const { attackerTok, shelf2, scene } = setup({ extraShelf: true });
    await shelf2.setFlag(MODULE_ID, "trapDisabled", true);
    await runtime.handleHazardAttack(attack(attackerTok, "failure"));
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledOnce();
  });

  it("never throws into the chat pipeline", async () => {
    const { attackerTok } = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runtime.handleHazardAttack(attack(attackerTok, "failure"), { triggerTrap: async () => { throw new Error("boom"); } })).resolves.toBeUndefined();
    err.mockRestore();
  });
});

describe("#2311 the rectangle zone", () => {
  it("buildZoneRegionData draws a rectangle when given one, and keeps the terrain behavior", () => {
    const data = buildZoneRegionData({ name: "Crash", shape: "burst", distanceFeet: 5, center: { x: 0, y: 0 }, rect: { x: 600, y: 500, width: 200, height: 200 }, terrain: { kind: "rubble", appliesToModes: ["land"] }, itemKey: "k" });
    expect(data.shapes).toEqual([{ type: "rectangle", x: 600, y: 500, width: 200, height: 200, rotation: 0, hole: false }]);
    expect(data.behaviors).toHaveLength(1);
  });
  it("without a rect it still draws the circle", () => {
    const data = buildZoneRegionData({ name: "Burst", shape: "burst", distanceFeet: 10, center: { x: 5, y: 5 }, terrain: { kind: "rubble" }, itemKey: "k" });
    expect(data.shapes[0].type).toBe("circle");
  });
});

describe("#2311 wiring and lang keys", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const moduleSrc = read("scripts/module.mjs");
  const lang = JSON.parse(read("lang/en.json"));

  it("module.mjs loads the table, installs the hooks and registers the handlers once each", () => {
    expect(moduleSrc).toMatch(/loadHazardReactionTable\(\)/);
    expect(moduleSrc).toMatch(/installHazardReactions\(\)/);
    expect(moduleSrc.match(/Hooks\.on\("createChatMessage", handleHazardSkillCheck\)/g)).toHaveLength(1);
    expect(moduleSrc.match(/Hooks\.on\("createChatMessage", handleHazardAttack\)/g)).toHaveLength(1);
    expect(moduleSrc.match(/handleHazardHpChange\(actor, changes\)/g)).toHaveLength(1);
  });

  it("every lang key the table and the runtime post exists", () => {
    const keys = new Set(TABLE.flatMap((e) => e.notes));
    for (const k of ["Fired", "DriftChat", "TerrainFailedChat", "InitiativeNote"]) keys.add(`${REACTION}${k}`);
    for (const k of keys) expect(lang[k], k).toEqual(expect.any(String));
  });
});

// #3186: pf2e's speaker.token names only a linked token. An unlinked creature's roll (and a base-actor script roll) carries
// speaker.actor and no speaker.token; tokens of one base actor share its id. Live shape: speaker ids are strings, scene.tokens is
// a Map-like collection, token.actor.id is the base actor id.
describe("#3186 hazard reactions find an unlinked creature's token", () => {
  const AMBIGUOUS = `${REACTION}AmbiguousSpeakerChat`;

  describe("Steam Jet (skill check)", () => {
    function setup({ second = null } = {}) {
      const hz = liveHazard("steam-jet-5-6");
      const hzTok = hazardToken(hz, 5, 5);
      const pc = creature("pc1", "Goblin");
      const inTok = tokenDoc(pc, 5, 5, { id: "gob-in" });
      const toks = [hzTok, inTok];
      let other = null;
      if (second) {
        other = tokenDoc(pc, ...second, { id: "gob-2" });
        toks.push(other);
      }
      const scene = makeScene(toks);
      return { hz, pc, inTok, other, scene };
    }
    const unlinked = (extra = {}) => card({ tokenId: undefined, actorId: "pc1", ...extra });

    it("an unlinked actor's failed check (speaker.actor only, one scene token) in the footprint fires once", async () => {
      const { pc } = setup();
      await runtime.handleHazardSkillCheck(unlinked());
      expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
    });

    it("two unlinked tokens of one actor, only one in the footprint: fires once, for that token, and never whispers", async () => {
      const { pc } = setup({ second: [20, 5] });
      await runtime.handleHazardSkillCheck(unlinked());
      expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
      expect(keysOf(g.created)).not.toContain(AMBIGUOUS);
      expect(g.created.some((m) => String(m.content).includes("gob-2"))).toBe(false);
    });

    it("two unlinked tokens both in the footprint: nothing fires, one whisper, and no latch (a later unambiguous check fires)", async () => {
      const { pc, other, hz } = setup({ second: [5, 5] });
      await runtime.handleHazardSkillCheck(unlinked());
      expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
      const w = whispers(g.created).filter((x) => x.key === AMBIGUOUS);
      expect(w).toHaveLength(1);
      expect(w[0].data).toMatchObject({ trap: hz.name, name: "Goblin" });
      expect(hz.getFlag(MODULE_ID, "hazardReactionLatch")).toBeUndefined();
      other.x = 2000; // one steps out: the check is now unambiguous
      await runtime.handleHazardSkillCheck(unlinked());
      expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
    });

    it("two matching tokens, none in a footprint: silent", async () => {
      const { pc, inTok, other } = setup({ second: [20, 5] });
      inTok.x = 2000;
      await runtime.handleHazardSkillCheck(unlinked());
      expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
      expect(keysOf(g.created)).toEqual([]);
      expect(other).toBeTruthy();
    });

    it("a stale speaker.token fires nothing and whispers nothing, even though the actor matches a token", async () => {
      const { pc } = setup();
      await runtime.handleHazardSkillCheck(card({ tokenId: "deleted-token", actorId: "pc1" }));
      expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
      expect(g.created).toEqual([]);
    });

    it("a linked token (speaker.token set) is unchanged", async () => {
      const { pc } = setup();
      await runtime.handleHazardSkillCheck(card({ tokenId: "gob-in", actorId: "pc1" }));
      expect(pc.saves.reflex.roll).toHaveBeenCalledOnce();
    });

    it("a hazard actor's own roll never fires, found by actor id", async () => {
      const { hz, pc } = setup();
      await runtime.handleHazardSkillCheck(card({ tokenId: undefined, actorId: hz.id }));
      expect(pc.saves.reflex.roll).not.toHaveBeenCalled();
      expect(g.created).toEqual([]);
    });
  });

  describe("Toppling Shelves (attack)", () => {
    const TARGET = "Scene.scene1.Token.shelf1";
    function setup({ second = false } = {}) {
      const shelf = liveHazard("topple-toppling-shelves");
      shelf.system.attributes = { hp: { value: 30, max: 30 } };
      const shelfTok = hazardToken(shelf, 5, 5, { id: "shelf1" });
      const attacker = creature("pc1", "Goblin");
      const aTok = tokenDoc(attacker, 3, 5, { id: "gob-1" });
      const inside = creature("pc2", "Seoni");
      const insideTok = tokenDoc(inside, 6, 5);
      const toks = [shelfTok, aTok, insideTok];
      if (second) toks.push(tokenDoc(attacker, 3, 6, { id: "gob-2" }));
      makeScene(toks);
      return { shelf, inside };
    }
    const attack = (outcome) => card({ type: "attack-roll", outcome, tokenId: undefined, actorId: "pc1", targetTokenUuid: TARGET });

    it("an unlinked attacker's miss topples the shelf", async () => {
      const { inside } = setup();
      await runtime.handleHazardAttack(attack("failure"));
      expect(inside.saves.reflex.roll).toHaveBeenCalledOnce();
    });

    it("an unlinked attacker's hit sets the pending-hit flag with that token's id", async () => {
      const { shelf } = setup();
      await runtime.handleHazardAttack(attack("success"));
      expect(shelf.getFlag(MODULE_ID, "hazardPendingHit")).toMatchObject({ attackerTokenId: "gob-1", tokenId: "shelf1" });
    });

    it("two matching attacker tokens: no topple, no flag, one whisper", async () => {
      const { shelf, inside } = setup({ second: true });
      await runtime.handleHazardAttack(attack("failure"));
      await runtime.handleHazardAttack(attack("success"));
      expect(inside.saves.reflex.roll).not.toHaveBeenCalled();
      expect(shelf.getFlag(MODULE_ID, "hazardPendingHit")).toBeUndefined();
      expect(keysOf(g.created).filter((k) => k === AMBIGUOUS).length).toBeGreaterThanOrEqual(1);
      expect(whispers(g.created).find((x) => x.key === AMBIGUOUS).data).toMatchObject({ trap: shelf.name, name: "Goblin" });
    });

    it("a miss by two matching tokens whispers exactly once", async () => {
      setup({ second: true });
      await runtime.handleHazardAttack(attack("failure"));
      expect(keysOf(g.created).filter((k) => k === AMBIGUOUS)).toHaveLength(1);
    });

    it("a stale speaker.token fires nothing and whispers nothing", async () => {
      const { inside } = setup();
      await runtime.handleHazardAttack(card({ type: "attack-roll", outcome: "failure", tokenId: "deleted", actorId: "pc1", targetTokenUuid: TARGET }));
      expect(inside.saves.reflex.roll).not.toHaveBeenCalled();
      expect(g.created).toEqual([]);
    });
  });
});
