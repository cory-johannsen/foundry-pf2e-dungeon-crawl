import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable, strikeSaveEntryFor } from "../scripts/npc-strike-save.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #2758 Task 2: Shadow Chain (Shadow Giant, Gruasha) end to end with the REAL pf2e 8.7.2 item text (tests/fixtures/shadow-chain-items.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/shadow-chain-items.json").items;
const TABLE = validateStrikeSaveTable(load("data/npc-strike-save-abilities.json")).entries;
const G = 100;

beforeEach(() => { installStrikeGlobals(); setStrikeSaveTable(TABLE); });
afterEach(() => { setStrikeSaveTable(null); });

/** The giant at (1,1) with a 10-foot-reach spiked chain; the target `at` squares east; `blockers` stand on squares around the giant. */
function board({ who = "Shadow Giant", at = 11, outcomes = ["success"], save = "failure", blockers = [] } = {}) {
  const real = REAL[who];
  const item = ability({ name: real.name, description: real.system.description.value, cost: 2 });
  const blow = strike("spiked-chain", { outcomes });
  const pc = opponent("pc", 1 + at, 1, { saveOutcome: save });
  pc.token.move = vi.fn(async (c) => { pc.token.x = c.x; pc.token.y = c.y; return true; }); // v14: a scripted placement is a displace move (#3820)
  const others = blockers.map(([gx, gy], i) => opponent(`b${i}`, gx, gy, {}));
  const { npc, combat } = setup({ item, strikes: [blow], opponents: [pc, ...others], picks: [{ type: "npcStrike", slug: "shadow-chain", targetId: "pc" }] });
  npc.actor.itemTypes.melee = [{ system: { traits: { value: ["reach-10"] } } }];
  return { item, blow, pc, npc, combat };
}
const decide = (b) => applyAgentDecision(b.combat, "npc", "npcStrike:ab1:pc", "r");
const cellOf = (t) => ({ gx: Math.round(t.x / G), gy: Math.round(t.y / G) });
const gap = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

describe("the table rows", () => {
  it.each([["Shadow Giant", 33, "01b7d160c39afe"], ["Gruasha", 30, "1e3e6fd7406f55"]])("%s is pinned to the pack text and its Will DC %i", (who, dc, hash) => {
    const real = REAL[who];
    const entry = strikeSaveEntryFor({ name: real.name, system: real.system }, TABLE);
    expect(entry).toMatchObject({ descriptionHash: hash, reachFeet: 60, teleportAdjacent: true, save: { type: "will", dc } });
    const drift = { name: real.name, system: { description: { value: real.system.description.value.replace("60 feet", "50 feet") } } };
    expect(strikeSaveEntryFor(drift, TABLE)).toBeNull();
  });
  it("reachFeet and teleportAdjacent are rejected on a trigger entry and teleportAdjacent without reachFeet", () => {
    const base = TABLE.find((e) => e.descriptionHash === "01b7d160c39afe");
    const check = (over, drop = []) => { const e = { ...structuredClone(base), ...over }; for (const k of drop) delete e[k]; return validateStrikeSaveTable({ entries: [e] }).problems.join("\n"); };
    expect(check({})).toBe("");
    expect(check({ family: "trigger", trigger: "ownStrikeHit" })).toMatch(/only for a strike entry/);
    expect(check({}, ["reachFeet"])).toMatch(/needs reachFeet/);
    expect(check({ reachFeet: 0 })).toMatch(/positive integer/);
    expect(check({ teleportAdjacent: false })).toMatch(/must be true/);
  });
});

describe("the reach", () => {
  it("a foe at 55 feet is offered, one at 65 feet is not, and the creature's own reach is unchanged", async () => {
    const near = board({ at: 11 });
    expect((await getPendingAgentTurn(near.combat)).npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "strikeThenSave", targetId: "pc" })]);
    const far = board({ at: 13 });
    expect((await getPendingAgentTurn(far.combat)).npcStrikeVocabulary).toEqual([]);
    expect(near.npc.actor.itemTypes.melee[0].system.traits.value).toEqual(["reach-10"]);
  });
});

describe("the teleport", () => {
  it.each([["failure"], ["criticalFailure"]])("a hit and a %s Will save teleport the target (scripted placement) to an empty square within the giant's normal reach", async (save) => {
    const b = board({ save });
    await decide(b);
    expect(b.pc.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 33 } }));
    expect(b.pc.token.move).toHaveBeenCalledWith(expect.objectContaining({ x: expect.any(Number), action: "displace" }), { pf2edcScripted: true });
    const cell = cellOf(b.pc.token);
    expect(gap(cell, { gx: 1, gy: 1 })).toBeGreaterThanOrEqual(1);
    expect(gap(cell, { gx: 1, gy: 1 })).toBeLessThanOrEqual(2);
    expect(JSON.stringify(b.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1))).toMatch(/teleported beside/);
  });
  it.each([["success"], ["criticalSuccess"]])("a %s save does not move it", async (save) => {
    const b = board({ save });
    await decide(b);
    expect(b.pc.token.move).not.toHaveBeenCalled();
  });
  it("a miss makes no save and moves nothing", async () => {
    const b = board({ outcomes: ["failure"] });
    await decide(b);
    expect(b.pc.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(b.pc.token.move).not.toHaveBeenCalled();
  });
  it("squares taken by other creatures are skipped; a full ring leaves the target and adds a GM line", async () => {
    const ring = [];
    for (let gx = -1; gx <= 4; gx += 1) for (let gy = -1; gy <= 4; gy += 1) if (!(gx >= 1 && gx <= 1 && gy >= 1 && gy <= 1)) ring.push([gx, gy]);
    const full = board({ blockers: ring.filter(([gx, gy]) => gx >= 0 && gy >= 0) });
    const before = { x: full.pc.token.x, y: full.pc.token.y };
    await decide(full);
    expect(full.pc.token.move).not.toHaveBeenCalled();
    expect({ x: full.pc.token.x, y: full.pc.token.y }).toEqual(before);
    expect(JSON.stringify(full.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1))).toMatch(/no empty space/);
    const some = board({ blockers: [[2, 1], [2, 2], [1, 2]] });
    await decide(some);
    const cell = cellOf(some.pc.token);
    expect(some.pc.token.move).toHaveBeenCalled();
    expect([[2, 1], [2, 2], [1, 2]].some(([gx, gy]) => gx === cell.gx && gy === cell.gy)).toBe(false);
  });
  it("Gruasha's row works the same (Will DC 30)", async () => {
    const b = board({ who: "Gruasha" });
    await decide(b);
    expect(b.pc.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 30 } }));
    expect(b.pc.token.move).toHaveBeenCalled();
  });
});
