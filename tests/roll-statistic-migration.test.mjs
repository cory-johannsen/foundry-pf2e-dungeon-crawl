/**
 * #2863 Task 6: the save, skill and perception rolls the module makes for a PLAYER-owned actor go through rollStatisticForActor. Each entry point
 * is driven for real: with an owner who is online and opted in, one `statisticRollRequest` goes out for that owner and the relayed result is what
 * the site uses; an AI actor sends nothing and rolls as before. Sites that cannot be driven cheaply are pinned at source level below, with the
 * named exclusions that stay digital by design: attacks and damage (strike and spell `variant.roll`, `.damage()`), the secret trap-detection check
 * (`createMessage:false`), NPC and AI actors, and module-internal rolls.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rollSkillAgainstDc, stealthDefaults } from "../scripts/combat-primitives.mjs";
import { rollSkillTotal } from "../scripts/combat-leaves.mjs";
import { rollPuzzleStageAttempt } from "../scripts/puzzle.mjs";
import { rollSkillChallengeAttempt } from "../scripts/skill-challenge.mjs";
import { resolveAthleticsRider } from "../scripts/dungeon-strike-riders.mjs";
import { setPhysicalDiceState, resetPhysicalDiceForTests } from "../scripts/roll-for-actor.mjs";
import { handleStatisticReply } from "../scripts/roll-statistic-for-actor.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const GM = { id: "u-gm", name: "GM", active: true, isGM: true };
const localRoll = () => ({ total: 9, degreeOfSuccess: 1, dice: [{ faces: 20, total: 4, results: [{ result: 4, active: true }] }] });
const stat = () => ({ roll: vi.fn(async () => localRoll()) });
const mk = (ownership, over = {}) => ({
  name: "Seraph", id: "seraph", uuid: "Actor.seraph", ownership,
  skills: { athletics: stat(), stealth: stat(), acrobatics: stat() }, saves: { reflex: stat() }, perception: stat(),
  ...over,
});
const playerActor = (over) => mk({ [PLAYER.id]: 3, [GM.id]: 3 }, over);
const aiActor = () => mk({ [GM.id]: 3 });

let emitted;
const answer = (id, over = {}) => handleStatisticReply({ type: "statisticRollResponse", id, userId: PLAYER.id, result: { total: 21, degreeOfSuccess: 2, natural: 14, messageId: "card1", ...over } });
const sentRequest = async () => { await vi.waitFor(() => expect(emitted.filter((m) => m.type === "statisticRollRequest")).toHaveLength(1)); return emitted.find((m) => m.type === "statisticRollRequest"); };

beforeEach(() => {
  installGlobals();
  resetPhysicalDiceForTests();
  emitted = [];
  Object.assign(globalThis.game, {
    users: [GM, PLAYER], userId: GM.id, user: { ...globalThis.game.user, id: GM.id, isGM: true },
    socket: { emit: (_c, m) => emitted.push(m), on: vi.fn() },
    settings: { get: (_scope, key) => (key === "agentUserId" ? "" : 60) },
    messages: { contents: [], get: (id) => (id === "card1" ? { flags: { pf2e: { context: { outcome: "success" } } } } : undefined) },
  });
  globalThis.foundry.utils.randomID = () => "rid1";
  globalThis.ChatMessage.create = vi.fn(async () => {});
  setPhysicalDiceState(PLAYER.id, true);
});
afterEach(() => resetPhysicalDiceForTests());

describe("rollSkillAgainstDc", () => {
  it("a player's actor: one request for the owner, and the relayed degree and total are the result", async () => {
    const actor = playerActor();
    const done = rollSkillAgainstDc(actor, "athletics", 20);
    const req = await sentRequest();
    expect(req).toMatchObject({ userId: PLAYER.id, actorUuid: "Actor.seraph", statistic: "skill:athletics", dc: 20 });
    answer(req.id);
    expect(await done).toEqual({ degree: "success", total: 21 });
    expect(actor.skills.athletics.roll).not.toHaveBeenCalled();
  });
  it("modifiers travel as their plain objects", async () => {
    const done = rollSkillAgainstDc(playerActor(), "athletics", 20, { modifiers: [{ toObject: () => ({ slug: "map", modifier: -5 }) }] });
    const req = await sentRequest();
    expect(req.modifiers).toEqual([{ slug: "map", modifier: -5 }]);
    answer(req.id);
    await done;
  });
  it("an AI actor sends nothing and rolls locally with the same arguments", async () => {
    const actor = aiActor();
    expect(await rollSkillAgainstDc(actor, "athletics", 20)).toEqual({ degree: "failure", total: 9 });
    expect(actor.skills.athletics.roll).toHaveBeenCalledWith({ dc: { value: 20 }, createMessage: true });
    expect(emitted).toEqual([]);
  });
});

describe("stealth and perception defaults", () => {
  it("a player's Stealth roll is relayed as skill:stealth", async () => {
    const done = stealthDefaults.rollStealth(playerActor());
    const req = await sentRequest();
    expect(req.statistic).toBe("skill:stealth");
    answer(req.id);
    expect((await done).total).toBe(21);
  });
  it("a player's Perception roll is relayed and its degree read from the relayed roll, not the newest message", async () => {
    const done = stealthDefaults.rollPerception(playerActor(), 18);
    const req = await sentRequest();
    expect(req).toMatchObject({ statistic: "perception", dc: 18 });
    answer(req.id, { degreeOfSuccess: 3 });
    expect(await done).toBe("criticalSuccess");
  });
  it("an AI actor's rolls stay local", async () => {
    const actor = aiActor();
    await stealthDefaults.rollStealth(actor);
    await stealthDefaults.rollPerception(actor, 18);
    expect(emitted).toEqual([]);
    expect(actor.skills.stealth.roll).toHaveBeenCalledTimes(1);
    expect(actor.perception.roll).toHaveBeenCalledTimes(1);
  });
});

describe("rollSkillTotal reads the relayed natural d20 from the relayed dice", () => {
  it("total and natural come from the player's roll", async () => {
    const done = rollSkillTotal(playerActor(), "athletics");
    const req = await sentRequest();
    expect(req.statistic).toBe("skill:athletics");
    answer(req.id, { natural: 14 });
    expect(await done).toEqual({ total: 21, natural: 14 });
  });
});

describe("puzzle, skill challenge and the Athletics rider read the card by its id", () => {
  it("rollPuzzleStageAttempt: a perception stage is relayed as perception; the outcome is the player's own card's", async () => {
    globalThis.game.messages.contents = [{ flags: { pf2e: { context: { outcome: "criticalFailure" } } } }]; // someone else's newer message must not be read
    const done = rollPuzzleStageAttempt(playerActor(), "perception", 15);
    const req = await sentRequest();
    expect(req.statistic).toBe("perception");
    answer(req.id);
    expect(await done).toEqual({ outcome: "success", dc: 15, skill: "perception" });
  });
  it("rollSkillChallengeAttempt: skill:<slug>", async () => {
    globalThis.game.messages.contents = [{ flags: { pf2e: { context: { outcome: "criticalFailure" } } } }];
    const done = rollSkillChallengeAttempt(playerActor(), "athletics", 15);
    const req = await sentRequest();
    expect(req.statistic).toBe("skill:athletics");
    answer(req.id);
    expect((await done).outcome).toBe("success");
  });
  it("an AI actor's puzzle roll still reads the newest message", async () => {
    globalThis.game.messages.contents = [{ flags: { pf2e: { context: { outcome: "failure" } } } }];
    expect((await rollSkillChallengeAttempt(aiActor(), "athletics", 15)).outcome).toBe("failure");
    expect(emitted).toEqual([]);
  });
  it("resolveAthleticsRider with no matching rider rolls and sends nothing (the relayed path is pinned at source level)", async () => {
    globalThis.game.messages.contents = [];
    const onSuccess = vi.fn(async () => "grabbed");
    const combatant = { name: "Seraph", actor: playerActor({ items: [] }) };
    // no rider on the strike: nothing is rolled, nothing is sent
    expect(await resolveAthleticsRider(combatant, { actor: { saves: { fortitude: { dc: { value: 15 } } } } }, { slug: "x" }, "success", { slugs: new Set(["grab"]), saveKey: "fortitude", onSuccess, label: "Grab" })).toBeNull();
    expect(emitted).toEqual([]);
  });
});

describe("source pins for the sites that are not driven above", () => {
  const read = (f) => readFileSync(join(import.meta.dirname, "..", "scripts", f), "utf8");
  const PIN = {
    "combat-primitives.mjs": [/rollStatisticForActor\(actor, "skill:stealth"/, /rollStatisticForActor\(actor, "perception"/, /rollStatisticForActor\(actor, `skill:\$\{skillSlug\}`/],
    "combat-base-reactions.mjs": [/rollStatisticForActor\(saver\.actor, `save:\$\{saveSlug\}`/, /rollStatisticForActor\(target\.actor, `save:\$\{saveSlug\}`, rollArgs\)[\s\S]*rollStatisticForActor\(target\.actor, `save:\$\{saveSlug\}`, rollArgs\)/, /statisticSlug = `skill:\$\{alt\.skill\}`/, /rollStatisticForActor\(target\.actor, statisticSlug,/, /outcomeOfRoll\(roll\)/, /relayWaitMs\(target\.actor\)/],
    "combat-ability-reactions.mjs": [/rollStatisticForActor\(ally\.actor, `skill:\$\{best\.slug\}`/, /outcomeOfRoll\(escapeRoll\)/],
    "combat-leaves.mjs": [/rollStatisticForActor\(actor, "skill:acrobatics"/, /rollStatisticForActor\(actor, `skill:\$\{skillSlug\}`/],
    "combat-leaves-4.mjs": [/rollStatisticForActor\(actor, "perception"/],
    "combat-spell-executors.mjs": [/rollStatisticForActor\(target\.actor, `save:\$\{params\.save\}`/],
    "dungeon-strike-riders.mjs": [/rollStatisticForActor\(combatant\.actor, "skill:athletics"/, /outcomeOfRoll\(athleticsRoll\)/],
    "giant-ant-army.mjs": [/rollStatisticForActor\(actor, "skill:athletics"/],
    "hazard-reaction-runtime.mjs": [/rollStatisticForActor\(actor, `save:\$\{save\}`/, /rollStatisticForActor\(actor, `save:\$\{spec\.save\}`[^\n]*damaging-effect/, /rollStatisticForActor\(actor, `save:\$\{spec\.save\}`[^\n]*preludeRollOptions/],
    "puzzle.mjs": [/rollStatisticForActor\(actor, skill === "perception"/, /outcomeOfRoll\(roll\)/],
    "sacred-defense.mjs": [/rollStatisticForActor\(actor, "skill:religion"/],
    "skill-challenge.mjs": [/rollStatisticForActor\(actor, `skill:\$\{skill\}`/, /outcomeOfRoll\(roll\)/],
    "trap-combat.mjs": [/rollStatisticForActor\(actor, `skill:\$\{check\.skill\}`/, /rollStatisticForActor\(actor, `save:\$\{parsed\.save\}`/, /outcomeOfRoll\(disableRoll\)/],
  };
  it.each(Object.entries(PIN))("%s calls the helper at every migrated site", (file, pins) => {
    const text = read(file);
    for (const re of pins) expect(re.test(text), `${file}: ${re}`).toBe(true);
  });
  const GONE = {
    "combat-primitives.mjs": [/actor\.skills\.stealth\.roll\(/, /actor\.perception\.roll\(\{ dc/, /statistic\.roll\(\{ dc: \{ value: dc \}, createMessage, /],
    "combat-base-reactions.mjs": [/saveStat\.roll\(rollArgs\)/, /statistic\.roll\(\{\s*dc: \{ value: descriptor\.dc/, /statistic\.roll\(\{ dc: \{ value: dc \}, createMessage: true, skipDialog: true, \.\.\.rollArgs/],
    "combat-ability-reactions.mjs": [/best\.stat\.roll\(/],
    "combat-leaves.mjs": [/actor\.skills\?\.acrobatics\?\.roll\(/, /statistic\.roll\(\{ createMessage: true \}\)/],
    "combat-leaves-4.mjs": [/actor\.perception\.roll\(\{ dc/],
    "combat-spell-executors.mjs": [/saveStat\.roll\(/],
    "dungeon-strike-riders.mjs": [/athletics\.roll\(/],
    "giant-ant-army.mjs": [/actor\.skills\.athletics\.roll\(/],
    "hazard-reaction-runtime.mjs": [/\bstat\.roll\(/],
    "puzzle.mjs": [/stat\.roll\(/],
    "sacred-defense.mjs": [/religion\.roll\(/],
    "skill-challenge.mjs": [/skillStat\.roll\(/],
    "trap-combat.mjs": [/skillStat\.roll\(/, /saveStat\.roll\(\{/],
  };
  it.each(Object.entries(GONE))("%s has no direct statistic roll left at a migrated site", (file, bad) => {
    const text = read(file);
    for (const re of bad) expect(re.test(text), `${file}: ${re}`).toBe(false);
  });
  it("the named digital exclusions are still digital: the secret trap detection (createMessage:false) and every strike or spell attack", () => {
    expect(read("trap-combat.mjs")).toMatch(/seeker\.perception\.roll\(\{\s*dc: \{ value: dc \},\s*createMessage: false/);
    expect(read("combat-strike-executors.mjs")).not.toContain("rollStatisticForActor");
  });
});
