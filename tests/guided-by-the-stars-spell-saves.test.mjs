// #4104: Guided by the Stars (#3319) was wired into ONE of the module's two save funnels, rollNpcAbilitySaveDetailed (NPC ability saves).
// Every spell save, breath or area burst, basic burst and Strike-plus save goes through the OTHER one, rollSaveWithReactions, which never called it:
// the verifier's live runs (an NPC breath weapon, a Frostbite cast) rolled one d20, created no effect, spent no use and never asked for the effect
// uuid, and logged nothing, because the hook was simply never reached. Both funnels must offer it, once per roll, with the same gates.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { rollSaveWithReactions } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const MOD = "pf2e-dungeon-crawl";
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const guidedFeat = pack("feats", "ancestry", "lizardfolk", "level-5", "guided-by-the-stars.json");
const guidedEffect = pack("feat-effects", "effect-guided-by-the-stars.json");
// Live: the compendium effect resolves only by id (the #3319 verifier probe: the name-style uuid returns null).
const GUIDED_ID_UUID = "Compendium.pf2e.feat-effects.Item.raLQ458uiyd3lI2K";
const effectDoc = (json) => ({ name: json.name, toObject: () => structuredClone({ ...json, flags: json.flags ?? {} }) });

let effectsAtRoll;
let combatCounter = 0;

function installStubs() {
  installGlobals();
  globalThis.CONFIG.PF2E.actionTraits = {};
  globalThis.ChatMessage = { create: async (d) => ({ id: "c1", ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  Object.assign(globalThis.game, {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    time: { worldTime: 1000 },
  });
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === GUIDED_ID_UUID ? effectDoc(guidedEffect) : null));
}

function guidedFeatItem({ value = 1 } = {}) {
  return {
    id: "gbs", slug: "guided-by-the-stars", name: "Guided by the Stars", type: "feat", uuid: "Actor.liz.Item.gbs",
    system: { ...structuredClone(guidedFeat.system), slug: "guided-by-the-stars", frequency: { value, max: 1, per: "day" }, selfEffect: { name: "Effect: Guided by the Stars", uuid: GUIDED_ID_UUID } },
    update: vi.fn(async function (data) { if (data["system.frequency.value"] !== undefined) this.system.frequency.value = data["system.frequency.value"]; }),
  };
}

function lizardfolk({ ai = true, value = 1, disposition = 1 } = {}) {
  const item = guidedFeatItem({ value });
  const actor = {
    id: "liz-actor", type: "character", uuid: "Actor.liz", items: [item], itemTypes: { effect: [], weapon: [] }, system: { attributes: { hp: { value: 30 } } },
    saves: {},
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      const made = docs.map((d, i) => ({ ...d, id: `ge${i}`, type: "effect", slug: "effect-guided-by-the-stars" }));
      actor.itemTypes.effect.push(...made);
      return made;
    }),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  // the save: the real RollTwice (removeAfterRoll) consumes the effect on the roll; here the roll records what was on the actor when it was made
  actor.saves.reflex = {
    mod: 6,
    roll: vi.fn(async () => {
      effectsAtRoll.push(actor.itemTypes.effect.map((e) => e.slug));
      actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => e.slug !== "effect-guided-by-the-stars");
      game.messages.contents.push({ id: "m", flags: { pf2e: { context: { type: "saving-throw", outcome: "success" } } }, rolls: [{ total: 20 }] });
      return { degreeOfSuccess: 2, total: 20, dice: [{ faces: 20, results: [{ result: 14, active: true }] }] };
    }),
  };
  const combatant = { id: "cb-liz", name: "Liza", tokenId: "liz-t", isDefeated: false, actor, token: { id: "liz-t", x: 0, y: 0, width: 1, height: 1, disposition }, getFlag: (m, k) => (m === MOD && k === "agentControlled" ? ai : undefined) };
  return { combatant, actor, item };
}

