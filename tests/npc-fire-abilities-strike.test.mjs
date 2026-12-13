import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { applyAgentDecision, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { validateFireTable, setFireTable, fireEntryFor } from "../scripts/npc-fire-abilities.mjs";
import { G, installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, SLICE, dataOf, fontItem, tendril, setupFont, foeOf, setStrikeLog } from "./helpers/totum-font-fixture.mjs";

// #1980: Tempest Charge (the real item): "The font Flies 60 feet and makes a tendril Strike against a creature it
// hasn't attacked this turn", gated by the font's own air attunement.
const MODULE = "pf2e-dungeon-crawl";
const AIR = ["elemental-attunement:air"];

beforeEach(() => {
  installGlobals();
  setFireTable(TABLE);
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
});
afterEach(() => setFireTable(null));

const charge = (extra = {}) => ({ items: [fontItem("Tempest Charge", "tc1")], options: AIR, ...extra });
const offered = (w) => computeNpcMoveEntries(w.combat, w.mover, w.combat.combatants.filter((c) => c.id !== "npc"), 3).filter((e) => e.name === "Tempest Charge");
const pick = (target) => [{ type: "npcMove", slug: "tempest-charge", targetId: target, rationale: "x" }];
const lastRecord = (combat) => combat.getFlag(MODULE, "agentLog").at(-1);

describe("Tempest Charge is offered only to an air-attuned font with a fly Speed (#1980)", () => {
  it("is a 1-action 60 ft fly move with a tendril Strike, one option per creature", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8), foeOf("f2", 9)] });
    expect(offered(w)).toEqual([expect.objectContaining({ kind: "strike", cost: 1, mode: "fly", feet: 60, strikeOptions: [{ posture: "approach", targetId: "f1" }, { posture: "approach", targetId: "f2" }] })]);
  });
  it("is not offered unattuned, attuned to another element, with unreadable options, or with no fly Speed", () => {
    const foes = () => [foeOf("f1", 8)];
    expect(offered(setupFont({ ...charge({ options: [] }), foes: foes() }))).toEqual([]);
    expect(offered(setupFont({ ...charge({ options: ["elemental-attunement:water"] }), foes: foes() }))).toEqual([]);
    expect(offered(setupFont({ ...charge({ options: null }), foes: foes() }))).toEqual([]);
    expect(offered(setupFont({ ...charge({ flySpeed: 0 }), foes: foes() }))).toEqual([]);
  });
  it("is not offered for a changed description", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8)] });
    w.mover.actor.items[0].system.description = { value: w.mover.actor.items[0].system.description.value.replace("60 feet", "70 feet") };
    expect(offered(w)).toEqual([]);
  });
});

describe("Tempest Charge never targets a creature the font already attacked this turn (#1980)", () => {
  const log = (...targetIds) => targetIds.map((targetId) => ({ slug: "tendril", targetId, outcome: "success" }));
  it("leaves out an attacked creature, keeping the others", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8), foeOf("f2", 9)] });
    await setStrikeLog(w.combat, log("f1"));
    expect(offered(w)[0].strikeOptions).toEqual([{ posture: "approach", targetId: "f2" }]);
  });
  it("is not offered when every creature was attacked", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8)] });
    await setStrikeLog(w.combat, log("f1"));
    expect(offered(w)).toEqual([]);
  });
  it("another creature's log, or an earlier round's, does not count", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8)] });
    await setStrikeLog(w.combat, log("f1"), "someone-else");
    expect(offered(w)).toHaveLength(1);
    await w.combat.setFlag(MODULE, "agentStrikeLog", { combatantId: "npc", round: w.combat.round - 1, records: log("f1") });
    expect(offered(w)).toHaveLength(1);
  });
  it("a stale decision against an attacked creature spends nothing", async () => {
    const f1 = foeOf("f1", 8);
    const w = setupFont({ ...charge(), foes: [f1], picks: pick("f1") });
    await setStrikeLog(w.combat, log("f1"));
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f1", "r");
    expect(w.mover.token.x).toBe(0);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 3 });
  });
});

describe("using Tempest Charge (#1980)", () => {
  it("flies toward an unattacked creature and Strikes it with the tendril, recording the Strike", async () => {
    const strikes = [tendril("success")];
    const w = setupFont({ ...charge({ strikes }), foes: [foeOf("f1", 8), foeOf("f2", 9)], picks: pick("f2") });
    await setStrikeLog(w.combat, [{ slug: "tendril", targetId: "f1", outcome: "failure" }]);
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f2", "r");
    expect(w.mover.token.x).toBeGreaterThan(0);
    expect(strikes[0].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 2 });
    expect(w.combat.getFlag(MODULE, "agentStrikeLog").records.map((r) => r.targetId)).toEqual(["f1", "f2"]);
  });
  it("the Strike is a creature the log grew by, so the next Charge cannot pick it", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 3), foeOf("f2", 12)], picks: pick("f1") });
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f1", "r");
    expect(offered(w)[0]?.strikeOptions?.map((o) => o.targetId)).toEqual(["f2"]);
  });
  it("a creature already within tendril reach at the start is not offered (the move planner needs a flight to make), a stated limitation", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 1)] });
    expect(offered(w)).toEqual([]);
  });
  it("a creature the 60 ft flight cannot bring into tendril reach is not offered, so nothing is flown for no Strike", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 22)] });
    expect(offered(w)).toEqual([]);
  });
  it("a Strike the flight disrupts is skipped and the card says so", async () => {
    const strikes = [tendril("success")];
    const w = setupFont({ ...charge({ strikes }), foes: [foeOf("f1", 8)], picks: pick("f1") });
    // the target moves away before the Strike (a reaction): out of reach at the end of the flight
    const origin = w.combat.combatants[1];
    const real = w.mover.token.move;
    w.mover.token.move = async (to) => { await real.call(w.mover.token, to); origin.token.x = 20 * G; };
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f1", "r");
    expect(strikes[0].variants[0].roll).not.toHaveBeenCalled();
    expect(JSON.stringify(lastRecord(w.combat))).toMatch(/out of reach/);
  });
});

describe("the moveThenStrike table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  const entry = () => TABLE.find((e) => e.name === "Tempest Charge");
  it("is the reviewed entry for the real item", () => {
    expect(entry()).toEqual({ family: "moveThenStrike", name: "Tempest Charge", descriptionHash: "16fdaf3a315a8c", requiresRollOption: "elemental-attunement:air", move: { mode: "fly", feet: 60 }, strike: { limb: "tendril", notAttackedThisTurn: true } });
    expect(fireEntryFor(dataOf("Tempest Charge"), TABLE)).toBe(entry());
    expect(SLICE.find((e) => e.name === "Tempest Charge").descriptionHash).toBe("16fdaf3a315a8c");
  });
  it.each([
    ["no roll option", (e) => { delete e.requiresRollOption; }, /requiresRollOption/],
    ["a non-fly move", (e) => { e.move = { mode: "swim", feet: 60 }; }, /move/],
    ["no strike limb", (e) => { e.strike = { notAttackedThisTurn: true }; }, /strike/],
    ["a strike without the attacked rule", (e) => { e.strike = { limb: "tendril" }; }, /strike/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Tempest Charge"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Tempest Charge")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});
