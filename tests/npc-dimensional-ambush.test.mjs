import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { describeStrikePlus } from "../scripts/npc-strike-shapes.mjs";
import { setSpellRiderTable, planAmbushDestination, spellRangeFeet } from "../scripts/npc-spell-riders.mjs";
import { G, turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #1047: Dimensional Ambush (katpaskir): Translocate, then a melee Strike with three extra
// dice that counts as two attacks. The ability text is the real compendium item.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
const table = JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8"));
const real = fixture.entries.find((e) => e.actor === "katpaskir").item;
const TOGGLE = { domain: "damage", key: "RollOption", option: "power-attack", toggleable: true };

function translocateEntry({ range = "120 feet", cast = vi.fn(async () => {}) } = {}) {
  const spell = { id: "sp-t", slug: "translocate", rank: 5, system: { location: { heightenedLevel: 5 }, level: { value: 4 }, range: { value: range } } };
  return { id: "e1", system: { prepared: { value: "innate" } }, spells: { contents: [spell] }, statistic: { dc: { value: 40 }, check: { mod: 32 } }, cast };
}

function katpaskir({ range, rules = [TOGGLE, real.system.rules[1]], opponents, mapIncrement = 0, cast, picks = true } = {}) {
  const claw = strike("claw");
  const item = ability({ name: "Dimensional Ambush", description: real.system.description.value, cost: 2 });
  item.system.rules = rules;
  const { combat, npc } = setup({
    item,
    strikes: [claw],
    opponents: opponents ?? [opponent("mid", 5, 1)],
    mapIncrement,
    picks: picks ? [{ type: "npcStrike", slug: "dimensional-ambush", targetId: "mid" }] : [],
  });
  const entry = translocateEntry({ range, cast });
  npc.actor.spellcasting = { contents: [entry] };
  let toggled = null;
  const trace = [];
  npc.actor.toggleRollOption = vi.fn(async (domain, option, id, value) => {
    toggled = value;
    trace.push({ domain, option, id, value });
  });
  const origRoll = claw.variants[0].roll;
  const origRoll1 = claw.variants[1].roll;
  claw.variants[0].roll = vi.fn(async (...a) => {
    trace.push({ roll: 0, toggled });
    return origRoll(...a);
  });
  claw.variants[1].roll = vi.fn(async (...a) => {
    trace.push({ roll: 1, toggled });
    return origRoll1(...a);
  });
  return { combat, npc, entry, claw, item, trace };
}

beforeEach(() => {
  installStrikeGlobals();
  setSpellRiderTable(table.entries);
});

describe("planAmbushDestination (pure)", () => {
  const base = { start: { gx: 1, gy: 1 }, rangeSquares: 24, isCandidate: (c) => Math.max(Math.abs(c.gx - 5), Math.abs(c.gy - 1)) === 1, isFree: () => true, isVisible: () => true };
  it("picks the nearest candidate, ties by gy then gx", () => {
    expect(planAmbushDestination(base)).toEqual({ gx: 4, gy: 0 });
  });
  it("skips occupied and unseen cells, and cells beyond the range", () => {
    expect(planAmbushDestination({ ...base, isFree: (c) => !(c.gx === 4 && c.gy === 0) })).toEqual({ gx: 4, gy: 1 });
    expect(planAmbushDestination({ ...base, isVisible: (c) => c.gx === 6 })).toEqual({ gx: 6, gy: 0 });
    expect(planAmbushDestination({ ...base, rangeSquares: 2 })).toBeNull();
  });
  it("never picks the start cell", () => {
    expect(planAmbushDestination({ ...base, start: { gx: 4, gy: 1 }, isCandidate: (c) => c.gx === 4 && c.gy === 1 })).toBeNull();
  });
});

describe("spellRangeFeet", () => {
  it("reads feet and rejects anything else", () => {
    expect(spellRangeFeet({ system: { range: { value: "120 feet" } } })).toBe(120);
    expect(spellRangeFeet({ system: { range: { value: "30 feet" } } })).toBe(30);
    expect(spellRangeFeet({ system: { range: { value: "touch" } } })).toBeNull();
    expect(spellRangeFeet({ system: { range: { value: "" } } })).toBeNull();
    expect(spellRangeFeet({ system: {} })).toBeNull();
    expect(spellRangeFeet(null)).toBeNull();
  });
});

describe("describeStrikePlus castThenStrike", () => {
  it("reads as the spec summary", () => {
    const descriptor = { shape: "castThenStrike", params: { spellSlug: "translocate", extraDice: 3, mapCount: 2 } };
    expect(describeStrikePlus(descriptor)).toBe("Teleports next to the target and Strikes with +3 dice (counts as 2 attacks)");
    expect(describeStrikePlus(descriptor, ["Sera"])).toBe("Teleports next to Sera and Strikes with +3 dice (counts as 2 attacks)");
  });
});

describe("npcStrikeOptions: castThenStrike", () => {
  it("is offered with an innate Translocate, a readable range and a free visible cell next to the target", async () => {
    const { combat } = katpaskir();
    const pending = await getPendingAgentTurn(combat);
    const entry = pending.npcStrikeVocabulary.find((v) => v.shape === "castThenStrike");
    expect(entry).toMatchObject({ slug: "dimensional-ambush", cost: 2, targetIds: ["mid"] });
    expect(entry.summary).toBe("Teleports next to mid and Strikes with +3 dice (counts as 2 attacks)");
  });
  it("is not offered without an innate Translocate", async () => {
    const { combat, npc } = katpaskir();
    npc.actor.spellcasting = { contents: [] };
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary ?? []).toEqual([]);
  });
  it("is not offered when the range is unreadable or leaves no cell in range", async () => {
    for (const range of ["touch", "", "10 feet"]) {
      const { combat } = katpaskir({ range, opponents: [opponent("mid", 9, 1)] });
      expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary ?? [], range).toEqual([]);
    }
  });
  it("is not offered without the item's own power-attack toggle", async () => {
    const { combat } = katpaskir({ rules: [] });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary ?? []).toEqual([]);
  });
});

