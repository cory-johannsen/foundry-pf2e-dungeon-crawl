import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { rollSaveWithReactions, getReactionUsed } from "../scripts/dungeon-combat.mjs";
import { isMagicalSave, saveBonusOutcome, saveBonusPolicy } from "../scripts/character-reaction-feats.mjs";

// #1031: the saveBonus shape (Leshy Superstition) at #960's save seam.
const samples = JSON.parse(readFileSync(new URL("./fixtures/character-reaction-samples.json", import.meta.url), "utf8"));

describe("saveBonusPolicy", () => {
  const p = { bonus: 1 };
  it("is true only when the bonus changes the degree favorably", () => {
    expect(saveBonusPolicy({ total: 14, dc: 15 }, p)).toBe(true);
    expect(saveBonusPolicy({ total: 13, dc: 15 }, p)).toBe(false);
    expect(saveBonusPolicy({ total: 16, dc: 15 }, p)).toBe(false);
    expect(saveBonusPolicy({ total: 24, dc: 15 }, p)).toBe(true);
    expect(saveBonusPolicy({ total: 14, dc: 15 }, { bonus: 0 })).toBe(false);
  });
  it("accepts the option ctx's event", () => {
    // reactions policies receive { item, event, ... }; the registered def reads event
    expect(saveBonusPolicy({ total: 14, dc: 15, natural: 19 }, p)).toBe(true);
  });
});

describe("isMagicalSave / saveBonusOutcome", () => {
  it("recognizes spell saves by the spell, or magical/tradition traits", () => {
    expect(isMagicalSave({ spell: { name: "Fireball" } })).toBe(true);
    expect(isMagicalSave({ traits: ["arcane", "fire"] })).toBe(true);
    expect(isMagicalSave({ traits: ["magical"] })).toBe(true);
    expect(isMagicalSave({ traits: ["poison"] })).toBe(false);
    expect(isMagicalSave({})).toBe(false);
  });
  it("re-evaluates the total with the bonus and never lowers the outcome", () => {
    expect(saveBonusOutcome({ outcome: "failure", total: 14, dc: 15, natural: 8 }, { bonus: 1 })).toMatchObject({ outcome: "success", total: 15 });
    expect(saveBonusOutcome({ outcome: "failure", total: 13, dc: 15, natural: 8 }, { bonus: 1 })).toBeNull();
    expect(saveBonusOutcome({ outcome: "success", total: 20, dc: 15, natural: 8 }, { bonus: 1 })).toBeNull();
  });
});

let combatCounter = 0;
let ChatCalls;
function installStubs() {
  ChatCalls = [];
  globalThis.foundry = { utils: { randomID: () => "rid" } };
  globalThis.ChatMessage = {
    create: async (d) => (ChatCalls.push(d), { id: `c${ChatCalls.length}`, ...d }),
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "", dungeonRuns: { scene1: { hostUserId: "p1" } } })[key] },
  };
}
const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });
function saveStat(next) {
  return {
    roll: async () => {
      game.messages.contents.push({ id: "save0", flags: { pf2e: { context: { type: "saving-throw", outcome: next.outcome } } }, rolls: [{ total: next.total, ...d20(next.natural) }] });
      return { total: next.total, ...d20(next.natural) };
    },
  };
}
function creature({ id, items = [], type = "character", agentControlled = true, saves = {} }) {
  const flags = { agentControlled };
  const actor = { id: `${id}-actor`, type, items, saves, itemTypes: { effect: [] }, system: { attributes: { hp: { value: 30 } } } };
  return { id, name: id, tokenId: `${id}-t`, isDefeated: false, token: { id: `${id}-t`, x: 0, y: 0, width: 1, height: 1, disposition: 1 }, getFlag: (_m, k) => flags[k], actor };
}
function makeCombat(cs) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatCounter}`, round: 1, turn: 0, started: true,
    combatants: Object.assign([...cs], { get: (id) => cs.find((c) => c.id === id) }),
    combatant: null, scene: { id: "scene1", grid: { size: 100, distance: 5 }, tokens: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  for (const c of cs) c.combat = combat;
  game.combats.contents.push(combat);
  return combat;
}
const leshy = (id = "l1") => ({ ...samples.leshySuperstition, id, updates: [], update: async () => {} });

beforeEach(installStubs);
afterEach(() => vi.restoreAllMocks());

describe("rollSaveWithReactions with a derived saveBonus reaction", () => {
  it("turns a failure by 1 into a success, spends the reaction once and reports it", async () => {
    const pc = creature({ id: "pc", items: [leshy()], saves: { will: saveStat({ outcome: "failure", total: 14, natural: 8 }) } });
    const combat = makeCombat([pc]);
    const outcome = await rollSaveWithReactions(combat, pc, pc, "will", 15, { traits: ["arcane"] });
    expect(outcome).toBe("success");
    expect(getReactionUsed(combat, pc.id, combat.round)).toBeTruthy();
    expect(ChatCalls).toHaveLength(1);
    expect(ChatCalls[0].content).toContain("Leshy Superstition");
  });

  it("does not spend the reaction on a save the +1 cannot change", async () => {
    const pc = creature({ id: "pc", items: [leshy()], saves: { will: saveStat({ outcome: "failure", total: 10, natural: 3 }) } });
    const combat = makeCombat([pc]);
    expect(await rollSaveWithReactions(combat, pc, pc, "will", 15, { traits: ["arcane"] })).toBe("failure");
    expect(getReactionUsed(combat, pc.id, combat.round)).toBeFalsy();
  });

  it("does nothing when the reaction is already used this round", async () => {
    const pc = creature({ id: "pc", items: [leshy()], saves: { will: saveStat({ outcome: "failure", total: 14, natural: 8 }) } });
    const combat = makeCombat([pc]);
    const { markReactionUsed } = await import("../scripts/dungeon-combat.mjs");
    await markReactionUsed(combat, pc.id, combat.round);
    expect(await rollSaveWithReactions(combat, pc, pc, "will", 15, { traits: ["arcane"] })).toBe("failure");
  });

  it("leaves a human-controlled character's save untouched", async () => {
    const pc = creature({ id: "pc", agentControlled: false, items: [leshy()], saves: { will: saveStat({ outcome: "failure", total: 14, natural: 8 }) } });
    const combat = makeCombat([pc]);
    expect(await rollSaveWithReactions(combat, pc, pc, "will", 15, { traits: ["arcane"] })).toBe("failure");
    expect(ChatCalls).toHaveLength(0);
  });

  it("ignores a non-magical save", async () => {
    const pc = creature({ id: "pc", items: [leshy()], saves: { fortitude: saveStat({ outcome: "failure", total: 14, natural: 8 }) } });
    const combat = makeCombat([pc]);
    expect(await rollSaveWithReactions(combat, pc, pc, "fortitude", 15, { traits: ["poison"] })).toBe("failure");
    expect(ChatCalls).toHaveLength(0);
  });

  it("does not apply to another creature's save", async () => {
    const leshyPc = creature({ id: "pc", items: [leshy()] });
    const ally = creature({ id: "ally", type: "npc", saves: { will: saveStat({ outcome: "failure", total: 14, natural: 8 }) } });
    const combat = makeCombat([leshyPc, ally]);
    expect(await rollSaveWithReactions(combat, ally, ally, "will", 15, { traits: ["arcane"] })).toBe("failure");
  });
});
