import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runDispellingStrikeRider, rollAndApplyStrike, applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setSpellRiderTable } from "../scripts/npc-spell-riders.mjs";
import { installStrikeGlobals, strike, opponent, ability, setup } from "./helpers/npc-strike-fixture.mjs";

import { makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #1047: Dispelling Strike is a post-hit rider inside the Strike seam (not a candidate).
const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
const table = JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"));
const balorStrike = fixture.entries.find((e) => e.actor === "balor").item;

const spellOrigin = (actor = "Actor.party1") => ({ actor, item: "Compendium.pf2e.spells-srd.Item.Haste", spellcasting: { id: "sc1" } });
const buff = (name, { rank = 3, origin = spellOrigin() } = {}) => ({
  id: name,
  name,
  system: { rank: { value: rank }, context: { origin } },
  remainingDuration: { remaining: 60 },
  origin: { system: { attributes: { spellDC: { value: 30 } } } },
  delete: vi.fn(async () => {}),
});

function innateEntry({ uses = null } = {}) {
  const dispel = { id: "sp1", slug: "dispel-magic", rank: 8, system: { location: { heightenedLevel: 8, ...(uses ? { uses } : {}) }, level: { value: 2 } } };
  return { id: "e1", system: { prepared: { value: "innate" } }, spells: { contents: [dispel] }, statistic: { dc: { value: 36 }, check: { mod: 30 } }, cast: vi.fn(async () => {}) };
}

function world({ effects = [buff("Haste")], withEntry = true, round = 1 } = {}) {
  const npc = makeCombatant({ id: "balor", gx: 1, gy: 1, disposition: -1, action: [balorStrike] });
  const flags = {};
  npc.actor.getFlag = (_m, key) => flags[key];
  npc.actor.setFlag = vi.fn(async (_m, key, value) => {
    flags[key] = value;
  });
  const entry = innateEntry();
  npc.actor.spellcasting = { contents: withEntry ? [entry] : [] };
  const target = opponent("pc", 2, 1);
  target.actor.itemTypes = { effect: effects, condition: [] };
  const combat = makeCombat(npc, [target], { picks: [], actionsRemaining: 3, mapIncrement: 0 });
  combat.round = round;
  return { npc, target, combat, entry, flags };
}

const winRoll = { roll: 18, total: 48, degree: "success", counteracted: true };
const loseRoll = { roll: 2, total: 32, degree: "failure", counteracted: false };
let rollCounteract;

beforeEach(() => {
  installStrikeGlobals();
  setSpellRiderTable(table.entries);
  rollCounteract = vi.fn(() => winRoll);
});

const run = (w, outcome, report = null) => runDispellingStrikeRider(w.combat, w.npc, w.target, outcome, report, { rollCounteract });

describe("runDispellingStrikeRider", () => {
  it("on a hit casts Dispel Magic once, deletes the effect on a counteract, posts a public line and records the round", async () => {
    const w = world();
    const report = {};
    const result = await run(w, "success", report);
    expect(w.entry.cast).toHaveBeenCalledTimes(1);
    expect(rollCounteract).toHaveBeenCalledWith(expect.objectContaining({ modifier: 30, dc: 30, counteractorRank: 8, targetRank: 3 }));
    expect(w.target.actor.itemTypes.effect[0].delete).toHaveBeenCalledTimes(1);
    expect(w.flags.dispelStrikeRound).toBe(1);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("Haste");
    expect(result.line).toMatch(/Dispelling Strike.*Haste.*dispelled/);
    expect(report.dispel).toBe(result.line);
  });
  it("a failed counteract leaves the effect and still uses the free action", async () => {
    rollCounteract.mockReturnValue(loseRoll);
    const w = world();
    const result = await run(w, "criticalSuccess");
    expect(w.target.actor.itemTypes.effect[0].delete).not.toHaveBeenCalled();
    expect(result.line).toMatch(/holds/);
    expect(w.flags.dispelStrikeRound).toBe(1);
  });
  it("casts nothing on a miss", async () => {
    const w = world();
    expect(await run(w, "failure")).toBeNull();
    expect(await run(w, "criticalFailure")).toBeNull();
    expect(w.entry.cast).not.toHaveBeenCalled();
    expect(w.flags.dispelStrikeRound).toBeUndefined();
  });
  it("casts nothing and spends no use when nothing is dispellable", async () => {
    const w = world({ effects: [] });
    expect(await run(w, "success")).toBeNull();
    expect(w.entry.cast).not.toHaveBeenCalled();
    expect(w.flags.dispelStrikeRound).toBeUndefined();
  });
  it("never dispels an effect the NPC's own side applied", async () => {
    const w = world({ effects: [buff("Own Ward", { origin: spellOrigin("Actor.balor") })] });
    expect(await run(w, "success")).toBeNull();
    expect(w.entry.cast).not.toHaveBeenCalled();
  });
  it("a second hit in the same round does nothing; a new round resets", async () => {
    const w = world({ effects: [buff("Haste"), buff("Bless", { rank: 1 })] });
    await run(w, "success");
    await run(w, "success");
    expect(w.entry.cast).toHaveBeenCalledTimes(1);
    w.combat.round = 2;
    await run(w, "success");
    expect(w.entry.cast).toHaveBeenCalledTimes(2);
  });
  it("a creature without an innate Dispel Magic never casts", async () => {
    const w = world({ withEntry: false });
    expect(await run(w, "success")).toBeNull();
    expect(w.flags.dispelStrikeRound).toBeUndefined();
  });
  it("a creature without the ability does nothing", async () => {
    const w = world();
    w.npc.actor.itemTypes.action = [];
    expect(await run(w, "success")).toBeNull();
    expect(w.entry.cast).not.toHaveBeenCalled();
  });
  it("casts nothing and spends no use when the effect's counteract DC is unknown", async () => {
    const e = buff("Haste");
    e.origin = null;
    const w = world({ effects: [e] });
    expect(await run(w, "success")).toBeNull();
    expect(w.entry.cast).not.toHaveBeenCalled();
    expect(rollCounteract).not.toHaveBeenCalled();
    expect(w.flags.dispelStrikeRound).toBeUndefined();
  });
  it("never throws", async () => {
    const w = world();
    w.entry.cast = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(run(w, "success")).resolves.toBeNull();
    await expect(runDispellingStrikeRider(null, null, null, "success")).resolves.toBeNull();
  });
});

describe("the Strike seam", () => {
  it("rollAndApplyStrike runs the rider after a hit and not after a miss", async () => {
    for (const [outcome, casts] of [["success", 1], ["failure", 0]]) {
      const w = world();
      w.npc.actor.system.actions = [strike("claw", { outcomes: [outcome], reach: null })];
      w.npc.actor.system.actions[0].damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 7 }) }));
      w.npc.actor.system.actions[0].critical = w.npc.actor.system.actions[0].damage;
      w.target.actor.applyDamage = vi.fn(async () => {});
      await rollAndApplyStrike(w.combat, w.npc, w.target);
      expect(w.entry.cast).toHaveBeenCalledTimes(casts);
    }
  });
});

describe("module-driven Strikes", () => {
  it("an ability Strike (Lunging Bite) triggers the rider and reports it with the Strike", async () => {
    const jaws = strike("jaws");
    const item = ability({ name: "Lunging Bite", description: "<p>The dragon lunges their head forward, making a jaws Strike with an extended reach of 20 feet.</p>", cost: 2 });
    const mid = opponent("mid", 5, 1);
    mid.actor.itemTypes = { effect: [buff("Haste")], condition: [] };
    const { combat, npc } = setup({ item, strikes: [jaws], opponents: [mid], picks: [{ type: "npcStrike", slug: "lunging-bite", targetId: "mid" }], npcItems: [] });
    npc.actor.itemTypes.action = [item, balorStrike];
    const flags = {};
    npc.actor.getFlag = (_m, key) => flags[key];
    npc.actor.setFlag = async (_m, key, value) => {
      flags[key] = value;
    };
    const entry = innateEntry();
    npc.actor.spellcasting = { contents: [entry] };
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(entry.cast).toHaveBeenCalledTimes(1);
    expect(flags.dispelStrikeRound).toBe(1);
  });
});