describe("executing Dimensional Ambush", () => {
  it("casts Translocate, displaces next to the target, Strikes with the toggle on and counts as two attacks", async () => {
    const { combat, npc, entry, claw, trace } = katpaskir({ mapIncrement: 1 });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(entry.cast).toHaveBeenCalledTimes(1);
    expect(npc.token.move).toHaveBeenCalledWith({ x: 4 * G, y: 0, action: "displace" }, { pf2edcScripted: true });
    expect(claw.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(claw.variants[0].roll).not.toHaveBeenCalled();
    expect(trace).toEqual([
      { domain: "damage", option: "power-attack", id: "ab1", value: true },
      { roll: 1, toggled: true },
      { domain: "damage", option: "power-attack", id: "ab1", value: false },
    ]);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 3 });
  });
  it("switches the toggle off even when the Strike throws", async () => {
    const { combat, claw, trace } = katpaskir();
    claw.variants[0].roll = vi.fn(async () => {
      throw new Error("roll exploded");
    });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(trace.at(-1)).toEqual({ domain: "damage", option: "power-attack", id: "ab1", value: false });
  });
  it("aborts before the Strike with no action spent when the cast fails", async () => {
    const { combat, npc, claw } = katpaskir({ cast: vi.fn(async () => { throw new Error("no spell"); }) });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(claw.variants[0].roll).not.toHaveBeenCalled();
    expect(npc.token.move).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, mapIncrement: 0 });
  });
  it("aborts before the Strike with no action spent when the move is blocked", async () => {
    const { combat, npc, claw } = katpaskir();
    npc.token.move = vi.fn(async () => {
      throw new Error("blocked");
    });
    npc.token.update = vi.fn(async () => {
      throw new Error("blocked");
    });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(claw.variants[0].roll).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, mapIncrement: 0 });
  });
  it("is dropped without casting when the board no longer allows it", async () => {
    const { combat, entry, claw } = katpaskir();
    await getPendingAgentTurn(combat);
    entry.spells.contents[0].system.range.value = "5 feet";
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:mid", "r");
    expect(entry.cast).not.toHaveBeenCalled();
    expect(claw.variants[0].roll).not.toHaveBeenCalled();
  });
});
