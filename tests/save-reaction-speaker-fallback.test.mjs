import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { findCombatantForSpeaker } from "../scripts/save-speaker-combatant.mjs";
import { handleSaveRollForReactions } from "../scripts/dungeon-combat.mjs";

// #3135 (refs #1031): a system-rolled magical save whose chat message carries no `speaker.token` (pf2e resolves the
// roller's token with `actor.getActiveTokens(true, true)`, linked tokens only, so a token of an unlinked actor has none;
// the message then has only `speaker.actor`) must still reach the GM-confirm card. Entry point = the real handler that
// module.mjs registers on `createChatMessage`.
const MID = "pf2e-dungeon-crawl";
const samples = JSON.parse(readFileSync(new URL("./fixtures/character-reaction-samples.json", import.meta.url), "utf8"));

class Coll extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return Array.from(this.values()); }
}
const leshy = () => ({ name: samples.leshySuperstition.name, type: samples.leshySuperstition.type, system: samples.leshySuperstition.system, id: "l1", slug: "leshy-superstition", updates: [], update: async () => {} });

let settings, ChatCalls, n = 0;
function installStubs() {
  ChatCalls = [];
  settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "", dungeonRuns: {} }; // human GM present
  globalThis.foundry = { utils: { randomID: () => `rid${++n}` } };
  globalThis.ChatMessage = { create: async (d) => (ChatCalls.push(d), { id: `chat${ChatCalls.length}`, ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
  };
}
const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });
function combatant(id, tokenId, actorId, withLeshy = true) {
  const flags = { agentControlled: true };
  const actor = { id: actorId, type: "character", items: new Coll(withLeshy ? [leshy()] : []), itemTypes: { effect: [] }, system: { attributes: { hp: { value: 30 } } } };
  return { id, name: "zz Leshy", tokenId, actorId, isDefeated: false, token: { id: tokenId, x: 0, y: 0, width: 1, height: 1, disposition: 1 }, getFlag: (_m, k) => flags[k], actor };
}
function makeCombat(cs, asCollection) {
  const flags = { dungeonSlot: 1 };
  const list = asCollection ? new Coll(cs) : Object.assign([...cs], { get: (id) => cs.find((c) => c.id === id) });
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true, combatants: list, combatant: null, scene: { id: "scene1", grid: { size: 100, distance: 5 }, tokens: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  for (const c of cs) c.combat = combat;
  game.combats.contents.push(combat);
  return combat;
}
/** pf2e 8.7.2 saving-throw message: context.options a sorted Array, domains from the save statistic, dc a trimmed object. */
function saveMessage({ speaker, options = ["arcane", "check:statistic:fortitude", "check:type:saving-throw", "magical", "self:type:character"], asSet = false }) {
  const m = {
    id: `sysmsg${++n}`, speaker,
    flags: { pf2e: { context: { type: "saving-throw", outcome: "failure", unadjustedOutcome: "failure", dc: { label: "Spell DC", scope: "check", slug: null, value: 20, visible: true }, domains: ["all", "saving-throw", "fortitude", "con-based"], options: asSet ? new Set(options) : options, actor: "actor-pc", token: null } } },
    rolls: [{ total: 19, ...d20(12) }], updates: [], update: async (u) => m.updates.push(u),
  };
  game.messages.contents.push(m);
  return m;
}
const card = () => ChatCalls.find((c) => c.flags?.[MID]?.reactionConfirm);
beforeEach(installStubs);

describe.each([["Array combatants", false], ["Collection combatants", true]])("handleSaveRollForReactions, %s", (_n, asCollection) => {
  it("control: speaker.token present -> the confirm card posts", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc")], asCollection);
    await handleSaveRollForReactions(saveMessage({ speaker: { scene: "scene1", actor: "actor-pc", token: "tok1", alias: "zz Leshy" } }));
    expect(card()).toBeTruthy();
  });
  it("speaker.token null, speaker.actor names the combatant's actor -> the confirm card posts", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc")], asCollection);
    await handleSaveRollForReactions(saveMessage({ speaker: { scene: "scene1", actor: "actor-pc", token: null, alias: "zz Leshy" } }));
    expect(card()).toBeTruthy();
  });
  it("speaker with the actor only and context.options a Set -> the confirm card posts", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc")], asCollection);
    await handleSaveRollForReactions(saveMessage({ speaker: { actor: "actor-pc" }, asSet: true }));
    expect(card()).toBeTruthy();
  });
  it("a non-magical save with no token on the speaker posts nothing", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc")], asCollection);
    await handleSaveRollForReactions(saveMessage({ speaker: { actor: "actor-pc" }, options: ["check:statistic:fortitude", "check:type:saving-throw"] }));
    expect(card()).toBeUndefined();
  });
  it("two combatants share the actor (two tokens of one actor), no token on the speaker: nothing is guessed", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc"), combatant("c2", "tok2", "actor-pc")], asCollection);
    await handleSaveRollForReactions(saveMessage({ speaker: { actor: "actor-pc" } }));
    expect(card()).toBeUndefined();
  });
  it("an empty speaker or a null actor posts nothing and does not throw", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc")], asCollection);
    await expect(handleSaveRollForReactions(saveMessage({ speaker: {} }))).resolves.toBeUndefined();
    await expect(handleSaveRollForReactions(saveMessage({ speaker: { actor: null, token: null } }))).resolves.toBeUndefined();
    expect(card()).toBeUndefined();
  });
  it("a combatant with a null actor is never matched by a speaker with no actor", async () => {
    const ghost = combatant("c1", "tok1", "actor-pc");
    ghost.actor = null;
    ghost.actorId = null;
    makeCombat([ghost], asCollection);
    await expect(handleSaveRollForReactions(saveMessage({ speaker: {} }))).resolves.toBeUndefined();
    expect(card()).toBeUndefined();
  });
  it("a speaker token that matches no combatant does not fall back to the actor of another token", async () => {
    makeCombat([combatant("c1", "tok1", "actor-pc")], asCollection);
    await handleSaveRollForReactions(saveMessage({ speaker: { actor: "actor-pc", token: "someone-else" } }));
    expect(card()).toBeUndefined();
  });
});

describe("findCombatantForSpeaker", () => {
  it("never matches a combatant with no actor to a speaker with no actor", () => {
    const ghost = { id: "c1", tokenId: "t", actor: null };
    expect(findCombatantForSpeaker({}, [{ combatants: [ghost] }])).toBeNull();
    expect(findCombatantForSpeaker(null, [{ combatants: [ghost] }])).toBeNull();
  });
  it("finds the single combatant of the speaker's actor", () => {
    const c = { id: "c1", actor: { id: "a" } };
    expect(findCombatantForSpeaker({ actor: "a" }, [{ combatants: [c] }])?.combatant).toBe(c);
  });
});