function npc(disposition = -1) {
  const actor = { id: "foe-actor", type: "npc", items: [], itemTypes: { effect: [] }, saves: {}, system: { attributes: { hp: { value: 30 } } } };
  return { id: "cb-foe", name: "Drake", tokenId: "foe-t", isDefeated: false, actor, token: { id: "foe-t", x: 400, y: 0, width: 1, height: 1, disposition }, getFlag: () => undefined };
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

beforeEach(() => { effectsAtRoll = []; installStubs(); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("rollSaveWithReactions (every spell, breath and burst save) offers Guided by the Stars", () => {
  it("a hostile NPC's Reflex save: the effect is on the actor when the d20 is rolled, the daily use is spent, the effect uuid was requested", async () => {
    const s = lizardfolk();
    const foe = npc();
    const combat = makeCombat([s.combatant, foe]);
    const outcome = await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, { area: undefined });
    expect(outcome).toBe("success");
    expect(globalThis.fromUuid).toHaveBeenCalledWith(GUIDED_ID_UUID);
    expect(effectsAtRoll).toEqual([["effect-guided-by-the-stars"]]);
    expect(s.item.system.frequency.value).toBe(0);
    const [[, [source]]] = s.actor.createEmbeddedDocuments.mock.calls.map((c) => c);
    expect(source.flags.pf2e.rulesSelections.effectGuidedByTheStars).toBe("saving-throw");
  });
  it("it works for a spell save too (options.spell) and for a Will or Fortitude save", async () => {
    for (const save of ["fortitude", "will"]) {
      installStubs();
      effectsAtRoll = [];
      const s = lizardfolk();
      s.actor.saves[save] = s.actor.saves.reflex;
      const foe = npc();
      const combat = makeCombat([s.combatant, foe]);
      await rollSaveWithReactions(combat, foe, s.combatant, save, 18, { spell: { name: "Frostbite", system: { traits: { value: ["cold"], traditions: ["arcane"] } } } });
      expect(effectsAtRoll, save).toEqual([["effect-guided-by-the-stars"]]);
    }
  });
  it("a second save the same day does not re-apply it", async () => {
    const s = lizardfolk();
    const foe = npc();
    const combat = makeCombat([s.combatant, foe]);
    await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, {});
    await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, {});
    expect(effectsAtRoll).toEqual([["effect-guided-by-the-stars"], []]);
    expect(s.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a player-controlled character, a spent use and a friendly origin roll exactly as before", async () => {
    for (const [label, over, foeDisp] of [["player-controlled", { ai: false }, -1], ["spent", { value: 0 }, -1], ["friendly origin", {}, 1]]) {
      installStubs();
      effectsAtRoll = [];
      const s = lizardfolk(over);
      const foe = npc(foeDisp);
      const combat = makeCombat([s.combatant, foe]);
      await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, {});
      expect(effectsAtRoll, label).toEqual([[]]);
      expect(s.actor.createEmbeddedDocuments, label).not.toHaveBeenCalled();
    }
  });
  it("a save the creature rolls against ITSELF (a self-cast, caster is target) is not hostile: no effect", async () => {
    const s = lizardfolk();
    const combat = makeCombat([s.combatant, npc()]);
    await rollSaveWithReactions(combat, s.combatant, s.combatant, "reflex", 20, {});
    expect(effectsAtRoll).toEqual([[]]);
  });
  it("a failing effect lookup never blocks the save", async () => {
    const s = lizardfolk();
    const foe = npc();
    const combat = makeCombat([s.combatant, foe]);
    globalThis.fromUuid = vi.fn(async () => { throw new Error("compendium offline"); });
    expect(await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, {})).toBe("success");
  });
  it("a creature without the feat rolls exactly as before and nothing is looked up", async () => {
    const s = lizardfolk();
    s.actor.items = [];
    const foe = npc();
    const combat = makeCombat([s.combatant, foe]);
    await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, {});
    expect(globalThis.fromUuid).not.toHaveBeenCalled();
    expect(effectsAtRoll).toEqual([[]]);
  });
});

describe("a declined Guided by the Stars says why (never silent when the creature has the feat)", () => {
  it("logs the reason at debug level when the feat is present but a gate declines", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const s = lizardfolk({ value: 0 });
    const foe = npc();
    const combat = makeCombat([s.combatant, foe]);
    await rollSaveWithReactions(combat, foe, s.combatant, "reflex", 20, {});
    expect(debug.mock.calls.flat().join(" ")).toMatch(/Guided by the Stars.*no use left|no use left.*Guided by the Stars/i);
  });
});
